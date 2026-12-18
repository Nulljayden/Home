import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { q, J, now, tx, getSettings, setSetting, DATA_DIR } from './db.js';
import { a, fail } from './errors.js';
import * as auth from './auth.js';
import * as oidc from './oidc.js';
import {
  ROOT, loadRegistry, widgetTypes, appSourceTypes, publicWidgetType, publicSourceType,
  maskConfig, mergeSecrets, stripSecrets, schemaOf,
} from './registry.js';
import { levelFor, atLeast, userGroupIds, RANK } from './perms.js';
import * as httpLib from './http.js';
import { getWidgetData, clearWidgetCache, testWidget, runAction, runStream } from './widgetdata.js';
import { getAppsForUser, clearAppCache, testSource } from './apps.js';
import * as updater from './updater.js';
import { geocode } from './geocode.js';
import { saveUpload, cleanUploads, MAX_UPLOAD } from './uploads.js';

const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
await loadRegistry();

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY);
app.use(express.json({ limit: '5mb' }));
// Only Portico's own script files may run: blocks injected inline scripts and javascript: URLs
// (e.g. a widget URL set to "javascript:…") even if one slips past the client-side checks.
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(auth.loadUser);

// CSRF protection: state-changing API calls must carry a custom header (browsers won't send it cross-site).
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('X-Portico') === '1') return next();
  res.status(403).json({ error: 'Missing X-Portico header' });
});

