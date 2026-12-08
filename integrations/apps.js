// Self-hosted apps: files, documents, recipes, tasks, finance, notifications, auth, automation
import { count, sum, isoDate, ago } from '../server/catalog-helpers.js';

const TOKEN = (help) => ({ type: 'header', name: 'Authorization', prefix: 'Token ', label: 'API token', help });

export default [
  {
    id: 'nextcloud', name: 'Nextcloud', icon: 'nextcloud', category: 'Apps', keywords: 'files cloud',
    description: 'Files, active users, free space and CPU load (admin or serverinfo token).',
    url: 'https://cloud.example.com', auth: { type: 'basic', label: 'App password', help: 'Personal settings → Security → Create new app password (admin user)' },
    headers: { 'OCS-APIRequest': 'true' },
    stats: [
      { key: 'files', label: 'Files', get: '/ocs/v2.php/apps/serverinfo/api/v1/info?format=json', path: 'ocs.data.nextcloud.storage.num_files' },
      { key: 'active', label: 'Active (5m)', get: '/ocs/v2.php/apps/serverinfo/api/v1/info?format=json', path: 'ocs.data.activeUsers.last5minutes' },
      { key: 'free', label: 'Free space', get: '/ocs/v2.php/apps/serverinfo/api/v1/info?format=json', path: 'ocs.data.nextcloud.system.freespace', format: 'bytes' },
      { key: 'users', label: 'Users', get: '/ocs/v2.php/apps/serverinfo/api/v1/info?format=json', path: 'ocs.data.nextcloud.storage.num_users', default: false },
      { key: 'load', label: 'Load', get: '/ocs/v2.php/apps/serverinfo/api/v1/info?format=json', path: 'ocs.data.nextcloud.system.cpuload[0]', decimals: 2, default: false },
    ],
  },
  {
    id: 'paperless', name: 'Paperless-ngx', icon: 'paperless-ngx', category: 'Apps', keywords: 'documents ocr',
    description: 'Total documents and inbox count.',
    url: 'http://paperless:8000', auth: TOKEN('Profile → API Auth Token'),
    stats: [
      { key: 'total', label: 'Documents', get: '/api/statistics/', path: 'documents_total' },
      { key: 'inbox', label: 'Inbox', get: '/api/statistics/', path: 'documents_inbox' },
    ],
  },
  {
    id: 'mealie', name: 'Mealie', icon: 'mealie', category: 'Apps', keywords: 'recipes food',
    description: 'Recipes, categories and tags (Mealie v2).',
    url: 'http://mealie:9000', auth: { type: 'bearer', help: 'Profile → Manage API tokens' },
    stats: [
      { key: 'recipes', label: 'Recipes', get: '/api/households/statistics', path: 'totalRecipes' },
      { key: 'categories', label: 'Categories', get: '/api/households/statistics', path: 'totalCategories' },
      { key: 'tags', label: 'Tags', get: '/api/households/statistics', path: 'totalTags', default: false },
    ],
  },
  {
    id: 'tandoor', name: 'Tandoor Recipes', icon: 'tandoor', category: 'Apps', keywords: 'recipes food',
    description: 'Recipe and shopping-list counts.',
    url: 'http://tandoor:8080', auth: { type: 'bearer' },
    stats: [
      { key: 'recipes', label: 'Recipes', get: '/api/recipe/?page_size=1', path: 'count' },
      { key: 'shopping', label: 'To buy', get: '/api/shopping-list-entry/?checked=false', fn: (j) => (Array.isArray(j) ? j.length : j.count) },
    ],
  },
  {
    id: 'grocy', name: 'Grocy', icon: 'grocy', category: 'Apps', keywords: 'groceries pantry chores',
    description: 'Products due, overdue, expired and missing; overdue chores.',
    url: 'http://grocy', auth: { type: 'header', name: 'GROCY-API-KEY', help: 'User menu → Manage API keys' },
    stats: [
      { key: 'due', label: 'Due soon', get: '/api/stock/volatile', path: 'due_products.length' },
      { key: 'overdue', label: 'Overdue', get: '/api/stock/volatile', path: 'overdue_products.length' },
      { key: 'expired', label: 'Expired', get: '/api/stock/volatile', path: 'expired_products.length', warn: 0 },
      { key: 'missing', label: 'Missing', get: '/api/stock/volatile', path: 'missing_products.length', default: false },
      { key: 'chores', label: 'Chores overdue', get: '/api/chores', fn: (j) => count(j, (c) => c.next_estimated_execution_time && new Date(c.next_estimated_execution_time) < new Date()), default: false },
    ],
  },
  {
    id: 'homebox', name: 'Homebox', icon: 'homebox', category: 'Apps', keywords: 'inventory',
    description: 'Items, locations and total value of your inventory.',
    url: 'http://homebox:7745', auth: { type: 'login', userLabel: 'Email' },
    stats: [
      { key: 'items', label: 'Items' },
      { key: 'locations', label: 'Locations' },
      { key: 'value', label: 'Value' },
    ],
    async fetch(c, api) {
      return api.withSession(
        async () => (await api.post('/api/v1/users/login', { username: c.username, password: c.password, stayLoggedIn: true })).token,
        async (t) => {
          const s = await api.get('/api/v1/groups/statistics', { headers: { Authorization: t.startsWith('Bearer') ? t : `Bearer ${t}` } });
          return { items: s.totalItems, locations: s.totalLocations, value: s.totalItemPrice ?? s.totalValue };
        },
      );
    },
  },
  {
    id: 'vikunja', name: 'Vikunja', icon: 'vikunja', category: 'Apps', keywords: 'tasks todo',
    description: 'Open tasks and overdue tasks.',
    url: 'http://vikunja:3456', auth: { type: 'bearer', help: 'Settings → API Tokens (tasks: read all)' },
    stats: [
      { key: 'open', label: 'Open tasks', get: '/api/v1/tasks/all?filter=done%3Dfalse&per_page=250', path: 'length' },
      { key: 'overdue', label: 'Overdue', get: '/api/v1/tasks/all?filter=done%3Dfalse&per_page=250', fn: (j) => count(j, (t) => t.due_date && !t.due_date.startsWith('0001') && new Date(t.due_date) < new Date()), warn: 0 },
    ],
    list: {
      label: 'Show due tasks',
      fn: async (c, api) => (await api.get('/api/v1/tasks/all?filter=done%3Dfalse&sort_by=due_date&order_by=asc&per_page=50'))
        .filter((t) => t.due_date && !t.due_date.startsWith('0001'))
        .map((t) => ({ title: t.title, status: new Date(t.due_date) < new Date() ? 'down' : undefined, right: new Date(t.due_date).toLocaleDateString() })),
    },
  },
  {
    id: 'firefly', name: 'Firefly III', icon: 'firefly-iii', category: 'Apps', keywords: 'finance budget money',
    description: 'Net worth plus money spent and earned this month.',
    url: 'http://firefly:8080', auth: { type: 'bearer', help: 'Options → Profile → OAuth → Personal Access Tokens' },
    stats: ['net-worth:Net worth', 'spent:Spent', 'earned:Earned'].map((x) => {
      const [k, label] = x.split(':');
      return {
        key: k, label, format: 'text',
        get: () => { const n = new Date(); return `/api/v1/summary/basic?start=${isoDate(new Date(n.getFullYear(), n.getMonth(), 1))}&end=${isoDate(n)}`; },
        fn: (j) => Object.entries(j).find(([kk]) => kk.startsWith(`${k}-in-`))?.[1]?.value_parsed,
      };
    }),
  },
  {
    id: 'actual-ghostfolio', name: 'Ghostfolio', icon: 'ghostfolio', category: 'Apps', keywords: 'finance investments portfolio',
    description: 'Portfolio value and performance.',
    url: 'http://ghostfolio:3333', auth: { type: 'password', label: 'Security token', help: 'Account → Security token' },
    stats: [
      { key: 'value', label: 'Value', format: 'number' },
      { key: 'today', label: 'Today', format: 'percent' },
      { key: 'total', label: 'Total', format: 'percent' },
    ],
    async fetch(c, api) {
      return api.withSession(
        async () => (await api.post('/api/v1/auth/anonymous', { accessToken: c.password })).authToken,
        async (t) => {
          const h = { Authorization: `Bearer ${t}` };
          const [d, m] = await Promise.all([api.get('/api/v2/portfolio/performance?range=1d', { headers: h }), api.get('/api/v2/portfolio/performance?range=max', { headers: h })]);
          return { value: m.performance?.currentNetWorth ?? m.performance?.currentValue, today: (d.performance?.netPerformancePercentage || 0) * 100, total: (m.performance?.netPerformancePercentage || 0) * 100 };
        },
      );
    },
  },
  {
    id: 'linkding', name: 'Linkding', icon: 'linkding', category: 'Apps', keywords: 'bookmarks',
    description: 'Bookmark count.',
    url: 'http://linkding:9090', auth: TOKEN('Settings → Integrations → REST API'),
    stats: [
      { key: 'bookmarks', label: 'Bookmarks', get: '/api/bookmarks/?limit=1', path: 'count' },
      { key: 'unread', label: 'Unread', get: '/api/bookmarks/?limit=1&q=%21unread', path: 'count' },
    ],
  },
  {
    id: 'karakeep', name: 'Karakeep (Hoarder)', icon: 'karakeep', category: 'Apps', keywords: 'bookmarks hoarder',
    description: 'Bookmarks, favourites and tags.',
    url: 'http://karakeep:3000', auth: { type: 'bearer', help: 'Settings → API Keys' },
    stats: [
      { key: 'bookmarks', label: 'Bookmarks', get: '/api/v1/users/me/stats', path: 'numBookmarks' },
      { key: 'favorites', label: 'Favourites', get: '/api/v1/users/me/stats', path: 'numFavorites' },
      { key: 'tags', label: 'Tags', get: '/api/v1/users/me/stats', path: 'numTags', default: false },
    ],
  },
  {
    id: 'miniflux', name: 'Miniflux', icon: 'miniflux', category: 'Apps', keywords: 'rss feeds reader',
    description: 'Unread entries and feed count.',
    url: 'http://miniflux:8080', auth: { type: 'header', name: 'X-Auth-Token', help: 'Settings → API Keys' },
    stats: [
      { key: 'unread', label: 'Unread', get: '/v1/feeds/counters', fn: (j) => sum(Object.values(j.unreads || {})) },
      { key: 'feeds', label: 'Feeds', get: '/v1/feeds', path: 'length' },
    ],
  },
  {
    id: 'freshrss', name: 'FreshRSS', icon: 'freshrss', category: 'Apps', keywords: 'rss feeds reader',
    description: 'Unread articles (Google Reader API; enable API access and set an API password).',
    url: 'http://freshrss', auth: { type: 'login', label: 'API password' },
    stats: [{ key: 'unread', label: 'Unread' }, { key: 'feeds', label: 'Feeds' }],
    async fetch(c, api) {
      return api.withSession(
        async () => {
          const t = await api.get(`/api/greader.php/accounts/ClientLogin?Email=${encodeURIComponent(c.username)}&Passwd=${encodeURIComponent(c.password)}`);
          const m = String(t).match(/Auth=(.+)/);
          if (!m) throw new Error('FreshRSS login failed');
          return m[1].trim();
        },
        async (auth) => {
          const h = { Authorization: `GoogleLogin auth=${auth}` };
          const [u, s] = await Promise.all([api.get('/api/greader.php/reader/api/0/unread-count?output=json', { headers: h }), api.get('/api/greader.php/reader/api/0/subscription/list?output=json', { headers: h })]);
          return { unread: u.max ?? sum(u.unreadcounts, (x) => (String(x.id).startsWith('feed/') ? x.count : 0)), feeds: s.subscriptions?.length };
        },
      );
    },
  },
  {
    id: 'gitea', name: 'Gitea / Forgejo', icon: 'gitea', category: 'Apps', keywords: 'git forgejo code',
    description: 'Unread notifications and open issues assigned to you.',
    url: 'http://gitea:3000', auth: { type: 'header', name: 'Authorization', prefix: 'token ', label: 'Access token', help: 'Settings → Applications → Generate token' },
    stats: [
      { key: 'notifications', label: 'Notifications', get: '/api/v1/notifications/new', path: 'new' },
      { key: 'issues', label: 'Assigned issues', get: '/api/v1/repos/issues/search?state=open&assigned=true&type=issues&limit=50', path: 'length' },
      { key: 'prs', label: 'Review requests', get: '/api/v1/repos/issues/search?state=open&review_requested=true&type=pulls&limit=50', path: 'length', default: false },
    ],
  },
  {
    id: 'gitlab', name: 'GitLab', icon: 'gitlab', category: 'Apps', keywords: 'git code ci',
    description: 'Pending to-dos, assigned issues and merge requests.',
    url: 'https://gitlab.com', auth: { type: 'header', name: 'PRIVATE-TOKEN', label: 'Personal access token', help: 'Scope read_api' },
    stats: [
      { key: 'todos', label: 'To-dos', get: '/api/v4/todos?state=pending&per_page=100', path: 'length' },
      { key: 'issues', label: 'Issues', get: '/api/v4/issues?scope=assigned_to_me&state=opened&per_page=100', path: 'length' },
      { key: 'mrs', label: 'MRs', get: '/api/v4/merge_requests?scope=assigned_to_me&state=opened&per_page=100', path: 'length' },
    ],
  },
  {
    id: 'authentik-stats', name: 'Authentik', icon: 'authentik', category: 'Apps', keywords: 'sso identity users',
    description: 'Users, applications and failed logins.',
    url: 'https://auth.example.com', auth: { type: 'bearer', help: 'Directory → Tokens and App passwords → API token' },
    stats: [
      { key: 'users', label: 'Users', get: '/api/v3/core/users/?page_size=1', path: 'pagination.count' },
      { key: 'apps', label: 'Applications', get: '/api/v3/core/applications/?page_size=1', path: 'pagination.count' },
      { key: 'failed', label: 'Failed logins (24h)', get: () => `/api/v3/events/events/?action=login_failed&page_size=1&created__gt=${encodeURIComponent(new Date(Date.now() - 86400000).toISOString())}`, path: 'pagination.count', warn: 10 },
    ],
  },
  {
    id: 'mailcow', name: 'Mailcow', icon: 'mailcow', category: 'Apps', keywords: 'email mail server',
    description: 'Domains, mailboxes and mail queue.',
    url: 'https://mail.example.com', auth: { type: 'header', name: 'X-API-Key', help: 'Configuration → Access → API (read-only key)' },
    stats: [
      { key: 'domains', label: 'Domains', get: '/api/v1/get/domain/all', path: 'length' },
      { key: 'mailboxes', label: 'Mailboxes', get: '/api/v1/get/mailbox/all', path: 'length' },
      { key: 'queue', label: 'Queue', get: '/api/v1/get/mailq/all', path: 'length', warn: 20 },
    ],
  },
  {
    id: 'syncthing', name: 'Syncthing', icon: 'syncthing', category: 'Apps', keywords: 'sync files',
    description: 'Connected devices, folders and uptime.',
    url: 'http://syncthing:8384', auth: { type: 'header', name: 'X-API-Key', help: 'Actions → Settings → API Key' },
    stats: [
      { key: 'connected', label: 'Devices online', get: '/rest/system/connections', fn: (j) => count(Object.values(j.connections || {}), (x) => x.connected) },
      { key: 'folders', label: 'Folders', get: '/rest/config/folders', path: 'length' },
      { key: 'uptime', label: 'Uptime', get: '/rest/system/status', path: 'uptime', format: 'duration', default: false },
    ],
  },
  {
    id: 'n8n', name: 'n8n', icon: 'n8n', category: 'Apps', keywords: 'automation workflows',
    description: 'Active workflows and recent failed executions.',
    url: 'http://n8n:5678', auth: { type: 'header', name: 'X-N8N-API-KEY', help: 'Settings → n8n API → Create an API key' },
    stats: [
      { key: 'active', label: 'Active workflows', get: '/api/v1/workflows?active=true&limit=250', path: 'data.length' },
      { key: 'failed', label: 'Failed runs', get: '/api/v1/executions?status=error&limit=100', path: 'data.length', warn: 0 },
    ],
  },
  {
    id: 'bookstack', name: 'BookStack', icon: 'bookstack', category: 'Apps', keywords: 'wiki docs',
    description: 'Shelves, books and pages.',
    url: 'http://bookstack', auth: { type: 'header', name: 'Authorization', prefix: 'Token ', label: 'Token ID:Token secret', help: 'Profile → API Tokens. Enter as id:secret' },
    stats: [
      { key: 'shelves', label: 'Shelves', get: '/api/shelves?count=1', path: 'total' },
      { key: 'books', label: 'Books', get: '/api/books?count=1', path: 'total' },
      { key: 'pages', label: 'Pages', get: '/api/pages?count=1', path: 'total' },
    ],
  },
  {
    id: 'wikijs', name: 'Wiki.js', icon: 'wikijs', category: 'Apps', keywords: 'wiki docs',
    description: 'Page count (GraphQL API key).',
    url: 'http://wikijs:3000', auth: { type: 'bearer' },
    stats: [{ key: 'pages', label: 'Pages', method: 'POST', get: '/graphql', body: { query: '{ pages { list { id } } }' }, path: 'data.pages.list.length' }],
  },
  {
    id: 'gotify', name: 'Gotify', icon: 'gotify', category: 'Apps', keywords: 'notifications push',
    description: 'Recent notifications.',
    url: 'http://gotify', auth: { type: 'header', name: 'X-Gotify-Key', label: 'Client token', help: 'Clients → Create client' },
    stats: [{ key: 'messages', label: 'Messages', get: '/message?limit=100', path: 'messages.length' }],
    list: {
      label: 'Show recent messages',
      fn: async (c, api) => ((await api.get('/message?limit=20')).messages || []).map((m) => ({ title: m.title || m.message, sub: m.title ? m.message : '', right: ago(m.date), status: m.priority >= 8 ? 'down' : undefined })),
    },
  },
  {
    id: 'ntfy', name: 'ntfy', icon: 'ntfy', category: 'Apps', keywords: 'notifications push',
    description: 'Messages on a topic in the last 24 hours.',
    url: 'https://ntfy.sh', auth: { type: 'bearer', optional: true, label: 'Access token (if protected)' },
    fields: [{ key: 'topic', label: 'Topic', type: 'text', required: true }],
    stats: [{ key: 'count', label: 'Messages (24h)', get: (c) => `/${encodeURIComponent(c.topic)}/json?poll=1&since=24h`, fn: (t) => String(t).split('\n').filter((l) => l.includes('"event":"message"')).length }],
    list: {
      label: 'Show recent messages',
      fn: async (c, api) => String(await api.get(`/${encodeURIComponent(c.topic)}/json?poll=1&since=24h`)).split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter((m) => m?.event === 'message').reverse()
        .map((m) => ({ title: m.title || m.message, sub: m.title ? m.message : '', right: ago(m.time * 1000), status: m.priority >= 4 ? 'warn' : undefined })),
    },
  },
  {
    id: 'vaultwarden', name: 'Vaultwarden', icon: 'vaultwarden', category: 'Apps', keywords: 'bitwarden passwords',
    description: 'Is the server alive (health check).',
    url: 'http://vaultwarden', auth: { type: 'none' },
    stats: [{ key: 'status', label: 'Status', get: '/alive', fn: () => 'alive', format: 'text' }],
  },
  {
    id: 'calibre-web', name: 'Calibre-Web', icon: 'calibre-web', category: 'Apps', keywords: 'books ebooks',
    description: 'Book, author and series counts via OPDS stats.',
    url: 'http://calibre-web:8083', auth: { type: 'basic' },
    stats: [
      { key: 'books', label: 'Books', get: '/opds/stats', path: 'books' },
      { key: 'authors', label: 'Authors', get: '/opds/stats', path: 'authors' },
      { key: 'series', label: 'Series', get: '/opds/stats', path: 'series', default: false },
    ],
  },
  {
    id: 'pterodactyl', name: 'Pterodactyl / Pelican', icon: 'pterodactyl', category: 'Apps', keywords: 'game servers',
    description: 'Your game servers and how many are running.',
    url: 'https://panel.example.com', auth: { type: 'bearer', label: 'Client API key', help: 'Account → API Credentials' },
    stats: [
      { key: 'servers', label: 'Servers' },
      { key: 'running', label: 'Running' },
    ],
    async fetch(c, api) {
      const list = (await api.get('/api/client')).data || [];
      const states = await Promise.all(list.map((s) => api.get(`/api/client/servers/${s.attributes.identifier}/resources`).then((r) => r.attributes?.current_state).catch(() => null)));
      return { servers: list.length, running: count(states, (s) => s === 'running') };
    },
  },
];
