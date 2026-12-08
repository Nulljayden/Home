// Home Assistant entities: lights, switches, covers, locks, climate, scenes, scripts, sensors…
const ICONS = {
  light: '💡', switch: '🔌', fan: '🌀', lock: '🔒', cover: '🪟', climate: '🌡️', media_player: '🎵', sensor: '📈',
  binary_sensor: '🔘', person: '🧑', device_tracker: '📍', scene: '🎬', script: '📜', automation: '🤖', camera: '📷',
  vacuum: '🧹', input_boolean: '🔘', weather: '⛅', sun: '☀️', button: '🔲', input_button: '🔲', number: '🎚️',
  input_number: '🎚️', select: '🔽', input_select: '🔽', siren: '🚨', humidifier: '💧', update: '⬆️', alarm_control_panel: '🛡️', water_heater: '♨️',
};
const TOGGLE = ['light', 'switch', 'fan', 'input_boolean', 'automation', 'siren', 'humidifier', 'remote', 'lock'];
const BINARY = {
  door: ['Open', 'Closed'], garage_door: ['Open', 'Closed'], window: ['Open', 'Closed'], opening: ['Open', 'Closed'],
  motion: ['Detected', 'Clear'], occupancy: ['Detected', 'Clear'], presence: ['Home', 'Away'], moisture: ['Wet', 'Dry'],
  smoke: ['Smoke!', 'Clear'], battery: ['Low', 'Normal'], connectivity: ['Connected', 'Disconnected'], plug: ['Plugged in', 'Unplugged'], lock: ['Unlocked', 'Locked'],
};

async function ha(c, http, path, body) {
  const base = String(c.url || '').replace(/\/+$/, '');
  const r = await http.request(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    insecure: c.insecure !== false,
  });
  if (r.status === 401) throw new Error('Home Assistant rejected the token');
  if (!r.ok) throw new Error(`Home Assistant: HTTP ${r.status}${r.text ? ' – ' + r.text.slice(0, 120) : ''}`);
  return r.json;
}

