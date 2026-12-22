/**
 * Extension entry point
 *
 * Responsibilities:
 * - Extension activation and deactivation
 * - Register commands
 * - Initialize status bar
 * - Set up command handlers
 *
 * Every account action is done by the aas CLI (agent-account-switch, see aas.ts);
 * this file only holds the VS Code UI: pickers, prompts, the login terminal and window reloads.
 */

import * as vscode from 'vscode';
import { createStatusBarItem, updateStatusBar, disposeStatusBar } from './statusBar';
import {
    configureAas,
    describeAasError,
    AasError,
    AasAccount,
    LoginCommand,
    StatusData,
    aasStatus,
    aasList,
    aasSwitch,
    aasSave,
    aasRemove,
    aasRename,
    aasLink,
    aasLoginBegin,
    aasLoginFinish,
    aasImportCcSwitcher
} from './aas';
import { AasLocator } from './aasUpdater';

let outputChannel: vscode.OutputChannel | undefined;
let locator: AasLocator | undefined;

/** globalState key: the one-time import of the old ~/.claude/.cc-switcher store has been done */
const STATE_LEGACY_IMPORT_DONE = 'aas.legacyImportDone';

/** aas refuses labels longer than this */
const LABEL_MAX_LENGTH = 64;

/**
 * Write a timestamped line to the "CC Account Switcher" output panel
 */
function log(message: string): void {
    outputChannel?.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
}

/**
 * Show an aas failure to the user (text built from its error code) and log it
 */
function showAasError(action: string, error: unknown): void {
    const text = describeAasError(error);
    log(`${action} failed: ${error instanceof AasError ? `${error.code}: ${error.message}` : error}`);
    vscode.window.showErrorMessage(text);
}

export function activate(context: vscode.ExtensionContext) {
    console.log('CC Account Switcher extension is now active');

    outputChannel = vscode.window.createOutputChannel('CC Account Switcher');
    context.subscriptions.push(outputChannel);

    locator = new AasLocator(context, log);
    const aasLocator = locator;
    configureAas(() => aasLocator.resolve(), log);
    const active = aasLocator.active();
    log(`Using aas ${active.version} (${active.source}): ${active.path}`);

    // Create status bar item
    createStatusBarItem(context);

    const commands: [string, () => Promise<void>][] = [
        ['cc-switcher.switchAccount', handleSwitchAccount],
        ['cc-switcher.addAccount', handleAddAccount],
        ['cc-switcher.addNewAccount', handleAddNewAccount],
        ['cc-switcher.removeAccount', handleRemoveAccount],
        ['cc-switcher.listAccounts', handleListAccounts],
        ['cc-switcher.renameAccount', handleRenameAccount],
        ['cc-switcher.linkCurrentSession', handleLinkSession],
        ['cc-switcher.updateCli', handleUpdateCli]
    ];
    for (const [id, handler] of commands) {
        context.subscriptions.push(vscode.commands.registerCommand(id, handler));
    }

    // Background startup work: never blocks activation
    void (async () => {
        await importLegacyStoreOnce(context);
        await updateStatusBar();
        const result = await aasLocator.checkForUpdate(false);
        log(`aas update check: ${JSON.stringify(result)}`);
    })();
}

export function deactivate() {
    // Cleanup status bar
    disposeStatusBar();
}

/**
 * Import accounts saved by extension versions before 0.3.0 (~/.claude/.cc-switcher) into the aas store, once
 * aas keeps the old directory untouched and skips accounts it already has, so a repeat is harmless
 */
async function importLegacyStoreOnce(context: vscode.ExtensionContext): Promise<void> {
    if (context.globalState.get<boolean>(STATE_LEGACY_IMPORT_DONE)) {
        return;
    }
    try {
        const { data } = await aasImportCcSwitcher();
        log(`Legacy import: imported ${data.imported.length} account(s), skipped ${data.skipped.length}` +
            (data.skipped.length ? ` (${data.skipped.map(s => `${s.label}: ${s.reason}`).join(', ')})` : ''));
        await context.globalState.update(STATE_LEGACY_IMPORT_DONE, true);
    } catch (error) {
        if (error instanceof AasError && error.code === 'USAGE') {
            // No old store on this machine: nothing to import
            log(`Legacy import: nothing to import (${error.message})`);
            await context.globalState.update(STATE_LEGACY_IMPORT_DONE, true);
            return;
        }
        // Retried on the next activation
        log(`Legacy import failed: ${error instanceof AasError ? `${error.code}: ${error.message}` : error}`);
    }
}

