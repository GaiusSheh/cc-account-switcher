/**
 * aas (agent-account-switch) CLI client
 *
 * Responsibilities:
 * - Run the aas CLI with VS Code's own Node (ELECTRON_RUN_AS_NODE) and parse its JSON envelope
 * - Refuse envelopes of an unknown protocol version instead of guessing
 * - Typed wrappers for the commands the extension uses (always `--agent claude --json`)
 *
 * All account logic (store, switching, backups, identity) lives in aas; this module only talks to it.
 * Which aas.cjs to run is decided by aasUpdater.ts.
 */

import { execFile } from 'child_process';

/** The only aas JSON protocol this extension understands */
export const SUPPORTED_PROTOCOL = 1;

/** aas is built for Node 22+ (its package.json engines) */
const MIN_NODE_MAJOR = 22;

export interface AasAccount {
    id: string;
    label: string;
    email: string | null;
    accountKey: string | null;
    workspace: { id: string; name?: string } | null;
    addedAt: string;
    updatedAt: string;
}

export interface AasWarning {
    code: string;
    message: string;
    details?: Record<string, unknown>;
}

export interface AasEnvelope {
    protocol: number;
    ok: boolean;
    command: string | null;
    agent: string | null;
    configDir: string | null;
    data?: any;
    error?: { code: string; message: string; details?: Record<string, unknown> };
    /** Mutating commands on failure: "unchanged" or "completed" */
    state?: string;
    warnings: AasWarning[];
    steps?: unknown[];
}

export type LoginStatus = 'not_logged_in' | 'unknown' | 'known';

export interface StatusData {
    status: LoginStatus;
    account: AasAccount | null;
    identity: { email: string | null; source: string; readAt: string } | null;
}

export interface ListData {
    target: { configDir: string; activeAccountId: string | null };
    accounts: (AasAccount & { active: boolean })[];
}

export interface LoginCommand {
    command: string;
    args: string[];
    env: Record<string, string>;
}

export interface LoginBeginData {
    backedUp: AasAccount | null;
    previousStatus: LoginStatus;
    loginCommand: LoginCommand;
}

export type LoginOutcome = 'login_incomplete' | 'needs_label' | 'refreshed_existing' | 'saved';

export interface LoginFinishData {
    outcome: LoginOutcome;
    email: string | null;
    account: AasAccount | null;
}

export interface SwitchData {
    account: AasAccount;
    alreadyActive: boolean;
    previous: AasAccount | null;
}

/**
 * aas reported a failure (ok: false), or could not be run / understood at all
 * `code` is an aas error code, or one of the extension's own: CLI_NOT_RUNNABLE, CLI_BAD_OUTPUT, CLI_PROTOCOL
 */
export class AasError extends Error {
    constructor(
        public readonly code: string,
        message: string,
        public readonly envelope?: AasEnvelope
    ) {
        super(message);
    }
}

/** Where log lines go (the "CC Account Switcher" output channel) */
export type Logger = (message: string) => void;

let cliPathProvider: () => string = () => {
    throw new AasError('CLI_NOT_RUNNABLE', 'aas CLI location not initialised');
};
let logger: Logger = () => { /* no-op until configured */ };

/**
 * Configure the client
 * @param getCliPath returns the aas.cjs to run; asked on every call so an update takes effect immediately
 */
export function configureAas(getCliPath: () => string, log: Logger): void {
    cliPathProvider = getCliPath;
    logger = log;
}

/**
 * Run an aas.cjs file with VS Code's Node and return its raw stdout
 * Non-zero exit codes are normal (aas reports failures in the JSON), so they don't reject
 */
export function runCliFile(cliPath: string, args: string[], timeoutMs = 60000): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
    // aas needs Node 22+; an older VS Code bundles an older Node and aas would fail obscurely
    const nodeMajor = parseInt(process.versions.node.split('.')[0], 10);
    if (nodeMajor < MIN_NODE_MAJOR) {
        return Promise.reject(new AasError(
            'CLI_NOT_RUNNABLE',
            `This VS Code runs Node ${process.versions.node}; the aas CLI needs Node ${MIN_NODE_MAJOR} or later. Update VS Code.`
        ));
    }
    return new Promise((resolve, reject) => {
        execFile(
            process.execPath,
            [cliPath, ...args],
            {
                env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
                timeout: timeoutMs,
                windowsHide: true,
                maxBuffer: 10 * 1024 * 1024
            },
            (error, stdout, stderr) => {
                const exitCode = error ? (typeof (error as any).code === 'number' ? (error as any).code : null) : 0;
                // Spawn failures (missing file, timeout kill) leave no stdout to parse
                if (error && !stdout) {
                    reject(new AasError('CLI_NOT_RUNNABLE', `Could not run aas (${cliPath}): ${error.message}${stderr ? ' | ' + stderr.trim() : ''}`));
                    return;
                }
                resolve({ stdout, stderr, exitCode });
            }
        );
    });
}

/**
 * Parse an aas JSON envelope and check its protocol version
 */
export function parseEnvelope(stdout: string): AasEnvelope {
    let envelope: AasEnvelope;
    try {
        envelope = JSON.parse(stdout);
    } catch (error) {
        throw new AasError('CLI_BAD_OUTPUT', `aas printed something that is not JSON: ${stdout.slice(0, 200)}`);
    }
    if (typeof envelope !== 'object' || envelope === null || typeof envelope.protocol !== 'number') {
        throw new AasError('CLI_BAD_OUTPUT', `aas output has no protocol version: ${stdout.slice(0, 200)}`);
    }
    if (envelope.protocol !== SUPPORTED_PROTOCOL) {
        throw new AasError(
            'CLI_PROTOCOL',
            `aas speaks protocol ${envelope.protocol}, this extension understands protocol ${SUPPORTED_PROTOCOL}. Update the extension.`,
            envelope
        );
    }
    return envelope;
}

