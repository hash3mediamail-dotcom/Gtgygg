import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

interface PendingStateEntry {
  nonceHash: string;
  adminUserId?: string;
  expiresAt: number;
}

interface GitLabSessionEntry {
  accessToken: string;
  refreshToken?: string;
  adminUserId?: string;
  expiresAt: number;
}

const GITLAB_SESSION_FILE = path.resolve(process.cwd(), '.data', 'gitlab-sessions.json');

const globalStore = globalThis as typeof globalThis & {
  __gitlabOAuthPendingStates?: Map<string, PendingStateEntry>;
  __gitlabOAuthSessions?: Map<string, GitLabSessionEntry>;
  __gitlabAdminSessionIds?: Map<string, string>;
  __gitlabSessionsLoaded?: boolean;
};

const pendingStates = (globalStore.__gitlabOAuthPendingStates ??= new Map());
const sessions = (globalStore.__gitlabOAuthSessions ??= new Map());
const adminSessionIds = (globalStore.__gitlabAdminSessionIds ??= new Map());

function loadPersistedGitLabSessions(): void {
  if (globalStore.__gitlabSessionsLoaded) return;
  globalStore.__gitlabSessionsLoaded = true;
  try {
    if (!fs.existsSync(GITLAB_SESSION_FILE)) return;
    const raw = fs.readFileSync(GITLAB_SESSION_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      sessions?: Array<[string, GitLabSessionEntry]>;
    };
    const now = Date.now();
    for (const [sid, entry] of parsed.sessions || []) {
      if (sid && entry && entry.accessToken && entry.expiresAt > now) {
        sessions.set(sid, entry);
        if (entry.adminUserId) adminSessionIds.set(entry.adminUserId, sid);
      }
    }
  } catch {
    // Ignore corrupt disk cache
  }
}

function persistGitLabSessions(): void {
  try {
    fs.mkdirSync(path.dirname(GITLAB_SESSION_FILE), { recursive: true });
    const now = Date.now();
    const active = Array.from(sessions.entries()).filter(([, e]) => e.expiresAt > now);
    fs.writeFileSync(GITLAB_SESSION_FILE, JSON.stringify({ sessions: active }), {
      mode: 0o600,
    });
  } catch {
    // Ignore disk write failure
  }
}

loadPersistedGitLabSessions();

export const OAUTH_STATE_COOKIE_NAME = 'oauth_state_nonce';
export const OAUTH_SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getGitLabRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(adminUserId?: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    adminUserId,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; adminUserId?: string } {
  if (!incomingState) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  if (cookieNonce) {
    const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
    const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
    const valid =
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf);
    return valid ? { valid: true, adminUserId: entry.adminUserId } : { valid: false };
  }

  // When a cross-site mobile iframe browser strips third-party cookies, still allow
  // single-use state completion ONLY when bound to an authenticated super-admin request.
  if (entry.adminUserId) {
    return { valid: true, adminUserId: entry.adminUserId };
  }
  return { valid: false };
}

export function saveGitLabSessionToken(
  sessionId: string,
  accessToken: string,
  refreshToken?: string,
  adminUserId?: string
): void {
  loadPersistedGitLabSessions();
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, {
    accessToken,
    refreshToken,
    adminUserId,
    expiresAt: now + SESSION_TTL_MS,
  });
  if (adminUserId) {
    adminSessionIds.set(adminUserId, sessionId);
  }
  persistGitLabSessions();
}

export function getGitLabSessionToken(
  sessionId: string | undefined,
  adminUserId?: string
): string | null {
  loadPersistedGitLabSessions();
  const resolvedId = sessionId || (adminUserId ? adminSessionIds.get(adminUserId) : undefined);
  if (!resolvedId) return null;
  const entry = sessions.get(resolvedId);
  if (!entry) {
    if (adminUserId && adminSessionIds.get(adminUserId) === resolvedId) {
      adminSessionIds.delete(adminUserId);
    }
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(resolvedId);
    if (entry.adminUserId && adminSessionIds.get(entry.adminUserId) === resolvedId) {
      adminSessionIds.delete(entry.adminUserId);
    }
    persistGitLabSessions();
    return null;
  }
  return entry.accessToken;
}

