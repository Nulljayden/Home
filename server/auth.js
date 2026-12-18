import crypto from 'node:crypto';
import { q, J, now } from './db.js';
import { fail } from './errors.js';

const COOKIE = 'portico_session';
const SESSION_MS = 30 * 24 * 3600 * 1000;
const SECURE = process.env.COOKIE_SECURE === 'true';
const PROXY_HEADER = process.env.AUTH_PROXY_HEADER?.toLowerCase();
const PROXY_TRUSTED = (process.env.AUTH_PROXY_TRUSTED || '').split(',').map((s) => s.trim()).filter(Boolean);

export const ROLES = ['admin', 'user', 'viewer'];

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  if (!stored || typeof pw !== 'string') return false;
  const [alg, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
export function checkPasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 8) fail(400, 'Password must be at least 8 characters');
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function setCookie(res, value, maxAgeSec) {
  res.append('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${SECURE ? '; Secure' : ''}`);
}
export function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  q.run('INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES(?,?,?,?)', sha(token), userId, now() + SESSION_MS, now());
  q.run('DELETE FROM sessions WHERE expires_at < ?', now());
  setCookie(res, token, SESSION_MS / 1000);
}
export function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) q.run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  setCookie(res, '', 0);
}
export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name || u.username,
    email: u.email || '',
    role: u.role,
    prefs: J(u.prefs),
    sso: !!u.sso_sub,
    hasPassword: !!u.password_hash,
    disabled: !!u.disabled,
    createdAt: u.created_at,
  };
}

export function findOrCreateExternalUser({ username, email, displayName, role = 'user', sub }) {
  let u = sub ? q.get('SELECT * FROM users WHERE sso_sub = ?', sub) : null;
  if (!u) {
    const byName = q.get('SELECT * FROM users WHERE username = ?', username);
    if (byName && sub) {
      // An SSO login whose username matches an existing Portico account that isn't linked to this identity.
      // Linking it automatically would let anyone who can pick that username at the identity provider
      // (self sign-up, renaming themselves) take over the account – e.g. the local admin.
      if (byName.sso_sub || process.env.OIDC_LINK_BY_USERNAME !== 'true') {
        fail(409, `A Portico account named "${username}" already exists and isn't linked to your SSO login. Ask an administrator.`);
      }
      q.run('UPDATE users SET sso_sub = ? WHERE id = ?', sub, byName.id);
    }
    u = byName && q.get('SELECT * FROM users WHERE id = ?', byName.id);
  }
  if (u) return u;
  const r = q.run(
    'INSERT INTO users(username, display_name, email, role, sso_sub, created_at) VALUES(?,?,?,?,?,?)',
    username, displayName || username, email || null, role, sub || null, now(),
  );
  return q.get('SELECT * FROM users WHERE id = ?', r.lastInsertRowid);
}

// Middleware: attaches req.user from the session cookie (or a trusted reverse-proxy header).
export function loadUser(req, res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const u = q.get(
      'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0',
      sha(token), now(),
    );
    if (u) req.user = u;
  }
  if (!req.user && PROXY_HEADER) {
    const name = req.headers[PROXY_HEADER];
    const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (name && (!PROXY_TRUSTED.length || PROXY_TRUSTED.includes(ip))) {
      const u = findOrCreateExternalUser({ username: String(name) });
      if (!u.disabled) req.user = u;
    }
  }
  next();
}

export const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Sign in required' }));
export const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Administrator only' });
export const requireCreator = (req, res, next) =>
  req.user && req.user.role !== 'viewer' ? next() : res.status(403).json({ error: 'Your account is read-only' });

// Very small brute-force guard for the login form: per client IP, and per username, because the
// IP can be faked (X-Forwarded-For) when TRUST_PROXY is on, or rotated through a VPN.
const attempts = new Map();
const WINDOW = 15 * 60 * 1000;
const keys = (ip, username) => [`ip:${ip}`, `user:${String(username || '').toLowerCase()}`];
export function loginGuard(ip, username) {
  const t = Date.now();
  if (attempts.size > 10000) for (const [k, v] of attempts) if (t - v.first > WINDOW) attempts.delete(k);
  for (const k of keys(ip, username)) {
    const a = attempts.get(k);
    if (a && a.count >= 10 && t - a.first < WINDOW) fail(429, 'Too many failed attempts, try again in 15 minutes');
  }
}
export function loginFailed(ip, username) {
  for (const k of keys(ip, username)) {
    const a = attempts.get(k);
    if (!a || Date.now() - a.first > WINDOW) attempts.set(k, { count: 1, first: Date.now() });
    else a.count++;
  }
}
export const loginOk = (ip, username) => keys(ip, username).forEach((k) => attempts.delete(k));
