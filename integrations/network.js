// Networking: DNS filtering, routers/firewalls, reverse proxies, VPNs, speed tests
import { count, sum, pct } from '../server/catalog-helpers.js';

// Pi-hole v6: password (or app password) → session id. No password = API is open.
async function pihole6(api, c, path, opts = {}) {
  if (!c.password) return api.req(path, opts);
  return api.withSession(
    async () => {
      const r = await api.req('/api/auth', { method: 'POST', body: { password: c.password }, raw: true });
      const sid = r.json?.session?.sid;
      if (!sid) throw new Error(r.json?.session?.message || 'Pi-hole login failed');
      return sid;
    },
    (sid) => api.req(path, { ...opts, headers: { 'X-FTL-SID': sid } }),
  );
}

async function unifi(api, c, path) {
  const prefix = c.unifiOs !== false ? '/proxy/network' : '';
  return api.withSession(
    async () => {
      const r = await api.req(c.unifiOs !== false ? '/api/auth/login' : '/api/login', { method: 'POST', body: { username: c.username, password: c.password, remember: true }, raw: true });
      if (!r.ok) throw new Error(`UniFi login failed (HTTP ${r.status})`);
      return { cookie: api.cookieHeader(r.cookies), csrf: r.headers.get('x-csrf-token') || '' };
    },
    (s) => api.get(prefix + path, { headers: { Cookie: s.cookie, 'X-CSRF-Token': s.csrf } }),
  );
}

async function npmToken(api, c) {
  const r = await api.post('/api/tokens', { identity: c.username, secret: c.password });
  if (!r.token) throw new Error('Login failed');
  return r.token;
}

