// Smart home, energy, cameras, 3D printing (read-only stats; the control widgets live in ./widgets)
import { count, sum, ago } from '../server/catalog-helpers.js';

const HA_AUTH = { type: 'bearer', label: 'Long-lived access token', help: 'Home Assistant → your profile → Security → Long-lived access tokens → Create' };

export default [
  {
    id: 'homeassistant-summary', name: 'Home Assistant – summary', icon: 'home-assistant', category: 'Smart home', keywords: 'hass ha lights',
    description: 'Lights on, switches on, people home, unavailable entities. Use the “Home Assistant” control widget to flip things.',
    url: 'http://homeassistant.local:8123', auth: HA_AUTH,
    stats: [
      { key: 'lights', label: 'Lights on', get: '/api/states', fn: (j) => count(j, (e) => e.entity_id.startsWith('light.') && e.state === 'on') },
      { key: 'switches', label: 'Switches on', get: '/api/states', fn: (j) => count(j, (e) => e.entity_id.startsWith('switch.') && e.state === 'on') },
      { key: 'home', label: 'People home', get: '/api/states', fn: (j) => count(j, (e) => e.entity_id.startsWith('person.') && e.state === 'home') },
      { key: 'unavailable', label: 'Unavailable', get: '/api/states', fn: (j) => count(j, (e) => e.state === 'unavailable'), default: false },
      { key: 'updates', label: 'Updates', get: '/api/states', fn: (j) => count(j, (e) => e.entity_id.startsWith('update.') && e.state === 'on') },
    ],
  },
  {
    id: 'homeassistant-template', name: 'Home Assistant – template', icon: 'home-assistant', category: 'Smart home', keywords: 'hass ha jinja',
    description: 'Show the output of any Home Assistant template, e.g. {{ states("sensor.outdoor_temp") }}°.',
    url: 'http://homeassistant.local:8123', auth: HA_AUTH,
    fields: [
      { key: 'template', label: 'Template', type: 'textarea', required: true, placeholder: '{{ states("sensor.power") }} W' },
      { key: 'label', label: 'Label', type: 'text' },
    ],
    stats: [{ key: 'value', label: 'Value', format: 'text', labelFrom: 'label' }],
    async fetch(c, api) {
      return { value: String(await api.post('/api/template', { template: c.template })).trim() };
    },
  },
  {
    id: 'frigate', name: 'Frigate NVR', icon: 'frigate', category: 'Smart home', keywords: 'cameras nvr detection',
    description: 'Cameras, detector speed and today’s events, with a recent-events list.',
    url: 'http://frigate:5000', auth: { type: 'none' },
    stats: [
      { key: 'cameras', label: 'Cameras', get: '/api/stats', fn: (j) => Object.keys(j.cameras || {}).length },
      { key: 'fps', label: 'Detection FPS', get: '/api/stats', path: 'detection_fps', decimals: 1 },
      { key: 'inference', label: 'Inference', get: '/api/stats', fn: (j) => { const d = Object.values(j.detectors || {}); return d.length ? sum(d, (x) => x.inference_speed) / d.length : null; }, unit: 'ms', decimals: 1 },
      { key: 'events', label: 'Events today', get: () => `/api/events?after=${Math.floor(new Date().setHours(0, 0, 0, 0) / 1000)}&limit=500`, path: 'length' },
    ],
    list: {
      label: 'Show recent events',
      fn: async (c, api) => (await api.get('/api/events?limit=10')).map((e) => ({ title: `${e.label} · ${e.camera}`, sub: e.sub_label || e.zones?.join(', ') || '', right: ago(e.start_time * 1000) })),
    },
  },
  {
    id: 'octoprint', name: 'OctoPrint', icon: 'octoprint', category: 'Smart home', keywords: '3d printer',
    description: 'Print state, progress, time left and temperatures.',
    url: 'http://octoprint', auth: { type: 'header', name: 'X-Api-Key', help: 'Settings → Application Keys' },
    stats: [
      { key: 'state', label: 'State', get: '/api/job', path: 'state', format: 'text' },
      { key: 'progress', label: 'Progress', get: '/api/job', path: 'progress.completion', format: 'percent' },
      { key: 'left', label: 'Time left', get: '/api/job', path: 'progress.printTimeLeft', format: 'duration' },
      { key: 'tool', label: 'Nozzle', get: '/api/printer', path: 'temperature.tool0.actual', unit: '°C', default: false },
      { key: 'bed', label: 'Bed', get: '/api/printer', path: 'temperature.bed.actual', unit: '°C', default: false },
    ],
  },
  {
    id: 'moonraker', name: 'Klipper (Moonraker)', icon: 'mainsail', category: 'Smart home', keywords: '3d printer mainsail fluidd',
    description: 'Print state, progress and temperatures from Moonraker.',
    url: 'http://klipper:7125', auth: { type: 'header', name: 'X-Api-Key', optional: true },
    stats: ['state', 'progress', 'tool', 'bed', 'file'].map((k) => ({
      key: k,
      label: { state: 'State', progress: 'Progress', tool: 'Nozzle', bed: 'Bed', file: 'File' }[k],
      get: '/printer/objects/query?print_stats&display_status&extruder&heater_bed',
      path: { state: 'result.status.print_stats.state', progress: 'result.status.display_status.progress', tool: 'result.status.extruder.temperature', bed: 'result.status.heater_bed.temperature', file: 'result.status.print_stats.filename' }[k],
      format: { state: 'text', progress: 'ratio', file: 'text' }[k] || 'number',
      unit: k === 'tool' || k === 'bed' ? '°C' : '',
      decimals: k === 'tool' || k === 'bed' ? 0 : undefined,
      default: k !== 'file',
    })),
  },
  {
    id: 'homebridge', name: 'Homebridge', icon: 'homebridge', category: 'Smart home', keywords: 'homekit',
    description: 'Homebridge status and plugin updates.',
    url: 'http://homebridge:8581', auth: { type: 'login' },
    stats: [
      { key: 'status', label: 'Status', format: 'text' },
      { key: 'updates', label: 'Plugin updates' },
    ],
    async fetch(c, api) {
      return api.withSession(
        async () => (await api.post('/api/auth/login', { username: c.username, password: c.password })).access_token,
        async (t) => {
          const h = { Authorization: `Bearer ${t}` };
          const [s, p] = await Promise.all([api.get('/api/status/homebridge', { headers: h }), api.get('/api/plugins', { headers: h })]);
          return { status: s.status, updates: count(p, (x) => x.updateAvailable) };
        },
      );
    },
  },
  {
    id: 'evcc', name: 'evcc', icon: 'evcc', category: 'Smart home', keywords: 'solar ev charger energy',
    description: 'Solar, grid, home power and battery state.',
    url: 'http://evcc:7070', auth: { type: 'none' },
    stats: [
      { key: 'pv', label: 'Solar', get: '/api/state', fn: (j) => (j.result || j).pvPower, unit: 'W', decimals: 0 },
      { key: 'grid', label: 'Grid', get: '/api/state', fn: (j) => { const s = j.result || j; return s.grid?.power ?? s.gridPower; }, unit: 'W', decimals: 0 },
      { key: 'home', label: 'Home', get: '/api/state', fn: (j) => (j.result || j).homePower, unit: 'W', decimals: 0 },
      { key: 'battery', label: 'Battery', get: '/api/state', fn: (j) => (j.result || j).batterySoc, format: 'percent', decimals: 0 },
    ],
  },
  {
    id: 'enphase', name: 'Enphase Envoy', icon: 'enphase', category: 'Smart home', keywords: 'solar',
    description: 'Current production and today’s energy (local API; newer firmware needs a token).',
    url: 'https://envoy.local', auth: { type: 'bearer', optional: true, label: 'Token (firmware 7+)', help: 'Get one at entrez.enphaseenergy.com' },
    stats: [
      { key: 'now', label: 'Producing', get: '/api/v1/production', path: 'wattsNow', unit: 'W' },
      { key: 'today', label: 'Today', get: '/api/v1/production', fn: (j) => j.wattHoursToday / 1000, unit: 'kWh', decimals: 1 },
      { key: 'lifetime', label: 'Lifetime', get: '/api/v1/production', fn: (j) => j.wattHoursLifetime / 1e6, unit: 'MWh', decimals: 2, default: false },
    ],
  },
  {
    id: 'openhab', name: 'openHAB item', icon: 'openhab', category: 'Smart home',
    description: 'Show the state of an openHAB item.',
    url: 'http://openhab:8080', auth: { type: 'bearer', optional: true },
    fields: [{ key: 'item', label: 'Item name', type: 'text', required: true }],
    stats: [{ key: 'state', label: 'State', get: (c) => `/rest/items/${encodeURIComponent(c.item)}`, fn: (j) => j.transformedState || j.state, format: 'text' }],
  },
  {
    id: 'domoticz', name: 'Domoticz', icon: 'domoticz', category: 'Smart home',
    description: 'Devices and how many are on.',
    url: 'http://domoticz:8080', auth: { type: 'basic', optional: true },
    stats: [
      { key: 'devices', label: 'Devices', get: '/json.htm?type=command&param=getdevices&used=true', path: 'result.length' },
      { key: 'on', label: 'On', get: '/json.htm?type=command&param=getdevices&used=true', fn: (j) => count(j.result, (d) => d.Status === 'On') },
    ],
  },
];
