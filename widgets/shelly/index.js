// Shelly relays/plugs, Gen1 and Gen2+ (Plus/Pro/Gen3/Gen4), with power readings.
const strip = (u) => String(u || '').replace(/\/+$/, '');
const genCache = new Map();

function auth(c) {
  return c.username ? { Authorization: 'Basic ' + Buffer.from(`${c.username}:${c.password || ''}`).toString('base64') } : {};
}
async function gen(d, c, http) {
  if (genCache.has(d.url)) return genCache.get(d.url);
  const r = await http.request(`${strip(d.url)}/shelly`, { timeout: 5000 });
  const g = r.json?.gen >= 2 ? 2 : 1;
  genCache.set(d.url, g);
  return g;
}
async function get(d, c, http, path) {
  const r = await http.request(strip(d.url) + path, { headers: auth(c), timeout: 5000 });
  if (r.status === 401) throw new Error('Authentication required (Gen2+ devices with a password are not supported – disable auth or use Home Assistant)');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json;
}

export default {
  type: 'shelly',
  name: 'Shelly',
  icon: 'shelly',
  category: 'Smart home',
  keywords: 'relay plug switch power',
  description: 'Switch Shelly relays and plugs on/off and see their power draw.',
  defaultSize: { w: 4, h: 2 },
  refresh: 10,
  schema: [
    { key: 'devices', label: 'Shelly devices', type: 'list', addLabel: 'Add device', fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'url', label: 'Address', type: 'url', required: true, placeholder: 'http://192.168.1.60' },
      { key: 'channel', label: 'Channel', type: 'number', default: 0, min: 0 },
      { key: 'icon', label: 'Icon', type: 'icon' },
    ] },
    { key: 'username', label: 'Username (Gen1 only, if set)', type: 'text' },
    { key: 'password', label: 'Password', type: 'secret' },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
  ],
  async fetch(c, { http }) {
    return {
      items: await Promise.all((c.devices || []).map(async (d, i) => {
        const ch = Number(d.channel) || 0;
        const base = { id: String(i), name: d.name, icon: d.icon || '🔌', kind: 'toggle' };
        try {
          if ((await gen(d, c, http)) >= 2) {
            const s = await get(d, c, http, `/rpc/Switch.GetStatus?id=${ch}`);
            return { ...base, on: !!s.output, sub: `${s.output ? 'On' : 'Off'}${s.apower != null ? ` · ${Math.round(s.apower)} W` : ''}` };
          }
          const s = await get(d, c, http, '/status');
          const relay = s.relays?.[ch];
          const power = s.meters?.[ch]?.power ?? s.emeters?.[ch]?.power;
          return { ...base, on: !!relay?.ison, sub: `${relay?.ison ? 'On' : 'Off'}${power != null ? ` · ${Math.round(power)} W` : ''}` };
        } catch (e) {
          return { ...base, status: 'unavailable', sub: e.message };
        }
      })),
    };
  },
  async action(c, { http, item, action }) {
    const d = (c.devices || [])[Number(item)];
    if (!d || action !== 'toggle') throw new Error('Not on this widget');
    const ch = Number(d.channel) || 0;
    if ((await gen(d, c, http)) >= 2) await get(d, c, http, `/rpc/Switch.Toggle?id=${ch}`);
    else await get(d, c, http, `/relay/${ch}?turn=toggle`);
  },
};
