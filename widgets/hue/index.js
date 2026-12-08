// Philips Hue bridge (local API v1): lights and rooms.
const base = (c) => `${String(c.url || '').replace(/\/+$/, '')}/api`;

async function hue(c, http, path, method = 'GET', body) {
  const r = await http.request(`${base(c)}/${c.apiKey}${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'Content-Type': 'application/json' }, insecure: true });
  if (!r.ok) throw new Error(`Hue bridge: HTTP ${r.status}`);
  const err = Array.isArray(r.json) && r.json.find((x) => x.error);
  if (err) throw new Error(`Hue: ${err.error.description}`);
  return r.json;
}

const wanted = (c, name) => {
  const list = String(c.include || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return !list.length || list.includes(name.toLowerCase());
};

async function items(c, http) {
  const out = [];
  const show = c.show || 'rooms';
  if (show !== 'lights') {
    for (const [id, g] of Object.entries(await hue(c, http, '/groups'))) {
      if (!['Room', 'Zone'].includes(g.type) || !wanted(c, g.name)) continue;
      out.push({ id: `group:${id}`, name: g.name, icon: g.type === 'Zone' ? '🗺️' : '🏠', kind: 'toggle', on: !!g.state?.any_on, level: g.state?.any_on && g.action?.bri != null ? Math.round(g.action.bri / 2.54) : undefined });
    }
  }
  if (show !== 'rooms') {
    for (const [id, l] of Object.entries(await hue(c, http, '/lights'))) {
      if (!wanted(c, l.name)) continue;
      out.push({ id: `light:${id}`, name: l.name, icon: '💡', kind: 'toggle', on: !!l.state?.on, level: l.state?.on && l.state?.bri != null ? Math.round(l.state.bri / 2.54) : undefined, status: l.state?.reachable === false ? 'unavailable' : undefined });
    }
  }
  return out;
}

export default {
  type: 'hue',
  name: 'Philips Hue',
  icon: 'philips-hue',
  category: 'Smart home',
  keywords: 'lights bridge zigbee',
  description: 'Turn Hue rooms, zones and lights on/off and dim them, straight from the bridge.',
  defaultSize: { w: 6, h: 3 },
  refresh: 10,
  testable: true,
  schema: [
    { key: 'url', label: 'Bridge address', type: 'url', required: true, placeholder: 'http://192.168.1.20' },
    { key: 'apiKey', label: 'Bridge API key (username)', type: 'secret', help: 'Leave empty, press the round button on the bridge, then click “Test connection” within 30 seconds – a key is created for you.' },
    { key: 'show', label: 'Show', type: 'select', default: 'rooms', options: [['rooms', 'Rooms & zones'], ['lights', 'Individual lights'], ['both', 'Both']] },
    { key: 'include', label: 'Only these (comma-separated names)', type: 'text', placeholder: 'Blank = all' },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 10, min: 3 },
  ],
  async fetch(c, { http, test }) {
    if (!c.apiKey) {
      if (!test) throw new Error('Not paired yet – open the widget settings and click Test connection');
      const r = await http.request(base(c), { method: 'POST', body: JSON.stringify({ devicetype: 'portico#dashboard' }), headers: { 'Content-Type': 'application/json' } });
      const ok = r.json?.[0]?.success?.username;
      if (!ok) throw new Error(r.json?.[0]?.error?.description || 'Pairing failed – press the bridge button first');
      return { message: `Paired! Copy this key into “Bridge API key” and save: ${ok}`, items: [] };
    }
    return { items: await items(c, http) };
  },
  async action(c, { http, item, action, value }) {
    const list = await items(c, http);
    const it = list.find((x) => x.id === item);
    if (!it) throw new Error('Not on this widget');
    const [kind, id] = item.split(':');
    const path = kind === 'group' ? `/groups/${id}/action` : `/lights/${id}/state`;
    if (action === 'toggle') return hue(c, http, path, 'PUT', { on: !it.on });
    if (action === 'level') return hue(c, http, path, 'PUT', { on: true, bri: Math.max(1, Math.min(254, Math.round(Number(value) * 2.54))) });
    throw new Error('Unknown action');
  },
};
