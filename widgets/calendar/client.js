export function render(el, { data, h }) {
  const tz = data.timezone;
  const dayKey = (ts, allDay) => new Date(ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: allDay ? undefined : tz });
  const today = dayKey(Date.now());
  const tomorrow = dayKey(Date.now() + 86400000);
  const groups = new Map();
  for (const e of data.events || []) {
    const k = dayKey(Math.max(e.start, e.allDay ? 0 : e.start), e.allDay);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  if (!groups.size) el.append(h('div', { class: 'muted' }, 'Nothing coming up 🎉'));
  for (const [k, evs] of groups) {
    el.append(h('div', { class: 'cal-day' }, k === today ? 'Today' : k === tomorrow ? 'Tomorrow' : k));
    for (const e of evs) {
      const time = e.allDay ? 'All day' : new Date(e.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz });
      el.append(h('div', { class: 'cal-ev' },
        h('span', { class: 'cal-dot', style: { background: e.color || 'var(--accent)' } }),
        h('span', { class: 'cal-time' }, time),
        h('span', { class: 'cal-title', title: [e.calendar, e.location].filter(Boolean).join(' · ') }, e.title)));
    }
  }
  if (data.errors?.length) el.append(h('div', { class: 'small muted' }, `⚠️ ${data.errors.join('; ')}`));
}
