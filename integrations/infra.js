// Infrastructure: hypervisors, NAS, containers, backups
import { count, sum, pct, bytes, ago } from '../server/catalog-helpers.js';

async function synology(api, c, apiName, method, version, extra = {}) {
  return api.withSession(
    async () => {
      const r = await api.get('/webapi/auth.cgi', { query: { api: 'SYNO.API.Auth', version: 3, method: 'login', account: c.username, passwd: c.password, session: 'portico', format: 'sid' } });
      if (!r.success) throw new Error(`Synology login failed (code ${r.error?.code}) – 2FA accounts are not supported, use a dedicated user`);
      return r.data.sid;
    },
    async (sid) => {
      const r = await api.get('/webapi/entry.cgi', { query: { api: apiName, version, method, _sid: sid, ...extra } });
      if (!r.success) throw new Error(r.error?.code === 119 ? 'HTTP 403 session expired' : `Synology error ${r.error?.code}`);
      return r.data;
    },
  );
}

const PVE_AUTH = { type: 'header', name: 'Authorization', prefix: 'PVEAPIToken=', label: 'API token', help: 'Format: user@realm!tokenid=SECRET-UUID (Datacenter → Permissions → API Tokens; PVEAuditor role is enough)' };

export default [
  {
    id: 'proxmox', name: 'Proxmox VE', icon: 'proxmox', category: 'Infrastructure', keywords: 'pve hypervisor vm lxc',
    description: 'Nodes, running VMs/containers, cluster CPU and RAM, with a guest list.',
    url: 'https://proxmox.local:8006', auth: PVE_AUTH,
    stats: [
      { key: 'vms', label: 'VMs running', get: '/api2/json/cluster/resources', fn: (j) => count(j.data, (r) => r.type === 'qemu' && r.status === 'running') },
      { key: 'lxc', label: 'LXCs running', get: '/api2/json/cluster/resources', fn: (j) => count(j.data, (r) => r.type === 'lxc' && r.status === 'running') },
      { key: 'cpu', label: 'CPU', get: '/api2/json/cluster/resources', fn: (j) => { const n = j.data.filter((r) => r.type === 'node' && r.status === 'online'); return n.length ? (sum(n, (x) => x.cpu) / n.length) * 100 : null; }, format: 'percent', warn: 90 },
      { key: 'mem', label: 'RAM', get: '/api2/json/cluster/resources', fn: (j) => { const n = j.data.filter((r) => r.type === 'node'); return pct(sum(n, (x) => x.mem), sum(n, (x) => x.maxmem)); }, format: 'percent', warn: 90 },
      { key: 'nodes', label: 'Nodes online', get: '/api2/json/cluster/resources', fn: (j) => `${count(j.data, (r) => r.type === 'node' && r.status === 'online')}/${count(j.data, (r) => r.type === 'node')}`, format: 'text', default: false },
      { key: 'storage', label: 'Storage used', get: '/api2/json/cluster/resources', fn: (j) => { const s = j.data.filter((r) => r.type === 'storage'); return pct(sum(s, (x) => x.disk), sum(s, (x) => x.maxdisk)); }, format: 'percent', default: false },
    ],
    list: {
      label: 'List running guests', default: false,
      fn: async (c, api) => (await api.get('/api2/json/cluster/resources')).data
        .filter((r) => (r.type === 'qemu' || r.type === 'lxc') && r.status === 'running')
        .sort((a, b) => b.cpu - a.cpu)
        .map((r) => ({ title: r.name, sub: `${r.type === 'qemu' ? 'VM' : 'LXC'} ${r.vmid} · ${r.node}`, status: 'up', right: `${Math.round(r.cpu * 100)}% · ${bytes(r.mem)}` })),
    },
  },
  {
    id: 'pbs', name: 'Proxmox Backup Server', icon: 'proxmox', category: 'Infrastructure', keywords: 'pbs backup',
    description: 'Datastore usage and failed tasks in the last 24h.',
    url: 'https://pbs.local:8007',
    auth: { type: 'header', name: 'Authorization', prefix: 'PBSAPIToken=', label: 'API token', help: 'Format: user@pbs!tokenid:SECRET (Configuration → Access Control → API Token)' },
    stats: [
      { key: 'used', label: 'Datastores used', get: '/api2/json/status/datastore-usage', fn: (j) => pct(sum(j.data, (d) => d.used), sum(j.data, (d) => d.total)), format: 'percent', warn: 85 },
      { key: 'stores', label: 'Datastores', get: '/api2/json/status/datastore-usage', path: 'data.length', default: false },
      { key: 'failed', label: 'Failed (24h)', get: () => `/api2/json/nodes/localhost/tasks?errors=1&since=${Math.floor(Date.now() / 1000) - 86400}&limit=500`, path: 'data.length', warn: 0 },
    ],
  },
  {
    id: 'truenas', name: 'TrueNAS', icon: 'truenas', category: 'Infrastructure', keywords: 'nas zfs scale core storage',
    description: 'Uptime, load, pool health, alerts, running apps and pool usage.',
    url: 'https://truenas.local', auth: { type: 'bearer', help: 'User menu (top right) → API Keys → Add' },
    stats: [
      { key: 'uptime', label: 'Uptime', get: '/api/v2.0/system/info', path: 'uptime_seconds', format: 'duration' },
      { key: 'load', label: 'Load', get: '/api/v2.0/system/info', path: 'loadavg[0]', decimals: 2, default: false },
      { key: 'pools', label: 'Pools healthy', get: '/api/v2.0/pool', fn: (j) => `${count(j, (p) => p.healthy)}/${j.length}`, format: 'text' },
      { key: 'alerts', label: 'Alerts', get: '/api/v2.0/alert/list', fn: (j) => count(j, (a) => !a.dismissed && a.level !== 'INFO'), warn: 0 },
      { key: 'apps', label: 'Apps running', get: '/api/v2.0/app', fn: (j) => count(j, (a) => a.state === 'RUNNING'), default: false },
    ],
    list: {
      label: 'Show pools',
      fn: async (c, api) => (await api.get('/api/v2.0/pool')).map((p) => {
        const used = p.allocated ?? p.topology?.data?.reduce?.((a, v) => a + (v.stats?.allocated || 0), 0);
        const size = p.size ?? (used != null && p.free != null ? used + p.free : null);
        return { title: p.name, sub: `${p.status}${size ? ` · ${bytes(used)} of ${bytes(size)}` : ''}`, status: p.healthy ? 'ok' : 'down', progress: size ? pct(used, size) : undefined };
      }),
    },
  },
  {
    id: 'synology', name: 'Synology DSM', icon: 'synology', category: 'Infrastructure', keywords: 'nas diskstation',
    description: 'CPU, memory and volume usage.',
    url: 'https://synology.local:5001', auth: { type: 'login', help: 'Use a dedicated account without 2-factor auth.' },
    stats: [
      { key: 'cpu', label: 'CPU', format: 'percent' },
      { key: 'mem', label: 'Memory', format: 'percent' },
      { key: 'volume', label: 'Volumes used', format: 'percent', warn: 85 },
    ],
    async fetch(c, api) {
      const u = await synology(api, c, 'SYNO.Core.System.Utilization', 'get', 1);
      let volume = null;
      try {
        const s = await synology(api, c, 'SYNO.Storage.CGI.Storage', 'load_info', 1);
        volume = pct(sum(s.volumes, (v) => v.size?.used), sum(s.volumes, (v) => v.size?.total));
      } catch {}
      return { cpu: (u.cpu?.user_load || 0) + (u.cpu?.system_load || 0), mem: u.memory?.real_usage, volume };
    },
  },
  {
    id: 'unraid', name: 'Unraid', icon: 'unraid', category: 'Infrastructure', keywords: 'nas array',
    description: 'Array state and usage, containers and VMs (Unraid 7 API / Connect plugin).',
    url: 'http://tower', auth: { type: 'header', name: 'x-api-key', help: 'Settings → Management Access → API Keys (unraid-api apikey --create)' },
    stats: [
      { key: 'state', label: 'Array', format: 'text' },
      { key: 'used', label: 'Used', format: 'percent', warn: 90 },
      { key: 'containers', label: 'Containers running' },
      { key: 'vms', label: 'VMs running', default: false },
    ],
    async fetch(c, api) {
      const j = await api.post('/graphql', { query: '{ array { state capacity { kilobytes { used total } } } dockerContainers { state } vms { domain { state } } }' });
      if (j.errors?.length) throw new Error(j.errors[0].message);
      const d = j.data || {};
      const kb = d.array?.capacity?.kilobytes || {};
      return {
        state: d.array?.state, used: pct(kb.used, kb.total),
        containers: count(d.dockerContainers, (x) => String(x.state).toLowerCase() === 'running'),
        vms: count(d.vms?.domain, (x) => String(x.state).toLowerCase() === 'running'),
      };
    },
  },
  {
    id: 'openmediavault', name: 'OpenMediaVault', icon: 'openmediavault', category: 'Infrastructure', keywords: 'omv nas',
    description: 'CPU, memory and uptime via the OMV RPC API.',
    url: 'http://omv.local', auth: { type: 'login' },
    stats: [
      { key: 'cpu', label: 'CPU', format: 'percent' },
      { key: 'mem', label: 'Memory', format: 'percent' },
      { key: 'uptime', label: 'Uptime', format: 'duration' },
    ],
    async fetch(c, api) {
      return api.withSession(
        async () => {
          const r = await api.req('/rpc.php', { method: 'POST', body: { service: 'Session', method: 'login', params: { username: c.username, password: c.password } }, raw: true });
          if (!r.json?.response?.authenticated) throw new Error('OMV login failed');
          return api.cookieHeader(r.cookies);
        },
        async (cookie) => {
          const r = await api.post('/rpc.php', { service: 'System', method: 'getInformation', params: {} }, { headers: { Cookie: cookie } });
          if (r.error) throw new Error('HTTP 401 ' + r.error.message);
          const i = r.response;
          return { cpu: i.cpuUtilization ?? i.cpuUsage, mem: pct(i.memUsed, i.memTotal), uptime: i.uptime };
        },
      );
    },
  },
  {
    id: 'portainer', name: 'Portainer', icon: 'portainer', category: 'Infrastructure', keywords: 'docker containers stacks',
    description: 'Running, stopped and unhealthy containers across all environments.',
    url: 'https://portainer:9443', auth: { type: 'header', name: 'X-API-Key', help: 'My account → Access tokens → Add access token' },
    stats: [
      { key: 'running', label: 'Running', get: '/api/endpoints', fn: (j) => sum(j, (e) => e.Snapshots?.[0]?.RunningContainerCount) },
      { key: 'stopped', label: 'Stopped', get: '/api/endpoints', fn: (j) => sum(j, (e) => e.Snapshots?.[0]?.StoppedContainerCount) },
      { key: 'unhealthy', label: 'Unhealthy', get: '/api/endpoints', fn: (j) => sum(j, (e) => e.Snapshots?.[0]?.UnhealthyContainerCount), warn: 0 },
      { key: 'stacks', label: 'Stacks', get: '/api/endpoints', fn: (j) => sum(j, (e) => e.Snapshots?.[0]?.StackCount), default: false },
      { key: 'envs', label: 'Environments', get: '/api/endpoints', path: 'length', default: false },
    ],
  },
  {
    id: 'docker-summary', name: 'Docker summary', icon: 'docker', category: 'Infrastructure', keywords: 'containers engine socket',
    description: 'Container and image counts straight from the Docker API (socket or socket-proxy). Use the “Docker containers” widget for start/stop controls.',
    url: 'unix:///var/run/docker.sock', urlHelp: 'unix:///var/run/docker.sock (mount it into Portico) or http://socket-proxy:2375',
    auth: { type: 'none' }, link: false,
    stats: [
      { key: 'running', label: 'Running', get: '/containers/json?all=1', fn: (j) => count(j, (x) => x.State === 'running') },
      { key: 'stopped', label: 'Stopped', get: '/containers/json?all=1', fn: (j) => count(j, (x) => x.State !== 'running') },
      { key: 'unhealthy', label: 'Unhealthy', get: '/containers/json?all=1', fn: (j) => count(j, (x) => /unhealthy/.test(x.Status)), warn: 0 },
      { key: 'images', label: 'Images', get: '/images/json', path: 'length', default: false },
    ],
  },
  {
    id: 'coolify', name: 'Coolify', icon: 'coolify', category: 'Infrastructure', keywords: 'paas deploy',
    description: 'Servers, applications and how many are running.',
    url: 'http://coolify:8000', auth: { type: 'bearer', help: 'Keys & Tokens → API tokens' },
    stats: [
      { key: 'servers', label: 'Servers', get: '/api/v1/servers', path: 'length' },
      { key: 'apps', label: 'Apps', get: '/api/v1/applications', path: 'length' },
      { key: 'running', label: 'Running', get: '/api/v1/applications', fn: (j) => count(j, (a) => String(a.status).startsWith('running')) },
    ],
  },
  {
    id: 'komodo', name: 'Komodo', icon: 'komodo', category: 'Infrastructure', keywords: 'docker deploy',
    description: 'Servers and deployments summary.',
    url: 'http://komodo:9120', auth: { type: 'login', userLabel: 'API key', label: 'API secret' },
    stats: [
      { key: 'servers', label: 'Servers healthy', format: 'text' },
      { key: 'running', label: 'Deployments running' },
      { key: 'unhealthy', label: 'Unhealthy', warn: 0 },
    ],
    async fetch(c, api) {
      const h = { 'X-Api-Key': c.username, 'X-Api-Secret': c.password };
      const [s, d] = await Promise.all([
        api.post('/read', { type: 'GetServersSummary', params: {} }, { headers: h }),
        api.post('/read', { type: 'GetDeploymentsSummary', params: {} }, { headers: h }),
      ]);
      return { servers: `${s.healthy}/${s.total}`, running: d.running, unhealthy: (d.unhealthy || 0) + (s.unhealthy || 0) };
    },
  },
  {
    id: 'kopia', name: 'Kopia', icon: 'kopia', category: 'Infrastructure', keywords: 'backup snapshots',
    description: 'Backup sources and their last snapshot.',
    url: 'http://kopia:51515', auth: { type: 'basic' },
    stats: [
      { key: 'sources', label: 'Sources', get: '/api/v1/sources', path: 'sources.length' },
      { key: 'errors', label: 'With errors', get: '/api/v1/sources', fn: (j) => count(j.sources, (s) => s.lastSnapshot?.stats?.errorCount > 0), warn: 0 },
    ],
    list: {
      label: 'List sources',
      fn: async (c, api) => ((await api.get('/api/v1/sources')).sources || []).map((s) => ({
        title: s.source?.path, sub: s.status, status: s.lastSnapshot?.stats?.errorCount ? 'down' : 'ok', right: s.lastSnapshot ? ago(s.lastSnapshot.startTime) : 'never',
      })),
    },
  },
  {
    id: 'backrest', name: 'Backrest (restic)', icon: 'backrest', category: 'Infrastructure', keywords: 'backup restic',
    description: 'Backup plans, recent successes and failures.',
    url: 'http://backrest:9898', auth: { type: 'basic', optional: true },
    stats: [
      { key: 'success', label: 'OK (30d)' },
      { key: 'failed', label: 'Failed (30d)', warn: 0 },
    ],
    async fetch(c, api) {
      const j = await api.post('/v1.Backrest/GetSummaryDashboard', {});
      const plans = j.planSummaries || [];
      return { success: sum(plans, (p) => p.backupsSuccessLast30days), failed: sum(plans, (p) => p.backupsFailed30days) };
    },
  },
  {
    id: 'minio', name: 'MinIO', icon: 'minio', category: 'Infrastructure', keywords: 's3 object storage',
    description: 'Cluster health check.',
    url: 'http://minio:9000', auth: { type: 'none' }, link: false,
    stats: [{ key: 'health', label: 'Cluster', format: 'text' }],
    async fetch(c, api) {
      const r = await api.req('/minio/health/cluster', { raw: true });
      return { health: r.ok ? 'healthy' : `HTTP ${r.status}` };
    },
  },
];
