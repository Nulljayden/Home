// Media servers & libraries
import { count, sum } from '../server/catalog-helpers.js';

const embyLike = (id, name, icon, prefix, auth) => ({
  id, name, icon, category: 'Media servers',
  description: `Active streams, now playing and library counts from ${name}.`,
  url: id === 'jellyfin' ? 'http://jellyfin:8096' : 'http://emby:8096',
  auth,
  stats: [
    { key: 'streams', label: 'Playing now', get: `${prefix}/Sessions?activeWithinSeconds=600`, fn: (j) => count(j, (s) => s.NowPlayingItem) },
    { key: 'movies', label: 'Movies', get: `${prefix}/Items/Counts`, path: 'MovieCount' },
    { key: 'series', label: 'Series', get: `${prefix}/Items/Counts`, path: 'SeriesCount' },
    { key: 'episodes', label: 'Episodes', get: `${prefix}/Items/Counts`, path: 'EpisodeCount', default: false },
    { key: 'songs', label: 'Songs', get: `${prefix}/Items/Counts`, path: 'SongCount', default: false },
  ],
  list: {
    label: 'Show what’s playing',
    fn: async (c, api) => (await api.get(`${prefix}/Sessions?activeWithinSeconds=600`))
      .filter((s) => s.NowPlayingItem)
      .map((s) => {
        const it = s.NowPlayingItem;
        return {
          title: it.SeriesName ? `${it.SeriesName} – ${it.Name}` : it.Name,
          sub: `${s.UserName || ''} · ${s.DeviceName || s.Client || ''}${s.PlayState?.IsPaused ? ' · paused' : ''}`,
          progress: it.RunTimeTicks ? (100 * (s.PlayState?.PositionTicks || 0)) / it.RunTimeTicks : undefined,
          right: s.PlayState?.PlayMethod === 'Transcode' ? 'transcode' : '',
        };
      }),
  },
});

