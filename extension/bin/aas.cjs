#!/usr/bin/env node
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/cli/bin.ts
var import_node_child_process3 = require("node:child_process");
var readline = __toESM(require("node:readline/promises"));

// src/cli/main.ts
var os2 = __toESM(require("node:os"));

// src/agents/claude.ts
var import_node_child_process2 = require("node:child_process");
var fs4 = __toESM(require("node:fs"));
var path4 = __toESM(require("node:path"));

// src/core/errors.ts
var ERROR_EXIT_CODES = {
  INTERNAL: 1,
  USAGE: 2,
  CONFIRMATION_REQUIRED: 2,
  ACCOUNT_NOT_FOUND: 3,
  ACCOUNT_AMBIGUOUS: 3,
  AGENT_IN_USE: 4,
  FILE_BUSY: 4,
  CREDENTIALS_INVALID: 5,
  STORE_CORRUPT: 5,
  NOT_LOGGED_IN: 6,
  NO_ACTIVE_ACCOUNT: 6,
  NO_PENDING_LOGIN: 6,
  ACCOUNT_EXISTS: 7,
  ACCOUNT_ACTIVE: 7,
  LABEL_TAKEN: 7,
  IDENTITY_MISMATCH: 7,
  UNSUPPORTED_AGENT: 8,
  UNSUPPORTED_CREDENTIAL_STORE: 8,
  UNSUPPORTED_LOGIN_TYPE: 8
};
var AasError = class extends Error {
  code;
  details;
  /** Set when the failure happened after the main action already completed. Defaults to 'unchanged'. */
  state;
  constructor(code, message, details, state) {
    super(message);
    this.name = "AasError";
    this.code = code;
    this.details = details;
    this.state = state;
  }
};
function exitCodeOf(code) {
  return ERROR_EXIT_CODES[code];
}
function isAasError(err) {
  return err instanceof AasError;
}
function failedAfterCompletion(err, what, details) {
  const base = isAasError(err) ? err : void 0;
  const cause = err instanceof Error ? err.message : String(err);
  return new AasError(base?.code ?? "INTERNAL", `${what}: ${cause}`, { ...base?.details ?? {}, ...details ?? {} }, "completed");
}

// src/core/fs-atomic.ts
var fs = __toESM(require("node:fs"));
var path = __toESM(require("node:path"));
var import_node_crypto = require("node:crypto");
var RETRYABLE = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RENAME_RETRY_DELAYS_MS = [50, 100, 200, 300, 400];
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function errnoCode(err) {
  return typeof err === "object" && err !== null && "code" in err ? String(err.code) : void 0;
}
function tempPathFor(file) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  return path.join(dir, `.${base}.aas-tmp-${process.pid}-${(0, import_node_crypto.randomBytes)(4).toString("hex")}`);
}
function renameWithRetry(from, to, opts = {}) {
  const rename = opts.renameImpl ?? fs.renameSync;
  const sleep = opts.sleepImpl ?? sleepSync;
  let lastCode;
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      lastCode = errnoCode(err);
      if (!lastCode || !RETRYABLE.has(lastCode)) throw err;
      const delay = RENAME_RETRY_DELAYS_MS[attempt];
      if (delay === void 0) break;
      sleep(delay);
    }
  }
  throw new AasError("FILE_BUSY", `File is busy and could not be replaced: ${to}`, { path: to, cause: lastCode ?? null });
}
function writeFileAtomic(file, data, opts = {}) {
  const tmp = tempPathFor(file);
  const fd = fs.openSync(tmp, "wx", opts.mode ?? 384);
  try {
    try {
      fs.writeSync(fd, typeof data === "string" ? Buffer.from(data, "utf8") : data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    renameWithRetry(tmp, file, opts);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
    }
    throw err;
  }
}
function readJsonFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (errnoCode(err) === "ENOENT") return void 0;
    throw err;
  }
  try {
    return { ok: true, value: JSON.parse(text.charCodeAt(0) === 65279 ? text.slice(1) : text) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// src/core/hash.ts
var import_node_crypto2 = require("node:crypto");
function sha256Hex(text) {
  return (0, import_node_crypto2.createHash)("sha256").update(text, "utf8").digest("hex");
}
function fingerprint(secret) {
  return sha256Hex(secret).slice(0, 12);
}
function accountKeyOf(seed) {
  const text = typeof seed === "string" ? seed.trim() : "";
  if (!text) return null;
  return `sha256:${sha256Hex(text).slice(0, 16)}`;
}

// src/core/processes.ts
var import_node_child_process = require("node:child_process");
var fs2 = __toESM(require("node:fs"));
var PROCESS_LOOKUP_TIMEOUT_MS = 3e3;
var runCommand = (file, args, timeoutMs) => new Promise((resolve5, reject) => {
  (0, import_node_child_process.execFile)(file, args, { timeout: timeoutMs, windowsHide: true, encoding: "utf8" }, (err, stdout) => {
    if (err) reject(err);
    else resolve5(stdout);
  });
});
function countTasklistRows(csv, imageName) {
  const want = imageName.toLowerCase();
  return csv.split(/\r?\n/).map((line) => /^"([^"]*)"/.exec(line.trim())?.[1]?.toLowerCase()).filter((name) => name === want).length;
}
async function countWindows(names, opts) {
  let total = 0;
  for (const name of names) {
    const image = `${name}.exe`;
    const out = await opts.runner("tasklist", ["/fo", "csv", "/nh", "/fi", `IMAGENAME eq ${image}`], opts.timeoutMs);
    total += countTasklistRows(out, image);
  }
  return total;
}
function countLinux(names, procDir) {
  const wanted = new Set(names);
  let total = 0;
  for (const entry of fs2.readdirSync(procDir)) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const comm = fs2.readFileSync(`${procDir}/${entry}/comm`, "utf8").trim();
      if (wanted.has(comm)) total++;
    } catch {
    }
  }
  return total;
}
async function detectProcesses(names, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const timeoutMs = opts.timeoutMs ?? PROCESS_LOOKUP_TIMEOUT_MS;
  try {
    if (platform === "win32") {
      const count = await countWindows(names, { timeoutMs, runner: opts.runner ?? runCommand });
      return { detected: count > 0, processes: count, confidence: "low", method: "tasklist" };
    }
    if (platform === "linux") {
      const count = countLinux(names, opts.procDir ?? "/proc");
      return { detected: count > 0, processes: count, confidence: "low", method: "/proc" };
    }
    return null;
  } catch {
    return null;
  }
}

// src/store/state.ts
var path2 = __toESM(require("node:path"));
var STATE_SCHEMA = 1;
function emptyState() {
  return { schema: STATE_SCHEMA, targets: {} };
}
function normalizeConfigDir(dir, platform = process.platform) {
  if (platform === "win32") {
    let p2 = path2.win32.resolve(dir);
    if (p2.length > 3 && p2.endsWith("\\")) p2 = p2.slice(0, -1);
    return p2.toLowerCase();
  }
  let p = path2.posix.resolve(dir);
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p;
}
function targetKey(agent, configDir, platform = process.platform) {
  return `${agent}|${normalizeConfigDir(configDir, platform)}`;
}
function isTargetState(v) {
  if (typeof v !== "object" || v === null) return false;
  const t = v;
  return typeof t.agent === "string" && typeof t.configDir === "string" && (t.activeAccountId === null || typeof t.activeAccountId === "string") && typeof t.updatedAt === "string";
}
function parseState(value, file) {
  if (typeof value !== "object" || value === null) {
    throw new AasError("STORE_CORRUPT", `Store state is not a JSON object: ${file}`, { path: file });
  }
  const v = value;
  if (typeof v.schema !== "number" || !Number.isInteger(v.schema)) {
    throw new AasError("STORE_CORRUPT", `Store state has no schema version: ${file}`, { path: file });
  }
  if (v.schema > STATE_SCHEMA) {
    throw new AasError("STORE_CORRUPT", `Store state was written by a newer aas (schema ${v.schema}, this aas knows ${STATE_SCHEMA}): ${file}`, {
      path: file,
      schema: v.schema,
      supportedSchema: STATE_SCHEMA
    });
  }
  const targets = v.targets;
  if (typeof targets !== "object" || targets === null || Array.isArray(targets) || !Object.values(targets).every(isTargetState)) {
    throw new AasError("STORE_CORRUPT", `Store state has malformed target entries: ${file}`, { path: file });
  }
  return { schema: v.schema, targets };
}
function targetsWithActive(state, accountId) {
  return Object.values(state.targets).filter((t) => t.activeAccountId === accountId);
}

// src/agents/claude-cc-switcher.ts
var fs3 = __toESM(require("node:fs"));
var path3 = __toESM(require("node:path"));

// src/agents/claude-credentials.ts
var CLAUDE_CREDENTIALS_FILE = ".credentials.json";
function nonEmptyString(v) {
  return typeof v === "string" && v.trim() !== "" ? v : void 0;
}
function parseClaudeCredentials(data, file) {
  let parsed;
  try {
    const text = data.toString("utf8");
    parsed = JSON.parse(text.charCodeAt(0) === 65279 ? text.slice(1) : text);
  } catch {
    throw new AasError("CREDENTIALS_INVALID", `Claude credentials are not valid JSON: ${file}`, { path: file });
  }
  const oauth = parsed?.claudeAiOauth;
  const refreshToken = nonEmptyString(oauth?.refreshToken);
  if (!oauth || !refreshToken) {
    throw new AasError("CREDENTIALS_INVALID", `Claude credentials have no claudeAiOauth.refreshToken: ${file}`, { path: file });
  }
  return {
    refreshToken,
    accountUuid: nonEmptyString(oauth.accountUuid),
    organizationUuid: nonEmptyString(oauth.organizationUuid),
    subscriptionType: nonEmptyString(oauth.subscriptionType)
  };
}

