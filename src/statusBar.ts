/**
 * Status Bar Manager
 *
 * Responsibilities:
 * - Create and manage status bar item
 * - Display current account email
 * - Handle click events (show Quick Pick)
 * - Update status bar on account changes
 */

import * as vscode from 'vscode';
import { aasStatus, describeAasError } from './aas';

let statusBarItem: vscode.StatusBarItem | undefined;
let pollingInterval: ReturnType<typeof setInterval> | undefined;

const POLL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Create and initialize status bar item
 * @param context Extension context to register disposable
 */
export function createStatusBarItem(context: vscode.ExtensionContext): vscode.StatusBarItem {
    // Create status bar item (left side, priority 100)
    statusBarItem = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Left,
        100
    );

    // Set click command
    statusBarItem.command = 'cc-switcher.switchAccount';

    // Set tooltip
    statusBarItem.tooltip = 'Click to switch Claude Code account';

    // Register for disposal
    context.subscriptions.push(statusBarItem);

    // Initial update (async, but we don't need to wait)
    updateStatusBar().catch(console.error);

    // Poll every 5 minutes to detect silent OAuth token rotation
    pollingInterval = setInterval(() => {
        updateStatusBar().catch(console.error);
    }, POLL_INTERVAL_MS);

    // Show status bar
    statusBarItem.show();

    return statusBarItem;
}

/**
 * Update status bar text with current account label
 */
export async function updateStatusBar(): Promise<void> {
    if (!statusBarItem) {
        return;
    }

    // Account matching (by the account id inside the credentials) is done by aas
    try {
        const status = await aasStatus();
        if (!statusBarItem) {
            return; // Disposed while aas was running
        }
        statusBarItem.tooltip = 'Click to switch Claude Code account';
        if (status.status === 'known' && status.account) {
            statusBarItem.text = `$(account) ${status.account.label}`;
        } else if (status.status === 'unknown') {
            statusBarItem.text = `$(account) Unknown`;
        } else {
            statusBarItem.text = `$(account) No Account`;
        }
    } catch (error) {
        if (!statusBarItem) {
            return;
        }
        statusBarItem.text = `$(account) Error`;
        statusBarItem.tooltip = describeAasError(error);
    }
}

/**
 * Get the status bar item instance
 */
export function getStatusBarItem(): vscode.StatusBarItem | undefined {
    return statusBarItem;
}

/**
 * Dispose status bar item
 */
export function disposeStatusBar(): void {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = undefined;
    }
    if (statusBarItem) {
        statusBarItem.dispose();
        statusBarItem = undefined;
    }
}
