// Tasmota devices over HTTP (cm?cmnd=…).
const strip = (u) => String(u || '').replace(/\/+$/, '');

async function cmnd(d, c, http, command) {
  const u = new URL(`${strip(d.url)}/cm`);
  u.searchParams.set('cmnd', command);
  if (c.username) {
    u.searchParams.set('user', c.username);
    u.searchParams.set('password', c.password || '');
  }
  const r = await http.request(u.toString(), { timeout: 5000 });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (r.json?.WARNING) throw new Error(r.json.WARNING);
  return r.json;
}

export default {
  type: 'tasmota',
  name: 'Tasmota',
  icon: 'tasmota',
  category: 'Smart home',
  keywords: 'plug relay sonoff esp',
  description: 'Switch Tasmota plugs/relays and show their power usage.',
  defaultSize: { w: 4, h: 2 },
  refresh: 10,
  schema: [
    { key: 'devices', label: 'Tasmota devices', type: 'list', addLabel: 'Add device', fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'url', label: 'Address', type: 'url', required: true, placeholder: 'http://192.168.1.70' },
      { key: 'relay', label: 'Relay # (blank = 1)', type: 'number', min: 1 },
      { key: 'icon', label: 'Icon', type: 'icon' },
    ] },
    { key: 'showPower', label: 'Show power usage (energy-monitoring plugs)', type: 'checkbox', default: true },
    { key: 'username', label: 'Web username (if set)', type: 'text' },
    { key: 'password', label: 'Web password', type: 'secret' },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
  ],
  async fetch(c, { http }) {
    return {
      items: await Promise.all((c.devices || []).map(async (d, i) => {
        const n = d.relay ? Number(d.relay) : '';
        const base = { id: String(i), name: d.name, icon: d.icon || '🔌', kind: 'toggle' };
        try {
          const p = await cmnd(d, c, http, `Power${n}`);
          const on = String(Object.values(p)[0]).toUpperCase() === 'ON';
          let power = null;
          if (c.showPower !== false) {
            try { power = (await cmnd(d, c, http, 'Status 10')).StatusSNS?.ENERGY?.Power; } catch {}
          }
          return { ...base, on, sub: `${on ? 'On' : 'Off'}${typeof power === 'number' ? ` · ${power} W` : ''}` };
        } catch (e) {
          return { ...base, status: 'unavailable', sub: e.message };
        }
      })),
    };
  },
  async action(c, { http, item, action }) {
    const d = (c.devices || [])[Number(item)];
    if (!d || action !== 'toggle') throw new Error('Not on this widget');
    await cmnd(d, c, http, `Power${d.relay ? Number(d.relay) : ''} TOGGLE`);
  },
};