interface RunOptions {
    /** Ask aas for its step records and write them to the log (for commands that change files) */
    verbose?: boolean;
}

/**
 * Run one aas command for Claude Code and return its data
 * @throws AasError when aas reports a failure or cannot be run
 */
async function run<T>(args: string[], options: RunOptions = {}): Promise<{ data: T; warnings: AasWarning[] }> {
    const cliPath = cliPathProvider();
    const fullArgs = [...args, '--agent', 'claude', '--json', ...(options.verbose ? ['--verbose'] : [])];
    const { stdout } = await runCliFile(cliPath, fullArgs);
    const envelope = parseEnvelope(stdout);

    if (options.verbose) {
        for (const step of envelope.steps ?? []) {
            logger(`  aas step: ${JSON.stringify(step)}`);
        }
    }
    for (const warning of envelope.warnings ?? []) {
        logger(`  aas warning ${warning.code}: ${warning.message}`);
    }

    if (!envelope.ok) {
        const err = envelope.error ?? { code: 'INTERNAL', message: 'aas failed without an error object' };
        logger(`aas ${args[0]} failed: ${err.code}: ${err.message}${envelope.state ? ` (state: ${envelope.state})` : ''}`);
        throw new AasError(err.code, err.message, envelope);
    }
    return { data: envelope.data as T, warnings: envelope.warnings ?? [] };
}

/** Who is logged in; offline unless `online` (which asks `claude auth status`, slower) */
export async function aasStatus(online = false): Promise<StatusData> {
    return (await run<StatusData>(['status', ...(online ? ['--online'] : [])])).data;
}

export async function aasList(): Promise<ListData> {
    return (await run<ListData>(['list'])).data;
}

export async function aasSwitch(accountId: string) {
    return run<SwitchData>(['switch', accountId], { verbose: true });
}

export async function aasSave(label: string) {
    return run<{ account: AasAccount }>(['save', '--label', label], { verbose: true });
}

export async function aasRemove(accountId: string) {
    return run<{ removed: AasAccount }>(['remove', accountId, '--yes'], { verbose: true });
}

export async function aasRename(accountId: string, newLabel: string) {
    return run<{ account: AasAccount; previousLabel: string }>(['rename', accountId, newLabel], { verbose: true });
}

export async function aasLink(accountId: string) {
    return run<{ account: AasAccount }>(['link', accountId], { verbose: true });
}

export async function aasLoginBegin() {
    return run<LoginBeginData>(['login', 'begin'], { verbose: true });
}

export async function aasLoginFinish(label?: string) {
    return run<LoginFinishData>(['login', 'finish', ...(label !== undefined ? ['--label', label] : [])], { verbose: true });
}

export async function aasImportCcSwitcher() {
    return run<{ imported: AasAccount[]; skipped: { label: string; reason: string }[]; activeAccountId: string | null }>(
        ['import', 'cc-switcher'],
        { verbose: true }
    );
}

/**
 * Text for the user, built from the aas error code (aas messages are for the log only)
 */
export function describeAasError(error: unknown): string {
    if (!(error instanceof AasError)) {
        return `Unexpected error: ${error}`;
    }
    switch (error.code) {
        case 'CLI_NOT_RUNNABLE':
            return error.message.startsWith('This VS Code runs Node')
                ? error.message
                : 'Could not run the aas CLI. See the "CC Account Switcher" output panel for details.';
        case 'CLI_BAD_OUTPUT':
            return 'The aas CLI returned output this extension does not understand. See the output panel.';
        case 'CLI_PROTOCOL':
            return error.message;
        case 'ACCOUNT_NOT_FOUND':
            return 'That account no longer exists. Reopen the account list and try again.';
        case 'ACCOUNT_AMBIGUOUS':
            return 'More than one saved account matches. Reopen the account list and pick again.';
        case 'AGENT_IN_USE':
            return 'Claude Code is running; the switch was not made.';
        case 'FILE_BUSY':
            return 'A credential or account file is busy (another switch may be running). Try again in a moment.';
        case 'CREDENTIALS_INVALID':
            return 'The saved credentials of that account are unreadable. Log in to it again and use "Link current session to account".';
        case 'STORE_CORRUPT':
            return 'The account store (~/.agent-account-switch) cannot be read, or was written by a newer aas. See the output panel.';
        case 'NOT_LOGGED_IN':
            return 'Not logged into Claude Code. Please log in first.';
        case 'NO_ACTIVE_ACCOUNT':
            return 'No saved account is active right now.';
        case 'NO_PENDING_LOGIN':
            return 'No login is in progress. Start "Add new account" again.';
        case 'ACCOUNT_EXISTS':
            return 'This login is already saved as an account. Use "Link current session to account" to refresh it.';
        case 'ACCOUNT_ACTIVE':
            return 'This account is active (here or in another Claude config directory) and cannot be removed. Switch to another account first.';
        case 'LABEL_TAKEN':
            return 'That label is already used by another account.';
        case 'IDENTITY_MISMATCH':
            return 'The current login belongs to a different saved account, so it was not linked.';
        case 'UNSUPPORTED_CREDENTIAL_STORE':
            return 'Claude Code keeps its credentials in a store aas cannot manage on this system (e.g. the macOS keychain).';
        case 'UNSUPPORTED_AGENT':
        case 'UNSUPPORTED_LOGIN_TYPE':
        case 'USAGE':
        case 'CONFIRMATION_REQUIRED':
        case 'INTERNAL':
        default:
            return `aas failed (${error.code}). See the "CC Account Switcher" output panel for details.`;
    }
}
