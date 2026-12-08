// Download clients
import { count, speed, bytes } from '../server/catalog-helpers.js';

// qBittorrent: log in once (cookie), unless "bypass auth for localhost/subnet" is on.
async function qbit(api, c, path, opts = {}) {
  if (!c.username) return api.req(path, opts);
  return api.withSession(
    async () => {
      const r = await api.req('/api/v2/auth/login', { method: 'POST', form: { username: c.username, password: c.password || '' }, headers: { Referer: api.base }, raw: true });
      if (!r.ok || /fails/i.test(r.text)) throw new Error('qBittorrent login failed – check username/password');
      return api.cookieHeader(r.cookies);
    },
    (cookie) => api.req(path, { ...opts, headers: { ...opts.headers, Cookie: cookie, Referer: api.base } }),
  );
}
const QB_DL = ['downloading', 'stalledDL', 'metaDL', 'forcedDL', 'queuedDL', 'checkingDL'];
const QB_UP = ['uploading', 'stalledUP', 'forcedUP', 'queuedUP'];

// Transmission requires echoing back a session id it hands out with a 409.
async function transmission(api, c, method, args = {}) {
  const path = c.rpcPath || '/transmission/rpc';
  const go = (sid) => api.req(path, { method: 'POST', body: { method, arguments: args }, headers: sid ? { 'X-Transmission-Session-Id': sid } : {}, raw: true });
  let r = await go(transmission.sid);
  if (r.status === 409) {
    transmission.sid = r.headers.get('x-transmission-session-id');
    r = await go(transmission.sid);
  }
  if (!r.ok) throw new Error(`HTTP ${r.status} from Transmission`);
  return r.json;
}

async function deluge(api, c, method, params = []) {
  return api.withSession(
    async () => {
      const r = await api.req('/json', { method: 'POST', body: { method: 'auth.login', params: [c.password || ''], id: 1 }, raw: true });
      if (!r.json?.result) throw new Error('Deluge login failed – check the password');
      return api.cookieHeader(r.cookies);
    },
    async (cookie) => {
      const j = await api.req('/json', { method: 'POST', body: { method, params, id: 2 }, headers: { Cookie: cookie } });
      if (j.error) throw new Error(j.error.message || 'Deluge error');
      return j.result;
    },
  );
}

