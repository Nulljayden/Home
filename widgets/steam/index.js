// Steam – one widget, many views: profile, library, recently played, friends, achievements,
// a SteamDB-style game tracker (player-count history, price history, reviews, news), watch lists,
// Steam's most-played chart, store front, wishlist sales, news and community-market prices.
//
// Public endpoints (no key): store API (appdetails, appreviews, featuredcategories, storesearch),
// ISteamUserStats/GetNumberOfCurrentPlayers, GetGlobalAchievementPercentagesForApp, ISteamNews,
// ISteamChartsService/GetMostPlayedGames, IStoreBrowseService/GetItems, IWishlistService/GetWishlist, market priceoverview.
// Key needed (steamcommunity.com/dev/apikey): player summaries, owned/recent games, friends, achievements, bans, levels, vanity URLs.
//
// Steam doesn't keep player-count or price history you can download, so Portico records its own:
// every tracked game is sampled in the background (every 10 minutes) into steam_players / steam_prices.
import crypto from 'node:crypto';
import { q } from '../../server/db.js';

const API = 'https://api.steampowered.com';
const STORE = 'https://store.steampowered.com';
const COMMUNITY = 'https://steamcommunity.com';
const CDN = 'https://shared.akamai.steamstatic.com/store_item_assets';
const OLD_CDN = 'https://cdn.akamai.steamstatic.com';

// ---------------------------------------------------------------- storage (SteamDB-style history)
q.run('CREATE TABLE IF NOT EXISTS steam_players (appid INTEGER NOT NULL, ts INTEGER NOT NULL, players INTEGER NOT NULL)');
q.run('CREATE INDEX IF NOT EXISTS steam_players_a ON steam_players(appid, ts)');
q.run('CREATE TABLE IF NOT EXISTS steam_peaks (appid INTEGER PRIMARY KEY, peak INTEGER NOT NULL, ts INTEGER NOT NULL, since INTEGER NOT NULL)');
q.run('CREATE TABLE IF NOT EXISTS steam_prices (appid INTEGER NOT NULL, cc TEXT NOT NULL, ts INTEGER NOT NULL, final INTEGER NOT NULL, initial INTEGER NOT NULL, discount INTEGER NOT NULL, currency TEXT)');
q.run('CREATE INDEX IF NOT EXISTS steam_prices_a ON steam_prices(appid, cc, ts)');

const KEEP_DAYS = 180;
let lastPrune = 0;
function recordPlayers(appid, players) {
  if (!Number.isFinite(players) || players < 0) return;
  const t = Date.now();
  const last = q.get('SELECT ts FROM steam_players WHERE appid = ? ORDER BY ts DESC LIMIT 1', appid);
  if (!last || t - last.ts > 4 * 60_000) q.run('INSERT INTO steam_players(appid, ts, players) VALUES(?,?,?)', appid, t, players);
  const pk = q.get('SELECT * FROM steam_peaks WHERE appid = ?', appid);
  if (!pk) q.run('INSERT INTO steam_peaks(appid, peak, ts, since) VALUES(?,?,?,?)', appid, players, t, t);
  else if (players > pk.peak) q.run('UPDATE steam_peaks SET peak = ?, ts = ? WHERE appid = ?', players, t, appid);
  if (t - lastPrune > 6 * 3600_000) {
    lastPrune = t;
    q.run('DELETE FROM steam_players WHERE ts < ?', t - KEEP_DAYS * 86400_000);
  }
}
function recordPrice(appid, cc, p) {
  if (!p || !Number.isFinite(p.final)) return;
  const last = q.get('SELECT final, discount FROM steam_prices WHERE appid = ? AND cc = ? ORDER BY ts DESC LIMIT 1', appid, cc);
  if (last && last.final === p.final && last.discount === p.discount) return;
  q.run('INSERT INTO steam_prices(appid, cc, ts, final, initial, discount, currency) VALUES(?,?,?,?,?,?,?)', appid, cc, Date.now(), p.final, p.initial ?? p.final, p.discount || 0, p.currency || null);
}

// Highest value per time bucket, so short spikes survive the squeeze.
function series(appid, sinceMs, points = 200) {
  const rows = q.all('SELECT ts, players FROM steam_players WHERE appid = ? AND ts >= ? ORDER BY ts', appid, Date.now() - sinceMs);
  if (rows.length <= points) return rows.map((r) => [r.ts, r.players]);
  const start = rows[0].ts, step = (Date.now() - start) / points;
  const out = [];
  for (const r of rows) {
    const b = Math.min(points - 1, Math.floor((r.ts - start) / step));
    if (!out[b] || r.players > out[b][1]) out[b] = [r.ts, r.players];
  }
  return out.filter(Boolean);
}
const peakSince = (appid, ms) => q.get('SELECT MAX(players) m FROM steam_players WHERE appid = ? AND ts >= ?', appid, Date.now() - ms)?.m ?? null;
const RANGES = { '24h': 86400_000, '48h': 2 * 86400_000, '7d': 7 * 86400_000, '30d': 30 * 86400_000, '90d': 90 * 86400_000, all: KEEP_DAYS * 86400_000 };

// ---------------------------------------------------------------- caching + HTTP
const cache = new Map();
const inflight = new Map();
async function cached(key, ttlSec, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ttlSec * 1000) return hit.v;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const v = await fn();
    cache.set(key, { ts: Date.now(), v });
    if (cache.size > 5000) for (const k of [...cache.keys()].slice(0, 1000)) cache.delete(k);
    return v;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

const qs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

async function get(http, url, what) {
  const r = await http.request(url, { timeout: 15000, headers: { Accept: 'application/json' } });
  if (r.status === 429) throw new Error('Steam is rate-limiting requests right now – try a longer refresh interval');
  if (r.status === 403 && url.includes('key=')) throw new Error('Steam rejected the API key (403) – check it at steamcommunity.com/dev/apikey');
  if (r.status === 401) throw new Error(`Steam says ${what || 'this'} is private (401) – set it to Public in the Steam profile's privacy settings`);
  if (!r.ok) throw new Error(`Steam: HTTP ${r.status} (${what || new URL(url).pathname})`);
  if (r.json == null) throw new Error(`Steam sent something that isn't JSON (${what || new URL(url).pathname})`);
  return r.json;
}
// Cache keys for anything fetched with an API key include a fingerprint of that key, so one widget's
// key can never be used to show its data in a widget with a different (or wrong) key.
const kh = (c) => crypto.createHash('sha256').update(String(c.apiKey || '')).digest('hex').slice(0, 12);
const webapi = (http, path, params, what) => get(http, `${API}/${path}/?${qs(params)}`, what);
const needKey = (c) => {
  if (!c.apiKey) throw new Error('This view needs a Steam Web API key – get one free at steamcommunity.com/dev/apikey and paste it in the widget settings');
  return c.apiKey;
};