export function deleteGitLabSessionToken(
  sessionId: string | undefined,
  adminUserId?: string
): void {
  loadPersistedGitLabSessions();
  if (sessionId) {
    const entry = sessions.get(sessionId);
    sessions.delete(sessionId);
    if (entry?.adminUserId && adminSessionIds.get(entry.adminUserId) === sessionId) {
      adminSessionIds.delete(entry.adminUserId);
    }
  }
  if (adminUserId) {
    const boundId = adminSessionIds.get(adminUserId);
    adminSessionIds.delete(adminUserId);
    if (boundId) sessions.delete(boundId);
  }
  persistGitLabSessions();
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const titleText = success ? 'GitLab Connected' : 'GitLab Connection Failed';
  const safeError = (errorMessage || 'Authentication failed.')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const statusText = success
    ? 'GitLab is now connected to Hash3 Media. You can close this tab and return to the app.'
    : safeError;
  const badgeColor = success ? '#16A34A' : '#DC2626';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${titleText}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #F0F2F5; color: #050505; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
      .card { background: #fff; border: 1px solid #E4E6EB; border-radius: 16px; padding: 24px; max-width: 400px; width: 100%; text-align: center; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
      .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; background: ${badgeColor}; color: #fff; font-size: 12px; font-weight: 700; margin-bottom: 12px; }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 14px; color: #65676B; line-height: 1.5; margin: 0 0 18px; }
      button { background: #1877F2; color: #fff; border: 0; border-radius: 10px; padding: 11px 18px; font-size: 14px; font-weight: 600; cursor: pointer; width: 100%; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="badge">${success ? 'Success' : 'Error'}</div>
      <h1>${titleText}</h1>
      <p>${statusText}</p>
      <button type="button" onclick="window.close()">Close Tab &amp; Return</button>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var ch = new BroadcastChannel('hash3_gitlab_oauth');
            ch.postMessage(msg);
            ch.close();
          }
        } catch (e) {}
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
          }
        } catch (e) {}
        if (${success ? 'true' : 'false'}) {
          try { window.close(); } catch (e) {}
        }
      })();
    </script>
  </body>
</html>`;
}

export interface GitLabCommitFile {
  file_path: string;
  content: string;
  encoding: 'text' | 'base64';
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.data',
  '.git',
  '.gradle',
  'android',
  'ios',
  '.aistudio',
  'aistudio',
  '.next',
]);

const BINARY_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.keystore',
  '.jks',
  '.jar',
  '.aar',
  '.apk',
]);

export function collectWorkspaceFilesForGitLab(rootDir = process.cwd()): GitLabCommitFile[] {
  const results: GitLabCommitFile[] = [];
  const walk = (dir: string, relBase: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const nextRel = relBase ? `${relBase}/${entry.name}` : entry.name;
        walk(path.join(dir, entry.name), nextRel);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.apk') || entry.name.endsWith('.tar.gz')) continue;
        const fullPath = path.join(dir, entry.name);
        const stat = fs.statSync(fullPath);
        if (stat.size > 4 * 1024 * 1024) continue;
        const filePath = relBase ? `${relBase}/${entry.name}` : entry.name;
        const ext = path.extname(entry.name).toLowerCase();
        if (BINARY_EXTS.has(ext)) {
          results.push({
            file_path: filePath,
            content: fs.readFileSync(fullPath).toString('base64'),
            encoding: 'base64',
          });
        } else {
          results.push({
            file_path: filePath,
            content: fs.readFileSync(fullPath, 'utf8'),
            encoding: 'text',
          });
        }
      }
    }
  };
  walk(rootDir, '');
  return results;
}
