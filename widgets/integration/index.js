// The integration engine. Every entry in ./integrations/*.js (and data/plugins/integrations/*.js)
// becomes a searchable item in "Add widget". An entry describes how to talk to one service:
//
//   {
//     id: 'sonarr', name: 'Sonarr', category: 'Media management', icon: 'sonarr',   // icon = dashboard-icons name / emoji / URL
//     description: '…', url: 'http://sonarr:8989',                                   // default URL
//     auth: { type: 'header', name: 'X-Api-Key', help: 'Settings → General' },       // none|header|bearer|basic|query|login
//     fields: [ …extra form fields… ],
//     stats: [ { key, label, get: '/api/v3/queue', path: 'totalRecords', format, unit, default } ],
//            // or fn: (json, config) => value instead of path; get may be a function(config)
//     fetch: async (config, api) => ({ statKey: value }),       // optional: replaces the stats requests
//     list: { label, fn: async (config, api) => [{ title, sub, right, progress, status }] },
//     actions: [ { key, label, run: async (config, api) => {} } ],
//   }
import { integrations, CONTROL_FIELD } from '../../server/registry.js';
import { getPath, cookieHeader } from '../../server/http.js';

const sessions = new Map(); // cached logins (cookies / tokens) per integration+URL+user

function authFields(a = { type: 'none' }) {
  const keyField = (label) => ({ key: 'apiKey', label: a.label || label, type: 'secret', required: !a.optional, help: a.help });
  switch (a.type) {
    case 'header':
    case 'query': return [keyField('API key')];
    case 'bearer': return [keyField('API token')];
    case 'basic':
    case 'login':
      return [
        { key: 'username', label: a.userLabel || 'Username', type: 'text', required: !a.optional, help: a.help },
        { key: 'password', label: a.label || 'Password', type: 'secret', required: !a.optional && a.passwordRequired !== false },
      ];
    case 'password': return [{ key: 'password', label: a.label || 'Password', type: 'secret', required: !a.optional, help: a.help }];
    default: return [];
  }
}

export function schemaForEntry(e) {
  const f = [
    { key: 'url', label: e.urlLabel || 'URL', type: 'url', required: true, default: e.url, placeholder: e.url, help: e.urlHelp },
    ...authFields(e.auth),
    ...(e.fields || []),
  ];
  if (e.stats?.length) {
    f.push({ key: 'stats', label: 'Values to show', type: 'checklist', options: e.stats.map((s) => [s.key, s.label]), default: e.stats.filter((s) => s.default !== false).map((s) => s.key) });
  }
  if (e.list) {
    f.push({ key: 'showList', label: e.list.label || 'Show details', type: 'checkbox', default: e.list.default !== false });
    f.push({ key: 'listLimit', label: 'Max rows', type: 'number', default: 5, min: 1, max: 50, showIf: { showList: true } });
  }
  if (e.actions?.length) {
    f.push({ key: 'showActions', label: 'Show buttons (' + e.actions.map((x) => x.label).join(', ') + ')', type: 'checkbox', default: true });
    f.push(CONTROL_FIELD);
  }
  f.push(
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Big number tiles'], ['list', 'Compact list']] },
    { key: 'openLink', label: 'Show a link to open the service', type: 'checkbox', default: true },
    { key: 'insecure', label: 'Ignore TLS certificate errors (self-signed)', type: 'checkbox', default: true },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: e.refresh || 60, min: 5 },
  );
  return f;
}

