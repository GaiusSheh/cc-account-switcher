/**
 * aas CLI locator and updater
 *
 * Responsibilities:
 * - Decide which aas.cjs to run: the `ccSwitcher.aasPath` setting, else the newer of
 *   the copy downloaded from GitHub Release and the copy bundled in the extension (bin/aas.cjs)
 * - Check GitHub Release for a newer aas (at most once a day, or on demand), download it,
 *   verify its sha256 against the digest GitHub reports, try it, and only then use it
 * - Never use a downloaded aas whose JSON protocol this extension does not understand
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { runCliFile, parseEnvelope, AasError, Logger } from './aas';

const REPO = 'GaiusSheh/agent-account-switch';
const ASSET_NAME = 'aas.cjs';
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30000;

// globalState keys
const STATE_CURRENT = 'aas.downloaded.current';
const STATE_PREVIOUS = 'aas.downloaded.previous';
const STATE_LAST_CHECK = 'aas.lastUpdateCheck';
const STATE_INCOMPATIBLE_NOTIFIED = 'aas.incompatibleNotified';

interface InstalledCli {
    version: string;
    path: string;
}

export type UpdateResult =
    | { kind: 'skipped'; reason: string }
    | { kind: 'up-to-date'; version: string }
    | { kind: 'updated'; from: string; to: string }
    | { kind: 'incompatible'; version: string }
    | { kind: 'failed'; message: string };

/**
 * Compare two "x.y.z" versions; returns <0, 0 or >0
 * Anything after the numeric triple (e.g. "-beta") is ignored
 */
export function compareVersions(a: string, b: string): number {
    const parse = (v: string) => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(n => parseInt(n, 10) || 0);
    const [pa, pb] = [parse(a), parse(b)];
    for (let i = 0; i < 3; i++) {
        if (pa[i] !== pb[i]) {
            return pa[i] - pb[i];
        }
    }
    return 0;
}

export class AasLocator {
    constructor(private readonly context: vscode.ExtensionContext, private readonly log: Logger) {}

    private config(): vscode.WorkspaceConfiguration {
        return vscode.workspace.getConfiguration('ccSwitcher');
    }

    /** The copy shipped inside the extension; bin/aas.json records its version */
    bundled(): InstalledCli {
        const cliPath = this.context.asAbsolutePath(path.join('bin', ASSET_NAME));
        let version = '0.0.0';
        try {
            const meta = JSON.parse(fs.readFileSync(this.context.asAbsolutePath(path.join('bin', 'aas.json')), 'utf-8'));
            version = String(meta.version);
        } catch (error) {
            this.log(`Bundled aas has no readable bin/aas.json: ${error}`);
        }
        return { version, path: cliPath };
    }

    /** The copy downloaded from GitHub Release, if it is still on disk */
    downloaded(): InstalledCli | undefined {
        const current = this.context.globalState.get<InstalledCli>(STATE_CURRENT);
        if (current && fs.existsSync(current.path)) {
            return current;
        }
        return undefined;
    }

    /** The aas copy in use and where it comes from */
    active(): InstalledCli & { source: 'setting' | 'downloaded' | 'bundled' } {
        const setting = this.config().get<string>('aasPath')?.trim();
        if (setting) {
            return { version: 'custom', path: setting, source: 'setting' };
        }
        const bundled = this.bundled();
        const downloaded = this.downloaded();
        // A newer extension release can bring a newer bundled copy than the last download
        if (downloaded && compareVersions(downloaded.version, bundled.version) >= 0) {
            return { ...downloaded, source: 'downloaded' };
        }
        return { ...bundled, source: 'bundled' };
    }

    /** Path of the aas.cjs to run (asked before every aas call) */
    resolve(): string {
        return this.active().path;
    }

    /**
     * Look for a newer aas on GitHub Release and install it into the extension's global storage
     * @param force true for the manual "Update aas CLI" command: ignores the daily limit and the auto-update setting
     */
    async checkForUpdate(force: boolean): Promise<UpdateResult> {
        if (!force) {
            if (this.config().get<string>('aasPath')?.trim()) {
                return { kind: 'skipped', reason: 'ccSwitcher.aasPath is set' };
            }
            if (!this.config().get<boolean>('autoUpdateCli', true)) {
                return { kind: 'skipped', reason: 'ccSwitcher.autoUpdateCli is off' };
            }
            const lastCheck = this.context.globalState.get<number>(STATE_LAST_CHECK, 0);
            if (Date.now() - lastCheck < CHECK_INTERVAL_MS) {
                return { kind: 'skipped', reason: 'checked within the last 24 hours' };
            }
        }
        // Recorded before the network call so an unreachable GitHub isn't retried on every window
        await this.context.globalState.update(STATE_LAST_CHECK, Date.now());

        try {
            return await this.update();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.log(`aas update check failed: ${message}`);
            return { kind: 'failed', message };
        }
    }

