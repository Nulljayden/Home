function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
export function render(el, { data, h }) {
  el.append(h('ul', { class: 'rss-list' }, (data.items || []).map((i) =>
    h('li', {},
      h('a', { href: /^https?:/i.test(i.link) ? i.link : '#', target: '_blank', rel: 'noopener noreferrer' }, i.title),
      h('div', { class: 'rss-meta' }, data.multi && i.source ? `${i.source} · ` : '', ago(i.date)),
      i.summary ? h('div', { class: 'rss-sum' }, i.summary) : null))));
  if (data.errors?.length) el.append(h('div', { class: 'small muted' }, `⚠️ ${data.errors.join('; ')}`));
}