/** Saved account with the "is it the current login" flag the pickers need */
interface AccountView {
    account: AasAccount;
    isCurrent: boolean;
}

/**
 * Saved accounts plus the current login status, or undefined after showing an error
 */
async function loadAccounts(action: string): Promise<{ accounts: AccountView[]; status: StatusData } | undefined> {
    try {
        const [list, status] = await Promise.all([aasList(), aasStatus()]);
        const currentId = status.status === 'known' ? status.account?.id : undefined;
        return {
            accounts: list.accounts.map(account => ({ account, isCurrent: account.id === currentId })),
            status
        };
    } catch (error) {
        showAasError(action, error);
        return undefined;
    }
}

function accountDetail(account: AasAccount): string {
    const added = `Added: ${new Date(account.addedAt).toLocaleString()}`;
    return account.email ? `${account.email} · ${added}` : added;
}

/**
 * Handle Switch Account command
 * Shows Quick Pick with all accounts, switches on selection
 */
const TRASH_BUTTON: vscode.QuickInputButton = {
    iconPath: new vscode.ThemeIcon('trash'),
    tooltip: 'Remove account'
};

async function handleSwitchAccount(): Promise<void> {
    const loaded = await loadAccounts('Load accounts');
    if (!loaded) {
        return;
    }
    const { accounts, status } = loaded;

    // Create Quick Pick items
    interface AccountQuickPickItem extends vscode.QuickPickItem {
        accountId: string;
    }

    const items: AccountQuickPickItem[] = accounts.map(({ account, isCurrent }) => ({
        label: account.label,
        description: isCurrent ? '● Active' : '',
        detail: accountDetail(account),
        accountId: account.id,
        buttons: [TRASH_BUTTON]
    }));

    // Add management options
    const managementItems: vscode.QuickPickItem[] = [
        { label: '', kind: vscode.QuickPickItemKind.Separator },
        { label: '$(add) Add current account', description: 'Add Account' },
        { label: '$(new-file) Add new account...', description: 'Add New Account' },
        { label: '$(edit) Rename account...', description: 'Rename Account' },
        { label: '$(link) Link current session to account...', description: 'Link Session' }
    ];

    const allItems = [...items, ...managementItems];

    // Create Quick Pick with active item pre-selected
    const quickPick = vscode.window.createQuickPick();
    quickPick.items = allItems;
    quickPick.placeholder = accounts.length === 0
        ? 'No accounts yet. Add one to get started.'
        : 'Select account to switch to';
    quickPick.matchOnDescription = true;

    // Only highlight the active item when the current login is a saved account
    const activeItem = items.find(item => accounts.find(a => a.account.id === item.accountId)?.isCurrent);
    if (activeItem) {
        quickPick.activeItems = [activeItem];
    }

    // Show and wait for selection
    const selected = await new Promise<typeof allItems[number] | undefined>(resolve => {
        quickPick.onDidAccept(() => {
            const selection = quickPick.selectedItems[0];
            quickPick.hide();
            resolve(selection);
        });
        quickPick.onDidHide(() => {
            resolve(undefined);
            quickPick.dispose();
        });
        quickPick.onDidTriggerItemButton(async (e) => {
            const item = e.item as AccountQuickPickItem;
            quickPick.hide();
            resolve(undefined); // Close Quick Pick before showing dialogs
            await confirmAndRemove(item.accountId, item.label, accounts);
        });
        quickPick.show();
    });

    if (!selected) {
        return; // User cancelled
    }

    // Handle management commands
    if (selected.description === 'Add Account') {
        await handleAddAccount();
        return;
    }
    if (selected.description === 'Add New Account') {
        await handleAddNewAccount();
        return;
    }
    if (selected.description === 'Rename Account') {
        await handleRenameAccount();
        return;
    }
    if (selected.description === 'Link Session') {
        await handleLinkSession();
        return;
    }

    // Handle account switch
    const targetItem = selected as AccountQuickPickItem;
    if (!targetItem.accountId) {
        return;
    }
    const target = accounts.find(a => a.account.id === targetItem.accountId);

    // Don't switch if already active
    if (target?.isCurrent) {
        vscode.window.showInformationMessage(`Already using account: ${targetItem.label}`);
        return;
    }

    // The current login isn't saved: switching would discard it, so ask first
    if (status.status === 'unknown') {
        const email = status.identity?.email;
        const choice = await vscode.window.showWarningMessage(
            `The current Claude Code login${email ? ` (${email})` : ''} is not saved. Switching will discard it.`,
            { modal: true },
            'Save It First',
            'Switch Anyway'
        );
        if (choice === undefined) {
            return;
        }
        if (choice === 'Save It First') {
            const saved = await saveCurrentLogin(email ?? undefined, accounts.map(a => a.account.label));
            if (!saved) {
                return;
            }
        }
    }

    // Perform switch
    try {
        log(`Switch: to "${targetItem.label}" (${targetItem.accountId})`);
        const { data } = await aasSwitch(targetItem.accountId);
        log(`Switch: done, previous account: ${data.previous?.label ?? 'none'}`);
        vscode.window.showInformationMessage(`Switched to account: ${data.account.label}`);
    } catch (error) {
        showAasError('Switch', error);
        await updateStatusBar();
        return;
    }

    // Update status bar before reload
    await updateStatusBar();

    // Auto-reload window so Claude Code in this window picks up the new credentials
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
}

