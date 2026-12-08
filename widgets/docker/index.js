// Docker containers with start / stop / restart.
const isSocket = (u) => String(u || '').startsWith('unix://');

async function docker(c, http, path, method = 'GET') {
  const url = String(c.url || 'unix:///var/run/docker.sock');
  const r = await http.request(isSocket(url) ? `http://localhost${path}` : url.replace(/\/+$/, '') + path, {
    method, socketPath: isSocket(url) ? url.slice(7) : undefined, insecure: true, timeout: 20000,
  }).catch((e) => {
    if (/ENOENT|EACCES/.test(e.message) && isSocket(url)) throw new Error(`Can't open ${url.slice(7)} – mount the Docker socket into the Portico container (see README)`);
    throw e;
  });
  if (!r.ok && r.status !== 304) throw new Error(`Docker API: HTTP ${r.status}${r.json?.message ? ' – ' + r.json.message : ''}`);
  return r.json;
}

const iconFor = (image = '') => image.split('@')[0].split(':')[0].split('/').pop().replace(/[^a-z0-9-]/gi, '').toLowerCase();

async function containers(c, http) {
  const list = await docker(c, http, '/containers/json?all=1');
  const f = String(c.filter || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return list
    .map((x) => ({ ...x, name: (x.Names?.[0] || x.Id.slice(0, 12)).replace(/^\//, '') }))
    .filter((x) => !f.length || f.some((p) => x.name.toLowerCase().includes(p) || (x.Labels?.['com.docker.compose.project'] || '').toLowerCase() === p))
    .filter((x) => c.showStopped !== false || x.State === 'running')
    .sort((a, b) => a.name.localeCompare(b.name));
}

export default {
  type: 'docker',
  name: 'Docker containers',
  icon: 'docker',
  category: 'Infrastructure',
  keywords: 'containers compose start stop restart',
  description: 'List containers with status and start / stop / restart buttons.',
  defaultSize: { w: 4, h: 5 },
  refresh: 15,
  schema: [
    { key: 'url', label: 'Docker API', type: 'url', default: 'unix:///var/run/docker.sock', help: 'Mount /var/run/docker.sock into Portico, or point at a socket proxy such as http://socket-proxy:2375 (with POST/CONTAINERS allowed for controls).' },
    { key: 'filter', label: 'Only containers matching', type: 'text', placeholder: 'Blank = all. Comma-separated names or compose project names' },
    { key: 'showStopped', label: 'Show stopped containers', type: 'checkbox', default: true },
    { key: 'layout', label: 'Layout', type: 'select', default: 'list', options: [['list', 'List'], ['tiles', 'Tiles']] },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 15, min: 5 },
  ],
  async fetch(c, { http }) {
    return {
      items: (await containers(c, http)).map((x) => {
        const running = x.State === 'running';
        return {
          id: x.Id, name: x.name, icon: iconFor(x.Image), kind: 'buttons', on: running,
          sub: `${x.Status}${/unhealthy/.test(x.Status) ? ' ⚠️' : ''}`,
          buttons: running
            ? [{ op: 'restart', label: '↻', title: 'Restart' }, { op: 'stop', label: '■', title: 'Stop', confirm: `Stop ${x.name}?` }]
            : [{ op: 'start', label: '▶', title: 'Start' }],
        };
      }),
    };
  },
  async action(c, { http, item, action }) {
    if (!['start', 'stop', 'restart'].includes(action)) throw new Error('Unknown action');
    const target = (await containers(c, http)).find((x) => x.Id === item);
    if (!target) throw new Error('That container is not on this widget');
    await docker(c, http, `/containers/${target.Id}/${action}`, 'POST');
  },
};