// Entity rows may use wildcards: "light.*", "switch.kitchen_*"
function expand(rows = [], states) {
  const out = [];
  for (const row of rows) {
    const pat = String(row.entity || '').trim();
    if (!pat) continue;
    if (pat.includes('*')) {
      const re = new RegExp('^' + pat.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
      for (const s of states) if (re.test(s.entity_id) && !out.some((o) => o.st.entity_id === s.entity_id)) out.push({ st: s, row: { ...row, name: '' } });
    } else {
      const st = states.find((s) => s.entity_id === pat);
      out.push({ st: st || { entity_id: pat, state: 'unavailable', attributes: {} }, row });
    }
  }
  return out;
}

function toItem({ st, row }) {
  const [domain] = st.entity_id.split('.');
  const a = st.attributes || {};
  const unit = a.unit_of_measurement || '';
  const it = { id: st.entity_id, name: row.name || a.friendly_name || st.entity_id, icon: row.icon || ICONS[domain] || '📟', status: ['unavailable', 'unknown'].includes(st.state) && domain !== 'scene' && domain !== 'button' ? 'unavailable' : undefined };
  if (TOGGLE.includes(domain)) {
    it.kind = 'toggle';
    it.on = domain === 'lock' ? st.state === 'unlocked' : st.state === 'on';
    if (domain === 'lock') it.sub = st.state === 'locked' ? 'Locked' : st.state === 'unlocked' ? 'Unlocked' : st.state;
    if (domain === 'light' && st.state === 'on' && a.brightness != null) it.level = Math.round(a.brightness / 2.55);
    if (domain === 'fan' && st.state === 'on' && a.percentage != null) it.sub = `On · ${a.percentage}%`;
    return it;
  }
  switch (domain) {
    case 'scene': case 'script': case 'button': case 'input_button':
      return { ...it, kind: 'button', buttonLabel: domain === 'scene' ? 'Activate' : 'Run', sub: domain === 'script' && st.state === 'on' ? 'Running…' : '' };
    case 'cover':
      return { ...it, kind: 'buttons', sub: `${st.state}${a.current_position != null ? ` · ${a.current_position}%` : ''}`, buttons: [{ op: 'open', label: '▲' }, { op: 'stop', label: '■' }, { op: 'close', label: '▼' }] };
    case 'media_player':
      return { ...it, kind: 'buttons', on: st.state === 'playing', sub: `${st.state}${a.media_title ? ' · ' + (a.media_artist ? a.media_artist + ' – ' : '') + a.media_title : ''}`, buttons: [{ op: 'prev', label: '⏮' }, { op: 'playpause', label: st.state === 'playing' ? '⏸' : '▶' }, { op: 'next', label: '⏭' }] };
    case 'vacuum':
      return { ...it, kind: 'buttons', sub: st.state, buttons: [{ op: 'start', label: '▶ Start' }, { op: 'dock', label: '⌂ Dock' }] };
    case 'climate': case 'water_heater':
      return { ...it, kind: 'climate', value: a.current_temperature, target: a.temperature, state: a.hvac_action || st.state, step: a.target_temp_step || (a.temperature % 1 ? 0.5 : 1), unit: '°' };
    case 'number': case 'input_number':
      return { ...it, kind: 'number', value: Number(st.state), min: a.min, max: a.max, step: a.step, unit };
    case 'select': case 'input_select':
      return { ...it, kind: 'select', value: st.state, options: a.options || [] };
    case 'alarm_control_panel':
      return { ...it, kind: 'buttons', sub: st.state.replace(/_/g, ' '), buttons: [{ op: 'arm_away', label: 'Away' }, { op: 'arm_home', label: 'Home' }, { op: 'disarm', label: 'Disarm', confirm: 'Disarm the alarm?' }] };
    case 'binary_sensor': {
      const labels = BINARY[a.device_class];
      return { ...it, kind: 'value', on: st.state === 'on', state: labels ? labels[st.state === 'on' ? 0 : 1] : st.state };
    }
    case 'person': case 'device_tracker':
      return { ...it, kind: 'value', on: st.state === 'home', state: st.state === 'home' ? 'Home' : st.state === 'not_home' ? 'Away' : st.state };
    default: {
      const n = Number(st.state);
      const v = st.state !== '' && !Number.isNaN(n) ? (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10) : st.state;
      return { ...it, kind: 'value', value: v, unit };
    }
  }
}

export default {
  type: 'home-assistant',
  name: 'Home Assistant',
  icon: 'home-assistant',
  category: 'Smart home',
  keywords: 'hass ha lights switches climate covers scenes',
  description: 'Control lights, switches, covers, locks, climate, media, scenes and scripts, and show any sensor.',
  defaultSize: { w: 6, h: 3 },
  refresh: 10,
  testable: true,
  schema: [
    { key: 'url', label: 'Home Assistant URL', type: 'url', required: true, default: 'http://homeassistant.local:8123' },
    { key: 'token', label: 'Long-lived access token', type: 'secret', required: true, help: 'Your HA profile → Security → Long-lived access tokens → Create token' },
    {
      key: 'entities', label: 'Entities', type: 'list', addLabel: 'Add entity',
      help: 'Click “Test connection” to list every entity and click to add. Wildcards work: light.* adds all lights.',
      fields: [
        { key: 'entity', label: 'Entity ID', type: 'text', required: true, placeholder: 'light.living_room' },
        { key: 'name', label: 'Name (optional)', type: 'text' },
        { key: 'icon', label: 'Icon (optional)', type: 'icon' },
      ],
    },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
    { key: 'insecure', label: 'Ignore TLS certificate errors', type: 'checkbox', default: true },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 10, min: 3 },
  ],
  async fetch(c, { http, test }) {
    if (!c.url || !c.token) throw new Error('Set the URL and token');
    const states = await ha(c, http, '/api/states');
    const items = expand(c.entities, states).map(toItem);
    if (!test) return { items };
    return {
      items, message: `Connected – ${states.length} entities found. Click one to add it:`,
      suggest: {
        key: 'entities',
        items: states.filter((s) => !['zone', 'event', 'conversation', 'tts', 'stt'].includes(s.entity_id.split('.')[0]))
          .sort((x, y) => x.entity_id.localeCompare(y.entity_id))
          .map((s) => ({ label: `${s.entity_id}  ·  ${s.attributes?.friendly_name || ''}  (${s.state})`, item: { entity: s.entity_id } })),
      },
    };
  },
  async action(c, { http, item, action, value }) {
    const states = await ha(c, http, '/api/states');
    const target = expand(c.entities, states).find((x) => x.st.entity_id === item);
    if (!target) throw new Error('That entity is not on this widget');
    const [domain] = item.split('.');
    const call = (svc, extra = {}) => ha(c, http, `/api/services/${svc}`, { entity_id: item, ...extra });
    switch (action) {
      case 'toggle':
        if (domain === 'lock') return call(target.st.state === 'locked' ? 'lock/unlock' : 'lock/lock');
        return call(`${domain}/toggle`);
      case 'level': return call('light/turn_on', { brightness_pct: Math.max(1, Math.min(100, Number(value))) });
      case 'press': return call({ scene: 'scene/turn_on', script: 'script/turn_on', button: 'button/press', input_button: 'input_button/press' }[domain]);
      case 'open': return call('cover/open_cover');
      case 'close': return call('cover/close_cover');
      case 'stop': return call('cover/stop_cover');
      case 'prev': return call('media_player/media_previous_track');
      case 'next': return call('media_player/media_next_track');
      case 'playpause': return call('media_player/media_play_pause');
      case 'start': return call('vacuum/start');
      case 'dock': return call('vacuum/return_to_base');
      case 'arm_away': return call('alarm_control_panel/alarm_arm_away');
      case 'arm_home': return call('alarm_control_panel/alarm_arm_home');
      case 'disarm': return call('alarm_control_panel/alarm_disarm');
      case 'set':
        if (domain === 'climate' || domain === 'water_heater') return call(`${domain}/set_temperature`, { temperature: Number(value) });
        return call(`${domain}/set_value`, { value: Number(value) });
      case 'select': return call(`${domain}/select_option`, { option: String(value) });
      default: throw new Error('Unknown action');
    }
  },
};
