// Steam widget – one renderer per view.
const SVG = 'http://www.w3.org/2000/svg';

const hrs = (mins) => {
  const hh = (mins || 0) / 60;
  return hh >= 100 ? `${Math.round(hh).toLocaleString()} h` : hh >= 1 ? `${hh.toFixed(1)} h` : mins ? `${mins} min` : '0 h';
};
function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 0) return 'soon';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 45) return `${Math.round(s / 86400)} d ago`;
  if (s < 86400 * 365) return `${Math.round(s / 86400 / 30)} mo ago`;
  return `${(s / 86400 / 365).toFixed(1)} y ago`;
}
const date = (ts) => (ts ? new Date(ts).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const years = (ts) => (ts ? ((Date.now() - ts) / (365.25 * 86400_000)) : 0);

// Format cents the way Steam formatted another price ("$19.99", "19,99€", "R$ 9,99"…).
function like(sample, cents) {
  if (cents == null) return '';
  if (!sample) return (cents / 100).toFixed(2);
  const m = sample.match(/\d[\d.,\s]*/);
  if (!m) return (cents / 100).toFixed(2);
  const num = m[0].trim();
  const dec = /[.,]\d{2}$/.test(num) ? num.at(-3) : null;
  const thou = dec === ',' ? '.' : ',';
  const whole = Math.floor(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, num.includes(thou) || cents >= 100000 ? thou : '');
  const out = dec ? `${whole}${dec}${String(cents % 100).padStart(2, '0')}` : whole;
  return sample.replace(num, out);
}
const money = (cents, currency) => {
  if (cents == null) return '';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(cents / 100); } catch { return (cents / 100).toFixed(2); }
};

const STATE_CLASS = { ingame: 'st-game', online: 'st-on', offline: 'st-off' };
function rarity(p) {
  if (p == null) return '';
  return p < 1 ? 'r-ultra' : p < 5 ? 'r-very' : p < 20 ? 'r-rare' : p < 50 ? 'r-unc' : 'r-com';
}

