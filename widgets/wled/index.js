// WLED LED controllers (JSON API).
const strip = (u) => String(u || '').replace(/\/+$/, '');

async function device(d, http) {
  const r = await http.request(`${strip(d.url)}/json/state`, { timeout: 5000 });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  let presets = [];
  try {
    const p = await http.request(`${strip(d.url)}/presets.json`, { timeout: 5000 });
    presets = Object.entries(p.json || {}).filter(([k, v]) => k !== '0' && v?.n).map(([k, v]) => [k, v.n]);
  } catch {}
  return { state: r.json, presets };
}

export default {
  type: 'wled',
  name: 'WLED',
  icon: 'wled',
  category: 'Smart home',
  keywords: 'led strip lights esp',
  description: 'On/off, brightness and presets for WLED light strips.',
  defaultSize: { w: 4, h: 2 },
  refresh: 15,
  schema: [
    { key: 'devices', label: 'WLED devices', type: 'list', addLabel: 'Add device', fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'url', label: 'Address', type: 'url', required: true, placeholder: 'http://192.168.1.50' },
    ] },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
  ],
  async fetch(c, { http }) {
    return {
      items: await Promise.all((c.devices || []).map(async (d, i) => {
        try {
          const { state, presets } = await device(d, http);
          return { id: String(i), name: d.name, icon: '🌈', kind: 'toggle', on: !!state.on, level: state.on ? Math.round(state.bri / 2.55) : undefined, options: presets.length ? [['', '— Preset —'], ...presets] : undefined, value: state.ps > 0 ? String(state.ps) : '' };
        } catch {
          return { id: String(i), name: d.name, icon: '🌈', kind: 'toggle', status: 'unavailable' };
        }
      })),
    };
  },
  async action(c, { http, item, action, value }) {
    const d = (c.devices || [])[Number(item)];
    if (!d) throw new Error('Not on this widget');
    const body = action === 'toggle' ? { on: 't' } : action === 'level' ? { on: true, bri: Math.round(Number(value) * 2.55) } : action === 'select' && value ? { ps: Number(value) } : null;
    if (!body) return;
    const r = await http.request(`${strip(d.url)}/json/state`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
    if (!r.ok) throw new Error(`WLED: HTTP ${r.status}`);
  },
};