const { requireUser, requireAdmin, requireCreator } = auth;
const str = (v, max = 200) => (v == null ? '' : String(v).slice(0, max));
const int = (v, min, max, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// ---------------------------------------------------------------- session / setup / login
app.get('/api/session', (req, res) => {
  const site = getSettings();
  res.json({
    version: VERSION,
    user: auth.publicUser(req.user),
    setupRequired: !q.get('SELECT 1 FROM users LIMIT 1'),
    oidc: { enabled: oidc.enabled, label: oidc.label },
    site: { title: site.siteTitle, defaultTheme: site.defaultTheme, publicDashboardId: publicHomeId(site) },
    updateAvailable: req.user?.role === 'admin' ? !!updater.cachedCheck()?.available : undefined,
  });
});

app.post('/api/setup', a(async (req, res) => {
  if (q.get('SELECT 1 FROM users LIMIT 1')) fail(400, 'Setup has already been completed');
  const username = str(req.body.username, 64).trim();
  if (!username) fail(400, 'Username required');
  auth.checkPasswordStrength(req.body.password);
  const u = q.run(
    "INSERT INTO users(username, display_name, password_hash, role, created_at) VALUES(?,?,?,'admin',?)",
    username, username, auth.hashPassword(req.body.password), now(),
  );
  const userId = Number(u.lastInsertRowid);
  if (req.body.siteTitle) setSetting('siteTitle', str(req.body.siteTitle, 80));
  seedWelcomeDashboard(userId);
  auth.createSession(res, userId);
  res.json({ ok: true });
}));

app.post('/api/login', a(async (req, res) => {
  const ip = req.ip;
  const name = str(req.body.username, 64).trim();
  auth.loginGuard(ip, name);
  const u = q.get('SELECT * FROM users WHERE username = ?', name);
  if (!u || u.disabled || !auth.verifyPassword(req.body.password, u.password_hash)) {
    auth.loginFailed(ip, name);
    fail(401, 'Invalid username or password');
  }
  auth.loginOk(ip, name);
  auth.createSession(res, u.id);
  res.json({ user: auth.publicUser(u) });
}));

app.post('/api/logout', (req, res) => {
  auth.destroySession(req, res);
  res.json({ ok: true });
});

app.get('/auth/oidc/login', a(async (req, res) => {
  if (!oidc.enabled) fail(404, 'SSO login is not configured');
  await oidc.start(req, res);
}));
app.get('/auth/oidc/callback', a(async (req, res) => {
  if (!oidc.enabled) fail(404, 'SSO login is not configured');
  await oidc.callback(req, res);
}));

// ---------------------------------------------------------------- current user
app.put('/api/me', requireUser, a(async (req, res) => {
  const u = req.user;
  const b = req.body;
  if (b.displayName !== undefined) q.run('UPDATE users SET display_name = ? WHERE id = ?', str(b.displayName, 80), u.id);
  if (b.email !== undefined) q.run('UPDATE users SET email = ? WHERE id = ?', str(b.email, 120), u.id);
  if (b.prefs && typeof b.prefs === 'object' && b.prefs.tabs !== undefined) {
    // per-user tab display for shared dashboards: { [dashboardId]: 'icon' | 'hidden' }
    b.prefs.tabs = Object.fromEntries(Object.entries(obj(b.prefs.tabs)).filter(([k, v]) => /^\d+$/.test(k) && ['icon', 'hidden'].includes(v)).slice(0, 500));
  }
  if (b.prefs !== undefined) q.run('UPDATE users SET prefs = ? WHERE id = ?', JSON.stringify({ ...J(u.prefs), ...obj(b.prefs) }), u.id);
  if (b.newPassword !== undefined) {
    // An SSO-only account adding a local password would get a login that keeps working after the person
    // is disabled at the identity provider (or from a stolen session). Only admins may add one.
    if (!u.password_hash && u.sso_sub && u.role !== 'admin') fail(403, 'Your account signs in with SSO. Ask an administrator if you need a local password.');
    if (u.password_hash && !auth.verifyPassword(b.currentPassword, u.password_hash)) fail(400, 'Current password is incorrect');
    auth.checkPasswordStrength(b.newPassword);
    q.run('UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(b.newPassword), u.id);
  }
  res.json({ user: auth.publicUser(q.get('SELECT * FROM users WHERE id = ?', u.id)) });
}));

// Names of users & groups, used by the share dialog.
app.get('/api/principals', requireCreator, (req, res) => {
  res.json({
    users: q.all('SELECT id, username, display_name FROM users WHERE disabled = 0 ORDER BY username').map((u) => ({ id: u.id, name: u.display_name || u.username, username: u.username })),
    groups: q.all('SELECT id, name FROM user_groups ORDER BY name'),
  });
});

// ---------------------------------------------------------------- admin: users & groups
app.get('/api/users', requireAdmin, (req, res) => {
  const groups = q.all('SELECT * FROM group_members');
  res.json(q.all('SELECT * FROM users ORDER BY username').map((u) => ({
    ...auth.publicUser(u),
    groups: groups.filter((g) => g.user_id === u.id).map((g) => g.group_id),
  })));
});

function saveUserGroups(userId, groupIds) {
  if (!Array.isArray(groupIds)) return;
  q.run('DELETE FROM group_members WHERE user_id = ?', userId);
  for (const g of groupIds) q.run('INSERT OR IGNORE INTO group_members(group_id, user_id) SELECT id, ? FROM user_groups WHERE id = ?', userId, Number(g));
}

app.post('/api/users', requireAdmin, a(async (req, res) => {
  const b = req.body;
  const username = str(b.username, 64).trim();
  if (!username) fail(400, 'Username required');
  if (q.get('SELECT 1 FROM users WHERE username = ?', username)) fail(400, 'That username is taken');
  if (!auth.ROLES.includes(b.role)) fail(400, 'Invalid role');
  if (b.password) auth.checkPasswordStrength(b.password);
  const r = q.run(
    'INSERT INTO users(username, display_name, email, password_hash, role, created_at) VALUES(?,?,?,?,?,?)',
    username, str(b.displayName, 80) || username, str(b.email, 120), b.password ? auth.hashPassword(b.password) : null, b.role, now(),
  );
  saveUserGroups(Number(r.lastInsertRowid), b.groups);
  res.json({ id: Number(r.lastInsertRowid) });
}));

app.put('/api/users/:id', requireAdmin, a(async (req, res) => {
  const id = Number(req.params.id);
  const u = q.get('SELECT * FROM users WHERE id = ?', id) || fail(404, 'User not found');
  const b = req.body;
  if (b.role !== undefined) {
    if (!auth.ROLES.includes(b.role)) fail(400, 'Invalid role');
    if (u.role === 'admin' && b.role !== 'admin' && q.get("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND disabled = 0").n <= 1) fail(400, 'Cannot demote the last administrator');
    q.run('UPDATE users SET role = ? WHERE id = ?', b.role, id);
  }
  if (b.displayName !== undefined) q.run('UPDATE users SET display_name = ? WHERE id = ?', str(b.displayName, 80), id);
  if (b.email !== undefined) q.run('UPDATE users SET email = ? WHERE id = ?', str(b.email, 120), id);
  if (b.disabled !== undefined) {
    if (id === req.user.id && b.disabled) fail(400, 'You cannot disable yourself');
    q.run('UPDATE users SET disabled = ? WHERE id = ?', !!b.disabled, id);
    if (b.disabled) q.run('DELETE FROM sessions WHERE user_id = ?', id);
  }
  if (b.password) {
    auth.checkPasswordStrength(b.password);
    q.run('UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(b.password), id);
  }
  saveUserGroups(id, b.groups);
  clearAppCache();
  res.json({ ok: true });
}));

app.delete('/api/users/:id', requireAdmin, a(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) fail(400, 'You cannot delete yourself');
  const target = Number(req.query.transferTo) || req.user.id;
  tx(() => {
    q.run('UPDATE dashboards SET owner_id = ? WHERE owner_id = ?', target, id);
    q.run('DELETE FROM users WHERE id = ?', id);
  });
  res.json({ ok: true });
}));

app.get('/api/groups', requireAdmin, (req, res) => {
  const members = q.all('SELECT * FROM group_members');
  res.json(q.all('SELECT * FROM user_groups ORDER BY name').map((g) => ({ ...g, members: members.filter((m) => m.group_id === g.id).map((m) => m.user_id) })));
});
app.post('/api/groups', requireAdmin, a(async (req, res) => {
  const name = str(req.body.name, 64).trim() || fail(400, 'Name required');
  if (q.get('SELECT 1 FROM user_groups WHERE name = ?', name)) fail(400, 'A group with that name exists');
  const r = q.run('INSERT INTO user_groups(name) VALUES(?)', name);
  saveGroupMembers(Number(r.lastInsertRowid), req.body.members);
  res.json({ id: Number(r.lastInsertRowid) });
}));
app.put('/api/groups/:id', requireAdmin, a(async (req, res) => {
  const id = Number(req.params.id);
  if (req.body.name) q.run('UPDATE user_groups SET name = ? WHERE id = ?', str(req.body.name, 64).trim(), id);
  saveGroupMembers(id, req.body.members);
  clearAppCache();
  res.json({ ok: true });
}));
app.delete('/api/groups/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  tx(() => {
    q.run("DELETE FROM dashboard_shares WHERE principal_type = 'group' AND principal_id = ?", id);
    q.run('DELETE FROM user_groups WHERE id = ?', id);
  });
  clearAppCache();
  res.json({ ok: true });
});
function saveGroupMembers(groupId, members) {
  if (!Array.isArray(members)) return;
  q.run('DELETE FROM group_members WHERE group_id = ?', groupId);
  for (const m of members) q.run('INSERT OR IGNORE INTO group_members(group_id, user_id) SELECT ?, id FROM users WHERE id = ?', groupId, Number(m));
}