/**
 * Confirm, then remove a saved account (refused for the active one)
 */
async function confirmAndRemove(accountId: string, label: string, accounts: AccountView[]): Promise<void> {
    if (accounts.find(a => a.account.id === accountId)?.isCurrent) {
        vscode.window.showWarningMessage(
            `Cannot remove active account "${label}". Switch to another account first.`
        );
        return;
    }

    const confirm = await vscode.window.showWarningMessage(
        `Remove account "${label}"? This will delete its saved credentials.`,
        { modal: true },
        'Remove'
    );
    if (confirm !== 'Remove') {
        return;
    }

    try {
        await aasRemove(accountId);
        log(`Remove: removed "${label}" (${accountId})`);
        vscode.window.showInformationMessage(`Removed account: ${label}`);
    } catch (error) {
        showAasError('Remove', error);
    }
    await updateStatusBar();
}

/**
 * Handle Add Account command
 * Prompts user for confirmation, then label, then saves the current logged-in account
 */
async function handleAddAccount(): Promise<void> {
    // First, confirm the user is logged into the correct account
    const proceed = await vscode.window.showInformationMessage(
        'This will save your currently logged-in Claude Code account. Make sure you have logged in to the correct account via `claude auth login` before proceeding.',
        { modal: true },
        'Continue',
        'Cancel'
    );

    if (proceed !== 'Continue') {
        return; // User cancelled
    }

    // Online status: aas may ask `claude auth status` for the email, to prefill the label
    let status: StatusData;
    let labels: string[];
    try {
        [status, labels] = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Identifying the current Claude Code account...' },
            async () => {
                const [s, list] = await Promise.all([aasStatus(true), aasList()]);
                return [s, list.accounts.map(a => a.label)] as [StatusData, string[]];
            }
        );
    } catch (error) {
        showAasError('Add current account', error);
        return;
    }
    log(`Add current account: status=${status.status}, email=${status.identity?.email ?? 'unknown'} (source: ${status.identity?.source ?? 'none'})`);

    if (status.status === 'not_logged_in') {
        vscode.window.showErrorMessage('Not logged into Claude Code. Please login first.');
        return;
    }
    if (status.status === 'known' && status.account) {
        const who = status.account.email ?? 'This login';
        log(`Add current account: already registered as "${status.account.label}", aborted`);
        vscode.window.showErrorMessage(
            `${who} is already registered as "${status.account.label}". ` +
            'Use "Link current session to account" to refresh its saved credentials.'
        );
        return;
    }

    await saveCurrentLogin(status.identity?.email ?? undefined, labels);
}

/**
 * Ask for a label and save the current login as a new account
 * @returns true when saved
 */
async function saveCurrentLogin(email: string | undefined, takenLabels: string[]): Promise<boolean> {
    const label = await promptForLabel(
        email ? `Enter a label for ${email}` : 'Enter a label for your currently logged-in account',
        takenLabels,
        email
    );
    if (!label) {
        log('Add current account: label prompt dismissed');
        return false; // User cancelled
    }

    try {
        const { data } = await aasSave(label);
        log(`Add current account: saved as "${data.account.label}" (${data.account.id})`);
        vscode.window.showInformationMessage(`Successfully added account: ${data.account.label}`);
        await updateStatusBar();
        return true;
    } catch (error) {
        showAasError('Add current account', error);
        return false;
    }
}