export default [
  {
    id: 'sabnzbd', name: 'SABnzbd', icon: 'sabnzbd', category: 'Downloads', keywords: 'usenet nzb',
    description: 'Speed, queue size and time left, with pause/resume.',
    url: 'http://sabnzbd:8080', auth: { type: 'query', name: 'apikey', help: 'Config → General → API Key' },
    stats: [
      { key: 'speed', label: 'Speed', get: '/api?mode=queue&output=json&limit=10', fn: (j) => Number(j.queue?.kbpersec || 0) * 1024, format: 'speed' },
      { key: 'queue', label: 'Queue', get: '/api?mode=queue&output=json&limit=10', fn: (j) => Number(j.queue?.noofslots_total ?? j.queue?.noofslots ?? 0) },
      { key: 'left', label: 'Remaining', get: '/api?mode=queue&output=json&limit=10', fn: (j) => Number(j.queue?.mbleft || 0) * 1048576, format: 'bytes' },
      { key: 'timeleft', label: 'Time left', get: '/api?mode=queue&output=json&limit=10', path: 'queue.timeleft', format: 'text', default: false },
    ],
    list: {
      label: 'Show queue',
      fn: async (c, api) => ((await api.get('/api?mode=queue&output=json&limit=20')).queue?.slots || []).map((s) => ({
        title: s.filename, sub: `${s.status} · ${s.sizeleft} left`, progress: Number(s.percentage), right: s.timeleft,
      })),
    },
    actions: [
      { key: 'pause', label: '⏸ Pause', run: (c, api) => api.get('/api?mode=pause&output=json') },
      { key: 'resume', label: '▶ Resume', run: (c, api) => api.get('/api?mode=resume&output=json') },
    ],
  },
  {
    id: 'nzbget', name: 'NZBGet', icon: 'nzbget', category: 'Downloads', keywords: 'usenet nzb',
    description: 'Download speed, remaining size and queue.',
    url: 'http://nzbget:6789', auth: { type: 'basic' },
    stats: [
      { key: 'speed', label: 'Speed', get: '/jsonrpc/status', path: 'result.DownloadRate', format: 'speed' },
      { key: 'left', label: 'Remaining', get: '/jsonrpc/status', fn: (j) => Number(j.result?.RemainingSizeMB || 0) * 1048576, format: 'bytes' },
      { key: 'queue', label: 'Queue', get: '/jsonrpc/listgroups', path: 'result.length' },
      { key: 'paused', label: 'Paused', get: '/jsonrpc/status', path: 'result.DownloadPaused', format: 'text', default: false },
    ],
    actions: [
      { key: 'pause', label: '⏸ Pause', run: (c, api) => api.post('/jsonrpc', { method: 'pausedownload', params: [] }) },
      { key: 'resume', label: '▶ Resume', run: (c, api) => api.post('/jsonrpc', { method: 'resumedownload', params: [] }) },
    ],
  },
  {
    id: 'qbittorrent', name: 'qBittorrent', icon: 'qbittorrent', category: 'Downloads', keywords: 'torrent',
    description: 'Speeds, torrent counts and active downloads, with pause/resume all.',
    url: 'http://qbittorrent:8080', auth: { type: 'login', optional: true, help: 'Leave blank if “Bypass authentication” is enabled for this network.' },
    stats: [
      { key: 'down', label: 'Download', format: 'speed' },
      { key: 'up', label: 'Upload', format: 'speed' },
      { key: 'downloading', label: 'Downloading' },
      { key: 'seeding', label: 'Seeding' },
      { key: 'total', label: 'Torrents', default: false },
    ],
    fetch: async (c, api) => {
      const [t, list] = await Promise.all([qbit(api, c, '/api/v2/transfer/info'), qbit(api, c, '/api/v2/torrents/info')]);
      return {
        down: t.dl_info_speed, up: t.up_info_speed, total: list.length,
        downloading: count(list, (x) => QB_DL.includes(x.state)), seeding: count(list, (x) => QB_UP.includes(x.state)),
      };
    },
    list: {
      label: 'Show active torrents',
      fn: async (c, api) => (await qbit(api, c, '/api/v2/torrents/info?filter=active&sort=dlspeed&reverse=true')).map((x) => ({
        title: x.name, sub: `${x.state} · ${bytes(x.size)}`, progress: x.progress * 100, right: x.dlspeed ? speed(x.dlspeed) : speed(x.upspeed) + ' ↑',
      })),
    },
    actions: [
      // qBittorrent 5 renamed pause/resume to stop/start – try both.
      { key: 'pause', label: '⏸ Pause all', run: async (c, api) => { try { await qbit(api, c, '/api/v2/torrents/stop', { method: 'POST', form: { hashes: 'all' } }); } catch { await qbit(api, c, '/api/v2/torrents/pause', { method: 'POST', form: { hashes: 'all' } }); } } },
      { key: 'resume', label: '▶ Resume all', run: async (c, api) => { try { await qbit(api, c, '/api/v2/torrents/start', { method: 'POST', form: { hashes: 'all' } }); } catch { await qbit(api, c, '/api/v2/torrents/resume', { method: 'POST', form: { hashes: 'all' } }); } } },
    ],
  },
  {
    id: 'transmission', name: 'Transmission', icon: 'transmission', category: 'Downloads', keywords: 'torrent',
    description: 'Speeds and torrent counts.',
    url: 'http://transmission:9091', auth: { type: 'basic', optional: true },
    fields: [{ key: 'rpcPath', label: 'RPC path', type: 'text', default: '/transmission/rpc' }],
    stats: [
      { key: 'down', label: 'Download', format: 'speed' },
      { key: 'up', label: 'Upload', format: 'speed' },
      { key: 'active', label: 'Active' },
      { key: 'total', label: 'Torrents' },
    ],
    fetch: async (c, api) => {
      const a = (await transmission(api, c, 'session-stats')).arguments || {};
      return { down: a.downloadSpeed, up: a.uploadSpeed, active: a.activeTorrentCount, total: a.torrentCount };
    },
    actions: [
      { key: 'pause', label: '⏸ Pause all', run: (c, api) => transmission(api, c, 'torrent-stop') },
      { key: 'resume', label: '▶ Resume all', run: (c, api) => transmission(api, c, 'torrent-start') },
    ],
  },
  {
    id: 'deluge', name: 'Deluge', icon: 'deluge', category: 'Downloads', keywords: 'torrent',
    description: 'Speeds and torrent counts (Web UI JSON API).',
    url: 'http://deluge:8112', auth: { type: 'password', label: 'Web UI password' },
    stats: [
      { key: 'down', label: 'Download', format: 'speed' },
      { key: 'up', label: 'Upload', format: 'speed' },
      { key: 'downloading', label: 'Downloading' },
      { key: 'total', label: 'Torrents' },
    ],
    fetch: async (c, api) => {
      const r = await deluge(api, c, 'web.update_ui', [['name', 'state', 'progress'], {}]);
      const t = Object.values(r.torrents || {});
      return { down: r.stats?.download_rate, up: r.stats?.upload_rate, total: t.length, downloading: count(t, (x) => x.state === 'Downloading') };
    },
    actions: [
      { key: 'pause', label: '⏸ Pause all', run: (c, api) => deluge(api, c, 'core.pause_session') },
      { key: 'resume', label: '▶ Resume all', run: (c, api) => deluge(api, c, 'core.resume_session') },
    ],
  },
  {
    id: 'aria2', name: 'aria2', icon: 'aria2', category: 'Downloads',
    description: 'Speeds and active downloads over JSON-RPC.',
    url: 'http://aria2:6800', auth: { type: 'password', label: 'RPC secret', optional: true },
    stats: [
      { key: 'down', label: 'Download', format: 'speed' },
      { key: 'up', label: 'Upload', format: 'speed' },
      { key: 'active', label: 'Active' },
      { key: 'waiting', label: 'Waiting' },
    ],
    fetch: async (c, api) => {
      const j = await api.post('/jsonrpc', { jsonrpc: '2.0', id: 'p', method: 'aria2.getGlobalStat', params: c.password ? [`token:${c.password}`] : [] });
      if (j.error) throw new Error(j.error.message);
      const r = j.result;
      return { down: Number(r.downloadSpeed), up: Number(r.uploadSpeed), active: Number(r.numActive), waiting: Number(r.numWaiting) };
    },
  },
  {
    id: 'flood', name: 'Flood', icon: 'flood', category: 'Downloads', keywords: 'torrent rtorrent',
    description: 'Transfer speeds from the Flood web UI.',
    url: 'http://flood:3000', auth: { type: 'login' },
    stats: [
      { key: 'down', label: 'Download', format: 'speed' },
      { key: 'up', label: 'Upload', format: 'speed' },
    ],
    fetch: async (c, api) => api.withSession(
      async () => {
        const r = await api.req('/api/auth/authenticate', { method: 'POST', body: { username: c.username, password: c.password }, raw: true });
        if (!r.ok) throw new Error('Flood login failed');
        return api.cookieHeader(r.cookies);
      },
      async (cookie) => {
        const s = await api.get('/api/stats', { headers: { Cookie: cookie } });
        return { down: s.downRate, up: s.upRate };
      },
    ),
  },
  {
    id: 'pyload', name: 'pyLoad', icon: 'pyload', category: 'Downloads',
    description: 'Speed and queue from pyLoad-ng.',
    url: 'http://pyload:8000', auth: { type: 'basic' },
    stats: [
      { key: 'speed', label: 'Speed', get: '/api/statusServer', path: 'speed', format: 'speed' },
      { key: 'active', label: 'Active', get: '/api/statusServer', path: 'active' },
      { key: 'queue', label: 'Queue', get: '/api/statusServer', path: 'queue' },
    ],
  },
  {
    id: 'jdownloader-myjd', name: 'JDownloader (local API)', icon: 'jdownloader', category: 'Downloads',
    description: 'Download speed from JDownloader’s local “Deprecated API” (enable in Advanced Settings).',
    url: 'http://jdownloader:3128', auth: { type: 'none' },
    stats: [
      { key: 'speed', label: 'Speed', get: '/downloadcontroller/getSpeedInBps', fn: (j) => (typeof j === 'object' ? j.data : Number(j)), format: 'speed' },
      { key: 'state', label: 'State', get: '/downloadcontroller/getCurrentState', fn: (j) => (typeof j === 'object' ? j.data : j), format: 'text' },
    ],
  },
];