// ---------------------------------------------------------------- site settings
app.get('/api/settings', requireAdmin, (req, res) => res.json(getSettings()));
app.put('/api/settings', requireAdmin, (req, res) => {
  const b = req.body;
  if (b.siteTitle !== undefined) setSetting('siteTitle', str(b.siteTitle, 80));
  if (b.defaultTheme !== undefined) setSetting('defaultTheme', obj(b.defaultTheme));
  if (b.publicDashboardId !== undefined) {
    const id = b.publicDashboardId ? Number(b.publicDashboardId) : null;
    if (id && !q.get('SELECT 1 FROM dashboards WHERE id = ?', id)) fail(400, 'That dashboard does not exist');
    setSetting('publicDashboardId', id);
    // The public home page has to be viewable without signing in, so share it publicly (view only).
    if (id) q.run("INSERT OR REPLACE INTO dashboard_shares(dashboard_id, principal_type, principal_id, level) VALUES(?, 'public', 0, 'view')", id);
  }
  res.json(getSettings());
});

// ---------------------------------------------------------------- dashboards
const dashOut = (d, level, owner) => ({
  id: d.id,
  name: d.name,
  icon: d.icon || '',
  ownerId: d.owner_id,
  ownerName: owner,
  theme: J(d.theme),
  settings: J(d.settings),
  sort: d.sort,
  level,
});

function loadDash(req, id, need = 'view') {
  const d = q.get('SELECT * FROM dashboards WHERE id = ?', Number(id));
  const level = d ? levelFor(req.user, d) : 'none';
  if (!d || level === 'none') fail(404, 'Dashboard not found');
  if (!atLeast(level, need)) fail(403, `You need "${need}" permission on this dashboard`);
  return { d, level };
}
const widgetOut = (w) => {
  const t = widgetTypes.get(w.type);
  return {
    id: w.id, type: w.type, title: w.title || '', x: w.x, y: w.y, w: w.w, h: w.h,
    style: J(w.style), config: maskConfig(J(w.config), schemaOf(t, J(w.config))), missing: !t,
  };
};
const touch = (dashId) => q.run('UPDATE dashboards SET updated_at = ? WHERE id = ?', now(), dashId);

app.get('/api/dashboards', (req, res) => {
  const user = req.user;
  const shares = q.all('SELECT * FROM dashboard_shares');
  const groups = user ? userGroupIds(user.id) : [];
  // Only boards you own or that are shared with you, even for admins. Admins find other people's
  // boards under Admin → Users → Dashboards (GET /api/users/:id/dashboards).
  const list = q.all('SELECT d.*, COALESCE(u.display_name, u.username) owner FROM dashboards d JOIN users u ON u.id = d.owner_id ORDER BY d.sort, d.id')
    .map((d) => dashOut(d, levelFor(user, d, shares.filter((s) => s.dashboard_id === d.id), groups, { asMember: !(req.query.all && user?.role === 'admin') }), d.owner))
    .filter((d) => d.level !== 'none');
  res.json(list);
});

