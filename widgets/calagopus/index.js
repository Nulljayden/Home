// Calagopus game server panel (https://calagopus.com) – client API with an API key.
// Endpoints used (from the panel's source):
//   GET  /api/client/servers?page&per_page[&other=true]       → { servers: { total, per_page, page, data: [ApiServer] } }
//   GET  /api/client/servers/nodes/{node}/resources           → { resources: { [serverUuid]: ResourceUsage } }  (one call per node)
//   GET  /api/client/servers/{server}/resources               → { resources: ResourceUsage }                    (fallback)
//   POST /api/client/servers/{server}/power   { action: start|stop|restart|kill }
//   POST /api/client/servers/{server}/command { command }
// ResourceUsage: memory_bytes, memory_limit_bytes, disk_bytes, cpu_absolute (% of one core), state, network.{rx,tx}_bytes, uptime (ms)
// Server limits are in MiB / percent, 0 = unlimited.

const POWER = ['start', 'stop', 'restart', 'kill'];

function api(c, http) {
  const base = String(c.url || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Set the panel URL');
  if (!c.apiKey) throw new Error('Add an API key (Account → API keys in Calagopus)');
  const headers = { Authorization: `Bearer ${c.apiKey}`, Accept: 'application/json' };
  return async (path, { method = 'GET', body } = {}) => {
    const r = await http.request(base + path, {
      method, insecure: c.insecure !== false, timeout: 15000,
      headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) throw new Error('The panel rejected the API key (401) – check it hasn’t expired or been deleted');
    if (r.status === 403) throw new Error(`Not allowed (403)${r.json?.errors?.[0] ? ': ' + r.json.errors[0] : ''} – check the API key’s permissions`);
    if (!r.ok) throw new Error(`Calagopus: HTTP ${r.status}${r.json?.errors?.[0] ? ' – ' + r.json.errors[0] : ''} (${path.split('?')[0]})`);
    return r.json ?? {};
  };
}

async function listServers(c, call) {
  const all = [];
  for (const other of c.includeOther ? [false, true] : [false]) {
    for (let page = 1; page <= 20; page++) {
      const j = await call(`/api/client/servers?page=${page}&per_page=100${other ? '&other=true' : ''}${c.search ? `&search=${encodeURIComponent(c.search)}` : ''}`);
      const p = j.servers || {};
      all.push(...(p.data || []));
      if (!p.data?.length || page * (p.per_page || 100) >= (p.total || 0)) break;
    }
  }
  const seen = new Set();
  return all.filter((s) => !seen.has(s.uuid) && seen.add(s.uuid));
}

// Picked servers (by uuid / short id / name), in the order they were picked.
function choose(c, servers) {
  const picked = (c.servers || []).map((x) => String(x.server || '').trim().toLowerCase()).filter(Boolean);
  let list = servers;
  if (picked.length) {
    list = picked.map((p) => servers.find((s) => [s.uuid, s.uuid_short, s.name].some((v) => String(v).toLowerCase() === p))).filter(Boolean);
  }
  if (c.hideSuspended !== false) list = list.filter((s) => !s.is_suspended);
  return list;
}

async function resources(list, call) {
  const out = {};
  const byNode = new Map();
  for (const s of list) byNode.set(s.node_uuid, [...(byNode.get(s.node_uuid) || []), s]);
  await Promise.all([...byNode.entries()].map(async ([node, servers]) => {
    try {
      Object.assign(out, (await call(`/api/client/servers/nodes/${node}/resources`)).resources || {});
    } catch {
      // Node-wide stats not allowed/available: ask per server.
      await Promise.all(servers.map(async (s) => {
        try { out[s.uuid] = (await call(`/api/client/servers/${s.uuid}/resources`)).resources; } catch (e) { out[s.uuid] = { error: e.message }; }
      }));
    }
  }));
  return out;
}

const mib = (n) => (n ? n * 1024 * 1024 : 0);
const pct = (v, max) => (max ? Math.min(999, (v / max) * 100) : null);

export default {
  type: 'calagopus',
  name: 'Calagopus servers',
  icon: '🦑',
  category: 'Infrastructure',
  keywords: 'game servers minecraft pterodactyl pelican wings panel calagopus',
  description: 'Game servers from a Calagopus panel: status, CPU, RAM, disk, network, uptime, with start/stop/restart and console command buttons.',
  defaultSize: { w: 6, h: 4 },
  minSize: { w: 2, h: 2 },
  refresh: 15,
  testable: true,
  schema: [
    { type: 'section', label: 'Connection' },
    { key: 'url', label: 'Panel URL', type: 'url', required: true, placeholder: 'https://panel.example.com' },
    { key: 'apiKey', label: 'API key', type: 'secret', required: true, help: 'In Calagopus: your account → API keys → Create (starts with c7sp_). Give it server read permissions, plus control/console if you want buttons.' },
    { key: 'insecure', label: 'Ignore TLS certificate errors (self-signed)', type: 'checkbox', default: true },

    { type: 'section', label: 'Which servers' },
    { key: 'servers', label: 'Only these servers (blank = all you can see)', type: 'list', addLabel: 'Add server', help: 'Click Test connection to list your servers, then click one to add it. Shown in this order.', fields: [
      { key: 'server', label: 'Server (name, short id or UUID)', type: 'text', required: true },
      { key: 'label', label: 'Display name (optional)', type: 'text' },
      { key: 'icon', label: 'Icon (optional)', type: 'icon' },
    ] },
    { key: 'search', label: 'Search filter (optional)', type: 'text', placeholder: 'e.g. survival' },
    { key: 'includeOther', label: 'Include servers I don’t own (admins: every server on the panel)', type: 'checkbox', default: false },
    { key: 'hideSuspended', label: 'Hide suspended servers', type: 'checkbox', default: true },
    { key: 'hideOffline', label: 'Hide offline servers', type: 'checkbox', default: false },
    { key: 'sort', label: 'Sort by', type: 'select', default: 'manual', options: [['manual', 'Order picked above / panel order'], ['name', 'Name'], ['status', 'Running first'], ['cpu', 'CPU (highest first)'], ['memory', 'Memory (highest first)'], ['node', 'Node']] },
    { key: 'limit', label: 'Max servers shown', type: 'number', default: 50, min: 1, max: 500 },

    { type: 'section', label: 'Look' },
    { key: 'layout', label: 'Layout', type: 'select', default: 'cards', options: [['cards', 'Cards with bars'], ['list', 'Compact list'], ['tiles', 'Status tiles (name + dot)'], ['summary', 'Summary only (totals)']] },
    { key: 'summary', label: 'Show a totals bar (running / offline, total CPU & RAM)', type: 'checkbox', default: true },
    { key: 'show', label: 'Details to show', type: 'checklist', default: ['cpu', 'memory', 'disk', 'uptime', 'address'], options: [
      ['cpu', 'CPU'], ['memory', 'Memory'], ['disk', 'Disk'], ['network', 'Network in/out'], ['uptime', 'Uptime'],
      ['address', 'Address (IP:port)'], ['node', 'Node'], ['location', 'Location + flag'], ['egg', 'Game / egg'], ['description', 'Description'],
    ] },
    { key: 'bars', label: 'Show usage as bars (otherwise numbers only)', type: 'checkbox', default: true },
    { key: 'cpuMode', label: 'CPU shown as', type: 'select', default: 'limit', options: [['limit', '% of the server’s CPU limit'], ['core', '% of one core (like the panel: 200% = 2 cores)']] },
    { key: 'warnAt', label: 'Highlight usage above (%)', type: 'number', default: 85, min: 1, max: 100 },
    { key: 'useIp', label: 'Address uses', type: 'select', default: 'alias', options: [['alias', 'IP alias / hostname when set'], ['ip', 'Raw IP']] },
    { key: 'addressHost', label: 'Override address host (optional)', type: 'text', placeholder: 'play.example.com – shown instead of the IP' },
    { key: 'openLink', label: 'Clicking a server opens it in the panel', type: 'checkbox', default: true },

    { type: 'section', label: 'Buttons' },
    { key: 'power', label: 'Power buttons', type: 'checklist', default: ['start', 'stop', 'restart'], options: [['start', 'Start'], ['stop', 'Stop'], ['restart', 'Restart'], ['kill', 'Kill']] },
    { key: 'confirmPower', label: 'Ask “are you sure?” before stop / restart / kill', type: 'checkbox', default: true },
    { key: 'commands', label: 'Console command buttons', type: 'list', addLabel: 'Add command', help: 'Sent to the server console, e.g. “say Restarting in 5 minutes”, “save-all”, “whitelist reload”.', fields: [
      { key: 'label', label: 'Button label', type: 'text', required: true },
      { key: 'command', label: 'Command', type: 'text', required: true },
      { key: 'only', label: 'Only on servers (optional, comma-separated names)', type: 'text' },
      { key: 'confirm', label: 'Ask first', type: 'checkbox' },
    ] },
    { key: 'copyAddress', label: 'Click the address to copy it', type: 'checkbox', default: true },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 15, min: 5 },
  ],

  async fetch(c, { http, test }) {
    const call = api(c, http);
    const servers = await listServers(c, call);
    if (test) {
      return {
        message: `Connected – ${servers.length} server${servers.length === 1 ? '' : 's'} found. Click one to show only that one (or add none to show all):`,
        suggest: { key: 'servers', items: servers.map((s) => ({ label: `${s.name} · ${s.node_name}${s.is_suspended ? ' (suspended)' : ''}`, item: { server: s.uuid_short || s.uuid, label: '', icon: '' } })) },
      };
    }
    let list = choose(c, servers);
    const res = list.length ? await resources(list, call) : {};
    const overrides = new Map((c.servers || []).map((x) => [String(x.server || '').trim().toLowerCase(), x]));
    let rows = list.map((s, i) => {
      const r = res[s.uuid] || {};
      const o = overrides.get(String(s.uuid_short).toLowerCase()) || overrides.get(s.uuid) || overrides.get(String(s.name).toLowerCase()) || {};
      const state = s.status ? s.status : s.is_suspended ? 'suspended' : s.is_transferring ? 'transferring' : r.state || (r.error ? 'unknown' : 'offline');
      const cpuLimit = s.limits?.cpu || 0;
      const a = s.allocation;
      const host = c.addressHost || (c.useIp !== 'ip' && a?.ip_alias) || a?.ip;
      return {
        i, uuid: s.uuid, short: s.uuid_short, name: o.label || s.name, icon: o.icon || null, state,
        description: s.description, egg: s.egg?.name, node: s.node_name, location: s.location_name, flag: s.location_flag,
        address: a ? `${host === '0.0.0.0' ? (new URL(c.url).hostname) : host}:${a.port}` : null,
        cpu: r.cpu_absolute ?? null,
        cpuPct: r.cpu_absolute == null ? null : c.cpuMode === 'core' ? r.cpu_absolute : cpuLimit ? pct(r.cpu_absolute, cpuLimit) : r.cpu_absolute,
        cpuLimit,
        memory: r.memory_bytes ?? null, memoryLimit: r.memory_limit_bytes || mib(s.limits?.memory),
        disk: r.disk_bytes ?? null, diskLimit: mib(s.limits?.disk),
        rx: r.network?.rx_bytes ?? null, tx: r.network?.tx_bytes ?? null,
        uptime: r.state === 'running' && r.uptime ? r.uptime : null,
        error: r.error || null, maintenance: s.node_maintenance_enabled,
      };
    });
    if (c.hideOffline) rows = rows.filter((r) => r.state !== 'offline');
    const by = {
      name: (a, b) => a.name.localeCompare(b.name),
      status: (a, b) => Number(b.state === 'running') - Number(a.state === 'running') || a.name.localeCompare(b.name),
      cpu: (a, b) => (b.cpuPct ?? -1) - (a.cpuPct ?? -1),
      memory: (a, b) => (b.memory ?? -1) - (a.memory ?? -1),
      node: (a, b) => a.node.localeCompare(b.node) || a.name.localeCompare(b.name),
    }[c.sort];
    if (by) rows.sort(by);
    const totals = {
      total: rows.length,
      running: rows.filter((r) => r.state === 'running').length,
      starting: rows.filter((r) => r.state === 'starting' || r.state === 'stopping').length,
      cpu: rows.reduce((t, r) => t + (r.cpu || 0), 0),
      memory: rows.reduce((t, r) => t + (r.memory || 0), 0),
      memoryLimit: rows.reduce((t, r) => t + (r.memoryLimit || 0), 0),
    };
    const commands = (c.commands || []).map((x, i) => ({ i, label: x.label, confirm: !!x.confirm, only: String(x.only || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean) }));
    return { panel: String(c.url).replace(/\/+$/, ''), rows: rows.slice(0, Number(c.limit) || 50), totals, commands };
  },

  async action(c, { http, item, action }) {
    const call = api(c, http);
    // Only servers this widget shows may be controlled.
    const target = choose(c, await listServers(c, call)).find((s) => s.uuid === item);
    if (!target) throw new Error('That server is not on this widget');
    if (POWER.includes(action)) {
      const allowed = Array.isArray(c.power) ? c.power : ['start', 'stop', 'restart'];
      if (!allowed.includes(action)) throw new Error(`The ${action} button is turned off for this widget`);
      await call(`/api/client/servers/${target.uuid}/power`, { method: 'POST', body: { action } });
      return { message: `${action[0].toUpperCase() + action.slice(1)} sent to ${target.name}` };
    }
    const m = String(action).match(/^command:(\d+)$/);
    const cmd = m && (c.commands || [])[Number(m[1])];
    if (!cmd) throw new Error('Unknown action');
    const only = String(cmd.only || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
    if (only.length && !only.some((o) => [target.name, target.uuid_short, target.uuid].some((v) => String(v).toLowerCase() === o))) throw new Error('That command is not enabled for this server');
    await call(`/api/client/servers/${target.uuid}/command`, { method: 'POST', body: { command: cmd.command } });
    return { message: `“${cmd.label}” sent to ${target.name}` };
  },
};