    private async update(): Promise<UpdateResult> {
        const installed = this.active();
        const currentVersion = installed.source === 'setting'
            ? this.newestManagedVersion()
            : installed.version;

        this.log(`aas update check: current ${currentVersion} (${installed.source}), asking GitHub Release of ${REPO}`);
        const release = await this.fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`);
        const tag = String(release?.tag_name ?? '');
        const latestVersion = tag.replace(/^v/, '');
        if (!/^\d+\.\d+\.\d+/.test(latestVersion)) {
            throw new Error(`latest release has an unexpected tag: "${tag}"`);
        }
        if (compareVersions(latestVersion, currentVersion) <= 0) {
            this.log(`aas update check: ${currentVersion} is up to date (latest release ${latestVersion})`);
            return { kind: 'up-to-date', version: currentVersion };
        }
        if (this.context.globalState.get<string>(STATE_INCOMPATIBLE_NOTIFIED) === latestVersion) {
            this.log(`aas update check: ${latestVersion} was already found incompatible; skipped`);
            return { kind: 'incompatible', version: latestVersion };
        }

        const asset = (release.assets ?? []).find((a: any) => a?.name === ASSET_NAME);
        if (!asset?.browser_download_url) {
            throw new Error(`release ${tag} has no ${ASSET_NAME} asset`);
        }
        const digest = String(asset.digest ?? '');
        const match = /^sha256:([0-9a-f]{64})$/i.exec(digest);
        if (!match) {
            throw new Error(`release ${tag} does not report a sha256 digest for ${ASSET_NAME}; not installing`);
        }
        const expectedSha = match[1].toLowerCase();

        const content = await this.fetchBytes(asset.browser_download_url);
        const actualSha = crypto.createHash('sha256').update(content).digest('hex');
        if (actualSha !== expectedSha) {
            throw new Error(`downloaded ${ASSET_NAME} sha256 ${actualSha} does not match the release digest ${expectedSha}`);
        }

        // Write into its own version directory, via a temp file and rename
        const versionDir = path.join(this.cliRoot(), latestVersion);
        fs.mkdirSync(versionDir, { recursive: true });
        const target = path.join(versionDir, ASSET_NAME);
        const temp = `${target}.download`;
        fs.writeFileSync(temp, content);
        fs.renameSync(temp, target);

        // Try it before using it: right version, and a protocol this extension understands
        try {
            const { stdout } = await runCliFile(target, ['--version']);
            if (stdout.trim() !== latestVersion) {
                throw new Error(`downloaded aas reports version "${stdout.trim()}", expected ${latestVersion}`);
            }
            const probe = await runCliFile(target, ['agents', '--json']);
            parseEnvelope(probe.stdout);
        } catch (error) {
            fs.rmSync(versionDir, { recursive: true, force: true });
            if (error instanceof AasError && error.code === 'CLI_PROTOCOL') {
                this.log(`aas ${latestVersion} is not compatible with this extension: ${error.message}`);
                await this.context.globalState.update(STATE_INCOMPATIBLE_NOTIFIED, latestVersion);
                vscode.window.showWarningMessage(
                    `aas ${latestVersion} is available but needs a newer version of CC Account Switcher. ` +
                    `Still using aas ${currentVersion}.`
                );
                return { kind: 'incompatible', version: latestVersion };
            }
            throw error;
        }

        // Switch over; keep the previous download for rollback, delete older ones
        const previous = this.downloaded();
        await this.context.globalState.update(STATE_PREVIOUS, previous);
        await this.context.globalState.update(STATE_CURRENT, { version: latestVersion, path: target });
        this.cleanup([latestVersion, previous?.version]);

        this.log(`aas updated: ${currentVersion} -> ${latestVersion} (${target}, sha256 ${actualSha})`);
        return { kind: 'updated', from: currentVersion, to: latestVersion };
    }

    /** Version of the newest copy this extension manages (ignoring the aasPath setting) */
    private newestManagedVersion(): string {
        const bundled = this.bundled().version;
        const downloaded = this.downloaded()?.version;
        return downloaded && compareVersions(downloaded, bundled) > 0 ? downloaded : bundled;
    }

    private cliRoot(): string {
        return path.join(this.context.globalStorageUri.fsPath, 'aas');
    }

    /** Delete downloaded versions other than the ones to keep */
    private cleanup(keep: (string | undefined)[]): void {
        const root = this.cliRoot();
        if (!fs.existsSync(root)) {
            return;
        }
        for (const entry of fs.readdirSync(root)) {
            if (!keep.includes(entry)) {
                try {
                    fs.rmSync(path.join(root, entry), { recursive: true, force: true });
                } catch (error) {
                    this.log(`Could not delete old aas ${entry}: ${error}`);
                }
            }
        }
    }

    private async fetchJson(url: string): Promise<any> {
        const response = await fetch(url, {
            headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cc-account-switcher' },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        });
        if (!response.ok) {
            throw new Error(`GET ${url} returned HTTP ${response.status}`);
        }
        return response.json();
    }

    private async fetchBytes(url: string): Promise<Buffer> {
        const response = await fetch(url, {
            headers: { 'User-Agent': 'cc-account-switcher' },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        });
        if (!response.ok) {
            throw new Error(`GET ${url} returned HTTP ${response.status}`);
        }
        return Buffer.from(await response.arrayBuffer());
    }
}