/**
 * Prompt for a new, unique account label (aas compares labels case-insensitively)
 * Returns the trimmed label, or undefined if cancelled
 */
async function promptForLabel(prompt: string, takenLabels: string[], value?: string): Promise<string | undefined> {
    const taken = new Set(takenLabels.map(l => l.toLocaleLowerCase('en-US')));
    const label = await vscode.window.showInputBox({
        prompt,
        value,
        placeHolder: 'e.g., "proton", "gmail", "work"',
        // Login finishes while the user is still in the browser; without this the
        // prompt closes as soon as it appears and the account isn't saved
        ignoreFocusOut: true,
        validateInput: (input) => validateLabel(input, taken)
    });
    return label?.trim() || undefined;
}

function validateLabel(input: string, taken: Set<string>): string | null {
    const label = input.trim();
    if (label.length === 0) {
        return 'Label cannot be empty';
    }
    if (label.length > LABEL_MAX_LENGTH) {
        return `Label cannot be longer than ${LABEL_MAX_LENGTH} characters`;
    }
    if (taken.has(label.toLocaleLowerCase('en-US'))) {
        return 'This label already exists';
    }
    return null;
}

/**
 * Run the login command aas gave (`claude auth login`) in a dedicated terminal and wait for it to exit
 * Returns the exit code, or undefined if the user cancelled (terminal is killed)
 */
function runLoginInTerminal(login: LoginCommand): Thenable<number | undefined> {
    const isWindows = process.platform === 'win32';
    const commandLine = [login.command, ...login.args].join(' ');
    const terminal = vscode.window.createTerminal({
        name: 'Claude Login',
        shellPath: isWindows ? (process.env.ComSpec || 'cmd.exe') : (process.env.SHELL || '/bin/sh'),
        shellArgs: isWindows ? ['/c', commandLine] : ['-lc', commandLine],
        env: login.env
    });
    terminal.show();

    return vscode.window.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: 'Waiting for Claude login in the "Claude Login" terminal...',
            cancellable: true
        },
        (_progress, cancelToken) => new Promise<number | undefined>(resolve => {
            const closeSub = vscode.window.onDidCloseTerminal(closed => {
                if (closed !== terminal) {
                    return;
                }
                closeSub.dispose();
                cancelSub.dispose();
                resolve(closed.exitStatus?.code ?? -1);
            });
            const cancelSub = cancelToken.onCancellationRequested(() => {
                closeSub.dispose();
                cancelSub.dispose();
                terminal.dispose(); // Kill the login so it can't overwrite credentials later
                resolve(undefined);
            });
        })
    );
}

/**
 * Handle Add New Account command
 * aas `login begin` backs up the current account, the extension runs `claude auth login` in a terminal,
 * then aas `login finish` identifies the new login and saves it (or refreshes the account it already is)
 * Every step is logged to the "CC Account Switcher" output panel
 */
