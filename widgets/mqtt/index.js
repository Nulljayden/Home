// MQTT: show values from topics and publish commands (Zigbee2MQTT, Tasmota, ESPHome, Frigate, anything).
import mqtt from 'mqtt';

const clients = new Map(); // one connection per broker+user, shared by all MQTT widgets

function getClient(c) {
  const key = `${c.broker}|${c.username || ''}`;
  let entry = clients.get(key);
  if (entry && entry.password !== (c.password || '')) {
    entry.client.end(true);
    entry = null;
  }
  if (!entry) {
    const client = mqtt.connect(c.broker, {
      username: c.username || undefined, password: c.password || undefined,
      clientId: `portico_${Math.random().toString(16).slice(2, 10)}`, reconnectPeriod: 5000, connectTimeout: 8000,
      rejectUnauthorized: c.insecure === false,
    });
    entry = { client, password: c.password || '', values: new Map(), subs: new Set(), error: null };
    client.on('message', (topic, payload) => entry.values.set(topic, { payload: payload.toString(), ts: Date.now() }));
    client.on('error', (e) => (entry.error = e.message));
    client.on('connect', () => {
      entry.error = null;
      for (const t of entry.subs) client.subscribe(t);
    });
    clients.set(key, entry);
  }
  return entry;
}

async function ready(entry) {
  if (entry.client.connected) return;
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(entry.error || 'Could not connect to the MQTT broker')), 8000);
    entry.client.once('connect', () => { clearTimeout(t); resolve(); });
  });
}

function readPath(payload, path) {
  if (!path) return payload;
  try {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), JSON.parse(payload));
  } catch {
    return undefined;
  }
}

export default {
  type: 'mqtt',
  name: 'MQTT',
  icon: 'mqtt',
  category: 'Smart home',
  keywords: 'zigbee2mqtt mosquitto iot sensors',
  description: 'Show values from MQTT topics and publish on/off or button commands – works with Zigbee2MQTT, Tasmota and more.',
  defaultSize: { w: 4, h: 3 },
  refresh: 5,
  schema: [
    { key: 'broker', label: 'Broker URL', type: 'url', required: true, default: 'mqtt://mosquitto:1883', help: 'mqtt://, mqtts://, ws:// or wss://' },
    { key: 'username', label: 'Username', type: 'text' },
    { key: 'password', label: 'Password', type: 'secret' },
    { key: 'items', label: 'Items', type: 'list', addLabel: 'Add item', help: 'Zigbee2MQTT example: topic zigbee2mqtt/Lamp, JSON path state, command topic zigbee2mqtt/Lamp/set, ON payload {"state":"ON"}', fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'kind', label: 'Type', type: 'select', default: 'value', options: [['value', 'Show value'], ['switch', 'On/off switch'], ['button', 'Button']] },
      { key: 'topic', label: 'State topic', type: 'text', placeholder: 'home/sensor/temp' },
      { key: 'path', label: 'JSON path (optional)', type: 'text', placeholder: 'temperature' },
      { key: 'unit', label: 'Unit', type: 'text' },
      { key: 'commandTopic', label: 'Command topic (switch/button)', type: 'text' },
      { key: 'payloadOn', label: 'ON / button payload', type: 'text', default: 'ON' },
      { key: 'payloadOff', label: 'OFF payload', type: 'text', default: 'OFF' },
      { key: 'icon', label: 'Icon', type: 'icon' },
    ] },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
    { key: 'insecure', label: 'Ignore TLS certificate errors (mqtts)', type: 'checkbox', default: true },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 5, min: 2 },
  ],
  async fetch(c) {
    if (!c.broker) throw new Error('Set the broker URL');
    const entry = getClient(c);
    await ready(entry);
    let fresh = false;
    for (const it of c.items || []) {
      if (it.topic && !entry.subs.has(it.topic)) {
        entry.subs.add(it.topic);
        entry.client.subscribe(it.topic);
        fresh = true;
      }
    }
    if (fresh) await new Promise((r) => setTimeout(r, 800)); // give retained messages a moment
    return {
      items: (c.items || []).map((it, i) => {
        const msg = it.topic ? entry.values.get(it.topic) : null;
        const raw = msg ? readPath(msg.payload, it.path) : undefined;
        const base = { id: String(i), name: it.name, icon: it.icon };
        if (it.kind === 'button') return { ...base, kind: 'button', icon: it.icon || '🔲', buttonLabel: 'Send' };
        if (it.kind === 'switch') {
          const onVal = readPath(it.payloadOn || 'ON', it.path) ?? it.payloadOn;
          const on = raw !== undefined && String(raw).toUpperCase() === String(onVal ?? 'ON').toUpperCase();
          return { ...base, kind: 'toggle', on, status: msg ? undefined : undefined, sub: msg ? (on ? 'On' : 'Off') : 'No state yet' };
        }
        return { ...base, kind: 'value', icon: it.icon || '📈', value: raw === undefined ? '–' : typeof raw === 'object' ? JSON.stringify(raw) : raw, unit: it.unit };
      }),
    };
  },
  async action(c, { item, action }) {
    const it = (c.items || [])[Number(item)];
    if (!it || it.kind === 'value') throw new Error('Not on this widget');
    const entry = getClient(c);
    await ready(entry);
    const topic = it.commandTopic || it.topic;
    if (!topic) throw new Error('No command topic set');
    let payload = it.payloadOn || 'ON';
    if (action === 'toggle') {
      const msg = entry.values.get(it.topic);
      const onVal = readPath(it.payloadOn || 'ON', it.path) ?? it.payloadOn;
      const isOn = msg && String(readPath(msg.payload, it.path)).toUpperCase() === String(onVal ?? 'ON').toUpperCase();
      payload = isOn ? it.payloadOff || 'OFF' : it.payloadOn || 'ON';
    }
    await new Promise((res, rej) => entry.client.publish(topic, payload, (e) => (e ? rej(e) : res())));
    await new Promise((r) => setTimeout(r, 400));
  },
};