// ---------------------------------------------------------------- IDs
async function resolveSteamId(http, c, input) {
  const s = String(input || '').trim().replace(/\/+$/, '');
  if (!s) throw new Error('Enter your Steam ID or profile link');
  let m = s.match(/(?:^|\/profiles\/)(7656\d{13})$/);
  if (m) return m[1];
  m = s.match(/\/id\/([^/?#]+)/);
  const vanity = m ? m[1] : /^[\w-]{2,32}$/.test(s) ? s : null;
  if (!vanity) throw new Error(`“${s}” doesn't look like a Steam ID, profile link or custom URL name`);
  return cached(`vanity:${vanity.toLowerCase()}`, 86400 * 7, async () => {
    const j = await webapi(http, 'ISteamUser/ResolveVanityURL/v1', { key: needKey(c), vanityurl: vanity }, 'ResolveVanityURL');
    if (j.response?.success !== 1 || !j.response.steamid) throw new Error(`No Steam profile found for “${vanity}” – use the 17-digit Steam ID or the full profile link instead`);
    return j.response.steamid;
  });
}

// "730", "https://store.steampowered.com/app/730/…", "steam://run/730" or a game name
async function resolveApp(http, input, cc) {
  const s = String(input || '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,9})$/) || s.match(/\/app\/(\d+)/) || s.match(/steam:\/\/\w+\/(\d+)/);
  if (m) return { id: Number(m[1]) };
  const hit = await cached(`search:${cc}:${s.toLowerCase()}`, 86400 * 7, async () => {
    const j = await get(http, `${STORE}/api/storesearch/?${qs({ term: s, l: 'english', cc })}`, 'store search');
    const items = j.items || [];
    const exact = items.find((i) => i.name?.toLowerCase() === s.toLowerCase());
    const it = exact || items[0];
    return it ? { id: it.id, name: it.name } : null;
  });
  if (!hit) throw new Error(`No Steam game found for “${s}” – try its App ID (the number in its store page link)`);
  return hit;
}
const lines = (v) => String(v || '').split(/\r?\n|,(?=\s*\S)/).map((x) => x.trim()).filter(Boolean);
async function resolveApps(http, list, cc, max = 40) {
  const out = [];
  for (const x of lines(list).slice(0, max)) {
    try {
      const a = await resolveApp(http, x, cc);
      if (a && !out.some((o) => o.id === a.id)) out.push(a);
    } catch (e) {
      out.push({ id: null, name: x, error: e.message });
    }
  }
  return out;
}

// ---------------------------------------------------------------- store data
const header = (id) => `${OLD_CDN}/steam/apps/${id}/header.jpg`;
const capsule = (id) => `${OLD_CDN}/steam/apps/${id}/capsule_231x87.jpg`;
const storeUrl = (id) => `${STORE}/app/${id}/`;

async function appDetails(http, id, cc) {
  return cached(`app:${cc}:${id}`, 6 * 3600, async () => {
    const j = await get(http, `${STORE}/api/appdetails?${qs({ appids: id, cc, l: 'english' })}`, 'app details');
    const e = j?.[id];
    if (!e?.success) return null;
    const d = e.data || {};
    const p = d.price_overview;
    return {
      id, name: d.name, type: d.type, header: d.header_image || header(id), desc: d.short_description,
      free: !!d.is_free,
      price: p ? { final: p.final, initial: p.initial, discount: p.discount_percent || 0, currency: p.currency, text: p.final_formatted, was: p.initial_formatted } : null,
      release: d.release_date?.date || null, comingSoon: !!d.release_date?.coming_soon,
      genres: (d.genres || []).map((g) => g.description), developers: d.developers || [], publishers: d.publishers || [],
      platforms: Object.entries(d.platforms || {}).filter(([, v]) => v).map(([k]) => k),
      metacritic: d.metacritic?.score || null, metacriticUrl: d.metacritic?.url || null,
      recommendations: d.recommendations?.total || null, achievements: d.achievements?.total || 0,
      dlc: (d.dlc || []).length, website: d.website || null, controller: d.controller_support || null,
      categories: (d.categories || []).map((x) => x.description),
    };
  });
}

async function reviews(http, id) {
  return cached(`rev:${id}`, 3 * 3600, async () => {
    const j = await get(http, `${STORE}/appreviews/${id}?json=1&language=all&purchase_type=all&num_per_page=0&filter=summary`, 'reviews');
    const s = j?.query_summary;
    if (!s || !s.total_reviews) return null;
    return { desc: s.review_score_desc, score: s.review_score, positive: s.total_positive, negative: s.total_negative, total: s.total_reviews, pct: Math.round((s.total_positive / s.total_reviews) * 100) };
  });
}

// Many games at once (names, prices, reviews, art). Falls back to appdetails one by one if the batch API misbehaves.
async function storeItems(http, ids, cc) {
  const want = [...new Set(ids.filter(Boolean))];
  const out = new Map();
  const missing = [];
  for (const id of want) {
    const hit = cache.get(`item:${cc}:${id}`);
    if (hit && Date.now() - hit.ts < 6 * 3600_000) out.set(id, hit.v);
    else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    try {
      const input = { ids: chunk.map((appid) => ({ appid })), context: { language: 'english', country_code: cc.toUpperCase(), steam_realm: 1 }, data_request: { include_basic_info: true, include_assets: true, include_reviews: true, include_release: true } };
      const j = await get(http, `${API}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`, 'store items');
      for (const it of j.response?.store_items || []) {
        if (!it.appid || !it.name) continue;
        const b = it.best_purchase_option || {};
        const fmtUrl = it.assets?.asset_url_format;
        const art = fmtUrl && it.assets?.header ? `${CDN}/${fmtUrl.replace('${FILENAME}', it.assets.header)}` : header(it.appid);
        const rv = it.reviews?.summary_filtered;
        const v = {
          id: it.appid, name: it.name, header: art, free: !!it.is_free,
          price: b.final_price_in_cents != null ? { final: Number(b.final_price_in_cents), initial: Number(b.original_price_in_cents ?? b.final_price_in_cents), discount: b.discount_pct || 0, text: b.formatted_final_price, was: b.formatted_original_price } : null,
          reviews: rv ? { desc: rv.review_score_label, pct: rv.percent_positive, total: rv.review_count, score: rv.review_score } : null,
          release: it.release?.steam_release_date ? it.release.steam_release_date * 1000 : null, comingSoon: !!it.release?.is_coming_soon,
        };
        cache.set(`item:${cc}:${it.appid}`, { ts: Date.now(), v });
        out.set(it.appid, v);
      }
    } catch { /* fall back below */ }
  }
  let budget = 25;
  for (const id of want) {
    if (out.has(id) || budget-- <= 0) continue;
    try {
      const d = await appDetails(http, id, cc);
      if (d) out.set(id, { id, name: d.name, header: d.header, free: d.free, price: d.price, reviews: null, release: d.release, comingSoon: d.comingSoon });
    } catch { /* leave it out */ }
  }
  return out;
}

async function currentPlayers(http, id) {
  return cached(`players:${id}`, 240, async () => {
    const j = await webapi(http, 'ISteamUserStats/GetNumberOfCurrentPlayers/v1', { appid: id }, 'player count');
    const n = j.response?.result === 1 ? j.response.player_count : null;
    if (n != null) recordPlayers(id, n);
    return n;
  });
}

async function newsFor(http, id, count, maxLength = 300) {
  return cached(`news:${id}:${count}`, 1800, async () => {
    const j = await webapi(http, 'ISteamNews/GetNewsForApp/v2', { appid: id, count, maxlength: maxLength, format: 'json' }, 'news');
    return (j.appnews?.newsitems || []).map((n) => ({
      title: n.title, url: n.url, date: n.date * 1000, feed: n.feedlabel || n.feedname, author: n.author || null,
      text: String(n.contents || '').replace(/\{STEAM_CLAN_IMAGE\}[^\s]*/g, '').replace(/\[\/?[^\]]+\]/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
      appid: id, official: n.feed_type === 1 || /steam_community_announcements/.test(n.feedname || ''),
    }));
  });
}

// ---------------------------------------------------------------- player data (key)
const STATES = ['Offline', 'Online', 'Busy', 'Away', 'Snooze', 'Looking to trade', 'Looking to play'];
async function summaries(http, c, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const j = await webapi(http, 'ISteamUser/GetPlayerSummaries/v2', { key: needKey(c), steamids: ids.slice(i, i + 100).join(',') }, 'player summaries');
    out.push(...(j.response?.players || []));
  }
  return out.map((p) => ({
    id: p.steamid, name: p.personaname, real: p.realname || null, avatar: p.avatarfull || p.avatarmedium || p.avatar, url: p.profileurl,
    state: p.gameextrainfo ? 'ingame' : p.personastate ? 'online' : 'offline', stateText: p.gameextrainfo ? `Playing ${p.gameextrainfo}` : STATES[p.personastate] || 'Offline',
    game: p.gameextrainfo || null, gameId: p.gameid ? Number(p.gameid) : null, public: p.communityvisibilitystate === 3,
    created: p.timecreated ? p.timecreated * 1000 : null, lastOnline: p.lastlogoff ? p.lastlogoff * 1000 : null, country: p.loccountrycode || null,
  }));
}
async function ownedGames(http, c, sid, free = true) {
  return cached(`owned:${sid}:${free}:${kh(c)}`, 300, async () => {
    const j = await webapi(http, 'IPlayerService/GetOwnedGames/v1', { key: needKey(c), steamid: sid, include_appinfo: 1, include_played_free_games: free ? 1 : 0 }, 'game details');
    const r = j.response || {};
    if (r.games === undefined && r.game_count === undefined) throw new Error('Steam returned no games – the profile’s “Game details” are probably private. Set them to Public in Steam → Profile → Edit Profile → Privacy Settings');
    return (r.games || []).map((g) => ({
      id: g.appid, name: g.name || `App ${g.appid}`, mins: g.playtime_forever || 0, mins2w: g.playtime_2weeks || 0, last: g.rtime_last_played ? g.rtime_last_played * 1000 : null,
      icon: g.img_icon_url ? `https://media.steampowered.com/steamcommunity/public/images/apps/${g.appid}/${g.img_icon_url}.jpg` : null,
      deck: g.playtime_deck_forever || 0,
    }));
  });
}
async function recentGames(http, c, sid) {
  return cached(`recent:${sid}:${kh(c)}`, 300, async () => {
    const j = await webapi(http, 'IPlayerService/GetRecentlyPlayedGames/v1', { key: needKey(c), steamid: sid, count: 50 }, 'recently played games');
    return (j.response?.games || []).map((g) => ({
      id: g.appid, name: g.name, mins: g.playtime_forever || 0, mins2w: g.playtime_2weeks || 0,
      icon: g.img_icon_url ? `https://media.steampowered.com/steamcommunity/public/images/apps/${g.appid}/${g.img_icon_url}.jpg` : null,
    }));
  });
}
async function badges(http, c, sid) {
  return cached(`badges:${sid}:${kh(c)}`, 1800, async () => {
    const j = await webapi(http, 'IPlayerService/GetBadges/v1', { key: needKey(c), steamid: sid }, 'badges');
    const r = j.response || {};
    return { level: r.player_level ?? null, xp: r.player_xp ?? null, toNext: r.player_xp_needed_to_level_up ?? null, levelStart: r.player_xp_needed_current_level ?? null, badges: (r.badges || []).length };
  });
}
async function bans(http, c, ids) {
  const j = await webapi(http, 'ISteamUser/GetPlayerBans/v1', { key: needKey(c), steamids: ids.join(',') }, 'bans');
  return new Map((j.players || []).map((b) => [b.SteamId, { vac: b.NumberOfVACBans || 0, game: b.NumberOfGameBans || 0, community: !!b.CommunityBanned, economy: b.EconomyBan && b.EconomyBan !== 'none' ? b.EconomyBan : null, days: b.DaysSinceLastBan || 0 }]));
}

// ---------------------------------------------------------------- views
const n = (v, d, min = 0, max = 1e9) => { const x = Number(v); return Number.isFinite(x) && x !== 0 ? Math.min(max, Math.max(min, x)) : d; };
const showSet = (v, d) => new Set(Array.isArray(v) ? v : d);

async function viewProfile(http, c) {
  const ids = [];
  for (const s of [c.steamId, ...lines(c.extraIds)].filter(Boolean).slice(0, 12)) ids.push(await resolveSteamId(http, c, s));
  if (!ids.length) throw new Error('Enter your Steam ID or profile link');
  const show = showSet(c.profileShow, ['level', 'games', 'hours', 'recent', 'bans', 'age']);
  const people = await summaries(http, c, ids);
  const banMap = show.has('bans') ? await bans(http, c, ids).catch(() => new Map()) : new Map();
  const accounts = [];
  for (const id of ids) {
    const p = people.find((x) => x.id === id);
    if (!p) continue;
    const a = { ...p, bans: banMap.get(id) || null };
    if (p.public) {
      const tasks = [];
      if (show.has('level')) tasks.push(badges(http, c, id).then((b) => (a.level = b)).catch(() => {}));
      if (show.has('games') || show.has('hours')) tasks.push(ownedGames(http, c, id).then((g) => {
        a.games = g.length;
        a.hours = Math.round(g.reduce((s, x) => s + x.mins, 0) / 60);
        a.played = g.filter((x) => x.mins > 0).length;
        a.top = [...g].sort((x, y) => y.mins - x.mins)[0] || null;
      }).catch(() => {}));
      if (show.has('recent')) tasks.push(recentGames(http, c, id).then((g) => {
        a.recent = g.slice(0, n(c.recentCount, 3, 1, 10));
        a.hours2w = Math.round(g.reduce((s, x) => s + x.mins2w, 0) / 6) / 10;
      }).catch(() => {}));
      await Promise.all(tasks);
    }
    accounts.push(a);
  }
  return { view: 'profile', accounts };
}

async function viewLibrary(http, c, cc) {
  const sid = await resolveSteamId(http, c, c.steamId);
  let games = await ownedGames(http, c, sid, c.includeFree !== false);
  const total = games.length;
  const mins = games.reduce((s, g) => s + g.mins, 0);
  const played = games.filter((g) => g.mins > 0).length;
  const stats = {
    total, hours: Math.round(mins / 60), played, unplayed: total - played, pctPlayed: total ? Math.round((played / total) * 100) : 0,
    hours2w: Math.round(games.reduce((s, g) => s + g.mins2w, 0) / 6) / 10,
    deckHours: Math.round(games.reduce((s, g) => s + g.deck, 0) / 60),
    avgHours: played ? Math.round(mins / 60 / played * 10) / 10 : 0,
  };
  if (c.libraryValue) {
    try {
      const items = await storeItems(http, games.map((g) => g.id), cc);
      let now = 0, full = 0, priced = 0, cur = null;
      for (const g of games) {
        const it = items.get(g.id);
        if (!it?.price) continue;
        now += it.price.final; full += it.price.initial; priced++;
        cur ??= it.price.text;
      }
      stats.value = { now, full, priced, sample: cur };
    } catch { /* value is optional */ }
  }
  const filter = c.libraryFilter || 'all';
  if (filter === 'played') games = games.filter((g) => g.mins > 0);
  if (filter === 'unplayed') games = games.filter((g) => g.mins === 0);
  if (filter === 'recent') games = games.filter((g) => g.mins2w > 0);
  const minH = Number(c.minHours) || 0;
  if (minH) games = games.filter((g) => g.mins >= minH * 60);
  const sorters = {
    playtime: (a, b) => b.mins - a.mins, recent: (a, b) => (b.last || 0) - (a.last || 0), name: (a, b) => a.name.localeCompare(b.name),
    twoweeks: (a, b) => b.mins2w - a.mins2w || b.mins - a.mins, least: (a, b) => a.mins - b.mins || a.name.localeCompare(b.name),
  };
  games.sort(sorters[c.librarySort] || sorters.playtime);
  const limit = n(c.limit, 12, 1, 500);
  return { view: 'library', stats, games: games.slice(0, limit), shown: Math.min(limit, games.length), matching: games.length, maxMins: Math.max(1, ...games.slice(0, limit).map((g) => g.mins)) };
}

async function viewRecent(http, c) {
  const sid = await resolveSteamId(http, c, c.steamId);
  const g = await recentGames(http, c, sid);
  return { view: 'recent', games: g.slice(0, n(c.limit, 6, 1, 50)), total2w: Math.round(g.reduce((s, x) => s + x.mins2w, 0) / 6) / 10 };
}

async function viewFriends(http, c) {
  const sid = await resolveSteamId(http, c, c.steamId);
  const list = await cached(`friends:${sid}:${kh(c)}`, 600, async () => {
    const j = await webapi(http, 'ISteamUser/GetFriendList/v1', { key: needKey(c), steamid: sid, relationship: 'friend' }, 'the friends list');
    return (j.friendslist?.friends || []).map((f) => ({ id: f.steamid, since: f.friend_since * 1000 }));
  });
  const people = await summaries(http, c, list.map((f) => f.id).slice(0, 500));
  const since = new Map(list.map((f) => [f.id, f.since]));
  const rank = { ingame: 0, online: 1, offline: 2 };
  const all = people.map((p) => ({ ...p, since: since.get(p.id) })).sort((a, b) => rank[a.state] - rank[b.state] || (a.state === 'offline' ? (b.lastOnline || 0) - (a.lastOnline || 0) : a.name.localeCompare(b.name)));
  const counts = { total: all.length, online: all.filter((p) => p.state !== 'offline').length, ingame: all.filter((p) => p.state === 'ingame').length };
  const show = c.friendsShow || 'online';
  const list2 = all.filter((p) => (show === 'ingame' ? p.state === 'ingame' : show === 'online' ? p.state !== 'offline' : true));
  // what friends are playing, grouped
  const playing = {};
  for (const p of all) if (p.game) playing[p.game] = (playing[p.game] || 0) + 1;
  return { view: 'friends', counts, friends: list2.slice(0, n(c.limit, 12, 1, 500)), playing: Object.entries(playing).sort((a, b) => b[1] - a[1]).slice(0, 5) };
}

async function viewAchievements(http, c, cc) {
  const sid = await resolveSteamId(http, c, c.steamId);
  let app = c.game ? await resolveApp(http, c.game, cc) : null;
  if (!app) {
    const r = await recentGames(http, c, sid);
    if (!r.length) throw new Error('Pick a game – nothing was played in the last two weeks');
    app = { id: r[0].id, name: r[0].name };
  }
  const key = needKey(c);
  const [mine, schema, global] = await Promise.all([
    cached(`ach:${sid}:${app.id}:${kh(c)}`, 300, async () => {
      const r = await http.request(`${API}/ISteamUserStats/GetPlayerAchievements/v1/?${qs({ key, steamid: sid, appid: app.id, l: 'english' })}`, { timeout: 15000 });
      const ps = r.json?.playerstats;
      if (r.status === 403 && /private/i.test(ps?.error || '')) throw new Error('This profile’s game details are private – set them to Public in Steam privacy settings');
      if (!r.ok || !ps?.success) throw new Error(ps?.error ? `Steam: ${ps.error}` : `Steam: HTTP ${r.status} (achievements)`);
      return ps;
    }),
    cached(`schema:${app.id}:${kh(c)}`, 86400, async () => (await webapi(http, 'ISteamUserStats/GetSchemaForGame/v2', { key, appid: app.id, l: 'english' }, 'achievement list')).game || {}).catch(() => ({})),
    cached(`global:${app.id}`, 6 * 3600, async () => (await webapi(http, 'ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2', { gameid: app.id }, 'global achievement stats')).achievementpercentages?.achievements || []).catch(() => []),
  ]);
  const defs = new Map((schema.availableGameStats?.achievements || []).map((a) => [a.name, a]));
  const pct = new Map(global.map((g) => [g.name, Number(g.percent)]));
  const list = (mine.achievements || []).map((a) => {
    const d = defs.get(a.apiname) || {};
    const hidden = !!d.hidden;
    return {
      id: a.apiname, name: a.name || d.displayName || a.apiname, hidden,
      desc: hidden && !a.achieved && !c.spoilers ? 'Hidden achievement' : a.description || d.description || '',
      done: a.achieved === 1, at: a.unlocktime ? a.unlocktime * 1000 : null, icon: a.achieved ? d.icon : d.icongray || d.icon, global: pct.get(a.apiname) ?? null,
    };
  });
  if (!list.length) throw new Error(`${mine.gameName || app.name || 'This game'} has no achievements`);
  const done = list.filter((a) => a.done);
  const locked = list.filter((a) => !a.done);
  const lim = n(c.limit, 5, 1, 200);
  return {
    view: 'achievements', app: { id: app.id, name: mine.gameName || app.name || schema.gameName, header: header(app.id) },
    done: done.length, total: list.length, pct: Math.round((done.length / list.length) * 100), perfect: done.length === list.length,
    recent: [...done].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, lim),
    rarest: [...done].filter((a) => a.global != null).sort((a, b) => a.global - b.global).slice(0, lim),
    next: [...locked].sort((a, b) => (b.global ?? -1) - (a.global ?? -1)).slice(0, lim),
    all: c.achShow?.includes?.('all') ? [...done.sort((a, b) => (b.at || 0) - (a.at || 0)), ...locked] : undefined,
  };
}

async function gameStats(http, app, cc, { range = '7d', wantNews = 0, wantChart = true, details = true, rev = true }) {
  const id = app.id;
  const [d, players, rv, news] = await Promise.all([
    details ? appDetails(http, id, cc).catch(() => null) : null,
    currentPlayers(http, id).catch(() => null),
    rev ? reviews(http, id).catch(() => null) : null,
    wantNews ? newsFor(http, id, wantNews).catch(() => []) : [],
  ]);
  if (d?.price) recordPrice(id, cc, d.price);
  const pk = q.get('SELECT * FROM steam_peaks WHERE appid = ?', id);
  const prices = q.all('SELECT ts, final, initial, discount FROM steam_prices WHERE appid = ? AND cc = ? ORDER BY ts', id, cc);
  const low = prices.reduce((m, p) => (!m || p.final < m.final ? p : m), null);
  return {
    id, name: d?.name || app.name || `App ${id}`, header: d?.header || header(id), url: storeUrl(id), details: d,
    players: {
      now: players, peak24: peakSince(id, 86400_000), peak7d: peakSince(id, 7 * 86400_000), peak30d: peakSince(id, 30 * 86400_000),
      peakAll: pk?.peak ?? null, peakAllAt: pk?.ts ?? null, since: pk?.since ?? null,
      series: wantChart ? series(id, RANGES[range] || RANGES['7d']) : undefined,
    },
    reviews: rv, news,
    priceHistory: prices.length ? { low: low.final, lowAt: low.ts, lowDiscount: low.discount, points: prices.map((p) => [p.ts, p.final]), changes: prices.length } : null,
  };
}

async function viewGame(http, c, cc) {
  if (!c.game) throw new Error('Type a game name or App ID');
  const app = await resolveApp(http, c.game, cc);
  const show = showSet(c.gameShow, ['players', 'chart', 'price', 'reviews', 'info', 'news']);
  const g = await gameStats(http, app, cc, { range: c.chartRange || '7d', wantNews: show.has('news') ? n(c.newsCount, 3, 1, 20) : 0, wantChart: show.has('chart') });
  return { view: 'game', game: g, range: c.chartRange || '7d' };
}

async function viewWatchlist(http, c, cc) {
  const apps = await resolveApps(http, c.games, cc, 50);
  if (!apps.length) throw new Error('Add some games (one per line – name, App ID or store link)');
  const ok = apps.filter((a) => a.id);
  const items = await storeItems(http, ok.map((a) => a.id), cc);
  const rows = await Promise.all(ok.map(async (a) => {
    const it = items.get(a.id);
    const players = await currentPlayers(http, a.id).catch(() => null);
    if (it?.price) recordPrice(a.id, cc, it.price);
    const low = q.get('SELECT MIN(final) m FROM steam_prices WHERE appid = ? AND cc = ?', a.id, cc)?.m ?? null;
    return {
      id: a.id, name: it?.name || a.name || `App ${a.id}`, header: it?.header || header(a.id), url: storeUrl(a.id), free: it?.free,
      price: it?.price || null, low, reviews: it?.reviews || null, release: it?.release, comingSoon: it?.comingSoon,
      players, peak24: peakSince(a.id, 86400_000), spark: series(a.id, 86400_000, 48).map((p) => p[1]),
    };
  }));
  const sorters = {
    players: (a, b) => (b.players ?? -1) - (a.players ?? -1), name: (a, b) => a.name.localeCompare(b.name),
    discount: (a, b) => (b.price?.discount || 0) - (a.price?.discount || 0), price: (a, b) => (a.price?.final ?? 1e12) - (b.price?.final ?? 1e12),
    reviews: (a, b) => (b.reviews?.pct ?? -1) - (a.reviews?.pct ?? -1), order: () => 0,
  };
  rows.sort(sorters[c.watchSort] || sorters.players);
  return { view: 'watchlist', rows, errors: apps.filter((a) => a.error).map((a) => a.error) };
}

async function viewCharts(http, c, cc) {
  const limit = n(c.limit, 10, 1, 100);
  const ranks = await cached('mostplayed', 1800, async () => {
    const j = await webapi(http, 'ISteamChartsService/GetMostPlayedGames/v1', {}, 'top charts');
    return (j.response?.ranks || []).map((r) => ({ rank: r.rank, id: r.appid, lastWeek: r.last_week_rank ?? null, peak: r.peak_in_game ?? r.peak ?? null }));
  });
  const top = ranks.slice(0, limit);
  const items = await storeItems(http, top.map((r) => r.id), cc);
  const live = c.chartLive !== false;
  const rows = await Promise.all(top.map(async (r) => {
    const it = items.get(r.id);
    return {
      ...r, name: it?.name || `App ${r.id}`, header: it?.header || header(r.id), url: storeUrl(r.id), price: it?.price || null, free: it?.free,
      now: live ? await currentPlayers(http, r.id).catch(() => null) : null,
    };
  }));
  return { view: 'charts', rows };
}

async function viewStore(http, c, cc) {
  const cat = c.storeCategory || 'specials';
  const j = await cached(`featured:${cc}`, 1800, () => get(http, `${STORE}/api/featuredcategories?cc=${cc}&l=english`, 'store'));
  const seen = new Set();
  let items = (j?.[cat]?.items || []).filter((i) => i.id && !seen.has(i.id) && seen.add(i.id)).map((i) => ({
    id: i.id, name: i.name, header: i.header_image || i.large_capsule_image || header(i.id), url: storeUrl(i.id), discount: i.discount_percent || 0,
    final: i.final_price, initial: i.original_price, currency: i.currency, ends: i.discount_expiration ? i.discount_expiration * 1000 : null,
  }));
  const minD = Number(c.minDiscount) || 0;
  if (minD) items = items.filter((i) => i.discount >= minD);
  return { view: 'store', category: cat, items: items.slice(0, n(c.limit, 8, 1, 100)) };
}

async function viewWishlist(http, c, cc) {
  const sid = await resolveSteamId(http, c, c.steamId);
  const wl = await cached(`wishlist:${sid}:${kh(c)}`, 1800, async () => {
    const j = await webapi(http, 'IWishlistService/GetWishlist/v1', { steamid: sid, key: c.apiKey || undefined }, 'the wishlist');
    return (j.response?.items || []).map((i) => ({ id: i.appid, priority: i.priority ?? 0, added: i.date_added ? i.date_added * 1000 : null }));
  });
  if (!wl.length) return { view: 'wishlist', rows: [], total: 0, onSale: 0, note: 'The wishlist is empty or private' };
  const items = await storeItems(http, wl.map((w) => w.id), cc);
  let rows = wl.map((w) => {
    const it = items.get(w.id);
    if (it?.price) recordPrice(w.id, cc, it.price);
    return { ...w, name: it?.name || `App ${w.id}`, header: it?.header || header(w.id), url: storeUrl(w.id), price: it?.price || null, free: it?.free, reviews: it?.reviews || null, release: it?.release, comingSoon: it?.comingSoon };
  });
  const onSale = rows.filter((r) => r.price?.discount > 0).length;
  const total = rows.reduce((s, r) => s + (r.price?.final || 0), 0);
  const minD = Number(c.minDiscount) || 0;
  if (c.wishOnlySale) rows = rows.filter((r) => r.price?.discount > 0);
  if (minD) rows = rows.filter((r) => (r.price?.discount || 0) >= minD);
  const sorters = {
    discount: (a, b) => (b.price?.discount || 0) - (a.price?.discount || 0) || a.priority - b.priority, priority: (a, b) => a.priority - b.priority,
    price: (a, b) => (a.price?.final ?? 1e12) - (b.price?.final ?? 1e12), added: (a, b) => (b.added || 0) - (a.added || 0), name: (a, b) => a.name.localeCompare(b.name),
    reviews: (a, b) => (b.reviews?.pct ?? -1) - (a.reviews?.pct ?? -1),
  };
  rows.sort(sorters[c.wishSort] || sorters.discount);
  return { view: 'wishlist', rows: rows.slice(0, n(c.limit, 10, 1, 500)), count: wl.length, onSale, totalCents: total, sampleText: rows.find((r) => r.price?.text)?.price.text };
}

async function viewNews(http, c, cc) {
  let apps = await resolveApps(http, c.games, cc, 20);
  if (!apps.length) {
    if (!c.steamId) throw new Error('Add some games, or your Steam ID to follow news for what you play');
    const sid = await resolveSteamId(http, c, c.steamId);
    apps = (await recentGames(http, c, sid)).slice(0, 8).map((g) => ({ id: g.id, name: g.name }));
  }
  const per = n(c.newsCount, 3, 1, 20);
  const all = [];
  for (const a of apps.filter((x) => x.id)) {
    const items = await newsFor(http, a.id, per * 2).catch(() => []);
    all.push(...items.filter((i) => (c.newsOfficial ? i.official : true)).slice(0, per).map((i) => ({ ...i, game: a.name || null })));
  }
  const maxAge = Number(c.newsDays) || 0;
  const rows = all.filter((i) => !maxAge || Date.now() - i.date < maxAge * 86400_000).sort((a, b) => b.date - a.date);
  // fill in names we didn't have
  const missing = [...new Set(rows.filter((r) => !r.game).map((r) => r.appid))];
  if (missing.length) {
    const items = await storeItems(http, missing, cc).catch(() => new Map());
    for (const r of rows) r.game ||= items.get(r.appid)?.name || null;
  }
  return { view: 'news', rows: rows.slice(0, n(c.limit, 8, 1, 100)) };
}

const CURRENCIES = { 1: 'USD', 2: 'GBP', 3: 'EUR', 5: 'RUB', 6: 'PLN', 7: 'BRL', 8: 'JPY', 20: 'CAD', 21: 'AUD', 22: 'NZD', 23: 'CNY', 24: 'INR', 34: 'ARS', 37: 'KZT' };
async function viewMarket(http, c) {
  const items = (Array.isArray(c.marketItems) ? c.marketItems : []).filter((i) => i.name).slice(0, 30);
  if (!items.length) throw new Error('Add market items (game App ID + the item’s exact market name)');
  const cur = Number(c.marketCurrency) || 1;
  const rows = [];
  for (const i of items) {
    const appid = Number(i.appid) || 730;
    try {
      const j = await cached(`market:${appid}:${cur}:${i.name}`, 900, () => get(http, `${COMMUNITY}/market/priceoverview/?${qs({ appid, currency: cur, market_hash_name: i.name })}`, 'market price'));
      rows.push({ name: i.label || i.name, item: i.name, appid, lowest: j.lowest_price || null, median: j.median_price || null, volume: j.volume ? Number(String(j.volume).replace(/\D/g, '')) : null, qty: Number(i.qty) || 0, ok: !!j.success, url: `${COMMUNITY}/market/listings/${appid}/${encodeURIComponent(i.name)}` });
    } catch (e) {
      rows.push({ name: i.label || i.name, appid, error: e.message, url: `${COMMUNITY}/market/listings/${appid}/${encodeURIComponent(i.name)}` });
    }
  }
  return { view: 'market', rows, currency: CURRENCIES[cur] || 'USD' };
}

const VIEWS = { profile: viewProfile, library: viewLibrary, recent: viewRecent, friends: viewFriends, achievements: viewAchievements, game: viewGame, watchlist: viewWatchlist, charts: viewCharts, store: viewStore, wishlist: viewWishlist, news: viewNews, market: viewMarket };
const KEY_VIEWS = ['profile', 'library', 'recent', 'friends', 'achievements'];
const ID_VIEWS = ['profile', 'library', 'recent', 'friends', 'achievements', 'wishlist', 'news'];

// ---------------------------------------------------------------- widget definition
const schema = [
  { type: 'section', label: 'What to show' },
  {
    key: 'view', label: 'View', type: 'select', default: 'profile', options: [
      ['profile', '👤 Profile card (status, level, hours, bans…)'],
      ['library', '📚 Game library & playtime stats'],
      ['recent', '🕒 Recently played'],
      ['friends', '👥 Friends online / in-game'],
      ['achievements', '🏆 Achievements for a game'],
      ['game', '📈 Game tracker (SteamDB-style: players, price, reviews, news)'],
      ['watchlist', '👀 Watch list (several games side by side)'],
      ['charts', '🔥 Steam top charts (most played)'],
      ['store', '🛒 Store front (specials, top sellers, new, upcoming)'],
      ['wishlist', '💝 Wishlist & sales'],
      ['news', '📰 Game news & patch notes'],
      ['market', '💰 Community market prices'],
    ],
  },

  { type: 'section', label: 'Steam account', showIf: { view: [...ID_VIEWS] } },
  { key: 'apiKey', label: 'Steam Web API key', type: 'secret', showIf: { view: [...KEY_VIEWS, 'wishlist', 'news'] }, help: 'Free from steamcommunity.com/dev/apikey (any domain name works). Stays on the server. Not needed for the tracker, watch list, charts, store or market views.' },
  { key: 'steamId', label: 'Steam ID, profile link or custom URL name', type: 'text', placeholder: 'https://steamcommunity.com/id/yourname  or  7656119…', showIf: { view: [...ID_VIEWS] }, help: 'The profile’s “Game details” must be Public for library, playtime and achievements.' },
  { key: 'extraIds', label: 'More accounts to show (one per line)', type: 'textarea', showIf: { view: 'profile' }, help: 'Family or friends – each gets their own card.' },

  { type: 'section', label: 'Games', showIf: { view: ['achievements', 'game', 'watchlist', 'news'] } },
  { key: 'game', label: 'Game (name, App ID or store link)', type: 'text', placeholder: 'Counter-Strike 2  or  730', showIf: { view: ['achievements', 'game'] }, help: 'For achievements, leave empty to use the game you played most recently.' },
  { key: 'games', label: 'Games (one per line – name, App ID or store link)', type: 'textarea', showIf: { view: ['watchlist', 'news'] }, help: 'For news, leave empty to follow the games you’ve been playing.' },

  { type: 'section', label: 'Profile', showIf: { view: 'profile' } },
  { key: 'profileShow', label: 'Show', type: 'checklist', default: ['level', 'games', 'hours', 'recent', 'bans', 'age'], showIf: { view: 'profile' }, options: [
    ['level', 'Steam level & XP'], ['games', 'Games owned'], ['hours', 'Total hours'], ['recent', 'Recently played'], ['bans', 'VAC / game bans'], ['age', 'Account age'], ['country', 'Country'], ['top', 'Most played game'],
  ] },
  { key: 'recentCount', label: 'Recently played games to list', type: 'number', default: 3, min: 1, max: 10, showIf: { view: 'profile' } },

  { type: 'section', label: 'Library', showIf: { view: 'library' } },
  { key: 'librarySort', label: 'Sort by', type: 'select', default: 'playtime', showIf: { view: 'library' }, options: [['playtime', 'Most played'], ['twoweeks', 'Played most in the last 2 weeks'], ['recent', 'Last played'], ['least', 'Least played'], ['name', 'Name']] },
  { key: 'libraryFilter', label: 'Which games', type: 'select', default: 'all', showIf: { view: 'library' }, options: [['all', 'All'], ['played', 'Played'], ['unplayed', 'Never played (pile of shame)'], ['recent', 'Played in the last 2 weeks']] },
  { key: 'minHours', label: 'Only games with at least this many hours', type: 'number', default: 0, min: 0, showIf: { view: 'library' } },
  { key: 'libraryStats', label: 'Show the stats header (games, hours, % played…)', type: 'checkbox', default: true, showIf: { view: 'library' } },
  { key: 'libraryValue', label: 'Work out the library’s value at today’s prices', type: 'checkbox', default: false, showIf: { view: 'library' }, help: 'Like SteamDB’s calculator. Big libraries take a moment the first time.' },
  { key: 'includeFree', label: 'Include free-to-play games you’ve played', type: 'checkbox', default: true, showIf: { view: 'library' } },

  { type: 'section', label: 'Friends', showIf: { view: 'friends' } },
  { key: 'friendsShow', label: 'Show', type: 'select', default: 'online', showIf: { view: 'friends' }, options: [['online', 'Online friends'], ['ingame', 'Only friends in a game'], ['all', 'Everyone (offline shows last seen)']] },
  { key: 'friendsPlaying', label: 'Show “what friends are playing” summary', type: 'checkbox', default: true, showIf: { view: 'friends' } },

  { type: 'section', label: 'Achievements', showIf: { view: 'achievements' } },
  { key: 'achShow', label: 'Show', type: 'checklist', default: ['progress', 'recent', 'rarest', 'next'], showIf: { view: 'achievements' }, options: [
    ['progress', 'Progress bar'], ['recent', 'Latest unlocks'], ['rarest', 'Rarest unlocked'], ['next', 'Easiest still to get'], ['all', 'Full list'],
  ] },
  { key: 'spoilers', label: 'Show descriptions of hidden achievements', type: 'checkbox', default: false, showIf: { view: 'achievements' } },

  { type: 'section', label: 'Game tracker', showIf: { view: 'game' } },
  { key: 'gameShow', label: 'Show', type: 'checklist', default: ['players', 'chart', 'price', 'reviews', 'info', 'news'], showIf: { view: 'game' }, options: [
    ['header', 'Header art'], ['players', 'Players now & peaks'], ['chart', 'Player-count chart'], ['price', 'Price, discount & lowest recorded'], ['reviews', 'Review score'], ['info', 'Release, genres, developer, platforms, Metacritic'], ['desc', 'Description'], ['news', 'Latest news'],
  ] },
  { key: 'chartRange', label: 'Chart range', type: 'select', default: '7d', showIf: { view: 'game' }, options: [['24h', '24 hours'], ['48h', '48 hours'], ['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['all', 'Everything recorded']], help: 'Portico records player counts every 10 minutes from when you add the game, so charts fill in over time.' },

  { type: 'section', label: 'Watch list', showIf: { view: 'watchlist' } },
  { key: 'watchCols', label: 'Columns', type: 'checklist', default: ['players', 'spark', 'peak24', 'price', 'reviews'], showIf: { view: 'watchlist' }, options: [
    ['art', 'Small art'], ['players', 'Players now'], ['spark', '24h trend'], ['peak24', '24h peak'], ['price', 'Price & discount'], ['low', 'Lowest recorded price'], ['reviews', 'Reviews'], ['release', 'Release date'],
  ] },
  { key: 'watchSort', label: 'Sort by', type: 'select', default: 'players', showIf: { view: 'watchlist' }, options: [['players', 'Players now'], ['discount', 'Biggest discount'], ['price', 'Cheapest'], ['reviews', 'Best reviewed'], ['name', 'Name'], ['order', 'The order I typed']] },

  { type: 'section', label: 'Top charts', showIf: { view: 'charts' } },
  { key: 'chartLive', label: 'Show live player counts (one request per game)', type: 'checkbox', default: true, showIf: { view: 'charts' } },

  { type: 'section', label: 'Store', showIf: { view: ['store', 'wishlist'] } },
  { key: 'storeCategory', label: 'List', type: 'select', default: 'specials', showIf: { view: 'store' }, options: [['specials', 'Specials (on sale)'], ['top_sellers', 'Top sellers'], ['new_releases', 'New releases'], ['coming_soon', 'Coming soon']] },
  { key: 'wishSort', label: 'Sort by', type: 'select', default: 'discount', showIf: { view: 'wishlist' }, options: [['discount', 'Biggest discount'], ['priority', 'My wishlist order'], ['price', 'Cheapest'], ['reviews', 'Best reviewed'], ['added', 'Recently added'], ['name', 'Name']] },
  { key: 'wishOnlySale', label: 'Only show games on sale', type: 'checkbox', default: false, showIf: { view: 'wishlist' } },
  { key: 'minDiscount', label: 'Minimum discount %', type: 'number', default: 0, min: 0, max: 100, showIf: { view: ['store', 'wishlist'] } },

  { type: 'section', label: 'News', showIf: { view: ['news', 'game'] } },
  { key: 'newsCount', label: 'News posts per game', type: 'number', default: 3, min: 1, max: 20, showIf: { view: ['news', 'game'] } },
  { key: 'newsOfficial', label: 'Only official announcements (skip press articles)', type: 'checkbox', default: false, showIf: { view: 'news' } },
  { key: 'newsDays', label: 'Hide posts older than (days, 0 = keep all)', type: 'number', default: 0, min: 0, showIf: { view: 'news' } },
  { key: 'newsSnippet', label: 'Show a snippet of each post', type: 'checkbox', default: true, showIf: { view: ['news', 'game'] } },

  { type: 'section', label: 'Market', showIf: { view: 'market' } },
  { key: 'marketItems', label: 'Items', type: 'list', addLabel: 'Add item', showIf: { view: 'market' }, help: 'Use the exact name from the item’s market page, e.g. “AK-47 | Redline (Field-Tested)”. App ID: 730 = CS2, 440 = TF2, 570 = Dota 2, 753 = Steam cards & backgrounds.', fields: [
    { key: 'name', label: 'Market name', type: 'text', required: true },
    { key: 'appid', label: 'Game App ID', type: 'number', default: 730 },
    { key: 'label', label: 'Label (optional)', type: 'text' },
    { key: 'qty', label: 'How many you own (optional, for a total)', type: 'number' },
  ] },
  { key: 'marketCurrency', label: 'Currency', type: 'select', default: '1', showIf: { view: 'market' }, options: Object.entries(CURRENCIES).map(([k, v]) => [k, v]) },

  { type: 'section', label: 'Display' },
  { key: 'limit', label: 'How many to show', type: 'number', default: 10, min: 1, max: 500, showIf: { view: ['library', 'recent', 'friends', 'achievements', 'charts', 'store', 'wishlist', 'news'] } },
  { key: 'layout', label: 'Layout', type: 'select', default: 'list', showIf: { view: ['library', 'recent', 'store', 'wishlist', 'charts'] }, options: [['list', 'List'], ['grid', 'Grid of game art'], ['compact', 'Compact list']] },
  { key: 'country', label: 'Store region (2-letter country code, for prices)', type: 'text', default: 'us', placeholder: 'us, gb, de, ca, au…', showIf: { view: ['game', 'watchlist', 'charts', 'store', 'wishlist', 'library'] } },
  { key: 'links', label: 'Clicking a game opens', type: 'select', default: 'web', options: [['web', 'The Steam store page in the browser'], ['client', 'The Steam app (steam:// link)'], ['steamdb', 'SteamDB'], ['none', 'Nothing']] },
  { key: 'playButtons', label: 'Show ▶ Play buttons (launches the game through the Steam app)', type: 'checkbox', default: false, showIf: { view: ['library', 'recent'] } },
];

async function fetchData(config, { http }) {
  const c = config || {};
  const fn = VIEWS[c.view || 'profile'] || viewProfile;
  const cc = (String(c.country || 'us').trim().toLowerCase().match(/^[a-z]{2}$/) || ['us'])[0];
  const data = await fn(http, c, cc);
  return { ...data, links: c.links || 'web' };
}

// Background sampler: keeps player-count history going for every game used in a tracker or watch list,
// even when nobody has the dashboard open (that's what makes the charts SteamDB-like).
async function background({ http, configs }) {
  const ids = new Set();
  for (const c of configs) {
    const cc = (String(c.country || 'us').toLowerCase().match(/^[a-z]{2}$/) || ['us'])[0];
    const list = c.view === 'game' ? [c.game] : c.view === 'watchlist' ? lines(c.games) : [];
    for (const g of list) {
      try {
        const a = await resolveApp(http, g, cc);
        if (a?.id) ids.add(a.id);
      } catch { /* skip */ }
    }
  }
  for (const id of [...ids].slice(0, 300)) {
    cache.delete(`players:${id}`);
    await currentPlayers(http, id).catch(() => {});
  }
  return ids.size;
}

export default {
  type: 'steam',
  name: 'Steam',
  icon: '🎮',
  category: 'Web & public data',
  keywords: 'steam steamdb valve games player count players charts achievements wishlist library playtime hours friends online sale deals specials market prices steam deck news patch notes level vac',
  description: 'Everything Steam: your profile, library and playtime, friends online, achievements, wishlist sales, a SteamDB-style game tracker with player-count and price history, top charts, store specials, news and market prices.',
  defaultSize: { w: 5, h: 5 },
  minSize: { w: 2, h: 2 },
  refresh: 300,
  testable: true,
  schema,
  fetch: fetchData,
  background,
  backgroundEvery: 600,
};