app.get('/api/users/:id/dashboards', requireAdmin, (req, res) => {
  const target = q.get('SELECT * FROM users WHERE id = ?', Number(req.params.id)) || fail(404, 'User not found');
  const shares = q.all('SELECT * FROM dashboard_shares');
  const groups = userGroupIds(target.id);
  const rows = q.all('SELECT d.*, COALESCE(u.display_name, u.username) owner, (SELECT COUNT(*) FROM widgets w WHERE w.dashboard_id = d.id) widgets FROM dashboards d JOIN users u ON u.id = d.owner_id ORDER BY d.sort, d.id');
  const out = { owned: [], shared: [] };
  for (const d of rows) {
    const mine = shares.filter((s) => s.dashboard_id === d.id);
    const item = { ...dashOut(d, 'owner', d.owner), widgets: d.widgets, sharedWith: mine.map((s) => s.principal_type) };
    if (d.owner_id === target.id) out.owned.push(item);
    else {
      const level = levelFor(target, d, mine, groups, { asMember: true });
      if (level !== 'none') out.shared.push({ ...item, level: target.role === 'admin' ? 'owner' : level });
    }
  }
  res.json(out);
});

app.post('/api/dashboards', requireCreator, (req, res) => {
  const name = str(req.body.name, 80).trim() || 'New dashboard';
  const max = q.get('SELECT MAX(sort) m FROM dashboards').m ?? 0;
  const r = q.run(
    'INSERT INTO dashboards(owner_id, name, icon, theme, settings, sort, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)',
    req.user.id, name, str(req.body.icon, 200), '{"mode":"inherit"}', '{}', max + 1, now(), now(),
  );
  res.json({ id: Number(r.lastInsertRowid) });
});

app.get('/api/dashboards/:id', (req, res) => {
  const { d, level } = loadDash(req, req.params.id);
  const owner = q.get('SELECT COALESCE(display_name, username) n FROM users WHERE id = ?', d.owner_id)?.n;
  const widgets = q.all('SELECT * FROM widgets WHERE dashboard_id = ? ORDER BY y, x', d.id).map(widgetOut);
  res.json({ ...dashOut(d, level, owner), widgets });
});

app.put('/api/dashboards/:id', requireUser, (req, res) => {
  const { d } = loadDash(req, req.params.id, 'edit');
  const b = req.body;
  q.run(
    'UPDATE dashboards SET name = ?, icon = ?, theme = ?, settings = ?, updated_at = ? WHERE id = ?',
    b.name !== undefined ? str(b.name, 80).trim() || d.name : d.name,
    b.icon !== undefined ? str(b.icon, 300) : d.icon,
    b.theme !== undefined ? JSON.stringify(obj(b.theme)) : d.theme,
    b.settings !== undefined ? JSON.stringify(obj(b.settings)) : d.settings,
    now(), d.id,
  );
  if (b.sort !== undefined && req.user.role === 'admin') q.run('UPDATE dashboards SET sort = ? WHERE id = ?', int(b.sort, -1e6, 1e6, 0), d.id);
  res.json({ ok: true });
});

app.delete('/api/dashboards/:id', requireUser, (req, res) => {
  const { d } = loadDash(req, req.params.id, 'owner');
  q.run('DELETE FROM dashboards WHERE id = ?', d.id);
  res.json({ ok: true });
});

// Bulk layout save after drag/resize.
app.put('/api/dashboards/:id/layout', requireUser, (req, res) => {
  const { d } = loadDash(req, req.params.id, 'edit');
  const cols = int(J(d.settings).columns, 1, 48, 12);
  tx(() => {
    for (const it of Array.isArray(req.body.items) ? req.body.items : []) {
      const w = int(it.w, 1, cols, 3);
      q.run(
        'UPDATE widgets SET x = ?, y = ?, w = ?, h = ?, updated_at = ? WHERE id = ? AND dashboard_id = ?',
        int(it.x, 0, cols - w, 0), int(it.y, 0, 10000, 0), w, int(it.h, 1, 100, 2), now(), Number(it.id), d.id,
      );
    }
  });
  touch(d.id);
  res.json({ ok: true });
});

app.get('/api/dashboards/:id/shares', requireUser, (req, res) => {
  const { d } = loadDash(req, req.params.id, 'manage');
  res.json(q.all('SELECT principal_type type, principal_id id, level FROM dashboard_shares WHERE dashboard_id = ?', d.id));
});
app.put('/api/dashboards/:id/shares', requireUser, (req, res) => {
  const { d, level } = loadDash(req, req.params.id, 'manage');
  const shares = Array.isArray(req.body.shares) ? req.body.shares : [];
  tx(() => {
    q.run('DELETE FROM dashboard_shares WHERE dashboard_id = ?', d.id);
    for (const s of shares) {
      if (!['user', 'group', 'everyone', 'public'].includes(s.type)) continue;
      let lvl = ['view', 'edit', 'manage'].includes(s.level) ? s.level : 'view';
      if (s.type === 'public') lvl = 'view';
      if (RANK[lvl] > RANK[level]) lvl = level; // can't grant more than you have
      q.run(
        'INSERT OR REPLACE INTO dashboard_shares(dashboard_id, principal_type, principal_id, level) VALUES(?,?,?,?)',
        d.id, s.type, ['user', 'group'].includes(s.type) ? Number(s.id) : 0, lvl,
      );
    }
  });
  res.json({ ok: true });
});