// The helper handed to entries: api.get('/path'), api.post('/path', body), api.req(path, opts), api.withSession(...)
function makeApi(e, cfg, http) {
  let base = String(cfg.url || e.url || '').trim().replace(/\/+$/, '');
  let socketPath;
  if (base.startsWith('unix://')) {
    socketPath = base.slice('unix://'.length);
    base = 'http://localhost';
  }
  const a = e.auth || { type: 'none' };
  const authHeaders = { ...(e.headers || {}) };
  const authQuery = {};
  const key = cfg.apiKey || '';
  if (a.type === 'header' && key) authHeaders[a.name] = (a.prefix || '') + key + (a.suffix || '');
  if (a.type === 'bearer' && key) authHeaders.Authorization = `Bearer ${key}`;
  if (a.type === 'query' && key) authQuery[a.name] = key;
  if (a.type === 'basic' && (cfg.username || cfg.password)) authHeaders.Authorization = 'Basic ' + Buffer.from(`${cfg.username || ''}:${cfg.password || ''}`).toString('base64');

  async function req(path, { method = 'GET', body, headers = {}, query = {}, raw = false, form, timeout } = {}) {
    const url = new URL(/^https?:\/\//.test(path) ? path : base + (path.startsWith('/') ? path : '/' + path));
    for (const [k, v] of Object.entries({ ...authQuery, ...query })) if (v !== undefined && v !== null) url.searchParams.set(k, v);
    const h = { ...authHeaders, ...headers };
    let payload = body;
    if (form) {
      payload = new URLSearchParams(form).toString();
      h['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (body !== undefined && typeof body !== 'string') {
      payload = JSON.stringify(body);
      h['Content-Type'] ??= 'application/json';
    }
    const r = await http.request(url.toString(), { method, headers: h, body: payload, insecure: cfg.insecure !== false, socketPath, timeout });
    if (raw) return r;
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${url.pathname}${r.json?.message ? ` – ${r.json.message}` : r.json?.error && typeof r.json.error === 'string' ? ` – ${r.json.error}` : ''}`);
    return r.json ?? r.text;
  }
  const sessKey = `${e.id}|${base}|${cfg.username || ''}`;
  return {
    base, cfg, http, req, cookieHeader,
    get: (p, o) => req(p, o),
    post: (p, body, o) => req(p, { ...o, method: 'POST', body }),
    // Log in once, cache the result (cookie / token) for 20 minutes, and log in again on 401/403.
    async withSession(login, use) {
      let s = sessions.get(sessKey);
      if (!s || Date.now() - s.t > 20 * 60 * 1000) {
        s = { v: await login(), t: Date.now() };
        sessions.set(sessKey, s);
      }
      try {
        return await use(s.v);
      } catch (err) {
        if (!/HTTP 40[13]/.test(err.message)) throw err;
        const v = await login();
        sessions.set(sessKey, { v, t: Date.now() });
        return use(v);
      }
    },
  };
}

const coerce = (v, s) => {
  if (s.format === 'text' || s.format === 'date') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return v;
};

export default {
  type: 'integration',
  name: 'Integration',
  icon: '🔌',
  hidden: true, // listed through its catalog instead
  defaultSize: { w: 4, h: 2 },
  refresh: 60,
  testable: true,
  catalog: () =>
    [...integrations.values()].map((e) => ({
      id: e.id, name: e.name, category: e.category || 'Other', icon: e.icon || '🔌', description: e.description || '',
      keywords: e.keywords || '', schema: [{ key: 'integration', type: 'hidden' }, ...schemaForEntry(e)], size: e.size, hasActions: Object.keys(e.actions || {}).length > 0,
    })),
  schemaFor: (config) => {
    const e = integrations.get(config?.integration);
    return e ? [{ key: 'integration', type: 'hidden' }, ...schemaForEntry(e)] : [];
  },
  async action(config, { action, http }) {
    const e = integrations.get(config.integration);
    const act = e?.actions?.find((x) => x.key === action);
    if (!act) throw new Error('Unknown action');
    if (config.showActions === false) throw new Error('Buttons are turned off for this widget');
    return act.run(config, makeApi(e, config, http));
  },
  async fetch(config, { http, test }) {
    const e = integrations.get(config.integration);
    if (!e) throw new Error(`Integration "${config.integration}" is not installed`);
    const api = makeApi(e, config, http);
    const wanted = new Set(Array.isArray(config.stats) ? config.stats : (e.stats || []).filter((s) => s.default !== false).map((s) => s.key));
    const errors = [];
    let values = {};
    const stats = (e.stats || []).filter((s) => wanted.has(s.key));

    if (e.fetch) {
      values = (await e.fetch(config, api)) || {};
    } else {
      const groups = new Map();
      for (const s of stats) {
        const path = typeof s.get === 'function' ? s.get(config) : s.get;
        const k = JSON.stringify([path, s.method || 'GET', s.body ?? null]);
        if (!groups.has(k)) groups.set(k, { path, method: s.method, body: typeof s.body === 'function' ? s.body(config) : s.body, stats: [] });
        groups.get(k).stats.push(s);
      }
      await Promise.all([...groups.values()].map(async (g) => {
        try {
          const json = await api.req(g.path, { method: g.method || 'GET', body: g.body });
          for (const s of g.stats) {
            try {
              values[s.key] = s.fn ? s.fn(json, config) : getPath(json, s.path);
            } catch (err) {
              errors.push(`${s.label}: ${err.message}`);
            }
          }
        } catch (err) {
          errors.push(err.message);
        }
      }));
      if (stats.length && errors.length && stats.every((s) => values[s.key] === undefined)) throw new Error(errors[0]);
    }

    let list = null;
    if (e.list && config.showList !== false) {
      try {
        list = ((await e.list.fn(config, api)) || []).slice(0, Number(config.listLimit) || 5);
      } catch (err) {
        errors.push(err.message);
      }
    }
    let link = typeof e.link === 'function' ? e.link(config) : api.base;
    if (config.openLink === false || e.link === false || String(config.url || '').startsWith('unix:')) link = null;
    return {
      name: e.name,
      icon: e.icon,
      values: stats.map((s) => ({
        key: s.key,
        label: (s.labelFrom && config[s.labelFrom]) || s.label,
        value: coerce(values[s.key] ?? null, s),
        format: (s.formatFrom && config[s.formatFrom]) || s.format || 'auto',
        unit: s.unit || '', decimals: s.decimals, warn: s.warn,
      })),
      list,
      listLabel: e.list?.label,
      actions: config.showActions !== false ? (e.actions || []).map((x) => ({ key: x.key, label: x.label, confirm: x.confirm })) : [],
      errors,
      link,
      ...(test ? { message: `Connected to ${e.name}` } : {}),
    };
  },
};