// src/agents/claude-cc-switcher.ts
var CC_SWITCHER_DIRNAME = ".cc-switcher";
function str(v) {
  return typeof v === "string" && v.trim() !== "" ? v : void 0;
}
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function stripBom(text) {
  return text.charCodeAt(0) === 65279 ? text.slice(1) : text;
}
function legacyFile(dir, id, label) {
  const name = `${id}-${label}.json`;
  if (name !== path3.basename(name) || /[\\/]/.test(name)) return null;
  return path3.join(dir, name);
}
function readBytes(file) {
  if (!file) return null;
  try {
    return fs3.readFileSync(file);
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "EISDIR") return null;
    throw err;
  }
}
function readRegistry(source) {
  const file = path3.join(source, "accounts.json");
  let text;
  try {
    text = fs3.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") {
      throw new AasError("USAGE", `No cc-account-switcher store found: ${file} does not exist`, {
        reason: "source_not_found",
        source
      });
    }
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(stripBom(text));
  } catch {
    throw new AasError("STORE_CORRUPT", `cc-account-switcher registry is not valid JSON: ${file}`, { path: file, source });
  }
  if (!isObject(parsed) || !Array.isArray(parsed.accounts)) {
    throw new AasError("STORE_CORRUPT", `cc-account-switcher registry has no accounts array: ${file}`, { path: file, source });
  }
  return { accounts: parsed.accounts, activeAccountId: parsed.activeAccountId };
}
function readOauthAccount(file) {
  const data = readBytes(file);
  if (!data) return null;
  try {
    const parsed = JSON.parse(stripBom(data.toString("utf8")));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function readCcSwitcherStore(source) {
  const reg = readRegistry(source);
  const result = { source, accounts: [], skipped: [] };
  for (const raw of reg.accounts) {
    if (!isObject(raw) || typeof raw.id !== "number" || typeof raw.label !== "string") {
      result.skipped.push({ legacyId: isObject(raw) && raw.id !== void 0 ? String(raw.id) : "?", label: null, reason: "invalid_entry" });
      continue;
    }
    const legacyId = String(raw.id);
    const label = raw.label;
    const data = readBytes(legacyFile(path3.join(source, "credentials"), legacyId, label));
    if (!data) {
      result.skipped.push({ legacyId, label, reason: "missing_credentials" });
      continue;
    }
    let oauth;
    try {
      oauth = parseClaudeCredentials(data, `credentials/${legacyId}`);
    } catch {
      result.skipped.push({ legacyId, label, reason: "invalid_credentials" });
      continue;
    }
    const cfg = readOauthAccount(legacyFile(path3.join(source, "configs"), legacyId, label));
    const userId = str(raw.uuid) ?? str(cfg?.accountUuid) ?? oauth.accountUuid ?? null;
    const orgId = oauth.organizationUuid ?? str(cfg?.organizationUuid);
    const orgName = str(cfg?.organizationName);
    const account = {
      legacyId,
      label,
      email: str(raw.email) ?? str(cfg?.emailAddress) ?? null,
      userId,
      accountKeySeed: userId,
      workspace: orgId ? { id: orgId, ...orgName ? { name: orgName } : {} } : null,
      files: [{ name: CLAUDE_CREDENTIALS_FILE, data }],
      active: reg.activeAccountId === raw.id
    };
    result.accounts.push(account);
  }
  return result;
}
var ccSwitcherImporter = {
  description: "cc-account-switcher VS Code extension (.cc-switcher in the Claude config directory)",
  defaultSource: (configDir) => path3.join(configDir, CC_SWITCHER_DIRNAME),
  read: readCcSwitcherStore
};

// src/agents/claude.ts
var CLAUDE_CONFIG_ENV = "CLAUDE_CONFIG_DIR";
var AUTH_STATUS_TIMEOUT_MS = 2e4;
function isDefaultConfigDir(configDir, home, platform) {
  return normalizeConfigDir(configDir, platform) === normalizeConfigDir(path4.join(home, ".claude"), platform);
}
function claudeGlobalConfigPath(configDir, home, platform = process.platform) {
  return isDefaultConfigDir(configDir, home, platform) ? path4.join(home, ".claude.json") : path4.join(configDir, ".claude.json");
}
function claudeEnvFor(configDir, home, baseEnv, platform = process.platform) {
  const env = { ...baseEnv };
  if (isDefaultConfigDir(configDir, home, platform)) delete env[CLAUDE_CONFIG_ENV];
  else env[CLAUDE_CONFIG_ENV] = configDir;
  return env;
}
var runClaudeAuthStatus = (env) => new Promise((resolve5) => {
  let out = "";
  let settled = false;
  const done = (v) => {
    if (!settled) {
      settled = true;
      resolve5(v);
    }
  };
  try {
    const child = (0, import_node_child_process2.spawn)("claude", ["auth", "status", "--json"], {
      env,
      shell: process.platform === "win32",
      windowsHide: true,
      timeout: AUTH_STATUS_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"]
    });
    child.stdout?.on("data", (chunk) => {
      out += chunk.toString("utf8");
    });
    child.on("error", () => done(null));
    child.on("close", (code) => {
      if (code !== 0) return done(null);
      try {
        const parsed = JSON.parse(out);
        done(typeof parsed === "object" && parsed !== null ? parsed : null);
      } catch {
        done(null);
      }
    });
  } catch {
    done(null);
  }
});
function createClaudeAdapter(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const runAuthStatus = opts.runAuthStatus ?? runClaudeAuthStatus;
  const now = opts.now ?? (() => /* @__PURE__ */ new Date());
  return {
    id: "claude",
    displayName: "Claude Code",
    capabilities: {
      offlineIdentity: true,
      onlineIdentity: true,
      processDetection: true,
      // best effort, see src/core/processes.ts
      refreshOnSwitch: false,
      // requirements Q7
      dedupeBy: "email"
    },
    resolveConfigDir({ configDir, env, home }) {
      if (configDir) return path4.resolve(configDir);
      const fromEnv = env[CLAUDE_CONFIG_ENV];
      if (fromEnv) return path4.resolve(fromEnv);
      return path4.join(home, ".claude");
    },
    checkSupported(configDir) {
      if (platform === "darwin" && !fs4.existsSync(path4.join(configDir, CLAUDE_CREDENTIALS_FILE))) {
        return {
          supported: false,
          code: "UNSUPPORTED_CREDENTIAL_STORE",
          reason: "Claude Code on macOS stores credentials in the keychain; aas only manages .credentials.json"
        };
      }
      return { supported: true };
    },
    credentialFiles() {
      return [{ name: CLAUDE_CREDENTIALS_FILE }];
    },
    readLogin(configDir) {
      const file = path4.join(configDir, CLAUDE_CREDENTIALS_FILE);
      let data;
      try {
        data = fs4.readFileSync(file);
      } catch (err) {
        if (err.code === "ENOENT") return null;
        throw err;
      }
      parseClaudeCredentials(data, file);
      return { configDir, files: [{ name: CLAUDE_CREDENTIALS_FILE, data }] };
    },
    fingerprint(login) {
      const file = login.files.find((f) => f.name === CLAUDE_CREDENTIALS_FILE);
      if (!file) throw new AasError("CREDENTIALS_INVALID", "Login snapshot has no .credentials.json");
      return fingerprint(parseClaudeCredentials(file.data, CLAUDE_CREDENTIALS_FILE).refreshToken);
    },
    async identify(login, { online, configDir, home, env }) {
      const file = login.files.find((f) => f.name === CLAUDE_CREDENTIALS_FILE);
      if (!file) return null;
      const creds = parseClaudeCredentials(file.data, CLAUDE_CREDENTIALS_FILE);
      const globalRes = readJsonFile(claudeGlobalConfigPath(configDir, home, platform));
      const oauth = globalRes?.ok && typeof globalRes.value === "object" && globalRes.value !== null ? globalRes.value.oauthAccount ?? void 0 : void 0;
      const oauthUuid = nonEmptyString(oauth?.accountUuid);
      const trusted = oauth !== void 0 && (creds.accountUuid === void 0 || oauthUuid === creds.accountUuid);
      const userId = creds.accountUuid ?? (trusted ? oauthUuid : void 0);
      const orgId = creds.organizationUuid ?? (trusted ? nonEmptyString(oauth?.organizationUuid) : void 0);
      const identity = {
        source: "disk",
        readAt: now().toISOString(),
        ...trusted && nonEmptyString(oauth?.emailAddress) ? { email: nonEmptyString(oauth?.emailAddress) } : {},
        ...userId ? { userId, accountKeySeed: userId } : {},
        ...orgId ? { workspace: { id: orgId, ...trusted && nonEmptyString(oauth?.organizationName) ? { name: nonEmptyString(oauth?.organizationName) } : {} } } : {},
        ...creds.subscriptionType ? { plan: creds.subscriptionType } : {}
      };
      if (online && normalizeConfigDir(login.configDir, platform) === normalizeConfigDir(configDir, platform)) {
        const status = await runAuthStatus(claudeEnvFor(configDir, home, env, platform));
        const sameDir = !status?.configDirectory || normalizeConfigDir(status.configDirectory, platform) === normalizeConfigDir(configDir, platform);
        const sameOrg = creds.organizationUuid === void 0 || nonEmptyString(status?.orgId) === creds.organizationUuid;
        if (status?.loggedIn && nonEmptyString(status.email) && sameDir && sameOrg) {
          identity.email = nonEmptyString(status.email);
          identity.source = "server";
          identity.readAt = now().toISOString();
          if (nonEmptyString(status.subscriptionType)) identity.plan = nonEmptyString(status.subscriptionType);
          if (nonEmptyString(status.orgId)) identity.workspace = { id: nonEmptyString(status.orgId), ...nonEmptyString(status.orgName) ? { name: nonEmptyString(status.orgName) } : {} };
        }
      }
      return identity.email || identity.userId ? identity : null;
    },
    dedupeKey(identity) {
      return identity.email ? identity.email.toLowerCase() : null;
    },
    loginCommand(configDir, home) {
      const env = claudeEnvFor(configDir, home, {}, platform);
      const set = {};
      if (env[CLAUDE_CONFIG_ENV]) set[CLAUDE_CONFIG_ENV] = env[CLAUDE_CONFIG_ENV];
      return { command: "claude", args: ["auth", "login"], env: set };
    },
    legacyImporters: { "cc-switcher": ccSwitcherImporter },
    async detectInUse() {
      return detectProcesses(["claude"], opts.processLookup);
    },
    postSwitchWarnings() {
      return [
        {
          code: "IDENTITY_STALE",
          message: "Claude Code may keep showing the previous account (oauthAccount in .claude.json) until it refreshes its profile"
        }
      ];
    }
  };
}

// src/agents/codex.ts
var fs5 = __toESM(require("node:fs"));
var path5 = __toESM(require("node:path"));
var CODEX_AUTH_FILE = "auth.json";
var CODEX_HOME_ENV = "CODEX_HOME";
var AUTH_CLAIMS_NAMESPACE = "https://api.openai.com/auth";
function str2(v) {
  return typeof v === "string" && v.trim() !== "" ? v : void 0;
}
function readCredentialStoreMode(tomlText) {
  for (const raw of tomlText.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) break;
    const m = /^cli_auth_credentials_store\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    if (m) return m[1] ?? m[2];
  }
  return void 0;
}
function decodeJwtPayload(token) {
  const part = token.split(".")[1];
  if (!part) return void 0;
  try {
    const value = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof value === "object" && value !== null ? value : void 0;
  } catch {
    return void 0;
  }
}
function parseCodexAuth(data, file) {
  let parsed;
  try {
    const text = data.toString("utf8");
    parsed = JSON.parse(text.charCodeAt(0) === 65279 ? text.slice(1) : text);
  } catch {
    throw new AasError("CREDENTIALS_INVALID", `Codex auth.json is not valid JSON: ${file}`, { path: file });
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new AasError("CREDENTIALS_INVALID", `Codex auth.json is not a JSON object: ${file}`, { path: file });
  }
  const obj = parsed;
  const refreshToken = str2(obj.tokens?.refresh_token);
  if (!refreshToken) {
    if (str2(obj.OPENAI_API_KEY) || str2(obj.tokens?.access_token)) {
      throw new AasError("UNSUPPORTED_LOGIN_TYPE", `Codex is logged in with an API key or access token; only ChatGPT logins can be saved and switched: ${file}`, {
        path: file
      });
    }
    throw new AasError("CREDENTIALS_INVALID", `Codex auth.json has no tokens.refresh_token: ${file}`, { path: file });
  }
  const idToken = str2(obj.tokens?.id_token);
  if (!idToken) {
    throw new AasError("CREDENTIALS_INVALID", `Codex auth.json has no tokens.id_token: ${file}`, { path: file });
  }
  return { idToken, refreshToken, accountId: str2(obj.tokens?.account_id) };
}
function isDefaultHome(configDir, home) {
  return normalizeConfigDir(configDir) === normalizeConfigDir(path5.join(home, ".codex"));
}
function createCodexAdapter(opts = {}) {
  const now = opts.now ?? (() => /* @__PURE__ */ new Date());
  return {
    id: "codex",
    displayName: "Codex",
    capabilities: {
      offlineIdentity: true,
      onlineIdentity: false,
      // C3: `codex login status` gives no identity
      processDetection: true,
      // best effort, see src/core/processes.ts
      refreshOnSwitch: false,
      // requirements Q7
      dedupeBy: "user+workspace"
    },
    resolveConfigDir({ configDir, env, home }) {
      if (configDir) return path5.resolve(configDir);
      const fromEnv = env[CODEX_HOME_ENV];
      if (fromEnv) return path5.resolve(fromEnv);
      return path5.join(home, ".codex");
    },
    checkSupported(configDir) {
      let mode;
      try {
        mode = readCredentialStoreMode(fs5.readFileSync(path5.join(configDir, "config.toml"), "utf8"));
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      if (mode === void 0 || mode === "file") return { supported: true };
      if (mode === "auto" && fs5.existsSync(path5.join(configDir, CODEX_AUTH_FILE))) return { supported: true };
      return {
        supported: false,
        code: "UNSUPPORTED_CREDENTIAL_STORE",
        reason: mode === "auto" ? 'Codex uses cli_auth_credentials_store = "auto" and keeps no auth.json (credentials are in the OS keyring)' : `Codex uses cli_auth_credentials_store = "${mode}"; aas only manages auth.json ("file")`
      };
    },
    credentialFiles() {
      return [{ name: CODEX_AUTH_FILE }];
    },
    readLogin(configDir) {
      const file = path5.join(configDir, CODEX_AUTH_FILE);
      let data;
      try {
        data = fs5.readFileSync(file);
      } catch (err) {
        if (err.code === "ENOENT") return null;
        throw err;
      }
      parseCodexAuth(data, file);
      return { configDir, files: [{ name: CODEX_AUTH_FILE, data }] };
    },
    fingerprint(login) {
      const file = login.files.find((f) => f.name === CODEX_AUTH_FILE);
      if (!file) throw new AasError("CREDENTIALS_INVALID", "Login snapshot has no auth.json");
      return fingerprint(parseCodexAuth(file.data, CODEX_AUTH_FILE).refreshToken);
    },
    async identify(login) {
      const file = login.files.find((f) => f.name === CODEX_AUTH_FILE);
      if (!file) return null;
      const tokens = parseCodexAuth(file.data, CODEX_AUTH_FILE);
      const claims = decodeJwtPayload(tokens.idToken) ?? {};
      const auth = claims[AUTH_CLAIMS_NAMESPACE] ?? {};
      const user = str2(auth.chatgpt_user_id) ?? str2(auth.user_id) ?? str2(claims.sub);
      const accountId = tokens.accountId ?? str2(auth.chatgpt_account_id);
      const email = str2(claims.email);
      if (!user && !accountId && !email) return null;
      return {
        source: "disk",
        readAt: now().toISOString(),
        ...email ? { email } : {},
        ...user ? { userId: accountId ? `${user}:${accountId}` : user } : {},
        ...accountId ? { workspace: { id: accountId }, accountKeySeed: accountId } : {},
        ...str2(auth.chatgpt_plan_type) ? { plan: str2(auth.chatgpt_plan_type) } : {}
      };
    },
    dedupeKey(identity) {
      return identity.userId ?? null;
    },
    loginCommand(configDir, home) {
      const env = {};
      if (!isDefaultHome(configDir, home)) env[CODEX_HOME_ENV] = configDir;
      return { command: "codex", args: ["login"], env };
    },
    async detectInUse() {
      return detectProcesses(["codex"], opts.processLookup);
    },
    postSwitchWarnings() {
      return [
        {
          code: "RESTART_RECOMMENDED",
          message: "Restart running Codex sessions: they keep the previous account and fail at their next token refresh"
        }
      ];
    }
  };
}

// src/agents/registry.ts
var BUILTIN_ADAPTERS = [createClaudeAdapter(), createCodexAdapter()];
function findAdapter(adapters, id) {
  return adapters.find((a) => a.id === id);
}

// src/commands/login.ts
var fs8 = __toESM(require("node:fs"));

// src/store/credentials.ts
var fs6 = __toESM(require("node:fs"));
var path6 = __toESM(require("node:path"));
var ACCOUNTS_DIRNAME = "accounts";
function assertPlainFileName(name) {
  if (!name || name === "." || name === ".." || name !== path6.basename(name) || /[\\/]/.test(name)) {
    throw new AasError("INTERNAL", `Adapter declared an invalid credential file name: ${JSON.stringify(name)}`);
  }
}
function accountDir(storeDir, accountId) {
  return path6.join(storeDir, ACCOUNTS_DIRNAME, accountId);
}
function saveCredentialFiles(storeDir, accountId, files) {
  const dir = accountDir(storeDir, accountId);
  fs6.mkdirSync(dir, { recursive: true, mode: 448 });
  const written = [];
  for (const file of files) {
    assertPlainFileName(file.name);
    const target = path6.join(dir, file.name);
    writeFileAtomic(target, file.data, { mode: 384 });
    written.push(target);
  }
  return written;
}
function loadCredentialFiles(storeDir, accountId, names) {
  const dir = accountDir(storeDir, accountId);
  return names.map((name) => {
    assertPlainFileName(name);
    const file = path6.join(dir, name);
    try {
      return { name, data: fs6.readFileSync(file) };
    } catch (err) {
      if (errnoCode(err) === "ENOENT") {
        throw new AasError("CREDENTIALS_INVALID", `Saved credentials of account ${accountId} are missing ${name}`, {
          accountId,
          path: file
        });
      }
      throw err;
    }
  });
}
function listAccountFiles(storeDir, accountId) {
  const dir = accountDir(storeDir, accountId);
  try {
    return fs6.readdirSync(dir).map((n) => path6.join(dir, n));
  } catch (err) {
    if (errnoCode(err) === "ENOENT") return [];
    throw err;
  }
}
function deleteAccountDir(storeDir, accountId) {
  fs6.rmSync(accountDir(storeDir, accountId), { recursive: true, force: true });
}

// src/store/registry.ts
var import_node_crypto3 = require("node:crypto");
var REGISTRY_SCHEMA = 1;
var ACCOUNT_ID_PATTERN = /^[0-9a-f]{8}$/;
var LABEL_MAX_LENGTH = 64;
function emptyRegistry() {
  return { schema: REGISTRY_SCHEMA, accounts: [] };
}
function isNullableString(v) {
  return v === null || typeof v === "string";
}
function isAccountRecord(v) {
  if (typeof v !== "object" || v === null) return false;
  const r = v;
  const ws = r.workspace;
  return typeof r.id === "string" && ACCOUNT_ID_PATTERN.test(r.id) && typeof r.agent === "string" && typeof r.label === "string" && isNullableString(r.email) && isNullableString(r.userId) && isNullableString(r.accountKey) && (ws === null || typeof ws === "object" && typeof ws.id === "string") && typeof r.addedAt === "string" && typeof r.updatedAt === "string";
}
function parseRegistry(value, file) {
  if (typeof value !== "object" || value === null) {
    throw new AasError("STORE_CORRUPT", `Account registry is not a JSON object: ${file}`, { path: file });
  }
  const v = value;
  if (typeof v.schema !== "number" || !Number.isInteger(v.schema)) {
    throw new AasError("STORE_CORRUPT", `Account registry has no schema version: ${file}`, { path: file });
  }
  if (v.schema > REGISTRY_SCHEMA) {
    throw new AasError("STORE_CORRUPT", `Account registry was written by a newer aas (schema ${v.schema}, this aas knows ${REGISTRY_SCHEMA}): ${file}`, {
      path: file,
      schema: v.schema,
      supportedSchema: REGISTRY_SCHEMA
    });
  }
  if (!Array.isArray(v.accounts) || !v.accounts.every(isAccountRecord)) {
    throw new AasError("STORE_CORRUPT", `Account registry has malformed account entries: ${file}`, { path: file });
  }
  const ids = /* @__PURE__ */ new Set();
  for (const acc of v.accounts) {
    if (ids.has(acc.id)) {
      throw new AasError("STORE_CORRUPT", `Account registry has a duplicate account id ${acc.id}: ${file}`, { path: file });
    }
    ids.add(acc.id);
  }
  return { schema: v.schema, accounts: v.accounts };
}
function generateAccountId(existing, random = () => (0, import_node_crypto3.randomBytes)(4).toString("hex")) {
  const taken = new Set(existing.accounts.map((a) => a.id));
  for (let i = 0; i < 100; i++) {
    const id = random();
    if (ACCOUNT_ID_PATTERN.test(id) && !taken.has(id)) return id;
  }
  throw new AasError("INTERNAL", "Could not generate a unique account id");
}
function normalizeLabel(raw) {
  const label = raw.trim();
  const hasControl = /[\u0000-\u001f\u007f]/.test(label);
  if (label.length === 0 || label.length > LABEL_MAX_LENGTH || hasControl) {
    throw new AasError("USAGE", `Invalid label: must be 1-${LABEL_MAX_LENGTH} characters without control characters`, {
      reason: "invalid_label"
    });
  }
  return label;
}
function sameLabel(a, b) {
  return a.toLocaleLowerCase("en-US") === b.toLocaleLowerCase("en-US");
}
function assertLabelFree(reg, agent, label, exceptId) {
  const clash = reg.accounts.find((a) => a.agent === agent && a.id !== exceptId && sameLabel(a.label, label));
  if (clash) {
    throw new AasError("LABEL_TAKEN", `Label "${label}" is already used by account ${clash.id}`, {
      label,
      accountId: clash.id
    });
  }
}
function resolveAccountRef(reg, agent, ref) {
  const own = reg.accounts.filter((a) => a.agent === agent);
  const text = ref.trim();
  const byId = own.find((a) => a.id === text);
  const byLabel = own.find((a) => sameLabel(a.label, text));
  if (byId && byLabel && byId.id !== byLabel.id) {
    throw new AasError("ACCOUNT_AMBIGUOUS", `"${ref}" matches the id of account ${byId.id} and the label of account ${byLabel.id}`, {
      ref,
      candidates: [byId.id, byLabel.id]
    });
  }
  const found = byId ?? byLabel;
  if (!found) {
    throw new AasError("ACCOUNT_NOT_FOUND", `No ${agent} account with id or label "${ref}"`, { ref, agent });
  }
  return found;
}

// src/commands/account-ops.ts
var import_node_crypto4 = require("node:crypto");
var fs7 = __toESM(require("node:fs"));
var path7 = __toESM(require("node:path"));
async function identifyForSave(ctx, adapter, configDir, login, offline) {
  const needOnline = ctx.options.online || !offline?.email && adapter.capabilities.onlineIdentity;
  if (!needOnline) return { login, identity: offline, online: false };
  ctx.steps.record("identity.online", { agent: adapter.id });
  const onlineId = await adapter.identify(login, { online: true, configDir, home: ctx.home, env: ctx.env });
  const fresh = adapter.readLogin(configDir);
  if (!fresh) throw new AasError("NOT_LOGGED_IN", `The ${adapter.displayName} login disappeared while identifying it`);
  const freshId = await adapter.identify(fresh, { online: false, configDir, home: ctx.home, env: ctx.env });
  if (freshId?.userId && onlineId?.userId && freshId.userId !== onlineId.userId) {
    throw new AasError("IDENTITY_MISMATCH", "The login changed while it was being identified; try again", {});
  }
  if (adapter.fingerprint(fresh) !== adapter.fingerprint(login)) ctx.steps.record("login.reread", { reason: "rotated" });
  const identity = onlineId || freshId ? { ...freshId ?? {}, ...onlineId ?? {} } : null;
  return { login: fresh, identity, online: true };
}
function newAccountRecord(reg, agent, label, identity, now) {
  const at = now.toISOString();
  return {
    id: generateAccountId(reg),
    agent,
    label,
    email: identity?.email ?? null,
    userId: identity?.userId ?? null,
    accountKey: accountKeyOf(identity?.accountKeySeed),
    workspace: identity?.workspace ?? null,
    addedAt: at,
    updatedAt: at
  };
}
function refreshRecordIdentity(acc, identity, now) {
  if (identity?.email) acc.email = identity.email;
  if (identity?.userId) acc.userId = identity.userId;
  const key = accountKeyOf(identity?.accountKeySeed);
  if (key) acc.accountKey = key;
  if (identity?.workspace) acc.workspace = identity.workspace;
  acc.updatedAt = now.toISOString();
}
function storeLogin(store, accountId, login) {
  return saveCredentialFiles(store.dir, accountId, login.files);
}
function loadLogin(store, adapter, account, configDir) {
  const names = adapter.credentialFiles(configDir).map((f) => f.name);
  const files = loadCredentialFiles(store.dir, account.id, names);
  const snapshot = { configDir, files };
  adapter.fingerprint(snapshot);
  return snapshot;
}
function setActive(state, agent, configDir, accountId, ctx) {
  state.targets[targetKey(agent, configDir, ctx.platform)] = {
    agent,
    configDir,
    activeAccountId: accountId,
    updatedAt: ctx.now().toISOString()
  };
}
function activeElsewhere(state, accountId, agent, configDir, platform) {
  const here = targetKey(agent, configDir, platform);
  return Object.entries(state.targets).filter(([key, t]) => key !== here && t.activeAccountId === accountId).map(([, t]) => ({ agent: t.agent, configDir: t.configDir }));
}
function pendingPath(store, agent, configDir, platform) {
  const key = (0, import_node_crypto4.createHash)("sha256").update(targetKey(agent, configDir, platform), "utf8").digest("hex").slice(0, 16);
  return path7.join(store.dir, "pending", `${key}.json`);
}
function writePending(file, pending) {
  fs7.mkdirSync(path7.dirname(file), { recursive: true, mode: 448 });
  writeFileAtomic(file, JSON.stringify(pending, null, 2) + "\n", { mode: 384 });
}
function readPending(file) {
  const res = readJsonFile(file);
  if (res === void 0) return null;
  if (!res.ok || typeof res.value !== "object" || res.value === null) {
    throw new AasError("STORE_CORRUPT", `Pending login record is unreadable: ${file}`, { path: file });
  }
  const v = res.value;
  if (v.schema !== 1 || typeof v.agent !== "string" || typeof v.configDir !== "string" || !(v.fingerprint === null || typeof v.fingerprint === "string")) {
    throw new AasError("STORE_CORRUPT", `Pending login record is malformed: ${file}`, { path: file });
  }
  return v;
}

// src/commands/common.ts
function publicAccount(acc) {
  return {
    id: acc.id,
    label: acc.label,
    email: acc.email,
    accountKey: acc.accountKey,
    workspace: acc.workspace,
    addedAt: acc.addedAt,
    updatedAt: acc.updatedAt
  };
}

// src/commands/login-state.ts
function sameEmail(a, b) {
  return !!a && !!b && sameLabel(a, b);
}
function findSameAccount(reg, agent, identity, dedupeBy = "email") {
  const own = reg.accounts.filter((a) => a.agent === agent);
  return (identity.userId ? own.find((a) => a.userId === identity.userId) : void 0) ?? (dedupeBy === "email" && identity.email ? own.find((a) => sameEmail(a.email, identity.email)) : void 0);
}
function matchCurrentAccount(reg, agent, identity, stateActiveId, dedupeBy = "email") {
  const own = reg.accounts.filter((a) => a.agent === agent);
  const stateActive = stateActiveId ? own.find((a) => a.id === stateActiveId) : void 0;
  const emailCounts = dedupeBy === "email";
  if (identity?.userId) {
    const byUser = own.filter((a) => a.userId === identity.userId);
    const chosen = byUser.find((a) => a.id === stateActiveId) ?? byUser[0];
    if (chosen) return { match: chosen, matchedBy: "userId" };
    const byEmail2 = emailCounts ? own.find((a) => a.userId === null && sameEmail(a.email, identity.email)) : void 0;
    return byEmail2 ? { match: byEmail2, matchedBy: "email" } : { match: null, matchedBy: null };
  }
  if (stateActive) return { match: stateActive, matchedBy: "state" };
  const byEmail = emailCounts && identity?.email ? own.find((a) => sameEmail(a.email, identity.email)) : void 0;
  return byEmail ? { match: byEmail, matchedBy: "email" } : { match: null, matchedBy: null };
}
async function inspectCurrentLogin(ctx, adapter, configDir, reg, state, opts) {
  const stateActiveId = state.targets[targetKey(adapter.id, configDir, ctx.platform)]?.activeAccountId ?? null;
  const login = adapter.readLogin(configDir);
  if (!login) {
    return { status: "not_logged_in", login: null, identity: null, match: null, matchedBy: null, stateActiveId, stateStale: false };
  }
  const identity = await adapter.identify(login, { online: opts.online, configDir, home: ctx.home, env: ctx.env });
  const { match, matchedBy } = matchCurrentAccount(reg, adapter.id, identity, stateActiveId, adapter.capabilities.dedupeBy);
  return {
    status: match ? "known" : "unknown",
    login,
    identity,
    match,
    matchedBy,
    stateActiveId,
    stateStale: stateActiveId !== null && match !== null && match.id !== stateActiveId
  };
}

// src/commands/types.ts
function requireAdapter(ctx) {
  if (!ctx.adapter || ctx.configDir === void 0) {
    throw new Error(`internal: command ${ctx.spec.name} ran without a resolved agent`);
  }
  return { adapter: ctx.adapter, configDir: ctx.configDir };
}

// src/commands/login.ts
async function runLoginBegin(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const store = ctx.store();
  return store.mutate(async () => {
    const cur = await inspectCurrentLogin(ctx, adapter, configDir, store.readRegistry(), store.readState(), { online: false });
    if (cur.match && cur.login) {
      storeLogin(store, cur.match.id, cur.login);
      ctx.steps.record("credentials.saved", { accountId: cur.match.id, fingerprint: adapter.fingerprint(cur.login) });
    }
    const fp = cur.login ? adapter.fingerprint(cur.login) : null;
    const file = pendingPath(store, adapter.id, configDir, ctx.platform);
    writePending(file, { schema: 1, agent: adapter.id, configDir, fingerprint: fp, createdAt: ctx.now().toISOString() });
    ctx.steps.record("pending.written", { path: file, fingerprint: fp });
    const loginCommand = adapter.loginCommand(configDir, ctx.home);
    return {
      data: {
        backedUp: cur.match ? publicAccount(cur.match) : null,
        previousStatus: cur.status,
        fingerprint: fp,
        loginCommand
      },
      human: `Ready. Run \`${[loginCommand.command, ...loginCommand.args].join(" ")}\`, then \`aas login finish --agent ${adapter.id}\`.`
    };
  });
}
async function runLoginFinish(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const store = ctx.store();
  const label = ctx.options.label === void 0 ? void 0 : normalizeLabel(ctx.options.label);
  const file = pendingPath(store, adapter.id, configDir, ctx.platform);
  const evaluate = async () => {
    const pending = readPending(file);
    if (!pending) throw new AasError("NO_PENDING_LOGIN", `No pending login for this config directory; run login begin first`, { configDir });
    const reg = store.readRegistry();
    const state = store.readState();
    const cur = await inspectCurrentLogin(ctx, adapter, configDir, reg, state, { online: false });
    if (!cur.login || adapter.fingerprint(cur.login) === pending.fingerprint) {
      return { outcome: "login_incomplete", reg, state };
    }
    const { login, identity } = await identifyForSave(ctx, adapter, configDir, cur.login, cur.identity);
    const existing = identity ? findSameAccount(reg, adapter.id, identity, adapter.capabilities.dedupeBy) : void 0;
    if (existing) return { outcome: "refreshed_existing", reg, state, login, identity, existing };
    if (label === void 0) return { outcome: "needs_label", reg, state, login, identity };
    assertLabelFree(reg, adapter.id, label);
    return { outcome: "saved", reg, state, login, identity };
  };
  const describe = (r) => ({
    outcome: r.outcome,
    email: "identity" in r ? r.identity?.email ?? null : null
  });
  if (ctx.options.dryRun) {
    const r = await evaluate();
    return {
      data: { dryRun: true, ...describe(r), account: "existing" in r && r.existing ? publicAccount(r.existing) : null },
      human: `login finish would end with: ${r.outcome}`
    };
  }
  return store.mutate(async () => {
    const r = await evaluate();
    if (r.outcome === "login_incomplete") {
      return { data: { ...describe(r), account: null }, human: "The login has not changed yet; finish signing in, then run login finish again." };
    }
    if (r.outcome === "needs_label") {
      return {
        data: { ...describe(r), account: null },
        human: `New login${r.identity?.email ? " " + r.identity.email : ""}: run login finish again with --label <name> to save it.`
      };
    }
    let accountId;
    if (r.outcome === "refreshed_existing") {
      const acc2 = r.reg.accounts.find((a) => a.id === r.existing.id);
      storeLogin(store, acc2.id, r.login);
      refreshRecordIdentity(acc2, r.identity, ctx.now());
      store.writeRegistry(r.reg);
      accountId = acc2.id;
    } else {
      const record = newAccountRecord(r.reg, adapter.id, label, r.identity, ctx.now());
      storeLogin(store, record.id, r.login);
      try {
        r.reg.accounts.push(record);
        store.writeRegistry(r.reg);
      } catch (err) {
        deleteAccountDir(store.dir, record.id);
        throw err;
      }
      accountId = record.id;
    }
    ctx.steps.record("credentials.saved", { accountId, fingerprint: adapter.fingerprint(r.login) });
    try {
      setActive(r.state, adapter.id, configDir, accountId, ctx);
      store.writeState(r.state);
      fs8.rmSync(file, { force: true });
    } catch (err) {
      throw failedAfterCompletion(err, "Saved the login but could not finish the bookkeeping", { accountId });
    }
    const acc = r.reg.accounts.find((a) => a.id === accountId);
    return {
      data: { ...describe(r), account: publicAccount(acc) },
      human: r.outcome === "saved" ? `Saved the new login as ${acc.label} (${acc.id}).` : `Refreshed ${acc.label} (${acc.id}) with the new login.`
    };
  });
}

// src/commands/add.ts
async function runAdd(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  if (ctx.options.json || !ctx.interactive) {
    throw new AasError("USAGE", '"add" needs a terminal; programs should use "login begin" and "login finish"', {
      reason: "needs_tty"
    });
  }
  const term = ctx.interactive;
  await runLoginBegin(ctx);
  const login = adapter.loginCommand(configDir, ctx.home);
  ctx.steps.record("login.command", { command: login.command });
  const code = await term.runAttached(login.command, login.args, login.env);
  if (code !== 0) ctx.steps.record("login.exit", { code });
  let finish = await runLoginFinish(ctx);
  let outcome = finish.data.outcome;
  if (outcome === "needs_label") {
    const email = finish.data.email ?? null;
    const label = await term.prompt(`Name for the new ${adapter.displayName} account${email ? ` (${email})` : ""}: `);
    finish = await runLoginFinish({ ...ctx, options: { ...ctx.options, label } });
    outcome = finish.data.outcome;
  }
  if (outcome === "login_incomplete") {
    throw new AasError("NOT_LOGGED_IN", `The ${adapter.displayName} login did not change (login command exit code ${code}); nothing was saved`, {
      loginExitCode: code
    });
  }
  return finish;
}

// src/commands/agents.ts
var fs9 = __toESM(require("node:fs"));
function safeCheckSupported(adapter, configDir) {
  try {
    return adapter.checkSupported(configDir);
  } catch (err) {
    return { supported: false, code: "INTERNAL", reason: err instanceof Error ? err.message : String(err) };
  }
}
async function runAgents(ctx) {
  const list = ctx.adapter ? [ctx.adapter] : [...ctx.adapters];
  const agents = list.map((adapter) => {
    const configDir = adapter.resolveConfigDir({ configDir: ctx.options.configDir, env: ctx.env, home: ctx.home });
    const configDirExists = fs9.existsSync(configDir);
    const support = safeCheckSupported(adapter, configDir);
    return {
      id: adapter.id,
      displayName: adapter.displayName,
      capabilities: adapter.capabilities,
      configDir,
      configDirExists,
      supported: support.supported,
      ...support.supported ? {} : { unsupportedCode: support.code, unsupportedReason: support.reason }
    };
  });
  const human = agents.length === 0 ? "No agents are available in this build." : agents.map((a) => `${a.id}	${a.displayName}	${a.configDir}${a.configDirExists ? "" : " (missing)"}${a.supported ? "" : ` [unsupported: ${a.unsupportedCode}]`}`).join("\n");
  return { data: { agents }, human };
}

// src/commands/backup.ts
async function runBackup(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const store = ctx.store();
  const inspect = async () => {
    const cur = await inspectCurrentLogin(ctx, adapter, configDir, store.readRegistry(), store.readState(), { online: false });
    if (cur.status === "not_logged_in") throw new AasError("NOT_LOGGED_IN", `${adapter.displayName} is not logged in (${configDir})`);
    if (!cur.match || !cur.login) {
      throw new AasError("NO_ACTIVE_ACCOUNT", `The current ${adapter.displayName} login is not a saved account; use save or link`, {
        email: cur.identity?.email ?? null
      });
    }
    return cur;
  };
  if (ctx.options.dryRun) {
    const cur = await inspect();
    return {
      data: {
        dryRun: true,
        account: publicAccount(cur.match),
        wouldWrite: cur.login.files.map((f) => `${accountDir(store.dir, cur.match.id)}/${f.name}`).concat(cur.stateStale ? [store.statePath] : [])
      },
      human: `Would back up the current login into ${cur.match.label} (${cur.match.id}).`
    };
  }
  return store.mutate(async () => {
    const cur = await inspect();
    const written = storeLogin(store, cur.match.id, cur.login);
    ctx.steps.record("credentials.saved", { accountId: cur.match.id, fingerprint: adapter.fingerprint(cur.login) });
    if (cur.stateStale || cur.stateActiveId === null) {
      const state = store.readState();
      setActive(state, adapter.id, configDir, cur.match.id, ctx);
      store.writeState(state);
      ctx.steps.record("state.written", { path: store.statePath, activeAccountId: cur.match.id });
    }
    return {
      data: { account: publicAccount(cur.match), written },
      human: `Backed up the current login into ${cur.match.label} (${cur.match.id}).`
    };
  });
}

// src/commands/import.ts
var path8 = __toESM(require("node:path"));
function uniqueLabel(reg, agent, legacyLabel, legacyId) {
  let base;
  try {
    base = normalizeLabel(legacyLabel);
  } catch {
    base = `imported-${legacyId}`;
  }
  const taken = (l) => reg.accounts.some((a) => a.agent === agent && sameLabel(a.label, l));
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = base.slice(0, LABEL_MAX_LENGTH - suffix.length).trimEnd() + suffix;
    if (!taken(candidate)) return candidate;
  }
}
async function runImport(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const importerName = ctx.spec.name.replace(/^import\s+/, "");
  const importer = adapter.legacyImporters?.[importerName];
  if (!importer) {
    throw new AasError("USAGE", `${adapter.displayName} has no "${importerName}" importer`, {
      reason: "no_importer",
      agent: adapter.id,
      importer: importerName
    });
  }
  const source = ctx.options.from !== void 0 ? path8.resolve(ctx.options.from) : importer.defaultSource(configDir);
  const store = ctx.store();
  const dryRun = ctx.options.dryRun;
  const work = async () => {
    const legacy = importer.read(source);
    const reg = store.readRegistry();
    const state = store.readState();
    const key = targetKey(adapter.id, configDir, ctx.platform);
    const hadActive = (state.targets[key]?.activeAccountId ?? null) !== null;
    const imported = [];
    const credentials = /* @__PURE__ */ new Map();
    const skipped = legacy.skipped.map((s) => ({ legacyId: s.legacyId, label: s.label, reason: s.reason }));
    let legacyActiveId = null;
    for (const acc of legacy.accounts) {
      const identity = {
        source: "disk",
        readAt: ctx.now().toISOString(),
        ...acc.email ? { email: acc.email } : {},
        ...acc.userId ? { userId: acc.userId } : {},
        ...acc.accountKeySeed ? { accountKeySeed: acc.accountKeySeed } : {},
        ...acc.workspace ? { workspace: acc.workspace } : {}
      };
      const existing = acc.email || acc.userId ? findSameAccount(reg, adapter.id, identity, adapter.capabilities.dedupeBy) : void 0;
      if (existing) {
        skipped.push({ legacyId: acc.legacyId, label: acc.label, reason: "already_imported", accountId: existing.id });
        if (acc.active) legacyActiveId = existing.id;
        continue;
      }
      try {
        adapter.fingerprint({ configDir, files: acc.files });
      } catch {
        skipped.push({ legacyId: acc.legacyId, label: acc.label, reason: "invalid_credentials" });
        continue;
      }
      const label = uniqueLabel(reg, adapter.id, acc.label, acc.legacyId);
      const record = newAccountRecord(reg, adapter.id, label, identity, ctx.now());
      reg.accounts.push(record);
      imported.push(record);
      credentials.set(record.id, acc);
      if (acc.active) legacyActiveId = record.id;
    }
    const activeAccountId = legacyActiveId !== null && !hadActive ? legacyActiveId : null;
    const data = {
      ...dryRun ? { dryRun: true } : {},
      source,
      imported: imported.map((r) => publicAccount(r)),
      skipped,
      activeAccountId
    };
    const human = `${dryRun ? "Would import" : "Imported"} ${imported.length} account(s) from ${source}` + (skipped.length ? `, skipped ${skipped.length}` : "") + (activeAccountId ? `; active account set to ${activeAccountId}` : "") + ".";
    if (dryRun || imported.length === 0 && activeAccountId === null) return { data, human };
    const created = [];
    try {
      for (const record of imported) {
        created.push(record.id);
        storeLogin(store, record.id, { configDir, files: credentials.get(record.id).files });
      }
      if (imported.length > 0) store.writeRegistry(reg);
    } catch (err) {
      for (const id of created) deleteAccountDir(store.dir, id);
      throw err;
    }
    for (const record of imported) ctx.steps.record("account.imported", { accountId: record.id });
    if (activeAccountId !== null) {
      setActive(state, adapter.id, configDir, activeAccountId, ctx);
      try {
        store.writeState(state);
      } catch (err) {
        throw failedAfterCompletion(err, "Imported the accounts but could not mark one active", { activeAccountId });
      }
    }
    return { data, human };
  };
  return dryRun ? work() : store.mutate(work);
}

// src/commands/link.ts
var path9 = __toESM(require("node:path"));
function identityMatches(acc, identity) {
  if (!identity) return "unknown";
  if (identity.userId && acc.userId) return identity.userId === acc.userId ? "yes" : "no";
  if (identity.email && acc.email) return sameLabel(identity.email, acc.email) ? "yes" : "no";
  return "unknown";
}
function checkLink(reg, adapter, target, identity, force) {
  const owner = identity ? findSameAccount(reg, adapter.id, identity, adapter.capabilities.dedupeBy) : void 0;
  if (owner !== void 0 && owner.id !== target.id) {
    throw new AasError("IDENTITY_MISMATCH", `The current login is already saved as ${owner.label} (${owner.id}); use switch, backup or remove instead of binding it to ${target.label}`, {
      accountId: target.id,
      currentEmail: identity?.email ?? null,
      accountEmail: target.email,
      ownedBy: publicAccount(owner),
      forceAllowed: false
    });
  }
  const verdict = identityMatches(target, identity);
  const targetHasIdentity = target.userId !== null || target.email !== null;
  const conflict = verdict === "no" || verdict === "unknown" && targetHasIdentity;
  if (conflict && !force) {
    throw new AasError("IDENTITY_MISMATCH", `The current login does not look like account ${target.label} (${target.id}); pass --force to bind it anyway`, {
      accountId: target.id,
      currentEmail: identity?.email ?? null,
      accountEmail: target.email,
      ownedBy: null,
      forceAllowed: true
    });
  }
}
async function runLink(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const ref = ctx.args.account ?? "";
  const store = ctx.store();
  const prepare = async () => {
    const reg = store.readRegistry();
    const state = store.readState();
    const target = resolveAccountRef(reg, adapter.id, ref);
    const cur = await inspectCurrentLogin(ctx, adapter, configDir, reg, state, { online: false });
    if (!cur.login) throw new AasError("NOT_LOGGED_IN", `${adapter.displayName} is not logged in (${configDir})`);
    const { login, identity } = await identifyForSave(ctx, adapter, configDir, cur.login, cur.identity);
    checkLink(reg, adapter, target, identity, ctx.options.force);
    return { reg, state, target, login, identity };
  };
  if (ctx.options.dryRun) {
    const { target, login } = await prepare();
    return {
      data: {
        dryRun: true,
        account: publicAccount(target),
        wouldWrite: [...login.files.map((f) => path9.join(accountDir(store.dir, target.id), f.name)), store.registryPath, store.statePath]
      },
      human: `Would bind the current login to ${target.label} (${target.id}).`
    };
  }
  return store.mutate(async () => {
    const { reg, state, target, login, identity } = await prepare();
    storeLogin(store, target.id, login);
    ctx.steps.record("credentials.saved", { accountId: target.id, fingerprint: adapter.fingerprint(login) });
    const acc = reg.accounts.find((a) => a.id === target.id);
    refreshRecordIdentity(acc, identity, ctx.now());
    store.writeRegistry(reg);
    setActive(state, adapter.id, configDir, acc.id, ctx);
    store.writeState(state);
    ctx.steps.record("state.written", { path: store.statePath, activeAccountId: acc.id });
    return { data: { account: publicAccount(acc) }, human: `Bound the current login to ${acc.label} (${acc.id}).` };
  });
}

// src/commands/save.ts
var path10 = __toESM(require("node:path"));
async function runSave(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  if (ctx.options.label === void 0) {
    throw new AasError("USAGE", '"save" needs --label <name>', { reason: "missing_argument", argument: "label" });
  }
  const label = normalizeLabel(ctx.options.label);
  const store = ctx.store();
  const prepare = async () => {
    const reg = store.readRegistry();
    const state = store.readState();
    const cur = await inspectCurrentLogin(ctx, adapter, configDir, reg, state, { online: false });
    if (!cur.login) throw new AasError("NOT_LOGGED_IN", `${adapter.displayName} is not logged in (${configDir})`);
    const { login, identity } = await identifyForSave(ctx, adapter, configDir, cur.login, cur.identity);
    const existing = identity ? findSameAccount(reg, adapter.id, identity, adapter.capabilities.dedupeBy) : void 0;
    if (existing) {
      throw new AasError("ACCOUNT_EXISTS", `This login is already saved as ${existing.label} (${existing.id}); use link or backup to refresh it`, {
        account: publicAccount(existing)
      });
    }
    assertLabelFree(reg, adapter.id, label);
    return { reg, state, login, identity };
  };
  if (ctx.options.dryRun) {
    const { reg, login, identity } = await prepare();
    const record = newAccountRecord(reg, adapter.id, label, identity, ctx.now());
    return {
      data: {
        dryRun: true,
        account: publicAccount(record),
        wouldWrite: [...login.files.map((f) => path10.join(accountDir(store.dir, "<new-id>"), f.name)), store.registryPath, store.statePath]
      },
      human: `Would save the current login as ${label}.`
    };
  }
  return store.mutate(async () => {
    const { reg, state, login, identity } = await prepare();
    const record = newAccountRecord(reg, adapter.id, label, identity, ctx.now());
    storeLogin(store, record.id, login);
    try {
      reg.accounts.push(record);
      store.writeRegistry(reg);
    } catch (err) {
      deleteAccountDir(store.dir, record.id);
      throw err;
    }
    ctx.steps.record("account.created", { accountId: record.id, fingerprint: adapter.fingerprint(login) });
    setActive(state, adapter.id, configDir, record.id, ctx);
    try {
      store.writeState(state);
    } catch (err) {
      throw failedAfterCompletion(err, "Saved the account but could not mark it active", { accountId: record.id });
    }
    return { data: { account: publicAccount(record) }, human: `Saved the current login as ${label} (${record.id}).` };
  });
}

// src/commands/status.ts
async function runStatus(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const store = ctx.store();
  const cur = await inspectCurrentLogin(ctx, adapter, configDir, store.readRegistry(), store.readState(), {
    online: ctx.options.online
  });
  const identity = cur.identity ? {
    email: cur.identity.email ?? null,
    workspace: cur.identity.workspace ?? null,
    plan: cur.identity.plan ?? null,
    source: cur.identity.source,
    readAt: cur.identity.readAt
  } : null;
  const data = {
    status: cur.status,
    account: cur.match ? publicAccount(cur.match) : null,
    matchedBy: cur.matchedBy,
    identity,
    stateActiveAccountId: cur.stateActiveId,
    stateStale: cur.stateStale,
    source: cur.identity?.source ?? "disk",
    readAt: cur.identity?.readAt ?? ctx.now().toISOString()
  };
  const who = cur.identity?.email ?? cur.identity?.userId ?? "unknown identity";
  const human = cur.status === "not_logged_in" ? `${adapter.displayName}: not logged in (${configDir})` : cur.status === "unknown" ? `${adapter.displayName}: logged in as ${who}, not a saved account` : `${adapter.displayName}: ${cur.match.label} (${cur.match.id}${cur.match.email ? ", " + cur.match.email : ""})`;
  return { data, human };
}

// src/commands/switch.ts
var path12 = __toESM(require("node:path"));

// src/core/swap.ts
var fs10 = __toESM(require("node:fs"));
var path11 = __toESM(require("node:path"));
function readIfExists(file) {
  try {
    return fs10.readFileSync(file);
  } catch (err) {
    if (errnoCode(err) === "ENOENT") return null;
    throw err;
  }
}
function replaceFiles(dir, files, opts = {}) {
  const targets = files.map((f) => path11.join(dir, f.name));
  const previous = targets.map((p) => ({ path: p, data: readIfExists(p) }));
  const temps = [];
  try {
    files.forEach((f, i) => {
      const tmp = tempPathFor(targets[i]);
      fs10.writeFileSync(tmp, f.data, { flag: "wx", mode: opts.mode ?? 384 });
      temps.push(tmp);
    });
  } catch (err) {
    for (const t of temps) fs10.rmSync(t, { force: true });
    throw err;
  }
  const done = [];
  try {
    temps.forEach((tmp, i) => {
      renameWithRetry(tmp, targets[i], opts);
      done.push(i);
    });
  } catch (err) {
    for (const t of temps.slice(done.length)) fs10.rmSync(t, { force: true });
    const rollbackErrors = restoreFiles(done.map((i) => previous[i]), opts);
    if (rollbackErrors.length > 0) {
      throw new AasError("INTERNAL", `Replacing files failed and the rollback failed too: ${rollbackErrors.join("; ")}`, {
        paths: targets
      }, "completed");
    }
    throw err;
  }
  return { written: targets, previous };
}
function restoreFiles(previous, opts = {}) {
  const errors = [];
  for (const p of previous) {
    try {
      if (p.data === null) fs10.rmSync(p.path, { force: true });
      else writeFileAtomic(p.path, p.data, opts);
    } catch (err) {
      errors.push(`${p.path}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return errors;
}

// src/commands/switch.ts
async function runSwitch(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const ref = ctx.args.account ?? "";
  const store = ctx.store();
  const plan = async () => {
    const reg = store.readRegistry();
    const state = store.readState();
    const target = resolveAccountRef(reg, adapter.id, ref);
    let cur;
    let currentInvalid = false;
    try {
      cur = await inspectCurrentLogin(ctx, adapter, configDir, reg, state, { online: false });
    } catch (err) {
      if (!(isAasError(err) && err.code === "CREDENTIALS_INVALID")) throw err;
      currentInvalid = true;
      const stateActiveId = state.targets[targetKey(adapter.id, configDir, ctx.platform)]?.activeAccountId ?? null;
      cur = { status: "unknown", login: null, identity: null, match: null, matchedBy: null, stateActiveId, stateStale: false };
    }
    return { reg, state, target, cur, currentInvalid };
  };
  const inUse = adapter.detectInUse ? await adapter.detectInUse(configDir) : null;
  ctx.steps.record("processes.checked", {
    result: inUse === null ? "unknown" : inUse.detected ? "detected" : "none",
    processes: inUse?.processes ?? null,
    method: inUse?.method ?? null
  });
  if (inUse?.detected) {
    if (ctx.options.failIfInUse) {
      throw new AasError("AGENT_IN_USE", `${inUse.processes} ${adapter.displayName} process(es) are running; not switching (--fail-if-in-use)`, {
        processes: inUse.processes,
        confidence: inUse.confidence,
        method: inUse.method
      });
    }
    ctx.warnings.push({
      code: "IN_USE_DETECTED",
      message: `${inUse.processes} ${adapter.displayName} process(es) are running; they may keep using the previous account until restarted`,
      details: { processes: inUse.processes, confidence: inUse.confidence, method: inUse.method }
    });
  }
  if (ctx.options.dryRun) {
    const { target, cur } = await plan();
    const files = adapter.credentialFiles(configDir).map((f) => path12.join(configDir, f.name));
    loadLogin(store, adapter, target, configDir);
    return {
      data: {
        dryRun: true,
        account: publicAccount(target),
        alreadyActive: cur.match?.id === target.id,
        backupInto: cur.match ? publicAccount(cur.match) : null,
        inUse,
        wouldWrite: [
          ...cur.match && cur.login ? cur.login.files.map((f) => path12.join(accountDir(store.dir, cur.match.id), f.name)) : [],
          ...cur.match?.id === target.id ? [] : files,
          store.statePath
        ]
      },
      human: `Would switch ${adapter.displayName} to ${target.label} (${target.id}).`
    };
  }
  return store.mutate(async () => {
    const { state, target, cur, currentInvalid } = await plan();
    if (cur.match && cur.login) {
      storeLogin(store, cur.match.id, cur.login);
      ctx.steps.record("credentials.saved", { accountId: cur.match.id, fingerprint: adapter.fingerprint(cur.login) });
    } else if (currentInvalid) {
      ctx.warnings.push({
        code: "BACKUP_SKIPPED",
        message: `The current ${adapter.displayName} credential file is unreadable and is replaced without a backup`,
        details: { reason: "invalid_credentials" }
      });
    } else if (cur.status === "unknown") {
      ctx.warnings.push({
        code: "BACKUP_SKIPPED",
        message: `The current ${adapter.displayName} login is not a saved account and is replaced without a backup; use save first to keep it`,
        details: { email: cur.identity?.email ?? null }
      });
    }
    const elsewhere = activeElsewhere(state, target.id, adapter.id, configDir, ctx.platform);
    if (elsewhere.length > 0) {
      ctx.warnings.push({
        code: "ACTIVE_ELSEWHERE",
        message: `Account ${target.label} is also active in another config directory; its one-time refresh token can only stay valid in one of them`,
        details: { targets: elsewhere }
      });
    }
    if (cur.match?.id === target.id) {
      if (cur.stateStale || cur.stateActiveId !== target.id) {
        setActive(state, adapter.id, configDir, target.id, ctx);
        store.writeState(state);
        ctx.steps.record("state.written", { path: store.statePath, activeAccountId: target.id });
      }
      return {
        data: { account: publicAccount(target), alreadyActive: true, previous: publicAccount(target) },
        human: `${adapter.displayName} is already on ${target.label} (${target.id}).`
      };
    }
    const login = loadLogin(store, adapter, target, configDir);
    const swap = replaceFiles(configDir, login.files);
    ctx.steps.record("credentials.replaced", { configDir, accountId: target.id, fingerprint: adapter.fingerprint(login) });
    try {
      setActive(state, adapter.id, configDir, target.id, ctx);
      store.writeState(state);
      ctx.steps.record("state.written", { path: store.statePath, activeAccountId: target.id });
    } catch (err) {
      const rollbackErrors = restoreFiles(swap.previous);
      if (rollbackErrors.length > 0) {
        throw new AasError("INTERNAL", `Switched credentials but could not record the active account, and could not roll back: ${rollbackErrors.join("; ")}`, {
          accountId: target.id
        }, "completed");
      }
      throw err;
    }
    for (const w of adapter.postSwitchWarnings?.() ?? []) ctx.warnings.push(w);
    return {
      data: {
        account: publicAccount(target),
        alreadyActive: false,
        previous: cur.match ? publicAccount(cur.match) : null,
        previousStatus: cur.status
      },
      human: `Switched ${adapter.displayName} to ${target.label} (${target.id}).`
    };
  });
}

// src/commands/list.ts
async function runList(ctx) {
  const { adapter, configDir } = requireAdapter(ctx);
  const store = ctx.store();
  const reg = store.readRegistry();
  const state = store.readState();
  const activeAccountId = state.targets[targetKey(adapter.id, configDir, ctx.platform)]?.activeAccountId ?? null;
  const accounts = reg.accounts.filter((a) => a.agent === adapter.id).map((a) => ({ ...publicAccount(a), active: a.id === activeAccountId }));
  const human = accounts.length === 0 ? `No saved ${adapter.displayName} accounts.` : accounts.map((a) => `${a.active ? "*" : " "} ${a.label}	${a.id}	${a.email ?? "-"}`).join("\n");
  return { data: { target: { configDir, activeAccountId }, accounts }, human };
}

// src/commands/remove.ts
function resolveRemovable(reg, state, agent, ref) {
  const acc = resolveAccountRef(reg, agent, ref);
  const active = targetsWithActive(state, acc.id);
  if (active.length > 0) {
    throw new AasError("ACCOUNT_ACTIVE", `Account ${acc.label} (${acc.id}) is active in ${active.length} config director${active.length === 1 ? "y" : "ies"}; switch away first`, {
      accountId: acc.id,
      targets: active.map((t) => ({ agent: t.agent, configDir: t.configDir }))
    });
  }
  return acc;
}
async function runRemove(ctx) {
  const { adapter } = requireAdapter(ctx);
  const ref = ctx.args.account ?? "";
  const store = ctx.store();
  const preview = resolveRemovable(store.readRegistry(), store.readState(), adapter.id, ref);
  if (ctx.options.dryRun) {
    return {
      data: {
        dryRun: true,
        account: publicAccount(preview),
        wouldWrite: [store.registryPath],
        wouldDelete: [...listAccountFiles(store.dir, preview.id), accountDir(store.dir, preview.id)]
      },
      human: `Would remove ${preview.label} (${preview.id}).`
    };
  }
  if (!ctx.options.yes) {
    throw new AasError("CONFIRMATION_REQUIRED", `Removing account ${preview.label} (${preview.id}) needs --yes`, {
      accountId: preview.id
    });
  }
  return store.mutate(() => {
    const reg = store.readRegistry();
    const acc = resolveRemovable(reg, store.readState(), adapter.id, ref);
    reg.accounts = reg.accounts.filter((a) => a.id !== acc.id);
    store.writeRegistry(reg);
    ctx.steps.record("registry.written", { path: store.registryPath, removedAccountId: acc.id });
    const dir = accountDir(store.dir, acc.id);
    try {
      deleteAccountDir(store.dir, acc.id);
      ctx.steps.record("credentials.deleted", { path: dir });
    } catch (err) {
      ctx.warnings.push({
        code: "CLEANUP_FAILED",
        message: `Account removed, but its credential directory could not be deleted: ${dir}`,
        details: { path: dir, cause: err instanceof Error ? err.message : String(err) }
      });
    }
    return { data: { removed: publicAccount(acc), deleted: [dir] }, human: `Removed ${acc.label} (${acc.id}).` };
  });
}

// src/commands/rename.ts
async function runRename(ctx) {
  const { adapter } = requireAdapter(ctx);
  const ref = ctx.args.account ?? "";
  const label = normalizeLabel(ctx.args["new-label"] ?? "");
  const store = ctx.store();
  if (ctx.options.dryRun) {
    const reg = store.readRegistry();
    const acc = resolveAccountRef(reg, adapter.id, ref);
    assertLabelFree(reg, adapter.id, label, acc.id);
    return {
      data: { dryRun: true, account: { ...publicAccount(acc), label }, previousLabel: acc.label, wouldWrite: [store.registryPath] },
      human: `Would rename ${acc.label} (${acc.id}) to ${label}.`
    };
  }
  return store.mutate(() => {
    const reg = store.readRegistry();
    const acc = resolveAccountRef(reg, adapter.id, ref);
    assertLabelFree(reg, adapter.id, label, acc.id);
    const previousLabel = acc.label;
    acc.label = label;
    acc.updatedAt = ctx.now().toISOString();
    store.writeRegistry(reg);
    ctx.steps.record("registry.written", { path: store.registryPath, accountId: acc.id });
    return {
      data: { account: publicAccount(acc), previousLabel },
      human: `Renamed ${previousLabel} (${acc.id}) to ${label}.`
    };
  });
}

// src/commands/index.ts
var COMMANDS = [
  {
    name: "agents",
    summary: "List the agents aas supports and their capabilities",
    usage: "agents [--agent <id>] [--config-dir <dir>]",
    requiresAgent: false,
    mutates: false,
    options: [],
    positionals: [],
    run: runAgents
  },
  {
    name: "list",
    summary: "List saved accounts and mark the active one",
    usage: "list --agent <id>",
    requiresAgent: true,
    mutates: false,
    options: [],
    positionals: [],
    run: runList
  },
  {
    name: "status",
    summary: "Show who is logged in: not_logged_in, unknown or a saved account",
    usage: "status --agent <id> [--online]",
    requiresAgent: true,
    mutates: false,
    options: [],
    positionals: [],
    run: runStatus
  },
  {
    name: "switch",
    summary: "Switch to a saved account (backs up the current login first)",
    usage: "switch --agent <id> <account> [--dry-run] [--fail-if-in-use]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run", "fail-if-in-use"],
    positionals: [{ name: "account", required: true }],
    run: runSwitch
  },
  {
    name: "save",
    summary: "Save the current login as a new account",
    usage: "save --agent <id> --label <name> [--dry-run]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run", "label"],
    positionals: [],
    run: runSave
  },
  {
    name: "login begin",
    summary: "Two-step add, step 1: back up the active account and remember the current login",
    usage: "login begin --agent <id>",
    requiresAgent: true,
    mutates: true,
    options: [],
    positionals: [],
    run: runLoginBegin
  },
  {
    name: "login finish",
    summary: "Two-step add, step 2: detect the new login and save or refresh it",
    usage: "login finish --agent <id> [--label <name>] [--dry-run]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run", "label"],
    positionals: [],
    run: runLoginFinish
  },
  {
    name: "add",
    summary: "Interactive one-step add for terminals (runs the login command itself)",
    usage: "add --agent <id> [--label <name>]",
    requiresAgent: true,
    mutates: true,
    options: ["label"],
    positionals: [],
    run: runAdd
  },
  {
    name: "remove",
    summary: "Delete a saved account (refused while it is active)",
    usage: "remove --agent <id> <account> --yes [--dry-run]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run"],
    positionals: [{ name: "account", required: true }],
    run: runRemove
  },
  {
    name: "rename",
    summary: "Rename a saved account",
    usage: "rename --agent <id> <account> <new-label> [--dry-run]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run"],
    positionals: [
      { name: "account", required: true },
      { name: "new-label", required: true }
    ],
    run: runRename
  },
  {
    name: "link",
    summary: "Bind the current login to an existing account and make it active",
    usage: "link --agent <id> <account> [--force] [--dry-run]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run"],
    positionals: [{ name: "account", required: true }],
    run: runLink
  },
  {
    name: "backup",
    summary: "Save the current credentials back into the active account",
    usage: "backup --agent <id> [--dry-run]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run"],
    positionals: [],
    run: runBackup
  },
  {
    name: "import cc-switcher",
    summary: "Import accounts saved by the cc-account-switcher VS Code extension (agents with that importer only)",
    usage: "import cc-switcher --agent <id> [--from <dir>] [--dry-run]",
    requiresAgent: true,
    mutates: true,
    options: ["dry-run", "from"],
    positionals: [],
    run: runImport
  }
];

// src/core/protocol.ts
var PROTOCOL_VERSION = 1;

// src/core/steps.ts
var StepLog = class {
  constructor(verbose, stderr, now) {
    this.verbose = verbose;
    this.stderr = stderr;
    this.now = now;
  }
  verbose;
  stderr;
  now;
  records = [];
  record(step, fields = {}) {
    const rec = { ...fields, step, at: this.now().toISOString() };
    this.records.push(rec);
    if (this.verbose) {
      const parts = Object.entries(fields).map(([k, v]) => `${k}=${JSON.stringify(v)}`);
      this.stderr.write(`aas: step ${step}${parts.length ? " " + parts.join(" ") : ""}
`);
    }
  }
  list() {
    return [...this.records];
  }
};

// src/store/paths.ts
var fs11 = __toESM(require("node:fs"));
var path13 = __toESM(require("node:path"));
var DEFAULT_STORE_DIRNAME = ".agent-account-switch";
var STORE_ENV_VAR = "AAS_HOME";
function resolveStoreDir(opts) {
  const fromEnv = opts.env[STORE_ENV_VAR];
  if (opts.storeDir) return path13.resolve(opts.storeDir);
  if (fromEnv) return path13.resolve(fromEnv);
  return path13.join(opts.home, DEFAULT_STORE_DIRNAME);
}
function isWithin(child, parent) {
  const rel = path13.relative(path13.resolve(parent), path13.resolve(child));
  const escapes = rel === ".." || rel.startsWith(".." + path13.sep);
  return rel === "" || !escapes && !path13.isAbsolute(rel);
}
function findEnclosingGitRepo(dir, exists = fs11.existsSync) {
  let current = path13.resolve(dir);
  for (; ; ) {
    if (exists(path13.join(current, ".git"))) return current;
    const parent = path13.dirname(current);
    if (parent === current) return void 0;
    current = parent;
  }
}
function assertStoreLocationSafe(storeDir, opts) {
  const agentsCommon = path13.join(opts.home, ".agents-common");
  if (isWithin(storeDir, agentsCommon)) {
    throw new AasError("USAGE", `Refusing to use an account store inside ${agentsCommon}: it is a git repository that gets synced. Use --store-dir or ${STORE_ENV_VAR} to pick a private directory.`, {
      reason: "inside_agents_common",
      storeDir
    });
  }
  const repo = findEnclosingGitRepo(storeDir, opts.exists);
  if (repo !== void 0) {
    throw new AasError("USAGE", `Refusing to use an account store inside a git repository (${repo}): saved credentials could be committed. Use --store-dir or ${STORE_ENV_VAR} to pick a directory outside any repository.`, {
      reason: "inside_git_repository",
      storeDir,
      repository: repo
    });
  }
}

// src/store/store.ts
var fs13 = __toESM(require("node:fs"));
var path15 = __toESM(require("node:path"));

// src/core/lock.ts
var fs12 = __toESM(require("node:fs"));
var os = __toESM(require("node:os"));
var path14 = __toESM(require("node:path"));
var import_node_crypto5 = require("node:crypto");
var LOCK_FILE = ".lock";
function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return errnoCode(err) === "EPERM";
  }
}
function readLock(file) {
  try {
    const stat = fs12.statSync(file);
    let content;
    try {
      const parsed = JSON.parse(fs12.readFileSync(file, "utf8"));
      if (typeof parsed.pid === "number" && typeof parsed.host === "string" && typeof parsed.createdAt === "number") {
        content = parsed;
      }
    } catch {
    }
    return { content, mtimeMs: stat.mtimeMs };
  } catch (err) {
    if (errnoCode(err) === "ENOENT") return void 0;
    throw err;
  }
}
var StoreLock = class _StoreLock {
  constructor(file, token) {
    this.file = file;
    this.token = token;
  }
  file;
  token;
  static acquire(storeDir, opts = {}) {
    const timeoutMs = opts.timeoutMs ?? 3e3;
    const staleMs = opts.staleMs ?? 3e4;
    const pollMs = opts.pollMs ?? 50;
    const now = opts.now ?? Date.now;
    const hostname2 = opts.hostname ?? os.hostname();
    const pid = opts.pid ?? process.pid;
    const isAlive = opts.isAlive ?? processIsAlive;
    const sleep = opts.sleepImpl ?? sleepSync;
    const file = path14.join(storeDir, LOCK_FILE);
    const token = (0, import_node_crypto5.randomBytes)(8).toString("hex");
    const content = { pid, host: hostname2, createdAt: now(), token };
    const deadline = now() + timeoutMs;
    for (; ; ) {
      try {
        fs12.writeFileSync(file, JSON.stringify(content), { flag: "wx", mode: 384 });
        return new _StoreLock(file, token);
      } catch (err) {
        if (errnoCode(err) !== "EEXIST") throw err;
      }
      const existing = readLock(file);
      if (existing) {
        const created = existing.content?.createdAt ?? existing.mtimeMs;
        const holderGone = existing.content !== void 0 && existing.content.host === hostname2 && !isAlive(existing.content.pid);
        if (holderGone || now() - created > staleMs) {
          fs12.rmSync(file, { force: true });
          continue;
        }
      }
      if (now() >= deadline) {
        throw new AasError("FILE_BUSY", `Account store is locked by another process: ${file}`, {
          path: file,
          holderPid: existing?.content?.pid ?? null
        });
      }
      sleep(pollMs);
    }
  }
  release() {
    const existing = readLock(this.file);
    if (existing?.content?.token === this.token) {
      fs12.rmSync(this.file, { force: true });
    }
  }
};
async function withStoreLock(storeDir, fn, opts) {
  const lock = StoreLock.acquire(storeDir, opts);
  try {
    return await fn();
  } finally {
    lock.release();
  }
}

// src/store/store.ts
var REGISTRY_FILE = "registry.json";
var STATE_FILE = "state.json";
function serialize(value) {
  return JSON.stringify(value, null, 2) + "\n";
}
var Store = class {
  constructor(dir, lockOptions = {}) {
    this.dir = dir;
    this.lockOptions = lockOptions;
  }
  dir;
  lockOptions;
  get registryPath() {
    return path15.join(this.dir, REGISTRY_FILE);
  }
  get statePath() {
    return path15.join(this.dir, STATE_FILE);
  }
  exists() {
    return fs13.existsSync(this.dir);
  }
  readRegistry() {
    const res = readJsonFile(this.registryPath);
    if (res === void 0) return emptyRegistry();
    if (!res.ok) {
      throw new AasError("STORE_CORRUPT", `Account registry is not valid JSON: ${this.registryPath}`, {
        path: this.registryPath,
        parseError: res.error
      });
    }
    return parseRegistry(res.value, this.registryPath);
  }
  readState() {
    const res = readJsonFile(this.statePath);
    if (res === void 0) return emptyState();
    if (!res.ok) {
      throw new AasError("STORE_CORRUPT", `Store state is not valid JSON: ${this.statePath}`, {
        path: this.statePath,
        parseError: res.error
      });
    }
    return parseState(res.value, this.statePath);
  }
  writeRegistry(reg) {
    writeFileAtomic(this.registryPath, serialize(reg), { mode: 384 });
  }
  writeState(state) {
    writeFileAtomic(this.statePath, serialize(state), { mode: 384 });
  }
  /** Create the store directory (0700) when missing. */
  ensureDir() {
    fs13.mkdirSync(this.dir, { recursive: true, mode: 448 });
  }
  /** Run `fn` holding the store lock. The store directory is created first. */
  async mutate(fn) {
    this.ensureDir();
    return withStoreLock(this.dir, fn, this.lockOptions);
  }
};

// src/cli/args.ts
var import_node_util = require("node:util");
var OPTION_DEFS = {
  agent: { type: "string" },
  "config-dir": { type: "string" },
  "store-dir": { type: "string" },
  json: { type: "boolean" },
  yes: { type: "boolean" },
  "dry-run": { type: "boolean" },
  online: { type: "boolean" },
  verbose: { type: "boolean" },
  force: { type: "boolean" },
  "fail-if-in-use": { type: "boolean" },
  label: { type: "string" },
  from: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean" }
};
var COMMAND_OPTIONS = ["dry-run", "fail-if-in-use", "label", "from"];
var CommandUsageError = class extends AasError {
  spec;
  constructor(spec, message, details) {
    super("USAGE", message, details);
    this.spec = spec;
  }
};
function wantsJson(argv) {
  return argv.includes("--json");
}
function findSpec(specs, positionals) {
  let best;
  for (const spec of specs) {
    const words = spec.name.split(" ");
    if (words.every((w, i) => positionals[i] === w) && (!best || words.length > best.words)) {
      best = { spec, words: words.length };
    }
  }
  return best;
}
function parseCommandLine(argv, specs) {
  let values;
  let positionals;
  try {
    const parsed = (0, import_node_util.parseArgs)({ args: [...argv], options: OPTION_DEFS, allowPositionals: true, strict: true });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err) {
    throw new AasError("USAGE", err instanceof Error ? err.message : String(err));
  }
  const str3 = (k) => typeof values[k] === "string" ? values[k] : void 0;
  const flag = (k) => values[k] === true;
  const options = {
    agent: str3("agent"),
    configDir: str3("config-dir"),
    storeDir: str3("store-dir"),
    json: flag("json"),
    yes: flag("yes"),
    dryRun: flag("dry-run"),
    online: flag("online"),
    verbose: flag("verbose"),
    force: flag("force"),
    failIfInUse: flag("fail-if-in-use"),
    label: str3("label"),
    from: str3("from"),
    help: flag("help"),
    version: flag("version")
  };
  if (positionals.length === 0) {
    if (options.version) return { kind: "version", options };
    if (options.help) return { kind: "help", options };
    throw new AasError("USAGE", "Missing command. Run `aas --help` for the list of commands.");
  }
  const match = findSpec(specs, positionals);
  if (!match) {
    const known = [...new Set(specs.map((s) => s.name))].join(", ");
    throw new AasError("USAGE", `Unknown command: ${positionals.slice(0, 2).join(" ")}. Known commands: ${known}`, {
      reason: "unknown_command"
    });
  }
  const { spec, words } = match;
  if (options.help) return { kind: "help", options, spec };
  for (const opt of COMMAND_OPTIONS) {
    if (values[opt] !== void 0 && !spec.options.includes(opt)) {
      throw new CommandUsageError(spec, `Option --${opt} is not accepted by "${spec.name}"`, { reason: "option_not_accepted", option: opt });
    }
  }
  const rest = positionals.slice(words);
  if (rest.length > spec.positionals.length) {
    throw new CommandUsageError(spec, `Too many arguments for "${spec.name}". Usage: aas ${spec.usage}`, { reason: "too_many_arguments" });
  }
  const args = {};
  spec.positionals.forEach((p, i) => {
    const value = rest[i];
    if (value === void 0 && p.required) {
      throw new CommandUsageError(spec, `Missing <${p.name}> for "${spec.name}". Usage: aas ${spec.usage}`, {
        reason: "missing_argument",
        argument: p.name
      });
    }
    args[p.name] = value;
  });
  return { kind: "command", options, spec, args };
}

// src/cli/help.ts
var AAS_VERSION = true ? "0.1.0" : "0.0.0-dev";
var GLOBAL_OPTIONS = `Global options:
  --agent <id>        Agent to act on (required by every command except "agents")
  --config-dir <dir>  Agent config directory (default: the agent's env var, then its default dir)
  --store-dir <dir>   Account store (default: $AAS_HOME, then ~/.agent-account-switch)
  --json              Print one JSON object on stdout (protocol version 1)
  --yes               Confirm operations that need it; aas never waits for input
  --dry-run           Report which files would change, change nothing (where supported)
  --online            Allow network / the agent's own CLI to identify the account
  --verbose           Log steps to stderr (and into "steps" with --json); never prints tokens
  --force             Override overridable safety checks
  -h, --help          Show help
  --version           Show version`;
function generalHelp(specs) {
  const width = Math.max(...specs.map((s) => s.name.length));
  const lines = specs.map((s) => `  ${s.name.padEnd(width)}  ${s.summary}`);
  return `aas ${AAS_VERSION} - save, list and switch the logged-in accounts of local coding agents

Usage: aas <command> --agent <id> [options]

Commands:
${lines.join("\n")}

${GLOBAL_OPTIONS}

Run "aas <command> --help" for the usage of one command.`;
}
function commandHelp(spec) {
  return `Usage: aas ${spec.usage}

${spec.summary}

${GLOBAL_OPTIONS}`;
}

// src/cli/output.ts
function writeWarningsText(stderr, warnings) {
  for (const w of warnings) stderr.write(`aas: warning ${w.code}: ${w.message}
`);
}
function emitSuccess(io, meta, result, warnings, steps) {
  if (meta.json) {
    const env = {
      protocol: PROTOCOL_VERSION,
      ok: true,
      command: meta.command,
      agent: meta.agent,
      configDir: meta.configDir,
      data: result.data,
      warnings,
      ...meta.verbose ? { steps } : {}
    };
    io.stdout.write(JSON.stringify(env) + "\n");
    return;
  }
  const text = result.human ?? JSON.stringify(result.data, null, 2);
  io.stdout.write(text.endsWith("\n") ? text : text + "\n");
  writeWarningsText(io.stderr, warnings);
}
function emitError(io, meta, error, state, warnings, steps) {
  if (meta.json) {
    const env = {
      protocol: PROTOCOL_VERSION,
      ok: false,
      command: meta.command,
      agent: meta.agent,
      configDir: meta.configDir,
      error: { code: error.code, message: error.message, ...error.details ? { details: error.details } : {} },
      ...state ? { state } : {},
      warnings,
      ...meta.verbose ? { steps } : {}
    };
    io.stdout.write(JSON.stringify(env) + "\n");
    return;
  }
  writeWarningsText(io.stderr, warnings);
  io.stderr.write(`aas: error ${error.code}: ${error.message}
`);
  if (state === "completed") io.stderr.write("aas: note: the main action completed before the failure\n");
}

// src/cli/main.ts
function toAasError(err, stderr, verbose) {
  if (isAasError(err)) return err;
  if (verbose && err instanceof Error && err.stack) stderr.write(`aas: internal error
${err.stack}
`);
  return new AasError("INTERNAL", err instanceof Error ? err.message : String(err));
}
async function run(opts) {
  const io = { stdout: opts.stdout, stderr: opts.stderr };
  const adapters = opts.adapters ?? BUILTIN_ADAPTERS;
  const commands = opts.commands ?? COMMANDS;
  const home = opts.home ?? os2.homedir();
  const platform = opts.platform ?? process.platform;
  const now = opts.now ?? (() => /* @__PURE__ */ new Date());
  const meta = {
    json: wantsJson(opts.argv),
    verbose: opts.argv.includes("--verbose"),
    command: null,
    agent: null,
    configDir: null
  };
  const warnings = [];
  let steps = new StepLog(meta.verbose, io.stderr, now);
  let mutating = false;
  try {
    const parsed = parseCommandLine(opts.argv, commands);
    meta.json = parsed.options.json;
    meta.verbose = parsed.options.verbose;
    steps = new StepLog(meta.verbose, io.stderr, now);
    if (parsed.kind === "version") {
      emitSuccess(io, meta, { data: { version: AAS_VERSION, protocol: PROTOCOL_VERSION }, human: AAS_VERSION }, warnings, steps.list());
      return 0;
    }
    if (parsed.kind === "help") {
      const text = parsed.spec ? commandHelp(parsed.spec) : generalHelp(commands);
      meta.command = parsed.spec?.name ?? null;
      emitSuccess(io, meta, { data: { help: text }, human: text }, warnings, steps.list());
      return 0;
    }
    const { spec, options } = parsed;
    meta.command = spec.name;
    mutating = spec.mutates;
    let adapter;
    let configDir;
    if (options.agent === void 0) {
      if (spec.requiresAgent) {
        throw new AasError("USAGE", `"${spec.name}" needs --agent <id>; there is no default agent`, {
          reason: "missing_agent",
          availableAgents: adapters.map((a) => a.id)
        });
      }
    } else {
      adapter = findAdapter(adapters, options.agent);
      if (!adapter) {
        throw new AasError("UNSUPPORTED_AGENT", `Unknown agent "${options.agent}"`, {
          agent: options.agent,
          availableAgents: adapters.map((a) => a.id)
        });
      }
      meta.agent = adapter.id;
      configDir = adapter.resolveConfigDir({ configDir: options.configDir, env: opts.env, home });
      meta.configDir = configDir;
      if (spec.requiresAgent) {
        const support = adapter.checkSupported(configDir);
        if (!support.supported) {
          throw new AasError(support.code, support.reason, { agent: adapter.id, configDir });
        }
      }
    }
    let store;
    const ctx = {
      spec,
      options,
      args: parsed.args,
      adapters,
      adapter,
      configDir,
      env: opts.env,
      home,
      platform,
      now,
      steps,
      warnings,
      store: () => {
        if (!store) {
          const dir = resolveStoreDir({ storeDir: options.storeDir, env: opts.env, home });
          assertStoreLocationSafe(dir, { home });
          store = new Store(dir, opts.lockOptions);
        }
        return store;
      },
      interactive: opts.interactive
    };
    const result = await spec.run(ctx);
    emitSuccess(io, meta, result, warnings, steps.list());
    return 0;
  } catch (err) {
    if (err instanceof CommandUsageError) {
      meta.command = err.spec.name;
      mutating = err.spec.mutates;
    }
    const error = toAasError(err, io.stderr, meta.verbose);
    const state = mutating ? error.state ?? "unchanged" : void 0;
    emitError(io, meta, error, state, warnings, steps.list());
    return exitCodeOf(error.code);
  }
}

// src/cli/bin.ts
function terminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return void 0;
  return {
    async prompt(question) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
      try {
        return (await rl.question(question)).trim();
      } finally {
        rl.close();
      }
    },
    runAttached(command, args, env) {
      return new Promise((resolve5) => {
        const child = (0, import_node_child_process3.spawn)(command, args, {
          stdio: "inherit",
          env: { ...process.env, ...env },
          shell: process.platform === "win32"
        });
        child.on("error", () => resolve5(127));
        child.on("close", (code) => resolve5(code ?? 1));
      });
    }
  };
}
run({
  argv: process.argv.slice(2),
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  interactive: terminal()
}).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`aas: fatal: ${err instanceof Error ? err.message : String(err)}
`);
    process.exitCode = 1;
  }
);