export default [
  {
    id: 'pihole', name: 'Pi-hole (v6)', icon: 'pi-hole', category: 'Network & DNS', keywords: 'dns ads blocker',
    description: 'Queries, blocked %, blocklist size — with a “pause blocking” button.',
    url: 'http://pihole', auth: { type: 'password', label: 'Password or app password', optional: true, help: 'Settings → Web interface / API → Configure app password' },
    stats: [
      { key: 'queries', label: 'Queries' },
      { key: 'blocked', label: 'Blocked' },
      { key: 'percent', label: 'Blocked %', format: 'percent' },
      { key: 'gravity', label: 'Blocklist', default: false },
      { key: 'clients', label: 'Clients', default: false },
      { key: 'status', label: 'Blocking', format: 'text' },
    ],
    fetch: async (c, api) => {
      const [s, b] = await Promise.all([pihole6(api, c, '/api/stats/summary'), pihole6(api, c, '/api/dns/blocking')]);
      return {
        queries: s.queries?.total, blocked: s.queries?.blocked, percent: s.queries?.percent_blocked,
        gravity: s.gravity?.domains_being_blocked, clients: s.clients?.active, status: b.blocking,
      };
    },
    actions: [
      { key: 'pause', label: '⏸ Pause 5 min', run: (c, api) => pihole6(api, c, '/api/dns/blocking', { method: 'POST', body: { blocking: false, timer: 300 } }) },
      { key: 'enable', label: '▶ Enable', run: (c, api) => pihole6(api, c, '/api/dns/blocking', { method: 'POST', body: { blocking: true, timer: null } }) },
    ],
  },
  {
    id: 'pihole5', name: 'Pi-hole (v5, legacy)', icon: 'pi-hole', category: 'Network & DNS', keywords: 'dns ads blocker',
    description: 'Stats for Pi-hole v5 and older, with pause/enable.',
    url: 'http://pihole', auth: { type: 'query', name: 'auth', label: 'API token', optional: true, help: 'Settings → API → Show API token' },
    stats: [
      { key: 'queries', label: 'Queries', get: '/admin/api.php?summaryRaw', path: 'dns_queries_today' },
      { key: 'blocked', label: 'Blocked', get: '/admin/api.php?summaryRaw', path: 'ads_blocked_today' },
      { key: 'percent', label: 'Blocked %', get: '/admin/api.php?summaryRaw', path: 'ads_percentage_today', format: 'percent' },
      { key: 'gravity', label: 'Blocklist', get: '/admin/api.php?summaryRaw', path: 'domains_being_blocked', default: false },
      { key: 'status', label: 'Status', get: '/admin/api.php?summaryRaw', path: 'status', format: 'text' },
    ],
    actions: [
      { key: 'pause', label: '⏸ Pause 5 min', run: (c, api) => api.get('/admin/api.php?disable=300') },
      { key: 'enable', label: '▶ Enable', run: (c, api) => api.get('/admin/api.php?enable') },
    ],
  },
  {
    id: 'adguard', name: 'AdGuard Home', icon: 'adguard-home', category: 'Network & DNS', keywords: 'dns ads blocker',
    description: 'Queries, blocked, response time — with protection on/off.',
    url: 'http://adguard', auth: { type: 'basic' },
    stats: [
      { key: 'queries', label: 'Queries', get: '/control/stats', path: 'num_dns_queries' },
      { key: 'blocked', label: 'Blocked', get: '/control/stats', path: 'num_blocked_filtering' },
      { key: 'percent', label: 'Blocked %', get: '/control/stats', fn: (j) => pct(j.num_blocked_filtering, j.num_dns_queries), format: 'percent' },
      { key: 'latency', label: 'Avg time', get: '/control/stats', fn: (j) => (j.avg_processing_time < 1 ? j.avg_processing_time * 1000 : j.avg_processing_time), unit: 'ms', decimals: 1, default: false },
      { key: 'protection', label: 'Protection', get: '/control/status', fn: (j) => (j.protection_enabled ? 'on' : 'off'), format: 'text' },
    ],
    actions: [
      { key: 'pause', label: '⏸ Pause 5 min', run: (c, api) => api.post('/control/protection', { enabled: false, duration: 300000 }) },
      { key: 'enable', label: '▶ Enable', run: (c, api) => api.post('/control/protection', { enabled: true }) },
    ],
  },
  {
    id: 'technitium', name: 'Technitium DNS', icon: 'technitium', category: 'Network & DNS', keywords: 'dns',
    description: 'Queries, blocked and clients over the last hour.',
    url: 'http://technitium:5380', auth: { type: 'query', name: 'token', help: 'Administration → Sessions → Create Token' },
    stats: [
      { key: 'queries', label: 'Queries (1h)', get: '/api/dashboard/stats/get?type=LastHour', path: 'response.stats.totalQueries' },
      { key: 'blocked', label: 'Blocked', get: '/api/dashboard/stats/get?type=LastHour', path: 'response.stats.totalBlocked' },
      { key: 'clients', label: 'Clients', get: '/api/dashboard/stats/get?type=LastHour', path: 'response.stats.totalClients' },
      { key: 'zones', label: 'Zones', get: '/api/dashboard/stats/get?type=LastHour', path: 'response.stats.zones', default: false },
    ],
  },
  {
    id: 'blocky', name: 'Blocky', icon: 'blocky', category: 'Network & DNS', keywords: 'dns ads',
    description: 'Blocking status with pause/enable.',
    url: 'http://blocky:4000', auth: { type: 'none' },
    stats: [{ key: 'status', label: 'Blocking', get: '/api/blocking/status', fn: (j) => (j.enabled ? 'on' : 'off'), format: 'text' }],
    actions: [
      { key: 'pause', label: '⏸ Pause 5 min', run: (c, api) => api.get('/api/blocking/disable?duration=5m') },
      { key: 'enable', label: '▶ Enable', run: (c, api) => api.get('/api/blocking/enable') },
    ],
  },
  {
    id: 'nextdns', name: 'NextDNS', icon: 'nextdns', category: 'Network & DNS', keywords: 'dns cloud',
    description: 'Queries and blocked queries for a NextDNS profile.',
    url: 'https://api.nextdns.io', auth: { type: 'header', name: 'X-Api-Key', help: 'my.nextdns.io → Account → API' },
    fields: [{ key: 'profile', label: 'Profile ID', type: 'text', required: true, placeholder: 'abc123' }],
    link: (c) => `https://my.nextdns.io/${c.profile}`,
    stats: [
      { key: 'queries', label: 'Queries', get: (c) => `/profiles/${c.profile}/analytics/status`, fn: (j) => sum(j.data, (x) => x.queries) },
      { key: 'blocked', label: 'Blocked', get: (c) => `/profiles/${c.profile}/analytics/status`, fn: (j) => sum((j.data || []).filter((x) => x.status === 'blocked'), (x) => x.queries) },
    ],
  },
  {
    id: 'unifi', name: 'UniFi Network', icon: 'unifi', category: 'Network & DNS', keywords: 'ubiquiti udm wifi controller',
    description: 'Clients, access points, WAN status and throughput.',
    url: 'https://unifi.local', auth: { type: 'login', help: 'A local (non-SSO) UniFi account; a read-only “view only” admin is enough.' },
    fields: [
      { key: 'unifiOs', label: 'UniFi OS console (UDM, UCG, Cloud Key Gen2+)', type: 'checkbox', default: true },
      { key: 'site', label: 'Site', type: 'text', default: 'default' },
    ],
    stats: [
      { key: 'users', label: 'Clients' },
      { key: 'aps', label: 'APs' },
      { key: 'wan', label: 'WAN', format: 'text' },
      { key: 'down', label: 'Down', format: 'speed' },
      { key: 'up', label: 'Up', format: 'speed', default: false },
    ],
    fetch: async (c, api) => {
      const h = (await unifi(api, c, `/api/s/${c.site || 'default'}/stat/health`)).data || [];
      const by = Object.fromEntries(h.map((x) => [x.subsystem, x]));
      return {
        users: (by.wlan?.num_user || 0) + (by.lan?.num_user || 0),
        aps: by.wlan?.num_ap, wan: by.wan?.status, down: by.wan?.['rx_bytes-r'], up: by.wan?.['tx_bytes-r'],
      };
    },
  },
  {
    id: 'opnsense', name: 'OPNsense', icon: 'opnsense', category: 'Network & DNS', keywords: 'firewall router',
    description: 'Memory use and uptime (API key + secret as username/password).',
    url: 'https://opnsense.local', auth: { type: 'basic', userLabel: 'API key', label: 'API secret', help: 'System → Access → Users → your user → API keys' },
    stats: [
      { key: 'mem', label: 'Memory', get: '/api/diagnostics/system/systemResources', fn: (j) => pct(j.memory?.used, j.memory?.total), format: 'percent' },
      { key: 'uptime', label: 'Uptime', get: '/api/diagnostics/system/systemTime', path: 'uptime', format: 'text' },
    ],
  },
  {
    id: 'pfsense', name: 'pfSense', icon: 'pfsense', category: 'Network & DNS', keywords: 'firewall router',
    description: 'CPU, memory, disk and temperature (needs the pfSense REST API package v2).',
    url: 'https://pfsense.local', auth: { type: 'header', name: 'X-API-Key', help: 'System → REST API → Keys' },
    stats: [
      { key: 'cpu', label: 'CPU', get: '/api/v2/status/system', path: 'data.cpu_usage', format: 'percent' },
      { key: 'mem', label: 'Memory', get: '/api/v2/status/system', path: 'data.mem_usage', format: 'percent' },
      { key: 'disk', label: 'Disk', get: '/api/v2/status/system', path: 'data.disk_usage', format: 'percent', default: false },
      { key: 'temp', label: 'Temp', get: '/api/v2/status/system', path: 'data.temp_c', unit: '°C', default: false },
    ],
  },
  {
    id: 'mikrotik', name: 'MikroTik RouterOS', icon: 'mikrotik', category: 'Network & DNS', keywords: 'router routeros',
    description: 'CPU, memory, uptime and DHCP leases (RouterOS v7 REST API).',
    url: 'https://router.local', auth: { type: 'basic' },
    stats: [
      { key: 'cpu', label: 'CPU', get: '/rest/system/resource', path: 'cpu-load', format: 'percent' },
      { key: 'mem', label: 'Memory', get: '/rest/system/resource', fn: (j) => 100 - pct(j['free-memory'], j['total-memory']), format: 'percent' },
      { key: 'uptime', label: 'Uptime', get: '/rest/system/resource', path: 'uptime', format: 'text' },
      { key: 'leases', label: 'DHCP leases', get: '/rest/ip/dhcp-server/lease', path: 'length', default: false },
    ],
  },
  {
    id: 'openwrt', name: 'OpenWrt', icon: 'openwrt', category: 'Network & DNS', keywords: 'router luci',
    description: 'Uptime, load and memory via ubus (needs uhttpd-mod-ubus and an rpcd user).',
    url: 'http://openwrt.lan', auth: { type: 'login' },
    stats: [
      { key: 'uptime', label: 'Uptime', format: 'duration' },
      { key: 'load', label: 'Load', decimals: 2 },
      { key: 'mem', label: 'Memory', format: 'percent' },
    ],
    fetch: async (c, api) => {
      const call = (sid, obj, method, args = {}) => api.post('/ubus', { jsonrpc: '2.0', id: 1, method: 'call', params: [sid, obj, method, args] });
      return api.withSession(
        async () => {
          const r = await call('00000000000000000000000000000000', 'session', 'login', { username: c.username, password: c.password });
          const sid = r.result?.[1]?.ubus_rpc_session;
          if (!sid) throw new Error('OpenWrt login failed');
          return sid;
        },
        async (sid) => {
          const r = await call(sid, 'system', 'info');
          if (r.result?.[0] !== 0) throw new Error('HTTP 403 ubus');
          const i = r.result[1];
          return { uptime: i.uptime, load: i.load[0] / 65536, mem: 100 - pct(i.memory.free + (i.memory.buffered || 0), i.memory.total) };
        },
      );
    },
  },
  {
    id: 'npm', name: 'Nginx Proxy Manager', icon: 'nginx-proxy-manager', category: 'Network & DNS', keywords: 'reverse proxy ssl',
    description: 'Proxy hosts, certificates and ones expiring soon.',
    url: 'http://npm:81', auth: { type: 'login', userLabel: 'Email' },
    stats: [
      { key: 'hosts', label: 'Proxy hosts' },
      { key: 'enabled', label: 'Enabled', default: false },
      { key: 'certs', label: 'Certificates' },
      { key: 'expiring', label: 'Expiring <30d' },
    ],
    fetch: async (c, api) => api.withSession(() => npmToken(api, c), async (t) => {
      const h = { Authorization: `Bearer ${t}` };
      const [hosts, certs] = await Promise.all([api.get('/api/nginx/proxy-hosts', { headers: h }), api.get('/api/nginx/certificates', { headers: h })]);
      return {
        hosts: hosts.length, enabled: count(hosts, (x) => x.enabled), certs: certs.length,
        expiring: count(certs, (x) => new Date(x.expires_on) - Date.now() < 30 * 86400000),
      };
    }),
  },
  {
    id: 'traefik', name: 'Traefik', icon: 'traefik', category: 'Network & DNS', keywords: 'reverse proxy',
    description: 'Routers, services, middlewares and errors (API must be enabled).',
    url: 'http://traefik:8080', auth: { type: 'basic', optional: true },
    stats: [
      { key: 'routers', label: 'Routers', get: '/api/overview', fn: (j) => (j.http?.routers?.total || 0) + (j.tcp?.routers?.total || 0) },
      { key: 'services', label: 'Services', get: '/api/overview', fn: (j) => (j.http?.services?.total || 0) + (j.tcp?.services?.total || 0) },
      { key: 'middlewares', label: 'Middlewares', get: '/api/overview', path: 'http.middlewares.total', default: false },
      { key: 'errors', label: 'Errors', get: '/api/overview', fn: (j) => (j.http?.routers?.errors || 0) + (j.http?.services?.errors || 0), warn: 0 },
    ],
  },
  {
    id: 'caddy', name: 'Caddy', icon: 'caddy', category: 'Network & DNS', keywords: 'reverse proxy',
    description: 'Upstream health from the admin API (admin endpoint must be reachable).',
    url: 'http://caddy:2019', auth: { type: 'none' },
    stats: [
      { key: 'upstreams', label: 'Upstreams', get: '/reverse_proxy/upstreams', path: 'length' },
      { key: 'requests', label: 'Active requests', get: '/reverse_proxy/upstreams', fn: (j) => sum(j, (u) => u.num_requests) },
      { key: 'failed', label: 'Failing', get: '/reverse_proxy/upstreams', fn: (j) => count(j, (u) => u.fails > 0), warn: 0 },
    ],
  },
  {
    id: 'tailscale', name: 'Tailscale', icon: 'tailscale', category: 'Network & DNS', keywords: 'vpn mesh',
    description: 'Devices on your tailnet, online and needing updates.',
    url: 'https://api.tailscale.com', auth: { type: 'bearer', label: 'API access token', help: 'Admin console → Settings → Keys → Generate access token' },
    fields: [{ key: 'tailnet', label: 'Tailnet', type: 'text', default: '-', help: '“-” means your default tailnet.' }],
    link: () => 'https://login.tailscale.com/admin/machines',
    stats: [
      { key: 'devices', label: 'Devices', get: (c) => `/api/v2/tailnet/${c.tailnet || '-'}/devices`, path: 'devices.length' },
      { key: 'online', label: 'Online', get: (c) => `/api/v2/tailnet/${c.tailnet || '-'}/devices`, fn: (j) => count(j.devices, (d) => d.connectedToControl ?? Date.now() - Date.parse(d.lastSeen) < 300000) },
      { key: 'updates', label: 'Updates', get: (c) => `/api/v2/tailnet/${c.tailnet || '-'}/devices`, fn: (j) => count(j.devices, (d) => d.updateAvailable), default: false },
    ],
    list: {
      label: 'List devices', default: false,
      fn: async (c, api) => ((await api.get(`/api/v2/tailnet/${c.tailnet || '-'}/devices`)).devices || []).map((d) => ({
        title: d.hostname || d.name, sub: (d.addresses || [])[0], status: (d.connectedToControl ?? Date.now() - Date.parse(d.lastSeen) < 300000) ? 'up' : 'down', right: d.os,
      })),
    },
  },
  {
    id: 'headscale', name: 'Headscale', icon: 'headscale', category: 'Network & DNS', keywords: 'vpn tailscale',
    description: 'Nodes registered and online.',
    url: 'http://headscale:8080', auth: { type: 'bearer', help: 'headscale apikeys create' },
    stats: [
      { key: 'nodes', label: 'Nodes', get: '/api/v1/node', path: 'nodes.length' },
      { key: 'online', label: 'Online', get: '/api/v1/node', fn: (j) => count(j.nodes, (n) => n.online) },
    ],
  },
  {
    id: 'wg-easy', name: 'WireGuard (wg-easy)', icon: 'wireguard', category: 'Network & DNS', keywords: 'vpn',
    description: 'Clients, enabled and recently connected (wg-easy v14).',
    url: 'http://wg-easy:51821', auth: { type: 'password' },
    stats: [
      { key: 'clients', label: 'Clients' },
      { key: 'enabled', label: 'Enabled', default: false },
      { key: 'connected', label: 'Connected' },
    ],
    fetch: async (c, api) => api.withSession(
      async () => {
        const r = await api.req('/api/session', { method: 'POST', body: { password: c.password }, raw: true });
        if (!r.ok) throw new Error('wg-easy login failed');
        return api.cookieHeader(r.cookies);
      },
      async (cookie) => {
        const list = await api.get('/api/wireguard/client', { headers: { Cookie: cookie } });
        return { clients: list.length, enabled: count(list, (x) => x.enabled), connected: count(list, (x) => x.latestHandshakeAt && Date.now() - Date.parse(x.latestHandshakeAt) < 180000) };
      },
    ),
  },
  {
    id: 'cloudflare-tunnels', name: 'Cloudflare Tunnels', icon: 'cloudflare', category: 'Network & DNS', keywords: 'cloudflared zero trust',
    description: 'Tunnels and how many are healthy.',
    url: 'https://api.cloudflare.com', auth: { type: 'bearer', help: 'API token with Account → Cloudflare Tunnel → Read' },
    fields: [{ key: 'accountId', label: 'Account ID', type: 'text', required: true }],
    link: () => 'https://one.dash.cloudflare.com',
    stats: [
      { key: 'tunnels', label: 'Tunnels', get: (c) => `/client/v4/accounts/${c.accountId}/cfd_tunnel?is_deleted=false`, path: 'result.length' },
      { key: 'healthy', label: 'Healthy', get: (c) => `/client/v4/accounts/${c.accountId}/cfd_tunnel?is_deleted=false`, fn: (j) => count(j.result, (t) => t.status === 'healthy') },
    ],
  },
  {
    id: 'speedtest-tracker', name: 'Speedtest Tracker', icon: 'speedtest-tracker', category: 'Network & DNS', keywords: 'internet speed',
    description: 'Latest download, upload and ping.',
    url: 'http://speedtest-tracker', auth: { type: 'bearer', help: 'Profile → API Tokens' },
    stats: [
      { key: 'down', label: 'Download', get: '/api/v1/results/latest', path: 'data.download_bits', format: 'bitrate' },
      { key: 'up', label: 'Upload', get: '/api/v1/results/latest', path: 'data.upload_bits', format: 'bitrate' },
      { key: 'ping', label: 'Ping', get: '/api/v1/results/latest', path: 'data.ping', unit: 'ms', decimals: 0 },
    ],
  },
  {
    id: 'myspeed', name: 'MySpeed', icon: 'myspeed', category: 'Network & DNS', keywords: 'internet speed',
    description: 'Latest speed test result.',
    url: 'http://myspeed:5216', auth: { type: 'header', name: 'password', optional: true, label: 'Password (if set)' },
    stats: [
      { key: 'down', label: 'Download', get: '/api/speedtests?limit=1', path: '[0].download', unit: 'Mbit/s' },
      { key: 'up', label: 'Upload', get: '/api/speedtests?limit=1', path: '[0].upload', unit: 'Mbit/s' },
      { key: 'ping', label: 'Ping', get: '/api/speedtests?limit=1', path: '[0].ping', unit: 'ms' },
    ],
  },
  {
    id: 'public-ip', name: 'Public IP', icon: '🌍', category: 'Network & DNS', keywords: 'wan address ip',
    description: 'Your current public IPv4 address (via ipify).',
    url: 'https://api.ipify.org', auth: { type: 'none' }, refresh: 600, link: false,
    stats: [{ key: 'ip', label: 'Public IP', get: '/?format=json', path: 'ip', format: 'text' }],
  },
];
