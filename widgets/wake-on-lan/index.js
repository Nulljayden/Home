// Wake-on-LAN magic packets, with optional online check.
import dgram from 'node:dgram';

function magic(mac) {
  const hex = String(mac).replace(/[^0-9a-f]/gi, '');
  if (hex.length !== 12) throw new Error(`Invalid MAC address: ${mac}`);
  const m = Buffer.from(hex, 'hex');
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(m)]);
}
function send(packet, address, port) {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket('udp4');
    s.once('error', (e) => { s.close(); reject(e); });
    s.bind(() => {
      s.setBroadcast(true);
      s.send(packet, port, address, (e) => { s.close(); e ? reject(e) : resolve(); });
    });
  });
}

export default {
  type: 'wake-on-lan',
  name: 'Wake-on-LAN',
  icon: '⏻',
  category: 'Infrastructure',
  keywords: 'wol power on pc server',
  description: 'Wake up computers and servers, and show whether they’re online.',
  defaultSize: { w: 4, h: 2 },
  refresh: 30,
  schema: [
    { key: 'devices', label: 'Devices', type: 'list', addLabel: 'Add device', help: 'In Docker, Portico needs network_mode: host for broadcasts to reach your LAN.', fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'mac', label: 'MAC address', type: 'text', required: true, placeholder: 'AA:BB:CC:DD:EE:FF' },
      { key: 'broadcast', label: 'Broadcast address', type: 'text', default: '255.255.255.255' },
      { key: 'check', label: 'Online check URL (optional)', type: 'url', placeholder: 'http://192.168.1.10:8006' },
      { key: 'icon', label: 'Icon', type: 'icon' },
    ] },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
  ],
  async fetch(c, { http }) {
    return {
      items: await Promise.all((c.devices || []).map(async (d, i) => {
        const st = d.check ? await http.ping(d.check, { insecure: true, timeout: 4000 }) : null;
        return { id: String(i), name: d.name, icon: d.icon || '🖥️', kind: 'button', buttonLabel: 'Wake', on: st?.up, sub: st ? (st.up ? 'Online' : 'Offline') : d.mac };
      })),
    };
  },
  async action(c, { item }) {
    const d = (c.devices || [])[Number(item)];
    if (!d) throw new Error('Not on this widget');
    const p = magic(d.mac);
    await send(p, d.broadcast || '255.255.255.255', 9);
    await send(p, d.broadcast || '255.255.255.255', 7).catch(() => {});
  },
};
