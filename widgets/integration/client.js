export function render(el, { data, config, h, fmt, icon, action, canControl, toast }) {
  if (!data) return;
  const box = h('div', { class: `apistats apistats-${config.layout || 'tiles'}` });
  for (const v of data.values || []) {
    const pct = v.format === 'ratio' ? v.value * 100 : v.value;
    const warn = v.warn !== undefined && v.warn !== '' && typeof pct === 'number' && pct > Number(v.warn);
    box.append(h('div', { class: 'apistat' + (warn ? ' warn' : '') },
      h('div', { class: 'apistat-value' }, fmt.value(v.value, v)),
      h('div', { class: 'apistat-label' }, v.label)));
  }
  if (data.values?.length) el.append(box);
  if (data.list?.length) {
    el.append(h('div', { class: 'int-list' }, data.list.map((r) => h(r.url ? 'a' : 'div', { class: 'int-row', href: r.url, target: '_blank', rel: 'noopener' },
      r.status ? h('span', { class: `status-dot ${r.status === 'ok' || r.status === 'up' ? 'up' : r.status === 'warn' ? 'warn' : 'down'}` }) : null,
      h('div', { class: 'int-main' },
        h('div', { class: 'int-title' }, r.title),
        r.sub ? h('div', { class: 'int-sub' }, r.sub) : null,
        typeof r.progress === 'number' ? h('div', { class: 'meter int-meter' }, h('div', { style: { width: Math.max(0, Math.min(100, r.progress)) + '%' } })) : null),
      r.right ? h('div', { class: 'int-right' }, r.right) : null))));
  } else if (data.list && !data.values?.length) {
    el.append(h('div', { class: 'empty-hint' }, 'Nothing right now.'));
  }
  if (data.actions?.length && canControl) {
    el.append(h('div', { class: 'int-actions' }, data.actions.map((a) => h('button', {
      class: 'btn sm',
      onclick: async () => {
        if (a.confirm && !confirm(a.confirm)) return;
        try {
          await action({ action: a.key });
          toast(`${a.label} ✓`, 'ok');
        } catch (e) {
          toast(e.message, 'error');
        }
      },
    }, a.label))));
  }
  if (data.errors?.length) el.append(h('div', { class: 'int-err', title: data.errors.join('\n') }, `⚠️ ${data.errors[0]}`));
  if (data.link) el.append(h('a', { class: 'int-link', href: data.link, target: '_blank', rel: 'noopener', title: `Open ${data.name}` }, '↗'));
}
