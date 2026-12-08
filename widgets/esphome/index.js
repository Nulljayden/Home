// ESPHome devices with the web_server component (REST API).
const strip = (u) => String(u || '').replace(/\/+$/, '');
const authH = (c) => (c.username ? { Authorization: 'Basic ' + Buffer.from(`${c.username}:${c.password || ''}`).toString('base64') } : {});

export default {
  type: 'esphome',
  name: 'ESPHome',
  icon: 'esphome',
  category: 'Smart home',
  keywords: 'esp32 esp8266 sensors relays',
  description: 'Switches, lights, buttons, covers and sensors on ESPHome devices (needs web_server: in the device YAML).',
  defaultSize: { w: 4, h: 3 },
  refresh: 10,
  schema: [
    { key: 'entities', label: 'Entities', type: 'list', addLabel: 'Add entity', help: 'Entity = domain/object_id, e.g. switch/relay_1, light/porch, sensor/temperature, button/restart, cover/garage', fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'url', label: 'Device address', type: 'url', required: true, placeholder: 'http://esp-garage.local' },
      { key: 'entity', label: 'Entity', type: 'text', required: true, placeholder: 'switch/relay_1' },
      { key: 'icon', label: 'Icon', type: 'icon' },
    ] },
    { key: 'username', label: 'Username (if web_server auth is set)', type: 'text' },
    { key: 'password', label: 'Password', type: 'secret' },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
  ],
  async fetch(c, { http }) {
    return {
      items: await Promise.all((c.entities || []).map(async (e, i) => {
        const [domain] = String(e.entity).split('/');
        const base = { id: String(i), name: e.name, icon: e.icon };
        if (domain === 'button') return { ...base, kind: 'button', buttonLabel: 'Press', icon: e.icon || '🔲' };
        try {
          const r = await http.request(`${strip(e.url)}/${e.entity}`, { headers: authH(c), timeout: 5000 });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const s = r.json || {};
          if (['switch', 'light', 'fan'].includes(domain)) return { ...base, kind: 'toggle', on: s.state === 'ON', level: domain === 'light' && s.state === 'ON' && s.brightness != null ? Math.round(s.brightness / 2.55) : undefined };
          if (domain === 'cover') return { ...base, kind: 'buttons', sub: s.state, icon: e.icon || '🪟', buttons: [{ op: 'open', label: '▲' }, { op: 'stop', label: '■' }, { op: 'close', label: '▼' }] };
          return { ...base, kind: 'value', state: s.state ?? s.value, icon: e.icon || '📈' };
        } catch (err) {
          return { ...base, kind: 'value', status: 'unavailable', sub: err.message };
        }
      })),
    };
  },
  async action(c, { http, item, action, value }) {
    const e = (c.entities || [])[Number(item)];
    if (!e) throw new Error('Not on this widget');
    const [domain] = String(e.entity).split('/');
    let path = { toggle: 'toggle', press: 'press', open: 'open', close: 'close', stop: 'stop' }[action];
    if (action === 'level' && domain === 'light') path = `turn_on?brightness=${Math.round(Number(value) * 2.55)}`;
    if (!path) throw new Error('Unknown action');
    const r = await http.request(`${strip(e.url)}/${e.entity}/${path}`, { method: 'POST', headers: authH(c) });
    if (!r.ok) throw new Error(`ESPHome: HTTP ${r.status}`);
  },
};