app.post('/api/dashboards/:id/duplicate', requireCreator, (req, res) => {
  const { d } = loadDash(req, req.params.id, 'view');
  const id = tx(() => {
    const r = q.run(
      'INSERT INTO dashboards(owner_id, name, icon, theme, settings, sort, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)',
      req.user.id, `${d.name} (copy)`, d.icon, d.theme, d.settings, d.sort + 1, now(), now(),
    );
    const nid = Number(r.lastInsertRowid);
    // Secrets are only copied if you can edit the original (and therefore could read them anyway via the widget).
    const canSecrets = atLeast(levelFor(req.user, d), 'edit');
    for (const w of q.all('SELECT * FROM widgets WHERE dashboard_id = ?', d.id)) {
      const cfg = canSecrets ? w.config : JSON.stringify(stripSecrets(J(w.config), schemaOf(widgetTypes.get(w.type), J(w.config))));
      q.run('INSERT INTO widgets(dashboard_id, type, title, x, y, w, h, style, config, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        nid, w.type, w.title, w.x, w.y, w.w, w.h, w.style, cfg, now(), now());
    }
    return nid;
  });
  res.json({ id });
});

app.get('/api/dashboards/:id/export', requireUser, (req, res) => {
  const { d } = loadDash(req, req.params.id, 'view');
  const widgets = q.all('SELECT * FROM widgets WHERE dashboard_id = ?', d.id).map((w) => ({
    type: w.type, title: w.title, x: w.x, y: w.y, w: w.w, h: w.h, style: J(w.style),
    config: stripSecrets(J(w.config), schemaOf(widgetTypes.get(w.type), J(w.config))),
  }));
  res.setHeader('Content-Disposition', `attachment; filename="${d.name.replace(/[^\w-]+/g, '_')}.portico.json"`);
  res.json({ portico: 1, name: d.name, icon: d.icon, theme: J(d.theme), settings: J(d.settings), widgets });
});

app.post('/api/dashboards/import', requireCreator, (req, res) => {
  const b = req.body;
  if (b?.portico !== 1 || !Array.isArray(b.widgets)) fail(400, 'Not a Portico dashboard export');
  for (const w of b.widgets) assertNoScriptUrls(w?.config);
  const id = tx(() => {
    const r = q.run(
      'INSERT INTO dashboards(owner_id, name, icon, theme, settings, sort, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)',
      req.user.id, str(b.name, 80) || 'Imported', str(b.icon, 300), JSON.stringify(obj(b.theme)), JSON.stringify(obj(b.settings)), 999, now(), now(),
    );
    const nid = Number(r.lastInsertRowid);
    for (const w of b.widgets) {
      if (!widgetTypes.has(w.type)) continue;
      q.run('INSERT INTO widgets(dashboard_id, type, title, x, y, w, h, style, config, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        nid, w.type, str(w.title, 120), int(w.x, 0, 47, 0), int(w.y, 0, 10000, 0), int(w.w, 1, 48, 3), int(w.h, 1, 100, 2),
        JSON.stringify(obj(w.style)), JSON.stringify(obj(w.config)), now(), now());
    }
    return nid;
  });
  res.json({ id });
});

// ---------------------------------------------------------------- widgets
app.get('/api/widget-types', (req, res) => res.json([...widgetTypes.values()].map(publicWidgetType)));

// Serves a widget's browser code: /w/<type>/client.js and /w/<type>/style.css
app.get('/w/:type/:file', (req, res) => {
  const t = widgetTypes.get(req.params.type);
  if (!t || !['client.js', 'style.css'].includes(req.params.file)) return res.sendStatus(404);
  res.sendFile(path.join(t.dir, req.params.file), { headers: { 'Cache-Control': 'no-cache' } });
});

// Refuse script URLs anywhere in a widget's config (including list rows like bookmarks).
const scriptUrl = (s) => /^(javascript|vbscript):/i.test(String(s).replace(/[\u0000-\u0020\u007f]/g, ''));
function assertNoScriptUrls(v, depth = 0) {
  if (depth > 20) return;
  if (typeof v === 'string') { if (scriptUrl(v)) fail(400, 'javascript: and vbscript: links are not allowed'); return; }
  if (v && typeof v === 'object') for (const x of Object.values(v)) assertNoScriptUrls(x, depth + 1);
}

function cleanWidgetBody(b, t, stored = {}) {
  assertNoScriptUrls(b.config);
  return {
    title: str(b.title, 120),
    style: JSON.stringify(obj(b.style)),
    config: JSON.stringify(mergeSecrets(obj(b.config), stored, schemaOf(t, obj(b.config)))),
  };
}

app.post('/api/dashboards/:id/widgets', requireUser, (req, res) => {
  const { d } = loadDash(req, req.params.id, 'edit');
  const t = widgetTypes.get(req.body.type) || fail(400, 'Unknown widget type');
  const size = t.defaultSize || { w: 4, h: 3 };
  const cols = int(J(d.settings).columns, 1, 48, 12);
  const w = int(req.body.w, 1, cols, Math.min(size.w, cols));
  const h = int(req.body.h, 1, 100, size.h);
  const y = req.body.y !== undefined ? int(req.body.y, 0, 10000, 0) : (q.get('SELECT MAX(y + h) m FROM widgets WHERE dashboard_id = ?', d.id).m ?? 0);
  const c = cleanWidgetBody(req.body, t);
  const r = q.run(
    'INSERT INTO widgets(dashboard_id, type, title, x, y, w, h, style, config, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    d.id, t.type, c.title, int(req.body.x, 0, cols - w, 0), y, w, h, c.style, c.config, now(), now(),
  );
  touch(d.id);
  res.json(widgetOut(q.get('SELECT * FROM widgets WHERE id = ?', r.lastInsertRowid)));
});

function loadWidget(req, id, need) {
  const w = q.get('SELECT * FROM widgets WHERE id = ?', Number(id)) || fail(404, 'Widget not found');
  const { d, level } = loadDash(req, w.dashboard_id, need);
  return { w, d, level };
}

app.put('/api/widgets/:id', requireUser, (req, res) => {
  const { w, d } = loadWidget(req, req.params.id, 'edit');
  const t = widgetTypes.get(w.type) || { schema: [] };
  const c = cleanWidgetBody(req.body, t, J(w.config));
  q.run('UPDATE widgets SET title = ?, style = ?, config = ?, updated_at = ? WHERE id = ?', c.title, c.style, c.config, now(), w.id);
  clearWidgetCache(w.id);
  touch(d.id);
  res.json(widgetOut(q.get('SELECT * FROM widgets WHERE id = ?', w.id)));
});

app.delete('/api/widgets/:id', requireUser, (req, res) => {
  const { w, d } = loadWidget(req, req.params.id, 'edit');
  q.run('DELETE FROM widgets WHERE id = ?', w.id);
  clearWidgetCache(w.id);
  touch(d.id);
  res.json({ ok: true });
});

// May the current user press buttons / flip switches on this widget?
function canControl(req, w, level) {
  if (!req.user) return false;
  return J(w.config).controlLevel === 'edit' ? atLeast(level, 'edit') : atLeast(level, 'view');
}

app.get('/api/widgets/:id/data', a(async (req, res) => {
  const { w, level } = loadWidget(req, req.params.id, 'view');
  const t = widgetTypes.get(w.type);
  if (!t?.fetch) return res.json({ data: null });
  res.json({ ...(await getWidgetData(w, t, req.user)), canControl: canControl(req, w, level) });
}));

// Buttons, switches and sliders inside widgets (Home Assistant, Docker, Pi-hole pause, ...).
app.post('/api/widgets/:id/action', a(async (req, res) => {
  const { w, level } = loadWidget(req, req.params.id, 'view');
  const t = widgetTypes.get(w.type);
  if (!t?.action) fail(400, 'This widget has no controls');
  if (!canControl(req, w, level)) fail(403, req.user ? 'You are not allowed to use these controls' : 'Sign in to use controls');
  let result;
  try {
    result = await runAction(w, t, req.user, { action: str(req.body.action, 100), item: req.body.item, value: req.body.value });
  } catch (e) {
    fail(e.status || 400, e.message || String(e));
  }
  clearWidgetCache(w.id);
  res.json({ ok: true, result: result ?? null });
}));

// Proxied media (camera snapshots / MJPEG streams) so credentials stay on the server.
app.get('/api/widgets/:id/stream', a(async (req, res) => {
  const { w } = loadWidget(req, req.params.id, 'view');
  const t = widgetTypes.get(w.type);
  if (!t?.stream) fail(400, 'This widget has no stream');
  await runStream(w, t, req, res);
}));

// "Test" button in the widget editor – runs fetch() with unsaved config.
app.post('/api/widgets/test', requireCreator, a(async (req, res) => {
  const t = widgetTypes.get(req.body.type) || fail(400, 'Unknown widget type');
  if (!t.fetch) fail(400, 'This widget does not fetch data');
  let stored = {};
  if (req.body.widgetId) stored = J(loadWidget(req, req.body.widgetId, 'edit').w.config);
  const result = await testWidget(t, mergeSecrets(obj(req.body.config), stored, schemaOf(t, obj(req.body.config))), req.user);
  // The raw response body would let any user read whole pages from servers on your LAN through Portico.
  if (req.user.role !== 'admin' && result.data && typeof result.data === 'object') delete result.data.raw;
  res.json(result);
}));

// ---------------------------------------------------------------- app launcher / SSO applications
app.get('/api/apps', requireUser, a(async (req, res) => {
  res.json(await getAppsForUser(req.user, { fresh: req.query.fresh === '1' }));
}));
app.get('/api/app-source-types', requireAdmin, (req, res) => res.json([...appSourceTypes.values()].map(publicSourceType)));

const sourceOut = (s) => ({
  id: s.id, name: s.name, type: s.type, enabled: !!s.enabled, sort: s.sort,
  allowedGroups: J(s.allowed_groups, []),
  config: maskConfig(J(s.config), appSourceTypes.get(s.type)?.schema),
});
app.get('/api/app-sources', requireAdmin, (req, res) => res.json(q.all('SELECT * FROM app_sources ORDER BY sort, id').map(sourceOut)));

function saveSource(b, existing) {
  const t = appSourceTypes.get(existing?.type || b.type) || fail(400, 'Unknown source type');
  const config = mergeSecrets(obj(b.config), J(existing?.config), t.schema);
  const groups = Array.isArray(b.allowedGroups) ? b.allowedGroups.map(Number) : [];
  return [str(b.name, 80) || t.name, JSON.stringify(config), JSON.stringify(groups), b.enabled !== false, int(b.sort, -1e6, 1e6, 0)];
}
app.post('/api/app-sources', requireAdmin, (req, res) => {
  const vals = saveSource(req.body);
  const r = q.run('INSERT INTO app_sources(name, config, allowed_groups, enabled, sort, type) VALUES(?,?,?,?,?,?)', ...vals, req.body.type);
  clearAppCache();
  res.json({ id: Number(r.lastInsertRowid) });
});
app.put('/api/app-sources/:id', requireAdmin, (req, res) => {
  const s = q.get('SELECT * FROM app_sources WHERE id = ?', Number(req.params.id)) || fail(404, 'Not found');
  q.run('UPDATE app_sources SET name = ?, config = ?, allowed_groups = ?, enabled = ?, sort = ? WHERE id = ?', ...saveSource(req.body, s), s.id);
  clearAppCache();
  res.json({ ok: true });
});
app.delete('/api/app-sources/:id', requireAdmin, (req, res) => {
  q.run('DELETE FROM app_sources WHERE id = ?', Number(req.params.id));
  clearAppCache();
  res.json({ ok: true });
});
app.post('/api/app-sources/test', requireAdmin, a(async (req, res) => {
  const existing = req.body.id ? q.get('SELECT * FROM app_sources WHERE id = ?', Number(req.body.id)) : null;
  const t = appSourceTypes.get(existing?.type || req.body.type) || fail(400, 'Unknown source type');
  res.json(await testSource(t, mergeSecrets(obj(req.body.config), J(existing?.config), t.schema), req.user));
}));

// Image uploads from the widget editor (raw image bytes in the body).
app.post('/api/uploads', requireUser, express.raw({ type: () => true, limit: MAX_UPLOAD }), (req, res) => {
  if (req.user.role === 'viewer') fail(403, 'Viewers can’t upload images');
  try {
    res.json({ file: saveUpload(req.body) });
  } catch (e) {
    fail(400, e.message);
  }
});
{
  const n = cleanUploads(q.all('SELECT config FROM widgets').map((r) => r.config).join('\n'));
  if (n) console.log(`Removed ${n} unused uploaded image(s)`);
}

// Widget types can export background({ http, configs }) to keep collecting data while nobody is looking
// (e.g. Steam player-count history). It runs every backgroundEvery seconds over all widgets of that type.
for (const t of widgetTypes.values()) {
  if (typeof t.background !== 'function') continue;
  let busy = false;
  const run = async () => {
    if (busy) return;
    const configs = q.all('SELECT config FROM widgets WHERE type = ?', t.type).map((r) => J(r.config));
    if (!configs.length) return;
    busy = true;
    try {
      await t.background({ http: httpLib, configs });
    } catch (e) {
      console.warn(`[${t.type}] background job failed: ${e.message}`);
    } finally {
      busy = false;
    }
  };
  setTimeout(run, 30_000).unref();
  setInterval(run, Math.max(60, Number(t.backgroundEvery) || 600) * 1000).unref();
}

// City search for location fields (weather etc.)
app.get('/api/geocode', requireUser, a(async (req, res) => {
  const country = /^[A-Za-z]{2}$/.test(req.query.country || '') ? String(req.query.country).toUpperCase() : undefined;
  try {
    res.json(await geocode(str(req.query.q, 120), { country }));
  } catch (e) {
    fail(502, e.message);
  }
}));

// ---------------------------------------------------------------- updates (Admin → Updates)
const updateInfo = () => ({
  enabled: updater.updatesEnabled, canRestart: updater.underLauncher, repo: updater.REPO, branch: updater.BRANCH,
  installed: updater.installed(), check: updater.cachedCheck(), status: updater.getStatus(),
});
app.get('/api/admin/update', requireAdmin, (req, res) => res.json(updateInfo()));
app.post('/api/admin/update/check', requireAdmin, a(async (req, res) => {
  if (!updater.updatesEnabled) fail(400, 'Updates are turned off (PORTICO_UPDATES=off)');
  try {
    await updater.check();
  } catch (e) {
    fail(502, e.message);
  }
  res.json(updateInfo());
}));
app.post('/api/admin/update/install', requireAdmin, (req, res) => {
  try {
    updater.startUpdate();
  } catch (e) {
    fail(400, e.message);
  }
  res.json(updateInfo());
});
app.post('/api/admin/update/rollback', requireAdmin, (req, res) => {
  if (!updater.installed().canRollBack) fail(400, 'There is no earlier version to go back to');
  try {
    updater.rollBack();
  } catch (e) {
    fail(400, e.message);
  }
  res.json({ ok: true });
});

// The public home page, if one is set and it's still shared publicly (it could have been unshared or deleted since).
function publicHomeId(site = getSettings()) {
  const id = site.publicDashboardId;
  return id && q.get("SELECT 1 FROM dashboard_shares WHERE dashboard_id = ? AND principal_type = 'public'", id) ? id : null;
}

// Earlier versions let you pick a public home page without sharing it, which left visitors on "Loading…".
{
  const id = getSettings().publicDashboardId;
  if (id && q.get('SELECT 1 FROM dashboards WHERE id = ?', id)) q.run("INSERT OR IGNORE INTO dashboard_shares(dashboard_id, principal_type, principal_id, level) VALUES(?, 'public', 0, 'view')", id);
}

// ---------------------------------------------------------------- static frontend & errors
app.use(express.static(path.join(ROOT, 'public'), { index: 'index.html', setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status === 500) console.error(err);
  // 502/503/504 carry a message about an upstream service (e.g. "Location search failed") – show it.
  res.status(status).json({ error: status === 500 ? 'Internal server error' : err.message });
});

// ---------------------------------------------------------------- first-run content
function seedWelcomeDashboard(ownerId) {
  const r = q.run(
    'INSERT INTO dashboards(owner_id, name, icon, theme, settings, sort, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)',
    ownerId, 'Home', '🏠', '{"mode":"inherit"}', '{}', 0, now(), now(),
  );
  const dash = Number(r.lastInsertRowid);
  const add = (type, title, x, y, w, h, config, style = {}) =>
    q.run('INSERT INTO widgets(dashboard_id, type, title, x, y, w, h, style, config, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      dash, type, title, x, y, w, h, JSON.stringify(style), JSON.stringify(config), now(), now());
  add('clock', '', 0, 0, 4, 2, { hour12: true, showDate: true }, { hideTitle: true });
  add('search', '', 4, 0, 8, 2, { engine: 'duckduckgo', placeholder: 'Search the web…' }, { hideTitle: true, transparent: true });
  add('notes', 'Welcome to Portico 👋', 0, 2, 5, 4, {
    text: '**Click ✏️ Edit** (top right) to move, resize and configure widgets.\n\n- Add API stats, service status checks and bookmarks\n- Connect an SSO provider in **Admin → App sources** to fill the app launcher (the ⠿ button)\n- Share dashboards with users or groups from the **Share** button\n- Change colors in **Profile** or per-dashboard in **Dashboard settings**',
  });
  add('bookmarks', 'Links', 5, 2, 4, 4, {
    layout: 'grid', newTab: true,
    items: [
      { name: 'GitHub', url: 'https://github.com', icon: 'github' },
      { name: 'Proxmox', url: 'https://proxmox.local:8006', icon: 'proxmox' },
      { name: 'TrueNAS', url: 'https://truenas.local', icon: 'truenas' },
      { name: 'Home Assistant', url: 'http://homeassistant.local:8123', icon: 'home-assistant' },
    ],
  });
  add('host-stats', 'This server', 9, 2, 3, 4, { refresh: 10 });
}

const PORT = Number(process.env.PORT) || 28417;
app.listen(PORT, process.env.HOST || '0.0.0.0', () => {
  updater.startAutoCheck();
  console.log(`Portico ${VERSION} listening on http://${process.env.HOST || '0.0.0.0'}:${PORT}  (data: ${DATA_DIR})`);
});