export default [
  {
    id: 'plex', name: 'Plex', icon: 'plex', category: 'Media servers',
    description: 'Active streams, transcodes, now playing and library count.',
    url: 'http://plex:32400',
    auth: { type: 'header', name: 'X-Plex-Token', label: 'Plex token', help: 'How to find it: support.plex.tv → "Finding an authentication token / X-Plex-Token".' },
    stats: [
      { key: 'streams', label: 'Streams', get: '/status/sessions', path: 'MediaContainer.size' },
      { key: 'transcodes', label: 'Transcodes', get: '/status/sessions', fn: (j) => count(j.MediaContainer?.Metadata, (m) => m.TranscodeSession) },
      { key: 'libraries', label: 'Libraries', get: '/library/sections', path: 'MediaContainer.size', default: false },
    ],
    list: {
      label: 'Show what’s playing',
      fn: async (c, api) => ((await api.get('/status/sessions')).MediaContainer?.Metadata || []).map((m) => ({
        title: m.grandparentTitle ? `${m.grandparentTitle} – ${m.title}` : m.title,
        sub: `${m.User?.title || ''} · ${m.Player?.title || m.Player?.product || ''}${m.Player?.state === 'paused' ? ' · paused' : ''}`,
        progress: m.duration ? (100 * (m.viewOffset || 0)) / m.duration : undefined,
        right: m.TranscodeSession ? 'transcode' : 'direct',
      })),
    },
  },
  embyLike('jellyfin', 'Jellyfin', 'jellyfin', '', { type: 'header', name: 'Authorization', prefix: 'MediaBrowser Token="', suffix: '"', label: 'API key', help: 'Dashboard → API Keys → +' }),
  embyLike('emby', 'Emby', 'emby', '/emby', { type: 'header', name: 'X-Emby-Token', label: 'API key', help: 'Settings → Advanced → API Keys' }),
  {
    id: 'tautulli', name: 'Tautulli', icon: 'tautulli', category: 'Media servers',
    description: 'Plex activity: streams, transcodes and bandwidth.',
    url: 'http://tautulli:8181',
    auth: { type: 'query', name: 'apikey', help: 'Settings → Web Interface → API key' },
    stats: [
      { key: 'streams', label: 'Streams', get: '/api/v2?cmd=get_activity', path: 'response.data.stream_count' },
      { key: 'transcodes', label: 'Transcodes', get: '/api/v2?cmd=get_activity', path: 'response.data.stream_count_transcode' },
      { key: 'bandwidth', label: 'Bandwidth', get: '/api/v2?cmd=get_activity', fn: (j) => Number(j.response?.data?.total_bandwidth || 0) * 1000, format: 'bitrate' },
    ],
    list: {
      label: 'Show what’s playing',
      fn: async (c, api) => ((await api.get('/api/v2?cmd=get_activity')).response?.data?.sessions || []).map((s) => ({
        title: s.full_title, sub: `${s.friendly_name} · ${s.player}`, progress: Number(s.progress_percent), right: s.transcode_decision,
      })),
    },
  },
  {
    id: 'audiobookshelf', name: 'Audiobookshelf', icon: 'audiobookshelf', category: 'Media servers',
    description: 'Libraries and your total listening time.',
    url: 'http://audiobookshelf:13378',
    auth: { type: 'bearer', help: 'Settings → Users → your user → API token' },
    stats: [
      { key: 'libraries', label: 'Libraries', get: '/api/libraries', path: 'libraries.length' },
      { key: 'listened', label: 'Listened', get: '/api/me/listening-stats', path: 'totalTime', format: 'duration' },
    ],
  },
  {
    id: 'komga', name: 'Komga', icon: 'komga', category: 'Media servers',
    description: 'Comics/manga libraries, series and books.',
    url: 'http://komga:25600',
    auth: { type: 'basic' },
    stats: [
      { key: 'libraries', label: 'Libraries', get: '/api/v1/libraries', path: 'length' },
      { key: 'series', label: 'Series', get: '/api/v1/series?size=1', path: 'totalElements' },
      { key: 'books', label: 'Books', get: '/api/v1/books?size=1', path: 'totalElements' },
    ],
  },
  {
    id: 'immich', name: 'Immich', icon: 'immich', category: 'Media servers', keywords: 'photos',
    description: 'Photo/video counts and storage used.',
    url: 'http://immich:2283',
    auth: { type: 'header', name: 'x-api-key', help: 'Account settings → API Keys (needs server.statistics permission)' },
    stats: [
      { key: 'photos', label: 'Photos', get: '/api/server/statistics', path: 'photos' },
      { key: 'videos', label: 'Videos', get: '/api/server/statistics', path: 'videos' },
      { key: 'usage', label: 'Storage', get: '/api/server/statistics', path: 'usage', format: 'bytes' },
    ],
  },
  {
    id: 'navidrome', name: 'Navidrome / Subsonic', icon: 'navidrome', category: 'Media servers', keywords: 'music airsonic gonic',
    description: 'Song count and scan status from any Subsonic-compatible music server.',
    url: 'http://navidrome:4533',
    auth: { type: 'login' },
    stats: [
      { key: 'songs', label: 'Songs' },
      { key: 'scanning', label: 'Scanning', format: 'text' },
      { key: 'playing', label: 'Playing now' },
    ],
    fetch: async (c, api) => {
      const q = { u: c.username, p: `enc:${Buffer.from(c.password || '').toString('hex')}`, v: '1.16.1', c: 'portico', f: 'json' };
      const scan = (await api.get('/rest/getScanStatus.view', { query: q }))['subsonic-response'];
      if (scan?.status !== 'ok') throw new Error(scan?.error?.message || 'Subsonic error');
      const np = (await api.get('/rest/getNowPlaying.view', { query: q }))['subsonic-response'];
      return { songs: scan.scanStatus?.count, scanning: scan.scanStatus?.scanning ? 'yes' : 'no', playing: np?.nowPlaying?.entry?.length || 0 };
    },
  },
  {
    id: 'jellystat', name: 'Jellystat', icon: 'jellystat', category: 'Media servers',
    description: 'Jellyfin statistics: library totals.',
    url: 'http://jellystat:3000',
    auth: { type: 'header', name: 'x-api-token' },
    stats: [
      { key: 'libraries', label: 'Libraries', get: '/api/getLibraries', path: 'length' },
      { key: 'items', label: 'Items', get: '/api/getLibraries', fn: (j) => sum(j, (l) => l.item_count ?? l.Library_Count) },
    ],
  },
  {
    id: 'stash', name: 'Stash', icon: 'stash', category: 'Media servers',
    description: 'Scene, image and performer counts.',
    url: 'http://stash:9999',
    auth: { type: 'header', name: 'ApiKey', optional: true },
    stats: [
      { key: 'scenes', label: 'Scenes', method: 'POST', get: '/graphql', body: { query: '{ stats { scene_count image_count performer_count scenes_size } }' }, path: 'data.stats.scene_count' },
      { key: 'images', label: 'Images', method: 'POST', get: '/graphql', body: { query: '{ stats { scene_count image_count performer_count scenes_size } }' }, path: 'data.stats.image_count' },
      { key: 'size', label: 'Size', method: 'POST', get: '/graphql', body: { query: '{ stats { scene_count image_count performer_count scenes_size } }' }, path: 'data.stats.scenes_size', format: 'bytes' },
    ],
  },
  {
    id: 'kavita', name: 'Kavita', icon: 'kavita', category: 'Media servers', keywords: 'books comics manga',
    description: 'Series and file counts.',
    url: 'http://kavita:5000',
    auth: { type: 'query', name: 'apiKey', help: 'User settings → 3rd party clients → API key' },
    fetch: async (c, api) => {
      const auth = await api.post(`/api/Plugin/authenticate?pluginName=portico&apiKey=${encodeURIComponent(c.apiKey)}`);
      const s = await api.get('/api/Stats/server/stats', { headers: { Authorization: `Bearer ${auth.token}` } });
      return { series: s.seriesCount, volumes: s.volumeCount, files: s.totalFiles, size: s.totalSize };
    },
    stats: [
      { key: 'series', label: 'Series' },
      { key: 'volumes', label: 'Volumes', default: false },
      { key: 'files', label: 'Files' },
      { key: 'size', label: 'Size', format: 'bytes' },
    ],
  },
];