export function render(el, ctx) {
  const { data, config: c, h } = ctx;
  if (!data) return;
  el.classList.add('steamw');
  const link = (id) => {
    switch (data.links) {
      case 'client': return `steam://store/${id}`;
      case 'steamdb': return `https://steamdb.info/app/${id}/`;
      case 'none': return null;
      default: return `https://store.steampowered.com/app/${id}/`;
    }
  };
  const a = (id, attrs, ...kids) => {
    const href = id ? link(id) : null;
    return href ? h('a', { ...attrs, href, target: href.startsWith('http') ? '_blank' : undefined, rel: 'noopener noreferrer' }, ...kids) : h('div', attrs, ...kids);
  };
  const ext = (href, attrs, ...kids) => (href ? h('a', { ...attrs, href, target: '_blank', rel: 'noopener noreferrer' }, ...kids) : h('div', attrs, ...kids));
  const art = (g, cls = 'sw-art') => {
    const fallbacks = [`https://cdn.akamai.steamstatic.com/steam/apps/${g.id}/header.jpg`, `https://cdn.akamai.steamstatic.com/steam/apps/${g.id}/capsule_231x87.jpg`];
    let i = 0;
    return h('img', { class: cls, src: g.header || fallbacks[0], alt: '', loading: 'lazy', referrerpolicy: 'no-referrer',
      onerror: (e) => { const next = fallbacks.find((f, k) => k >= i && f !== e.target.src); i++; if (next && i <= fallbacks.length) e.target.src = next; else e.target.classList.add('gone'); } });
  };
  const gameIcon = (g) => (g.icon ? h('img', { class: 'sw-ico', src: g.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.classList.add('gone') }) : h('span', { class: 'sw-ico blank' }, '🎮'));
  const price = (g, { sample } = {}) => {
    if (g.free) return h('span', { class: 'sw-price' }, h('b', {}, 'Free'));
    const p = g.price;
    if (!p) return g.comingSoon ? h('span', { class: 'sw-price muted' }, 'Coming soon') : null;
    return h('span', { class: 'sw-price' },
      p.discount ? h('span', { class: 'sw-disc' }, `-${p.discount}%`) : null,
      p.discount && (p.was || p.initial) ? h('s', { class: 'sw-was' }, p.was || like(sample || p.text, p.initial)) : null,
      h('b', {}, p.text || like(sample, p.final)));
  };
  const play = (g) => (c.playButtons ? h('a', { class: 'sw-play', href: `steam://run/${g.id}`, title: `Play ${g.name} (opens Steam)`, onclick: (e) => e.stopPropagation() }, '▶') : null);
  const empty = (msg) => el.append(h('div', { class: 'sw-empty' }, msg));
  const stat = (label, value, sub) => h('div', { class: 'sw-stat' }, h('div', { class: 'sw-stat-v' }, value ?? '–'), h('div', { class: 'sw-stat-l' }, label), sub ? h('div', { class: 'sw-stat-s' }, sub) : null);
  const layout = c.layout || 'list';

  const R = {
    // ------------------------------------------------------------ profile
    profile() {
      const show = new Set(Array.isArray(c.profileShow) ? c.profileShow : ['level', 'games', 'hours', 'recent', 'bans', 'age']);
      for (const p of data.accounts) {
        const b = p.bans;
        const banned = b && (b.vac || b.game || b.community || b.economy);
        const lv = p.level;
        el.append(h('div', { class: 'sw-profile' },
          h('div', { class: 'sw-prof-head' },
            ext(p.url, { class: `sw-avatar ${STATE_CLASS[p.state]}` }, h('img', { src: p.avatar, alt: '', referrerpolicy: 'no-referrer' })),
            h('div', { class: 'sw-prof-name' },
              ext(p.url, { class: 'sw-name' }, p.name),
              h('div', { class: `sw-state ${STATE_CLASS[p.state]}` }, p.state === 'offline' && p.lastOnline ? `Offline · last online ${ago(p.lastOnline)}` : p.stateText),
              !p.public ? h('div', { class: 'small muted' }, '🔒 Private profile') : null),
            show.has('level') && lv?.level != null ? h('div', { class: 'sw-level', title: lv.toNext != null ? `${lv.xp?.toLocaleString()} XP · ${lv.toNext.toLocaleString()} XP to level ${lv.level + 1} · ${lv.badges} badges` : '' }, lv.level) : null),
          show.has('level') && lv?.toNext != null && lv.xp != null ? h('div', { class: 'sw-xp', title: `${lv.toNext} XP to next level` },
            h('div', { style: { width: `${Math.max(2, Math.min(100, ((lv.xp - lv.levelStart) / Math.max(1, lv.xp - lv.levelStart + lv.toNext)) * 100))}%` } })) : null,
          h('div', { class: 'sw-stats' },
            show.has('games') && p.games != null ? stat('games', p.games.toLocaleString(), p.played != null ? `${Math.round((p.played / Math.max(1, p.games)) * 100)}% played` : null) : null,
            show.has('hours') && p.hours != null ? stat('hours played', p.hours.toLocaleString(), p.hours2w ? `${p.hours2w} h last 2 wks` : null) : null,
            show.has('age') && p.created ? stat('years on Steam', years(p.created).toFixed(1), `since ${new Date(p.created).getFullYear()}`) : null,
            show.has('country') && p.country ? stat('country', p.country) : null),
          show.has('top') && p.top ? h('div', { class: 'sw-line' }, '⭐ Most played: ', a(p.top.id, { class: 'sw-inline' }, p.top.name), ` · ${hrs(p.top.mins)}`) : null,
          show.has('bans') && b ? h('div', { class: 'sw-bans ' + (banned ? 'bad' : 'good') }, banned
            ? [b.vac ? `${b.vac} VAC ban${b.vac > 1 ? 's' : ''}` : null, b.game ? `${b.game} game ban${b.game > 1 ? 's' : ''}` : null, b.community ? 'community ban' : null, b.economy ? `trade: ${b.economy}` : null].filter(Boolean).join(' · ') + (b.days ? ` · last ${b.days} days ago` : '')
            : '✓ No VAC or game bans') : null,
          show.has('recent') && p.recent?.length ? h('div', { class: 'sw-recent' }, p.recent.map((g) => a(g.id, { class: 'sw-mini', title: `${g.name}\n${hrs(g.mins2w)} last 2 weeks · ${hrs(g.mins)} total` },
            gameIcon(g), h('span', { class: 'sw-mini-name' }, g.name), h('span', { class: 'sw-mini-h' }, hrs(g.mins2w))))) : null));
      }
      if (!data.accounts.length) empty('No Steam profile found.');
    },

    // ------------------------------------------------------------ library
    library() {
      const s = data.stats;
      if (c.libraryStats !== false) {
        el.append(h('div', { class: 'sw-stats' },
          stat('games', s.total.toLocaleString(), `${s.pctPlayed}% played`),
          stat('hours', s.hours.toLocaleString(), s.hours2w ? `${s.hours2w} h last 2 wks` : `${s.avgHours} h avg per played game`),
          stat('never played', s.unplayed.toLocaleString(), s.total ? `${100 - s.pctPlayed}% of library` : null),
          s.deckHours ? stat('on Steam Deck', `${s.deckHours.toLocaleString()} h`) : null,
          s.value ? stat('worth now', like(s.value.sample, s.value.now), s.value.full > s.value.now ? `${like(s.value.sample, s.value.full)} full price` : `${s.value.priced} priced games`) : null));
      }
      if (!data.games.length) return empty('No games match these filters.');
      if (layout === 'grid') {
        el.append(h('div', { class: 'sw-grid' }, data.games.map((g) => a(g.id, { class: 'sw-tile', title: `${g.name}\n${hrs(g.mins)}${g.last ? ' · last played ' + ago(g.last) : ''}` },
          art(g), h('div', { class: 'sw-tile-name' }, g.name), h('div', { class: 'sw-tile-bar' }, h('span', {}, hrs(g.mins)), play(g))))));
      } else {
        el.append(h('div', { class: 'sw-list' + (layout === 'compact' ? ' compact' : '') }, data.games.map((g) => a(g.id, { class: 'sw-row' },
          gameIcon(g),
          h('div', { class: 'sw-row-main' },
            h('div', { class: 'sw-row-title' }, g.name),
            layout !== 'compact' ? h('div', { class: 'sw-bar' }, h('div', { style: { width: `${Math.max(1, (g.mins / data.maxMins) * 100)}%` } })) : null,
            layout !== 'compact' ? h('div', { class: 'sw-row-sub' }, [g.mins2w ? `${hrs(g.mins2w)} last 2 wks` : null, g.last ? `last played ${ago(g.last)}` : g.mins ? null : 'never played'].filter(Boolean).join(' · ')) : null),
          h('div', { class: 'sw-row-end' }, h('b', {}, hrs(g.mins))), play(g)))));
      }
      if (data.matching > data.shown) el.append(h('div', { class: 'sw-more' }, `Showing ${data.shown} of ${data.matching.toLocaleString()}`));
    },

    // ------------------------------------------------------------ recently played
    recent() {
      el.append(h('div', { class: 'sw-head' }, `🕒 ${data.total2w} h in the last 2 weeks`));
      if (!data.games.length) return empty('Nothing played in the last two weeks.');
      if (layout === 'grid') {
        el.append(h('div', { class: 'sw-grid' }, data.games.map((g) => a(g.id, { class: 'sw-tile', title: g.name }, art(g), h('div', { class: 'sw-tile-name' }, g.name), h('div', { class: 'sw-tile-bar' }, h('span', {}, `${hrs(g.mins2w)} · ${hrs(g.mins)} total`), play(g))))));
        return;
      }
      const max = Math.max(1, ...data.games.map((g) => g.mins2w));
      el.append(h('div', { class: 'sw-list' + (layout === 'compact' ? ' compact' : '') }, data.games.map((g) => a(g.id, { class: 'sw-row' },
        gameIcon(g),
        h('div', { class: 'sw-row-main' }, h('div', { class: 'sw-row-title' }, g.name),
          layout !== 'compact' ? h('div', { class: 'sw-bar' }, h('div', { style: { width: `${(g.mins2w / max) * 100}%` } })) : null,
          layout !== 'compact' ? h('div', { class: 'sw-row-sub' }, `${hrs(g.mins)} total`) : null),
        h('div', { class: 'sw-row-end' }, h('b', {}, hrs(g.mins2w))), play(g)))));
    },

    // ------------------------------------------------------------ friends
    friends() {
      const k = data.counts;
      el.append(h('div', { class: 'sw-head' }, h('span', { class: 'sw-dot st-game' }), ` ${k.ingame} in game  `, h('span', { class: 'sw-dot st-on' }), ` ${k.online} online  `, h('span', { class: 'muted' }, `· ${k.total} friends`)));
      if (c.friendsPlaying !== false && data.playing.length) {
        el.append(h('div', { class: 'sw-chips' }, data.playing.map(([game, count]) => h('span', { class: 'sw-chip' }, `🎮 ${game}`, count > 1 ? h('b', {}, ` ×${count}`) : null))));
      }
      if (!data.friends.length) return empty(c.friendsShow === 'ingame' ? 'No friends in a game right now.' : 'No friends online right now.');
      el.append(h('div', { class: 'sw-list' }, data.friends.map((f) => ext(f.url, { class: 'sw-row' },
        h('span', { class: `sw-avatar sm ${STATE_CLASS[f.state]}` }, h('img', { src: f.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })),
        h('div', { class: 'sw-row-main' }, h('div', { class: 'sw-row-title' }, f.name),
          h('div', { class: `sw-row-sub sw-state ${STATE_CLASS[f.state]}` }, f.state === 'offline' ? (f.lastOnline ? `last online ${ago(f.lastOnline)}` : 'Offline') : f.stateText))))));
    },

    // ------------------------------------------------------------ achievements
    achievements() {
      const show = new Set(Array.isArray(c.achShow) ? c.achShow : ['progress', 'recent', 'rarest', 'next']);
      el.append(a(data.app.id, { class: 'sw-ach-head' }, art(data.app, 'sw-ach-art'), h('div', {},
        h('div', { class: 'sw-name' }, data.app.name),
        h('div', { class: 'small' }, data.perfect ? '🏅 Perfect game!' : `${data.done} of ${data.total} achievements · ${data.pct}%`))));
      if (show.has('progress')) el.append(h('div', { class: 'sw-bar big' + (data.perfect ? ' gold' : '') }, h('div', { style: { width: `${data.pct}%` } })));
      const row = (x) => h('div', { class: 'sw-ach' + (x.done ? '' : ' locked') },
        x.icon ? h('img', { class: 'sw-ach-ico', src: x.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.classList.add('gone') }) : h('span', { class: 'sw-ach-ico blank' }, '🏆'),
        h('div', { class: 'sw-row-main' }, h('div', { class: 'sw-row-title' }, x.name), x.desc ? h('div', { class: 'sw-row-sub' }, x.desc) : null),
        h('div', { class: 'sw-row-end' },
          x.global != null ? h('span', { class: `sw-rar ${rarity(x.global)}`, title: 'Players who have it' }, `${x.global < 10 ? x.global.toFixed(1) : Math.round(x.global)}%`) : null,
          x.done && x.at ? h('div', { class: 'sw-row-sub' }, date(x.at)) : null));
      const sec = (title, list) => (list?.length ? el.append(h('div', { class: 'sw-sec' }, h('div', { class: 'sw-sec-t' }, title), list.map(row))) : null);
      if (show.has('recent')) sec('Latest unlocks', data.recent);
      if (show.has('rarest')) sec('Rarest you have', data.rarest);
      if (show.has('next') && !data.perfect) sec('Easiest still to get', data.next);
      if (show.has('all') && data.all) sec('All achievements', data.all);
    },

    // ------------------------------------------------------------ game tracker
    game() {
      const g = data.game;
      const d = g.details || {};
      const show = new Set(Array.isArray(c.gameShow) ? c.gameShow : ['players', 'chart', 'price', 'reviews', 'info', 'news']);
      if (show.has('header')) el.append(a(g.id, { class: 'sw-hero' }, art(g, 'sw-hero-img')));
      el.append(h('div', { class: 'sw-title-row' },
        a(g.id, { class: 'sw-name big' }, g.name),
        h('span', { class: 'sw-links' },
          h('a', { href: `https://steamdb.info/app/${g.id}/charts/`, target: '_blank', rel: 'noopener noreferrer', title: 'SteamDB' }, 'SteamDB'),
          h('a', { href: `steam://store/${g.id}`, title: 'Open in the Steam app' }, 'Steam app'))));
      const p = g.players;
      if (show.has('players')) {
        el.append(h('div', { class: 'sw-stats' },
          stat('playing now', p.now != null ? p.now.toLocaleString() : '–'),
          stat('24 h peak', p.peak24 != null ? p.peak24.toLocaleString() : '–'),
          stat('30 day peak', p.peak30d != null ? p.peak30d.toLocaleString() : '–'),
          stat('all-time peak', p.peakAll != null ? p.peakAll.toLocaleString() : '–', p.since ? `recorded since ${date(p.since)}` : null)));
      }
      if (show.has('chart')) {
        el.append(chart(h, p.series || [], data.range));
      }
      if (show.has('price') || show.has('reviews')) {
        const ph = g.priceHistory;
        el.append(h('div', { class: 'sw-facts' },
          show.has('price') ? h('div', { class: 'sw-fact' }, h('span', { class: 'sw-fact-l' }, 'Price'), d.free ? h('b', {}, 'Free to play') : d.price ? price(d) : h('span', { class: 'muted' }, d.comingSoon ? 'Not released yet' : 'Not sold here'),
            ph && d.price ? h('span', { class: 'sw-fact-s', title: `${ph.changes} price change(s) seen by Portico` }, ph.low < d.price.final ? `lowest seen ${like(d.price.text, ph.low)} (${date(ph.lowAt)})` : ph.changes > 1 ? 'at the lowest price seen' : 'tracking price from today') : null) : null,
          show.has('reviews') && g.reviews ? h('div', { class: 'sw-fact' }, h('span', { class: 'sw-fact-l' }, 'Reviews'),
            h('b', { class: `sw-rev s${g.reviews.score}` }, g.reviews.desc),
            h('span', { class: 'sw-fact-s' }, `${g.reviews.pct}% of ${g.reviews.total.toLocaleString()}`)) : null,
          show.has('reviews') && d.metacritic ? h('div', { class: 'sw-fact' }, h('span', { class: 'sw-fact-l' }, 'Metacritic'), ext(d.metacriticUrl, { class: 'sw-mc ' + (d.metacritic >= 75 ? 'good' : d.metacritic >= 50 ? 'mid' : 'bad') }, d.metacritic)) : null));
      }
      if (show.has('info') && g.details) {
        el.append(h('div', { class: 'sw-info' },
          d.release ? h('span', {}, `📅 ${d.comingSoon ? 'Coming ' : ''}${d.release}`) : null,
          d.developers?.length ? h('span', {}, `🛠️ ${d.developers.slice(0, 2).join(', ')}`) : null,
          d.publishers?.length && d.publishers.join() !== d.developers?.join() ? h('span', {}, `🏢 ${d.publishers.slice(0, 2).join(', ')}`) : null,
          d.platforms?.length ? h('span', {}, `💻 ${d.platforms.map((x) => ({ windows: 'Windows', mac: 'macOS', linux: 'Linux/SteamOS' }[x] || x)).join(', ')}`) : null,
          d.achievements ? h('span', {}, `🏆 ${d.achievements} achievements`) : null,
          d.dlc ? h('span', {}, `🧩 ${d.dlc} DLC`) : null),
          d.genres?.length ? h('div', { class: 'sw-chips' }, d.genres.map((x) => h('span', { class: 'sw-chip' }, x))) : null);
      }
      if (show.has('desc') && d.desc) el.append(h('p', { class: 'sw-desc' }, d.desc));
      if (show.has('news') && g.news?.length) {
        el.append(h('div', { class: 'sw-sec' }, h('div', { class: 'sw-sec-t' }, 'News'), g.news.map((n) => newsRow(n, false))));
      }
    },

    // ------------------------------------------------------------ watch list
    watchlist() {
      const cols = new Set(Array.isArray(c.watchCols) ? c.watchCols : ['players', 'spark', 'peak24', 'price', 'reviews']);
      const T = (cls, ...k) => h('div', { class: 'sw-td ' + cls }, ...k);
      el.append(h('div', { class: 'sw-table' },
        h('div', { class: 'sw-tr sw-th' }, cols.has('art') ? T('art') : null, T('name', 'Game'), cols.has('players') ? T('num', 'Now') : null, cols.has('spark') ? T('spark', '24 h') : null,
          cols.has('peak24') ? T('num', 'Peak') : null, cols.has('price') ? T('pr', 'Price') : null, cols.has('low') ? T('pr', 'Lowest') : null, cols.has('reviews') ? T('rv', 'Reviews') : null, cols.has('release') ? T('rel', 'Release') : null),
        data.rows.map((r) => a(r.id, { class: 'sw-tr' },
          cols.has('art') ? T('art', art(r, 'sw-thumb')) : null,
          T('name', r.name),
          cols.has('players') ? T('num', h('b', {}, r.players != null ? r.players.toLocaleString() : '–')) : null,
          cols.has('spark') ? T('spark', r.spark.length > 1 ? ctx.sparkline(r.spark) : h('span', { class: 'muted small' }, 'collecting…')) : null,
          cols.has('peak24') ? T('num', r.peak24 != null ? r.peak24.toLocaleString() : '–') : null,
          cols.has('price') ? T('pr', price(r) || h('span', { class: 'muted' }, '–')) : null,
          cols.has('low') ? T('pr', r.low != null && r.price ? like(r.price.text, r.low) : '–') : null,
          cols.has('reviews') ? T('rv', r.reviews ? h('span', { class: `sw-rev s${r.reviews.score}`, title: `${r.reviews.desc} · ${r.reviews.total?.toLocaleString()} reviews` }, `${r.reviews.pct}%`) : '–') : null,
          cols.has('release') ? T('rel', r.comingSoon ? 'Coming soon' : r.release ? date(r.release) : '–') : null))));
      if (data.errors?.length) el.append(h('div', { class: 'small muted' }, `⚠️ ${data.errors.join(' · ')}`));
    },

    // ------------------------------------------------------------ charts
    charts() {
      const trend = (r) => {
        if (r.lastWeek == null) return null;
        if (r.lastWeek < 0 || r.lastWeek === 0) return h('span', { class: 'sw-trend new' }, 'NEW');
        const d = r.lastWeek - r.rank;
        return h('span', { class: 'sw-trend ' + (d > 0 ? 'up' : d < 0 ? 'down' : ''), title: `Last week: #${r.lastWeek}` }, d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : '–');
      };
      if (layout === 'grid') {
        el.append(h('div', { class: 'sw-grid' }, data.rows.map((r) => a(r.id, { class: 'sw-tile', title: r.name }, art(r), h('div', { class: 'sw-tile-name' }, r.name), h('div', { class: 'sw-tile-bar' }, h('span', {}, `#${r.rank} · ${(r.now ?? r.peak ?? 0).toLocaleString()}`), trend(r))))));
        return;
      }
      el.append(h('div', { class: 'sw-list' + (layout === 'compact' ? ' compact' : '') }, data.rows.map((r) => a(r.id, { class: 'sw-row' },
        h('span', { class: 'sw-rank' }, r.rank), trend(r),
        layout !== 'compact' ? art(r, 'sw-thumb') : null,
        h('div', { class: 'sw-row-main' }, h('div', { class: 'sw-row-title' }, r.name), layout !== 'compact' ? h('div', { class: 'sw-row-sub' }, r.peak != null ? `today's peak ${r.peak.toLocaleString()}` : '', ' ', price(r)) : null),
        h('div', { class: 'sw-row-end' }, h('b', {}, r.now != null ? r.now.toLocaleString() : r.peak != null ? r.peak.toLocaleString() : '–'), h('div', { class: 'sw-row-sub' }, r.now != null ? 'playing' : 'peak'))))));
    },

    // ------------------------------------------------------------ store
    store() {
      if (!data.items.length) return empty('Nothing here right now.');
      const p = (i) => h('span', { class: 'sw-price' },
        i.discount ? h('span', { class: 'sw-disc' }, `-${i.discount}%`) : null,
        i.discount && i.initial ? h('s', { class: 'sw-was' }, money(i.initial, i.currency)) : null,
        i.final != null ? h('b', {}, i.final === 0 ? 'Free' : money(i.final, i.currency)) : null);
      const ends = (i) => (i.ends ? h('span', { class: 'sw-row-sub' }, `ends ${new Date(i.ends).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}`) : null);
      if (layout === 'grid') {
        el.append(h('div', { class: 'sw-grid' }, data.items.map((i) => a(i.id, { class: 'sw-tile', title: i.name }, art(i), h('div', { class: 'sw-tile-name' }, i.name), h('div', { class: 'sw-tile-bar' }, p(i))))));
        return;
      }
      el.append(h('div', { class: 'sw-list' + (layout === 'compact' ? ' compact' : '') }, data.items.map((i) => a(i.id, { class: 'sw-row' },
        layout !== 'compact' ? art(i, 'sw-thumb') : null,
        h('div', { class: 'sw-row-main' }, h('div', { class: 'sw-row-title' }, i.name), layout !== 'compact' ? ends(i) : null),
        h('div', { class: 'sw-row-end' }, p(i))))));
    },

    // ------------------------------------------------------------ wishlist
    wishlist() {
      el.append(h('div', { class: 'sw-head' }, `💝 ${data.count ?? 0} wishlisted · `, h('b', { class: data.onSale ? 'sw-good' : '' }, `${data.onSale ?? 0} on sale`),
        data.totalCents && data.sampleText ? h('span', { class: 'muted' }, ` · all for ${like(data.sampleText, data.totalCents)}`) : null));
      if (!data.rows.length) return empty(data.note || (c.wishOnlySale ? 'Nothing on your wishlist is on sale right now.' : 'Nothing to show.'));
      if (layout === 'grid') {
        el.append(h('div', { class: 'sw-grid' }, data.rows.map((r) => a(r.id, { class: 'sw-tile', title: r.name }, art(r), h('div', { class: 'sw-tile-name' }, r.name), h('div', { class: 'sw-tile-bar' }, price(r) || h('span', {}, r.comingSoon ? 'Coming soon' : '–'))))));
        return;
      }
      el.append(h('div', { class: 'sw-list' + (layout === 'compact' ? ' compact' : '') }, data.rows.map((r) => a(r.id, { class: 'sw-row' },
        layout !== 'compact' ? art(r, 'sw-thumb') : null,
        h('div', { class: 'sw-row-main' }, h('div', { class: 'sw-row-title' }, r.name),
          layout !== 'compact' ? h('div', { class: 'sw-row-sub' }, [r.reviews ? `${r.reviews.desc} (${r.reviews.pct}%)` : null, r.comingSoon ? 'coming soon' : null, r.added ? `added ${date(r.added)}` : null].filter(Boolean).join(' · ')) : null),
        h('div', { class: 'sw-row-end' }, price(r) || h('span', { class: 'muted small' }, r.comingSoon ? 'Soon' : '–'))))));
    },

    // ------------------------------------------------------------ news
    news() {
      if (!data.rows.length) return empty('No news.');
      el.append(h('div', { class: 'sw-list' }, data.rows.map((n) => newsRow(n, true))));
    },

    // ------------------------------------------------------------ market
    market() {
      let total = 0, sample = null;
      el.append(h('div', { class: 'sw-table' },
        h('div', { class: 'sw-tr sw-th' }, h('div', { class: 'sw-td name' }, 'Item'), h('div', { class: 'sw-td pr' }, 'Lowest'), h('div', { class: 'sw-td pr' }, 'Median'), h('div', { class: 'sw-td num' }, '24 h sold')),
        data.rows.map((r) => {
          if (r.qty && r.lowest) {
            const m = r.lowest.match(/\d[\d.,\s]*/)?.[0].trim();
            if (m) {
              const dec = /[.,]\d{2}$/.test(m) ? m.at(-3) : null;
              const cents = dec ? Number(m.slice(0, -3).replace(/\D/g, '')) * 100 + Number(m.slice(-2)) : Number(m.replace(/\D/g, '')) * 100;
              total += cents * r.qty;
              sample ??= r.lowest;
            }
          }
          return ext(r.url, { class: 'sw-tr' },
            h('div', { class: 'sw-td name' }, r.name, r.qty ? h('span', { class: 'muted small' }, ` ×${r.qty}`) : null, r.error ? h('div', { class: 'small muted' }, `⚠️ ${r.error}`) : r.ok === false ? h('div', { class: 'small muted' }, 'not found – check the exact market name') : null),
            h('div', { class: 'sw-td pr' }, h('b', {}, r.lowest || '–')),
            h('div', { class: 'sw-td pr' }, r.median || '–'),
            h('div', { class: 'sw-td num' }, r.volume != null ? r.volume.toLocaleString() : '–'));
        })));
      if (total && sample) el.append(h('div', { class: 'sw-head right' }, 'Your items are worth about ', h('b', {}, like(sample, total)), h('span', { class: 'muted small' }, ' (at the lowest listing)')));
    },
  };

  function newsRow(n, withGame) {
    return ext(n.url, { class: 'sw-news' },
      h('div', { class: 'sw-row-title' }, n.title),
      h('div', { class: 'sw-row-sub' }, [withGame && n.game ? n.game : null, n.feed, ago(n.date)].filter(Boolean).join(' · ')),
      c.newsSnippet !== false && n.text ? h('div', { class: 'sw-snip' }, n.text.length > 220 ? n.text.slice(0, 217) + '…' : n.text) : null);
  }

  (R[data.view] || (() => empty('Unknown view')))();
}

