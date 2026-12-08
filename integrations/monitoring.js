// Monitoring & observability
import { count, sum, ago } from '../server/catalog-helpers.js';

const beszelSystems = (c, api) => api.withSession(
  async () => {
    const r = await api.post('/api/collections/users/auth-with-password', { identity: c.username, password: c.password });
    if (!r.token) throw new Error('Beszel login failed');
    return r.token;
  },
  async (t) => (await api.get('/api/collections/systems/records?perPage=200&sort=name', { headers: { Authorization: t } })).items || [],
);

export default [
  {
    id: 'uptime-kuma', name: 'Uptime Kuma', icon: 'uptime-kuma', category: 'Monitoring', keywords: 'status uptime',
    description: 'Monitors up/down and 24h uptime from a status page, with the list of what’s down.',
    url: 'http://uptime-kuma:3001', auth: { type: 'none' },
    fields: [{ key: 'slug', label: 'Status page slug', type: 'text', required: true, default: 'default', help: 'Create a status page in Uptime Kuma containing the monitors you want.' }],
    stats: [
      { key: 'up', label: 'Up' },
      { key: 'down', label: 'Down', warn: 0 },
      { key: 'uptime', label: 'Uptime 24h', format: 'ratio' },
    ],
    async fetch(c, api) {
      const hb = await api.get(`/api/status-page/heartbeat/${encodeURIComponent(c.slug)}`);
      const last = Object.values(hb.heartbeatList || {}).map((l) => l.at(-1)?.status);
      const up = Object.values(hb.uptimeList || {});
      return { up: count(last, (s) => s === 1), down: count(last, (s) => s === 0), uptime: up.length ? sum(up) / up.length : null };
    },
    list: {
      label: 'List monitors that are down',
      fn: async (c, api) => {
        const [page, hb] = await Promise.all([api.get(`/api/status-page/${encodeURIComponent(c.slug)}`), api.get(`/api/status-page/heartbeat/${encodeURIComponent(c.slug)}`)]);
        const monitors = (page.publicGroupList || []).flatMap((g) => g.monitorList || []);
        return monitors.map((m) => ({ m, last: hb.heartbeatList?.[m.id]?.at(-1) }))
          .filter((x) => x.last && x.last.status !== 1)
          .map(({ m, last }) => ({ title: m.name, sub: last.msg, status: 'down', right: ago(last.time) }));
      },
    },
  },
  {
    id: 'gatus', name: 'Gatus', icon: 'gatus', category: 'Monitoring', keywords: 'status uptime',
    description: 'Endpoints passing/failing.',
    url: 'http://gatus:8080', auth: { type: 'none' },
    stats: [
      { key: 'up', label: 'Up', get: '/api/v1/endpoints/statuses', fn: (j) => count(j, (e) => e.results?.at(-1)?.success) },
      { key: 'down', label: 'Down', get: '/api/v1/endpoints/statuses', fn: (j) => count(j, (e) => e.results?.length && !e.results.at(-1).success), warn: 0 },
    ],
    list: {
      label: 'List failing endpoints',
      fn: async (c, api) => (await api.get('/api/v1/endpoints/statuses')).filter((e) => e.results?.length && !e.results.at(-1).success)
        .map((e) => ({ title: e.name, sub: e.group, status: 'down' })),
    },
  },
  {
    id: 'healthchecks', name: 'Healthchecks.io', icon: 'healthchecks', category: 'Monitoring', keywords: 'cron jobs',
    description: 'Cron checks up, late and down (cloud or self-hosted).',
    url: 'https://healthchecks.io', auth: { type: 'header', name: 'X-Api-Key', help: 'Project → Settings → API Access (read-only key is fine)' },
    stats: [
      { key: 'up', label: 'Up', get: '/api/v3/checks/', fn: (j) => count(j.checks, (x) => x.status === 'up') },
      { key: 'grace', label: 'Late', get: '/api/v3/checks/', fn: (j) => count(j.checks, (x) => x.status === 'grace') },
      { key: 'down', label: 'Down', get: '/api/v3/checks/', fn: (j) => count(j.checks, (x) => x.status === 'down'), warn: 0 },
    ],
    list: {
      label: 'List checks that need attention',
      fn: async (c, api) => ((await api.get('/api/v3/checks/')).checks || []).filter((x) => ['down', 'grace'].includes(x.status))
        .map((x) => ({ title: x.name, status: x.status === 'down' ? 'down' : 'warn', right: x.last_ping ? ago(x.last_ping) : 'never' })),
    },
  },
  {
    id: 'uptimerobot', name: 'UptimeRobot', icon: 'uptimerobot', category: 'Monitoring', keywords: 'uptime status',
    description: 'Monitors up and down.',
    url: 'https://api.uptimerobot.com', auth: { type: 'password', label: 'Read-only API key' },
    stats: [
      { key: 'up', label: 'Up' },
      { key: 'down', label: 'Down', warn: 0 },
      { key: 'paused', label: 'Paused', default: false },
    ],
    async fetch(c, api) {
      const j = await api.req('/v2/getMonitors', { method: 'POST', form: { api_key: c.password, format: 'json' } });
      if (j.stat !== 'ok') throw new Error(j.error?.message || 'UptimeRobot error');
      const m = j.monitors || [];
      return { up: count(m, (x) => x.status === 2), down: count(m, (x) => x.status === 8 || x.status === 9), paused: count(m, (x) => x.status === 0) };
    },
  },
  {
    id: 'scrutiny', name: 'Scrutiny', icon: 'scrutiny', category: 'Monitoring', keywords: 'smart disks hdd',
    description: 'Disk S.M.A.R.T. health: drives, failing and hottest temperature.',
    url: 'http://scrutiny:8080', auth: { type: 'none' },
    stats: [
      { key: 'drives', label: 'Drives', get: '/api/summary', fn: (j) => Object.keys(j.data?.summary || {}).length },
      { key: 'failed', label: 'Failing', get: '/api/summary', fn: (j) => count(Object.values(j.data?.summary || {}), (d) => d.device?.device_status), warn: 0 },
      { key: 'temp', label: 'Hottest', get: '/api/summary', fn: (j) => Math.max(...Object.values(j.data?.summary || {}).map((d) => d.smart?.temp || 0)), unit: '°C' },
    ],
  },
  {
    id: 'glances', name: 'Glances', icon: 'glances', category: 'Monitoring', keywords: 'system cpu memory',
    description: 'CPU, memory, load and fullest disk of any machine running Glances (-w).',
    url: 'http://glances:61208', auth: { type: 'basic', optional: true },
    fields: [{ key: 'version', label: 'API version', type: 'select', default: '4', options: [['4', 'Glances 4'], ['3', 'Glances 3']] }],
    stats: [
      { key: 'cpu', label: 'CPU', get: (c) => `/api/${c.version || 4}/quicklook`, path: 'cpu', format: 'percent', warn: 90 },
      { key: 'mem', label: 'Memory', get: (c) => `/api/${c.version || 4}/quicklook`, path: 'mem', format: 'percent', warn: 90 },
      { key: 'load', label: 'Load', get: (c) => `/api/${c.version || 4}/load`, path: 'min1', decimals: 2 },
      { key: 'disk', label: 'Fullest disk', get: (c) => `/api/${c.version || 4}/fs`, fn: (j) => Math.max(...j.map((f) => f.percent)), format: 'percent', warn: 90 },
      { key: 'uptime', label: 'Uptime', get: (c) => `/api/${c.version || 4}/uptime`, fn: (j) => String(j).replace(/"/g, ''), format: 'text', default: false },
    ],
  },
  {
    id: 'netdata', name: 'Netdata', icon: 'netdata', category: 'Monitoring', keywords: 'alarms metrics',
    description: 'CPU usage and active alarms.',
    url: 'http://netdata:19999', auth: { type: 'none' },
    stats: [
      { key: 'cpu', label: 'CPU', get: '/api/v1/data?chart=system.cpu&after=-5&points=1&group=average&format=array', path: '$first', format: 'percent' },
      { key: 'warning', label: 'Warnings', get: '/api/v1/info', path: 'alarms.warning' },
      { key: 'critical', label: 'Critical', get: '/api/v1/info', path: 'alarms.critical', warn: 0 },
    ],
  },
  {
    id: 'prometheus', name: 'Prometheus query', icon: 'prometheus', category: 'Monitoring', keywords: 'promql metrics victoria',
    description: 'Show the result of any PromQL query (works with VictoriaMetrics/Thanos too).',
    url: 'http://prometheus:9090', auth: { type: 'bearer', optional: true },
    fields: [
      { key: 'query', label: 'PromQL query', type: 'text', required: true, placeholder: 'sum(up)' },
      { key: 'label', label: 'Label', type: 'text', default: 'Result' },
      { key: 'format', label: 'Format', type: 'select', default: 'number', options: [['number', 'Number'], ['bytes', 'Bytes'], ['percent', 'Percent'], ['duration', 'Seconds'], ['speed', 'Bytes/s']] },
    ],
    stats: [{ key: 'value', label: 'Result', format: 'number', labelFrom: 'label', formatFrom: 'format' }],
    async fetch(c, api) {
      const j = await api.get(`/api/v1/query?query=${encodeURIComponent(c.query)}`);
      if (j.status !== 'success') throw new Error(j.error || 'Query failed');
      const r = j.data.result;
      const v = j.data.resultType === 'scalar' ? r[1] : r[0]?.value?.[1];
      return { value: v === undefined ? null : Number(v) };
    },
  },
  {
    id: 'grafana', name: 'Grafana', icon: 'grafana', category: 'Monitoring',
    description: 'Dashboards, datasources, users and alerts (admin account).',
    url: 'http://grafana:3000', auth: { type: 'basic' },
    stats: [
      { key: 'dashboards', label: 'Dashboards', get: '/api/admin/stats', path: 'dashboards' },
      { key: 'datasources', label: 'Datasources', get: '/api/admin/stats', path: 'datasources' },
      { key: 'users', label: 'Users', get: '/api/admin/stats', path: 'users', default: false },
      { key: 'alerts', label: 'Alerts', get: '/api/admin/stats', path: 'alerts' },
    ],
  },
  {
    id: 'beszel', name: 'Beszel', icon: 'beszel', category: 'Monitoring', keywords: 'servers agents',
    description: 'Systems up, average CPU, and a per-server list.',
    url: 'http://beszel:8090', auth: { type: 'login', userLabel: 'Email' },
    stats: [
      { key: 'systems', label: 'Systems' },
      { key: 'up', label: 'Up' },
      { key: 'cpu', label: 'Avg CPU', format: 'percent' },
    ],
    async fetch(c, api) {
      const s = await beszelSystems(c, api);
      const up = s.filter((x) => x.status === 'up');
      return { systems: s.length, up: up.length, cpu: up.length ? sum(up, (x) => x.info?.cpu) / up.length : null };
    },
    list: {
      label: 'List systems',
      fn: async (c, api) => (await beszelSystems(c, api)).map((x) => ({
        title: x.name, status: x.status === 'up' ? 'up' : 'down',
        sub: x.status === 'up' ? `CPU ${Math.round(x.info?.cpu || 0)}% · RAM ${Math.round(x.info?.mp || 0)}% · Disk ${Math.round(x.info?.dp || 0)}%` : x.status,
      })),
    },
  },
  {
    id: 'dashdot', name: 'dash.', icon: 'dashdot', category: 'Monitoring', keywords: 'dashdot system',
    description: 'CPU and RAM load from a dash. instance.',
    url: 'http://dashdot:3001', auth: { type: 'none' },
    stats: [
      { key: 'cpu', label: 'CPU', get: '/load/cpu', fn: (j) => sum(j, (x) => x.load) / (j.length || 1), format: 'percent' },
      { key: 'ram', label: 'RAM used', get: '/load/ram', path: 'load', format: 'bytes' },
    ],
  },
  {
    id: 'peanut', name: 'PeaNUT (UPS)', icon: 'peanut', category: 'Monitoring', keywords: 'ups nut battery power',
    description: 'UPS battery, load, runtime and status via PeaNUT.',
    url: 'http://peanut:8080', auth: { type: 'basic', optional: true },
    fields: [{ key: 'ups', label: 'UPS name', type: 'text', default: 'ups' }],
    stats: [
      { key: 'charge', label: 'Battery', get: (c) => `/api/v1/devices/${c.ups || 'ups'}`, fn: (j) => j['battery.charge'], format: 'percent' },
      { key: 'load', label: 'Load', get: (c) => `/api/v1/devices/${c.ups || 'ups'}`, fn: (j) => j['ups.load'], format: 'percent' },
      { key: 'runtime', label: 'Runtime', get: (c) => `/api/v1/devices/${c.ups || 'ups'}`, fn: (j) => j['battery.runtime'], format: 'duration' },
      { key: 'status', label: 'Status', get: (c) => `/api/v1/devices/${c.ups || 'ups'}`, fn: (j) => ({ OL: 'Online', OB: 'On battery', LB: 'Low battery', CHRG: 'Charging' })[String(j['ups.status']).split(' ')[0]] || j['ups.status'], format: 'text' },
    ],
  },
  {
    id: 'redfish', name: 'Server BMC (Redfish)', icon: 'idrac', category: 'Monitoring', keywords: 'idrac ilo ipmi supermicro bmc power fans',
    description: 'Power state, health, temperature, fans and power draw from iDRAC, iLO, Supermicro and other Redfish BMCs.',
    url: 'https://idrac.local', auth: { type: 'basic' },
    fields: [
      { key: 'system', label: 'System path', type: 'text', default: '/redfish/v1/Systems/System.Embedded.1', help: 'iLO: /redfish/v1/Systems/1 · Supermicro: /redfish/v1/Systems/1' },
      { key: 'chassis', label: 'Chassis path', type: 'text', default: '/redfish/v1/Chassis/System.Embedded.1', help: 'iLO/Supermicro: /redfish/v1/Chassis/1' },
    ],
    stats: [
      { key: 'power', label: 'Power', get: (c) => c.system, path: 'PowerState', format: 'text' },
      { key: 'health', label: 'Health', get: (c) => c.system, path: 'Status.HealthRollup', format: 'text' },
      { key: 'temp', label: 'Max temp', get: (c) => `${c.chassis}/Thermal`, fn: (j) => Math.max(...(j.Temperatures || []).map((t) => t.ReadingCelsius || 0)), unit: '°C' },
      { key: 'fans', label: 'Fans OK', get: (c) => `${c.chassis}/Thermal`, fn: (j) => `${count(j.Fans, (f) => f.Status?.Health === 'OK')}/${(j.Fans || []).length}`, format: 'text', default: false },
      { key: 'watts', label: 'Power draw', get: (c) => `${c.chassis}/Power`, path: 'PowerControl[0].PowerConsumedWatts', unit: 'W' },
    ],
  },
  {
    id: 'changedetection', name: 'changedetection.io', icon: 'changedetection', category: 'Monitoring', keywords: 'website changes',
    description: 'Watches, unread changes and errors.',
    url: 'http://changedetection:5000', auth: { type: 'header', name: 'x-api-key', help: 'Settings → API' },
    stats: [
      { key: 'watches', label: 'Watches', get: '/api/v1/watch', fn: (j) => Object.keys(j).length },
      { key: 'changed', label: 'Changed', get: '/api/v1/watch', fn: (j) => count(Object.values(j), (w) => w.last_changed > w.last_viewed) },
      { key: 'errors', label: 'Errors', get: '/api/v1/watch', fn: (j) => count(Object.values(j), (w) => w.last_error), warn: 0 },
    ],
  },
  {
    id: 'librenms', name: 'LibreNMS', icon: 'librenms', category: 'Monitoring', keywords: 'snmp network',
    description: 'Devices, devices down and active alerts.',
    url: 'http://librenms', auth: { type: 'header', name: 'X-Auth-Token', help: 'Settings → API → API Settings' },
    stats: [
      { key: 'devices', label: 'Devices', get: '/api/v0/devices', path: 'devices.length' },
      { key: 'down', label: 'Down', get: '/api/v0/devices', fn: (j) => count(j.devices, (d) => Number(d.status) === 0), warn: 0 },
      { key: 'alerts', label: 'Alerts', get: '/api/v0/alerts?state=1', path: 'alerts.length', warn: 0 },
    ],
  },
  {
    id: 'zabbix', name: 'Zabbix', icon: 'zabbix', category: 'Monitoring',
    description: 'Active problems by severity (Zabbix 6.4+ API token).',
    url: 'http://zabbix', auth: { type: 'bearer', help: 'Users → API tokens' },
    stats: [
      { key: 'problems', label: 'Problems' },
      { key: 'high', label: 'High+', warn: 0 },
    ],
    async fetch(c, api) {
      const j = await api.post('/api_jsonrpc.php', { jsonrpc: '2.0', method: 'problem.get', params: { output: ['severity'], recent: false }, id: 1 });
      if (j.error) throw new Error(j.error.data || j.error.message);
      return { problems: j.result.length, high: count(j.result, (p) => Number(p.severity) >= 4) };
    },
  },
  {
    id: 'checkmk', name: 'Checkmk', icon: 'checkmk', category: 'Monitoring',
    description: 'Hosts down and services not OK.',
    url: 'http://checkmk/monitoring', auth: { type: 'header', name: 'Authorization', prefix: 'Bearer ', label: '"automation-user secret"', help: 'Enter as: username secret (space separated)' },
    stats: [
      { key: 'hostsDown', label: 'Hosts down', get: '/check_mk/api/1.0/domain-types/host/collections/all?query=%7B%22op%22%3A%22!%3D%22%2C%22left%22%3A%22state%22%2C%22right%22%3A%220%22%7D', path: 'value.length', warn: 0 },
      { key: 'svcProblems', label: 'Service problems', get: '/check_mk/api/1.0/domain-types/service/collections/all?query=%7B%22op%22%3A%22!%3D%22%2C%22left%22%3A%22state%22%2C%22right%22%3A%220%22%7D', path: 'value.length', warn: 0 },
    ],
  },
  {
    id: 'crowdsec', name: 'CrowdSec', icon: 'crowdsec', category: 'Monitoring', keywords: 'security bans firewall',
    description: 'Active decisions (bans) from the local API.',
    url: 'http://crowdsec:8080', auth: { type: 'header', name: 'X-Api-Key', label: 'Bouncer API key', help: 'cscli bouncers add portico' },
    stats: [{ key: 'decisions', label: 'Active bans', get: '/v1/decisions', fn: (j) => (Array.isArray(j) ? j.length : 0) }],
  },
];
