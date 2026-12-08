// *arr stack, request managers, transcoding
import { count, sum, pad, isoDate, daysFromNow, shortDate } from '../server/catalog-helpers.js';

const KEY = (where = 'Settings → General → Security → API Key') => ({ type: 'header', name: 'X-Api-Key', help: where });
const calendarRange = () => `start=${isoDate(new Date())}&end=${isoDate(daysFromNow(14))}`;

export default [
  {
    id: 'sonarr', name: 'Sonarr', icon: 'sonarr', category: 'Media management', keywords: 'tv shows arr',
    description: 'Download queue, missing episodes, series count and upcoming episodes.',
    url: 'http://sonarr:8989', auth: KEY(),
    stats: [
      { key: 'queue', label: 'Queue', get: '/api/v3/queue?pageSize=1', path: 'totalRecords' },
      { key: 'missing', label: 'Missing', get: '/api/v3/wanted/missing?pageSize=1', path: 'totalRecords' },
      { key: 'series', label: 'Series', get: '/api/v3/series', path: 'length' },
    ],
    list: {
      label: 'Show upcoming episodes',
      fn: async (c, api) => (await api.get(`/api/v3/calendar?${calendarRange()}&includeSeries=true`)).map((e) => ({
        title: e.series?.title || 'Episode',
        sub: `S${pad(e.seasonNumber)}E${pad(e.episodeNumber)} · ${e.title || ''}`,
        right: shortDate(e.airDateUtc),
        status: e.hasFile ? 'ok' : undefined,
      })),
    },
  },
  {
    id: 'radarr', name: 'Radarr', icon: 'radarr', category: 'Media management', keywords: 'movies arr',
    description: 'Download queue, missing movies, library size and upcoming releases.',
    url: 'http://radarr:7878', auth: KEY(),
    stats: [
      { key: 'queue', label: 'Queue', get: '/api/v3/queue?pageSize=1', path: 'totalRecords' },
      { key: 'missing', label: 'Missing', get: '/api/v3/movie', fn: (j) => count(j, (m) => m.monitored && !m.hasFile && m.isAvailable) },
      { key: 'movies', label: 'Movies', get: '/api/v3/movie', path: 'length' },
    ],
    list: {
      label: 'Show upcoming releases',
      fn: async (c, api) => (await api.get(`/api/v3/calendar?${calendarRange()}`)).map((m) => ({
        title: m.title, sub: m.digitalRelease ? 'Digital' : m.physicalRelease ? 'Physical' : 'Cinema',
        right: shortDate(m.digitalRelease || m.physicalRelease || m.inCinemas), status: m.hasFile ? 'ok' : undefined,
      })),
    },
  },
  {
    id: 'lidarr', name: 'Lidarr', icon: 'lidarr', category: 'Media management', keywords: 'music arr',
    description: 'Queue, missing albums and artist count.',
    url: 'http://lidarr:8686', auth: KEY(),
    stats: [
      { key: 'queue', label: 'Queue', get: '/api/v1/queue?pageSize=1', path: 'totalRecords' },
      { key: 'missing', label: 'Missing', get: '/api/v1/wanted/missing?pageSize=1', path: 'totalRecords' },
      { key: 'artists', label: 'Artists', get: '/api/v1/artist', path: 'length' },
    ],
  },
  {
    id: 'readarr', name: 'Readarr', icon: 'readarr', category: 'Media management', keywords: 'books arr',
    description: 'Queue, missing books and author count.',
    url: 'http://readarr:8787', auth: KEY(),
    stats: [
      { key: 'queue', label: 'Queue', get: '/api/v1/queue?pageSize=1', path: 'totalRecords' },
      { key: 'missing', label: 'Missing', get: '/api/v1/wanted/missing?pageSize=1', path: 'totalRecords' },
      { key: 'authors', label: 'Authors', get: '/api/v1/author', path: 'length' },
    ],
  },
  {
    id: 'whisparr', name: 'Whisparr', icon: 'whisparr', category: 'Media management', keywords: 'arr',
    description: 'Queue and library size.',
    url: 'http://whisparr:6969', auth: KEY(),
    stats: [
      { key: 'queue', label: 'Queue', get: '/api/v3/queue?pageSize=1', path: 'totalRecords' },
      { key: 'items', label: 'Library', get: '/api/v3/movie', path: 'length' },
    ],
  },
  {
    id: 'prowlarr', name: 'Prowlarr', icon: 'prowlarr', category: 'Media management', keywords: 'indexers arr',
    description: 'Indexers, grabs and failed queries.',
    url: 'http://prowlarr:9696', auth: KEY(),
    stats: [
      { key: 'indexers', label: 'Indexers', get: '/api/v1/indexer', path: 'length' },
      { key: 'grabs', label: 'Grabs', get: '/api/v1/indexerstats', fn: (j) => sum(j.indexers, (i) => i.numberOfGrabs) },
      { key: 'queries', label: 'Queries', get: '/api/v1/indexerstats', fn: (j) => sum(j.indexers, (i) => i.numberOfQueries) },
      { key: 'failed', label: 'Failed', get: '/api/v1/indexerstats', fn: (j) => sum(j.indexers, (i) => i.numberOfFailedQueries), default: false },
    ],
  },
  {
    id: 'bazarr', name: 'Bazarr', icon: 'bazarr', category: 'Media management', keywords: 'subtitles arr',
    description: 'Episodes and movies still missing subtitles.',
    url: 'http://bazarr:6767', auth: { type: 'header', name: 'X-API-KEY', help: 'Settings → General → Security' },
    stats: [
      { key: 'episodes', label: 'Episodes wanted', get: '/api/badges', path: 'episodes' },
      { key: 'movies', label: 'Movies wanted', get: '/api/badges', path: 'movies' },
    ],
  },
  ...['overseerr', 'jellyseerr'].map((id) => ({
    id, name: id === 'overseerr' ? 'Overseerr' : 'Jellyseerr', icon: id, category: 'Media management', keywords: 'requests',
    description: 'Media requests: pending, processing, available.',
    url: `http://${id}:5055`, auth: KEY('Settings → General → API Key'),
    stats: [
      { key: 'pending', label: 'Pending', get: '/api/v1/request/count', path: 'pending' },
      { key: 'processing', label: 'Processing', get: '/api/v1/request/count', path: 'processing' },
      { key: 'approved', label: 'Approved', get: '/api/v1/request/count', path: 'approved', default: false },
      { key: 'available', label: 'Available', get: '/api/v1/request/count', path: 'available' },
      { key: 'total', label: 'Total', get: '/api/v1/request/count', path: 'total', default: false },
    ],
  })),
  {
    id: 'tdarr', name: 'Tdarr', icon: 'tdarr', category: 'Media management', keywords: 'transcode',
    description: 'Files processed, transcodes and space saved.',
    url: 'http://tdarr:8265', auth: { type: 'header', name: 'x-api-key', optional: true, help: 'Only needed if you enabled auth in Tdarr' },
    stats: ['totalFileCount:Files', 'totalTranscodeCount:Transcodes', 'totalHealthCheckCount:Health checks', 'sizeDiff:Saved'].map((x) => {
      const [k, label] = x.split(':');
      return {
        key: k, label, method: 'POST', get: '/api/v2/cruddb',
        body: { data: { collection: 'StatisticsJSONDB', mode: 'getById', docID: 'statistics' } },
        path: k, ...(k === 'sizeDiff' ? { unit: 'GB', decimals: 1 } : {}),
      };
    }),
  },
  {
    id: 'autobrr', name: 'autobrr', icon: 'autobrr', category: 'Media management', keywords: 'irc releases',
    description: 'Releases seen, filtered and pushed.',
    url: 'http://autobrr:7474', auth: { type: 'header', name: 'X-API-Token', help: 'Settings → API keys' },
    stats: [
      { key: 'total', label: 'Releases', get: '/api/release/stats', path: 'total_count' },
      { key: 'filtered', label: 'Filtered', get: '/api/release/stats', path: 'filtered_count' },
      { key: 'approved', label: 'Pushed', get: '/api/release/stats', path: 'push_approved_count' },
      { key: 'rejected', label: 'Rejected', get: '/api/release/stats', path: 'push_rejected_count', default: false },
    ],
  },
  {
    id: 'maintainerr', name: 'Maintainerr', icon: 'maintainerr', category: 'Media management',
    description: 'Collections and media scheduled for removal.',
    url: 'http://maintainerr:6246', auth: { type: 'none' },
    stats: [
      { key: 'collections', label: 'Collections', get: '/api/collections', path: 'length' },
      { key: 'media', label: 'Media', get: '/api/collections', fn: (j) => sum(j, (c) => c.media?.length) },
    ],
  },
];