// Player-count chart with axis labels and a hover read-out.
function chart(h, pts, range) {
  const box = h('div', { class: 'sw-chart' });
  if (pts.length < 2) {
    box.append(h('div', { class: 'sw-chart-empty' }, '📈 Collecting player counts… Portico checks every 10 minutes, so the chart fills in over the next hours (and keeps growing to show weeks and months).'));
    return box;
  }
  const W = 600, H = 160, L = 0, T = 8, B = 18;
  const t0 = pts[0][0], t1 = pts.at(-1)[0];
  const vals = pts.map((p) => p[1]);
  let max = Math.max(...vals), min = Math.min(...vals);
  const pad = (max - min) * 0.1 || Math.max(1, max * 0.1);
  max += pad; min = Math.max(0, min - pad);
  const x = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L);
  const y = (v) => T + (1 - (v - min) / Math.max(1, max - min)) * (H - T - B);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'sw-chart-svg');
  const el = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  for (let i = 0; i <= 3; i++) {
    const yy = T + (i / 3) * (H - T - B);
    svg.append(el('line', { x1: 0, x2: W, y1: yy, y2: yy, class: 'grid', 'vector-effect': 'non-scaling-stroke' }));
  }
  const line = pts.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  svg.append(el('polygon', { points: `${x(t0)},${H - B} ${line} ${x(t1)},${H - B}`, class: 'area' }));
  svg.append(el('polyline', { points: line, class: 'line', 'vector-effect': 'non-scaling-stroke' }));
  const cursor = el('line', { x1: 0, x2: 0, y1: T, y2: H - B, class: 'cursor', 'vector-effect': 'non-scaling-stroke' });
  svg.append(cursor);
  const fmtT = (t) => {
    const d = new Date(t);
    return t1 - t0 > 2 * 86400_000 ? d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + (t1 - t0 < 10 * 86400_000 ? ' ' + d.toLocaleTimeString([], { hour: 'numeric' }) : '') : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  const tip = h('div', { class: 'sw-tip' });
  const peakI = vals.indexOf(Math.max(...vals));
  box.append(
    h('div', { class: 'sw-chart-labels' }, h('span', {}, `max ${Math.round(Math.max(...vals)).toLocaleString()}`), h('span', {}, `${range} · ${pts.length} points`), h('span', {}, `min ${Math.round(Math.min(...vals)).toLocaleString()}`)),
    svg, tip,
    h('div', { class: 'sw-chart-x' }, h('span', {}, fmtT(t0)), h('span', {}, `peak ${fmtT(pts[peakI][0])}`), h('span', {}, fmtT(t1))));
  svg.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
    let best = pts[0];
    for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
    const xx = x(best[0]);
    cursor.setAttribute('x1', xx); cursor.setAttribute('x2', xx);
    cursor.style.opacity = 1;
    tip.textContent = `${best[1].toLocaleString()} players · ${new Date(best[0]).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
    tip.style.opacity = 1;
    tip.style.left = `${Math.min(r.width - 150, Math.max(0, (xx / W) * r.width - 70))}px`;
  });
  svg.addEventListener('mouseleave', () => { cursor.style.opacity = 0; tip.style.opacity = 0; });
  return box;
}