async function handleAddNewAccount(): Promise<void> {
    const proceed = await vscode.window.showInformationMessage(
        'Add a new Claude Code account',
        {
            modal: true,
            detail:
                'A terminal will run `claude auth login`. Finish the sign-in in your browser with the NEW account. ' +
                'If the browser is already signed in to claude.ai with your current account, sign out there or use a private window first.\n\n' +
                'Your current account\'s latest credentials are saved first, so you can switch back to it afterwards.'
        },
        'Continue'
    );

    if (proceed !== 'Continue') {
        return; // User cancelled
    }

    // Keep the current account's latest (possibly rotated) token before login replaces it
    let previousId: string | undefined;
    let loginCommand: LoginCommand;
    try {
        const { data } = await aasLoginBegin();
        previousId = data.backedUp?.id;
        loginCommand = data.loginCommand;
        log(`Add new account: started (previous status: ${data.previousStatus}, backed up: ${data.backedUp?.label ?? 'nothing'})`);
    } catch (error) {
        showAasError('Add new account', error);
        return;
    }

    log(`Add new account: launching \`${[loginCommand.command, ...loginCommand.args].join(' ')}\``);
    const exitCode = await runLoginInTerminal(loginCommand);
    if (exitCode === undefined) {
        log('Add new account: cancelled by user, terminal killed');
        vscode.window.showInformationMessage('Add new account cancelled. Nothing was changed.');
        return;
    }
    log(`Add new account: login exited with code ${exitCode}`);

    try {
        let { data: finish } = await aasLoginFinish();
        log(`Add new account: login finish -> ${finish.outcome} (email: ${finish.email ?? 'unknown'})`);

        if (finish.outcome === 'login_incomplete') {
            vscode.window.showErrorMessage(
                `Login did not complete (exit code ${exitCode}). Credentials are unchanged; no account was added.`
            );
            return;
        }

        if (finish.outcome === 'refreshed_existing' && finish.account) {
            // Same account signed in again: aas refreshed its saved credentials instead of duplicating it
            await updateStatusBar();
            vscode.window.showWarningMessage(
                `You signed in as ${finish.email ?? finish.account.label}, which is already registered as "${finish.account.label}". ` +
                'Its saved credentials were refreshed. To add a different account, sign out of claude.ai in the browser and try again.'
            );
            if (finish.account.id !== previousId) {
                await vscode.commands.executeCommand('workbench.action.reloadWindow');
            }
            return;
        }

        if (finish.outcome === 'needs_label') {
            const labels = (await aasList()).accounts.map(a => a.label);
            const label = await promptForLabel(
                finish.email ? `Logged in as ${finish.email}. Enter a label for this account` : 'Logged in. Enter a label for this account',
                labels,
                finish.email ?? undefined
            );
            if (!label) {
                log('Add new account: label prompt dismissed; account not saved');
                await updateStatusBar();
                vscode.window.showWarningMessage(
                    `Logged in${finish.email ? ` as ${finish.email}` : ''}, but it was not saved (status shows "Unknown"). ` +
                    'Use "Add current account" to save it, or switch back to a saved account.'
                );
                return;
            }
            finish = (await aasLoginFinish(label)).data;
            log(`Add new account: login finish --label "${label}" -> ${finish.outcome}`);
        }

        if ((finish.outcome === 'saved' || finish.outcome === 'refreshed_existing') && finish.account) {
            vscode.window.showInformationMessage(`Successfully added account: ${finish.account.label}`);
            await updateStatusBar();
            // Reload so the Claude Code extension in this window picks up the new credentials
            await vscode.commands.executeCommand('workbench.action.reloadWindow');
            return;
        }

        log(`Add new account: unexpected outcome ${finish.outcome}`);
        vscode.window.showErrorMessage(`Adding the account ended unexpectedly (${finish.outcome}). See the output panel.`);
    } catch (error) {
        showAasError('Add new account', error);
        await updateStatusBar();
    }
}

/**
 * Handle Remove Account command
 * Shows Quick Pick to select account to remove
 */
async function handleRemoveAccount(): Promise<void> {
    const loaded = await loadAccounts('Load accounts');
    if (!loaded) {
        return;
    }
    const { accounts } = loaded;

    if (accounts.length === 0) {
        vscode.window.showInformationMessage('No accounts to remove.');
        return;
    }

    // Create Quick Pick items
    interface RemoveQuickPickItem extends vscode.QuickPickItem {
        accountId: string;
    }

    const items: RemoveQuickPickItem[] = accounts.map(({ account, isCurrent }) => ({
        label: account.label,
        description: isCurrent ? '(Active - cannot remove)' : '',
        detail: accountDetail(account),
        accountId: account.id
    }));

    // Show Quick Pick
    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select account to remove'
    });

    if (!selected) {
        return; // User cancelled
    }

    await confirmAndRemove(selected.accountId, selected.label, accounts);
}

/**
 * Handle List Accounts command
 * Shows information message with all managed accounts
 */
async function handleListAccounts(): Promise<void> {
    const loaded = await loadAccounts('Load accounts');
    if (!loaded) {
        return;
    }
    const { accounts } = loaded;

    if (accounts.length === 0) {
        vscode.window.showInformationMessage('No accounts managed yet.');
        return;
    }

    const accountList = accounts.map(({ account, isCurrent }) => {
        const active = isCurrent ? ' (Active)' : '';
        return `• ${account.label}${active}`;
    }).join('\n');

    vscode.window.showInformationMessage(
        `Managed accounts:\n${accountList}`,
        { modal: false }
    );
}

