const safe = (u) => (/^https:\/\//i.test(u || '') ? u : null);

function when(ts, prefix) {
  if (!ts) return '';
  const d = new Date(ts);
  const days = (ts - Date.now()) / 86400000;
  const s = days < 6
    ? d.toLocaleDateString([], { weekday: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${prefix} ${s}`;
}

function item(h, cards, g, badge, meta, strike) {
  const link = safe(g.link) || '#';
  const img = cards && safe(g.image)
    ? h('img', { class: 'gd-img', src: g.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
    : null;
  return h('a', { class: 'gd-item' + (cards ? ' gd-card' : ''), href: link, target: '_blank', rel: 'noopener noreferrer' },
    img,
    h('div', { class: 'gd-text' },
      h('div', { class: 'gd-title' }, g.title),
      h('div', { class: 'gd-meta' },
        badge ? h('span', { class: 'gd-badge' }, badge) : null,
        strike ? h('s', { class: 'gd-was' }, strike) : null,
        meta ? h('span', {}, meta) : null)));
}

export function render(el, { config, data, h }) {
  if (!data) return;
  const cards = (config.layout || 'cards') === 'cards';
  const sec = (title, kids) => (kids.length ? h('div', { class: 'gd-sec' }, h('div', { class: 'gd-head' }, title), h('div', { class: 'gd-grid' + (cards ? ' cards' : '') }, kids)) : null);

  if (data.epic) {
    el.append(sec('🎁 Free on Epic now', data.epic.current.map((g) => item(h, cards, g, 'FREE', when(g.end, 'until'), g.price && g.price !== '0' ? g.price : null))));
    if (!data.epic.current.length) el.append(h('div', { class: 'small muted' }, 'No free Epic games right now.'));
    el.append(sec('⏭️ Free on Epic next', data.epic.upcoming.map((g) => item(h, cards, g, null, when(g.start, 'from')))));
  }
  if (data.steam) {
    el.append(sec('🔥 Steam specials', data.steam.map((g) => item(h, cards, g, `-${g.percent}%`, [g.price, g.end ? when(g.end, '· ends') : ''].filter(Boolean).join(' '), g.was))));
    if (!data.steam.length) el.append(h('div', { class: 'small muted' }, 'No Steam specials match your filter.'));
  }
  if (data.errors?.length) el.append(h('div', { class: 'small muted' }, `⚠️ ${data.errors.join('; ')}`));
}
