#!/usr/bin/env node
/**
 * Fetch the aas CLI (agent-account-switch) bundled with the extension.
 *
 * Downloads aas.cjs from a GitHub Release, checks its sha256 against the digest GitHub reports,
 * runs it once (`--version`), then writes bin/aas.cjs and bin/aas.json ({ version, sha256, source }).
 *
 * Usage: node scripts/fetch-aas.mjs [tag]     (default: the latest release)
 * Run it before packaging whenever a newer aas should ship with the extension.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'GaiusSheh/agent-account-switch';
const ASSET_NAME = 'aas.cjs';
const binDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin');

const tag = process.argv[2];
const api = tag
    ? `https://api.github.com/repos/${REPO}/releases/tags/${tag}`
    : `https://api.github.com/repos/${REPO}/releases/latest`;

async function get(url, accept) {
    const response = await fetch(url, { headers: { 'User-Agent': 'cc-account-switcher-build', Accept: accept } });
    if (!response.ok) {
        throw new Error(`GET ${url} returned HTTP ${response.status}`);
    }
    return response;
}

const release = await (await get(api, 'application/vnd.github+json')).json();
const version = String(release.tag_name ?? '').replace(/^v/, '');
const asset = (release.assets ?? []).find(a => a.name === ASSET_NAME);
if (!asset) {
    throw new Error(`Release ${release.tag_name} has no ${ASSET_NAME}`);
}
const match = /^sha256:([0-9a-f]{64})$/i.exec(String(asset.digest ?? ''));
if (!match) {
    throw new Error(`Release ${release.tag_name} reports no sha256 digest for ${ASSET_NAME}`);
}

const content = Buffer.from(await (await get(asset.browser_download_url, 'application/octet-stream')).arrayBuffer());
const sha256 = createHash('sha256').update(content).digest('hex');
if (sha256 !== match[1].toLowerCase()) {
    throw new Error(`sha256 mismatch: downloaded ${sha256}, release says ${match[1]}`);
}

mkdirSync(binDir, { recursive: true });
const target = join(binDir, ASSET_NAME);
const temp = `${target}.download`;
writeFileSync(temp, content);

const reported = execFileSync(process.execPath, [temp, '--version'], { encoding: 'utf-8' }).trim();
if (reported !== version) {
    rmSync(temp, { force: true });
    throw new Error(`Downloaded aas reports version "${reported}", expected ${version}`);
}

renameSync(temp, target);
writeFileSync(
    join(binDir, 'aas.json'),
    JSON.stringify({ version, sha256, source: asset.browser_download_url }, null, 2) + '\n',
    'utf-8'
);
console.log(`Bundled aas ${version} (sha256 ${sha256}) -> ${target}`);