/**
 * Handle Rename Account command
 * Shows Quick Pick to select account, then InputBox for new label
 */
async function handleRenameAccount(): Promise<void> {
    const loaded = await loadAccounts('Load accounts');
    if (!loaded) {
        return;
    }
    const { accounts } = loaded;

    if (accounts.length === 0) {
        vscode.window.showInformationMessage('No accounts to rename.');
        return;
    }

    interface RenameQuickPickItem extends vscode.QuickPickItem {
        accountId: string;
    }

    const selected = await vscode.window.showQuickPick(
        accounts.map(({ account }) => ({
            label: account.label,
            detail: accountDetail(account),
            accountId: account.id
        } as RenameQuickPickItem)),
        { placeHolder: 'Select account to rename' }
    );

    if (!selected) {
        return;
    }

    // Labels of the other accounts; changing only the case of its own label is allowed
    const taken = new Set(
        accounts.filter(a => a.account.id !== selected.accountId).map(a => a.account.label.toLocaleLowerCase('en-US'))
    );
    const newLabel = await vscode.window.showInputBox({
        prompt: `Enter new label for "${selected.label}"`,
        value: selected.label,
        validateInput: (value) => {
            if (value.trim() === selected.label) { return 'Same as current label'; }
            return validateLabel(value, taken);
        }
    });

    if (!newLabel) {
        return;
    }

    try {
        const { data } = await aasRename(selected.accountId, newLabel.trim());
        log(`Rename: "${data.previousLabel}" -> "${data.account.label}"`);
        vscode.window.showInformationMessage(`Renamed account "${data.previousLabel}" to "${data.account.label}"`);
    } catch (error) {
        showAasError('Rename', error);
    }
    await updateStatusBar();
}

/**
 * Handle Link Current Session command
 * Shows Quick Pick to select which registered account the current session belongs to
 */
async function handleLinkSession(): Promise<void> {
    const loaded = await loadAccounts('Load accounts');
    if (!loaded) {
        return;
    }
    const { accounts } = loaded;

    if (accounts.length === 0) {
        vscode.window.showInformationMessage('No accounts registered. Add an account first.');
        return;
    }

    interface LinkQuickPickItem extends vscode.QuickPickItem {
        accountId: string;
    }

    const selected = await vscode.window.showQuickPick(
        accounts.map(({ account }) => ({
            label: account.label,
            detail: accountDetail(account),
            accountId: account.id
        } as LinkQuickPickItem)),
        { placeHolder: 'Which account does the current session belong to?' }
    );

    if (!selected) {
        return;
    }

    try {
        const { data } = await aasLink(selected.accountId);
        log(`Link: current session linked to "${data.account.label}" (${data.account.id})`);
        vscode.window.showInformationMessage(`Linked current session to account: ${data.account.label}`);
    } catch (error) {
        showAasError('Link session', error);
    }
    await updateStatusBar();
}

/**
 * Handle Update aas CLI command
 * Checks GitHub Release now, ignoring the daily limit and the auto-update setting
 */
async function handleUpdateCli(): Promise<void> {
    if (!locator) {
        return;
    }
    const aasLocator = locator;
    const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Checking GitHub for a newer aas CLI...' },
        () => aasLocator.checkForUpdate(true)
    );
    log(`aas update check (manual): ${JSON.stringify(result)}`);

    const active = aasLocator.active();
    switch (result.kind) {
        case 'updated':
            vscode.window.showInformationMessage(`aas CLI updated: ${result.from} → ${result.to}`);
            break;
        case 'up-to-date':
            vscode.window.showInformationMessage(
                `aas CLI is up to date (${result.version}).` +
                (active.source === 'setting' ? ' Note: ccSwitcher.aasPath is set, so that copy is used instead.' : '')
            );
            break;
        case 'incompatible':
            // The updater already told the user once; repeat for the manual check
            vscode.window.showWarningMessage(`aas ${result.version} needs a newer version of CC Account Switcher.`);
            break;
        case 'failed':
            vscode.window.showErrorMessage(`Could not update the aas CLI: ${result.message}`);
            break;
        case 'skipped':
            vscode.window.showInformationMessage(`aas update skipped: ${result.reason}`);
            break;
    }
    await updateStatusBar();
}
