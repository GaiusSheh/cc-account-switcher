# Claude Code Account Switcher

A VSCode extension to switch between multiple Claude Code accounts without browser re-authentication.

Since 0.3.0 the account work (saving, switching, backups, identifying the logged-in account) is done by
[aas](https://github.com/GaiusSheh/agent-account-switch) (agent-account-switch), a small CLI that ships with the
extension. The extension is the VSCode front end: status bar, account picker, login terminal and window reloads.

## Features

- Display current Claude Code account in status bar
- Distinguishes "No Account" (not logged in) from "Unknown" (logged in but not saved)
- One-click switching between saved accounts, with auto-reload after switch
- Add a new account from inside VSCode: runs `claude auth login` for you and detects the account's email
- Prevents saving the same account twice
- Rename, remove accounts
- Link current session to an existing account (useful after OAuth token rotation)
- Asks before switching away from a login that isn't saved, so it isn't lost
- Only credentials are swapped; your Claude Code settings are never modified
- The bundled aas CLI updates itself from GitHub Release (checksum verified)

## Usage

Click the account item in the status bar to open the account picker.

1. **Switch Account**: Select any saved account. The window reloads to apply it
2. **Add New Account**: Select `Add new account...`. A `Claude Login` terminal runs `claude auth login`; finish the sign-in in your browser with the new account (if the browser is already signed in to claude.ai with another account, sign out there or use a private window first). The extension then detects the account's email and asks for a label
3. **Add Current Account**: Select `Add current account` to save the account you are already logged into
4. **Rename Account**: Select `Rename account...`
5. **Remove Account**: Click the trash icon next to an account in the picker (the active account can't be removed)
6. **Link Current Session**: If the status bar shows `Unknown`, select `Link current session to account...` to bind your current credentials to an existing account

Switch accounts through this extension (or the `aas` CLI): both keep each account's latest rotated token, so switching back doesn't fail with 401.

Troubleshooting: the `CC Account Switcher` panel in the Output view logs each aas call and step.

## Where accounts are stored

Saved accounts live in the aas account store, `~/.agent-account-switch/` (override with the `AAS_HOME` environment variable).
On first start, 0.3.0 imports the accounts saved by earlier versions (`~/.claude/.cc-switcher/`); the old directory is left
untouched and can be deleted once you have checked that your accounts are all there.

## The aas CLI

- A copy of aas is bundled with the extension. Once a day the extension checks GitHub Release for a newer one, downloads it,
  verifies its sha256 against the digest GitHub reports, tries it, and only then uses it. A version this extension doesn't
  understand is never used.
- `CC Switcher: Update aas CLI` checks right away.
- Settings:
  - `ccSwitcher.autoUpdateCli` (default `true`): turn the daily check off
  - `ccSwitcher.aasPath`: use a specific `aas.cjs` instead (for debugging); it runs with VSCode's own Node
- If you also use aas in a terminal, keep that copy up to date as well: all copies share one account store, and an older aas
  refuses a store written by a newer one.

## Requirements

- VSCode 1.101.0 or higher (aas needs the Node 22 that ships with it)
- Claude Code installed, with credentials in `~/.claude/.credentials.json` (Windows / Linux; the macOS keychain is not supported)
- `claude` CLI on `PATH` (used for `Add new account...`)

## Development

```bash
cd extension

# Install dependencies
npm install

# Bundle the latest aas release into bin/ (checksum verified)
npm run fetch-aas

# Compile
npm run compile

# Watch mode
npm run watch

# Package
npx @vscode/vsce package --allow-missing-repository
```

## License

MIT
