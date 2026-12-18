// Loads widget types and app-source types from disk.
//   Built-in:  ./widgets/<type>/index.js (+ client.js, style.css)   ./appsources/<type>.js
//   Plugins:   $DATA_DIR/plugins/widgets/<type>/...                 $DATA_DIR/plugins/appsources/<type>.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DATA_DIR } from './db.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const widgetTypes = new Map();
export const appSourceTypes = new Map();
export const integrations = new Map(); // catalog entries used by the "integration" widget
export const MASK = '__portico_secret__';

const subdirs = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name)) : []);
const jsFiles = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f)) : []);

export async function loadRegistry() {
  for (const dir of [...subdirs(path.join(ROOT, 'widgets')), ...subdirs(path.join(DATA_DIR, 'plugins', 'widgets'))]) {
    const file = path.join(dir, 'index.js');
    if (!fs.existsSync(file)) continue;
    try {
      const mod = (await import(pathToFileURL(file))).default;
      if (!mod?.type) throw new Error('missing "type"');
      mod.dir = dir;
      mod.hasCss = fs.existsSync(path.join(dir, 'style.css'));
      widgetTypes.set(mod.type, mod);
    } catch (e) {
      console.error(`[widgets] failed to load ${dir}: ${e.message}`);
    }
  }
  for (const file of [...jsFiles(path.join(ROOT, 'appsources')), ...jsFiles(path.join(DATA_DIR, 'plugins', 'appsources'))]) {
    try {
      const mod = (await import(pathToFileURL(file))).default;
      if (!mod?.type) throw new Error('missing "type"');
      appSourceTypes.set(mod.type, mod);
    } catch (e) {
      console.error(`[appsources] failed to load ${file}: ${e.message}`);
    }
  }
  for (const file of [...jsFiles(path.join(ROOT, 'integrations')), ...jsFiles(path.join(DATA_DIR, 'plugins', 'integrations'))]) {
    try {
      const list = (await import(pathToFileURL(file))).default;
      for (const entry of Array.isArray(list) ? list : [list]) {
        if (!entry?.id) throw new Error('entry missing "id"');
        integrations.set(entry.id, entry);
      }
    } catch (e) {
      console.error(`[integrations] failed to load ${file}: ${e.message}`);
    }
  }
  console.log(`Loaded ${widgetTypes.size} widget types, ${integrations.size} integrations, ${appSourceTypes.size} app source types`);
}

// Field added to every widget that has buttons/switches.
export const CONTROL_FIELD = {
  key: 'controlLevel', label: 'Who can use the buttons / switches', type: 'select', default: 'view',
  options: [['view', 'Anyone signed in who can see this dashboard'], ['edit', 'Only people who can edit this dashboard']],
};

// The settings schema for one widget. Most types have a fixed schema; the "integration" type
// has one per catalog entry (schemaFor).
export function schemaOf(t, config = {}) {
  if (!t) return [];
  const base = typeof t.schemaFor === 'function' ? t.schemaFor(config) : t.schema || [];
  return t.action && !t.schemaFor ? [...base, CONTROL_FIELD] : base;
}

export const publicWidgetType = (t) => ({
  type: t.type,
  name: t.name || t.type,
  description: t.description || '',
  category: t.category || 'Other',
  keywords: t.keywords || '',
  icon: t.icon || '🧩',
  defaultSize: t.defaultSize || { w: 4, h: 3 },
  minSize: t.minSize || { w: 1, h: 1 },
  schema: schemaOf(t),
  presets: t.presets || [],
  refresh: t.refresh || 0,
  hasFetch: typeof t.fetch === 'function',
  hasAction: typeof t.action === 'function',
  hasStream: typeof t.stream === 'function',
  testable: !!t.testable,
  hidden: !!t.hidden,
  catalog: typeof t.catalog === 'function' ? t.catalog() : undefined,
  css: t.hasCss,
});
export const publicSourceType = (t) => ({ type: t.type, name: t.name || t.type, description: t.description || '', schema: t.schema || [] });

// Secret fields never leave the server; the browser sees a placeholder instead.
export function maskConfig(config, schema = []) {
  const out = { ...config };
  for (const f of schema) if (f.type === 'secret' && out[f.key]) out[f.key] = MASK;
  return out;
}
// A kept (masked) secret is only re-used if every URL field still points at the same origin –
// otherwise someone with edit rights could redirect the stored token to a server they control.
const origin = (u) => {
  try {
    const x = new URL(String(u).replaceAll('{username}', '').replaceAll('{email}', ''));
    return `${x.protocol}//${x.host}${x.protocol === 'unix:' ? x.pathname : ''}`;
  } catch {
    return '';
  }
};
// Every origin referenced by url fields, including url fields inside list rows.
function origins(config = {}, schema = []) {
  const set = new Set();
  for (const f of schema) {
    if ((f.type === 'url' || f.type === 'image') && config[f.key] && /^[a-z][a-z0-9+.-]*:\/\//i.test(config[f.key])) set.add(origin(config[f.key]));
    if (f.type === 'list' && Array.isArray(config[f.key])) for (const row of config[f.key]) for (const o of origins(row, f.fields || [])) set.add(o);
  }
  return set;
}
export function mergeSecrets(incoming, stored = {}, schema = []) {
  const out = { ...incoming };
  const before = origins(stored, schema);
  const sameTarget = schema.filter((f) => f.type === 'url').every((f) => origin(out[f.key]) === origin(stored[f.key]))
    && [...origins(out, schema)].every((o) => before.has(o));
  for (const f of schema) {
    if (f.type === 'secret' && out[f.key] === MASK) out[f.key] = sameTarget ? stored[f.key] ?? '' : '';
  }
  return out;
}
export const stripSecrets = (config, schema = []) => {
  const out = { ...config };
  for (const f of schema) if (f.type === 'secret') out[f.key] = '';
  return out;
};
