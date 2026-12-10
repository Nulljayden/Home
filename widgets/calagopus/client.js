const STATE = {
  running: ['up', 'Running'], starting: ['warn', 'Starting'], stopping: ['warn', 'Stopping'], offline: ['down', 'Offline'],
  installing: ['warn', 'Installing'], install_failed: ['down', 'Install failed'], restoring_backup: ['warn', 'Restoring backup'],
  backup_restore_failed: ['down', 'Restore failed'], suspended: ['down', 'Suspended'], transferring: ['warn', 'Transferring'], unknown: ['down', 'Unknown'],
};
const POWER = { start: ['▶', 'Start'], stop: ['■', 'Stop'], restart: ['↻', 'Restart'], kill: ['✖', 'Kill'] };
const ms = (t) => {
  const s = Math.floor(t / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};

export function render(el, { config: c, data, h, fmt, icon, action, canControl, toast }) {
  if (!data) return;
  const show = new Set(Array.isArray(c.show) ? c.show : ['cpu', 'memory', 'disk', 'uptime', 'address']);
  const power = Array.isArray(c.power) ? c.power : ['start', 'stop', 'restart'];
  const warnAt = Number(c.warnAt) || 85;
  const layout = c.layout || 'cards';
  const t = data.totals;
  const flag = (f) => (f ? h('img', { class: 'cg-flag', src: `${data.panel}/flags/${f}.svg`, alt: '', onerror: (e) => e.target.remove() }) : null);
  const link = (r) => (c.openLink !== false ? `${data.panel}/server/${r.short}` : null);

  const run = async (r, op, label, confirmText) => {
    if (confirmText && !confirm(confirmText)) return;
    try {
      const res = await action({ item: r.uuid, action: op });
      toast(res?.message || `${label} ✓`, 'ok');
    } catch (e) { /* the dashboard already showed the error */ }
  };
  const buttons = (r) => {
    if (!canControl) return null;
    const btns = [];
    const running = r.state === 'running' || r.state === 'starting';
    for (const p of power) {
      if (p === 'start' && running) continue;
      if ((p === 'stop' || p === 'restart' || p === 'kill') && r.state === 'offline') continue;
      const [sym, label] = POWER[p];
      btns.push(h('button', { class: 'btn sm cg-btn', title: label, onclick: (e) => { e.preventDefault(); e.stopPropagation(); run(r, p, label, c.confirmPower !== false && p !== 'start' ? `${label} ${r.name}?` : null); } }, `${sym} ${layout === 'cards' ? label : ''}`.trim()));
    }
    for (const cmd of data.commands || []) {
      if (cmd.only.length && !cmd.only.some((o) => [r.name.toLowerCase(), String(r.short).toLowerCase(), r.uuid].includes(o))) continue;
      if (r.state !== 'running') continue;
      btns.push(h('button', { class: 'btn sm cg-btn', title: 'Console command', onclick: (e) => { e.preventDefault(); e.stopPropagation(); run(r, `command:${cmd.i}`, cmd.label, cmd.confirm ? `Send “${cmd.label}” to ${r.name}?` : null); } }, `⌨ ${cmd.label}`));
    }
    return btns.length ? h('div', { class: 'cg-btns' }, btns) : null;
  };
  const bar = (label, value, max, text) => {
    const p = max ? Math.min(100, (value / max) * 100) : null;
    const hot = p != null && p >= warnAt;
    return h('div', { class: 'cg-metric' + (hot ? ' hot' : '') },
      h('div', { class: 'cg-mrow' }, h('span', { class: 'cg-mlabel' }, label), h('span', { class: 'cg-mval' }, text)),
      c.bars !== false && p != null ? h('div', { class: 'meter' + (hot ? ' crit' : '') }, h('div', { style: { width: p + '%' } })) : null);
  };
  const cpuText = (r) => (r.cpuPct == null ? '–' : `${fmt.number(r.cpuPct, r.cpuPct < 10 ? 1 : 0)}%${c.cpuMode === 'core' && r.cpuLimit ? ` / ${r.cpuLimit}%` : ''}`);
  const memText = (r) => (r.memory == null ? '–' : `${fmt.bytes(r.memory)}${r.memoryLimit ? ` / ${fmt.bytes(r.memoryLimit)}` : ''}`);
  const diskText = (r) => (r.disk == null ? '–' : `${fmt.bytes(r.disk)}${r.diskLimit ? ` / ${fmt.bytes(r.diskLimit)}` : ''}`);
  const address = (r) => (show.has('address') && r.address ? h('span', {
    class: 'cg-addr', title: c.copyAddress !== false ? 'Click to copy' : r.address,
    onclick: c.copyAddress !== false ? (e) => {
      e.preventDefault(); e.stopPropagation();
      (navigator.clipboard?.writeText(r.address) || Promise.reject()).then(() => toast(`Copied ${r.address}`, 'ok'), () => toast(r.address, 'ok'));
    } : null,
  }, r.address) : null);
  const meta = (r) => [
    show.has('egg') && r.egg ? r.egg : null,
    show.has('node') ? `🖥 ${r.node}` : null,
    show.has('location') ? h('span', {}, flag(r.flag), ` ${r.location}`) : null,
    show.has('uptime') && r.uptime ? `⏱ ${ms(r.uptime)}` : null,
    show.has('network') && r.rx != null && r.state === 'running' ? `↓${fmt.bytes(r.rx)} ↑${fmt.bytes(r.tx)}` : null,
    r.maintenance ? '🛠 node maintenance' : null,
  ].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]));
  const dot = (r) => h('span', { class: `status-dot ${(STATE[r.state] || STATE.unknown)[0]}`, title: (STATE[r.state] || [0, r.state])[1] });
  const wrap = (r, cls, ...kids) => {
    const href = link(r);
    return h(href ? 'a' : 'div', { class: cls, href, target: href ? '_blank' : undefined, rel: 'noopener' }, ...kids);
  };

  if (c.summary !== false || layout === 'summary') {
    el.append(h('div', { class: 'cg-summary' },
      h('div', {}, h('b', {}, String(t.running)), ` / ${t.total} running`, t.starting ? ` · ${t.starting} starting/stopping` : ''),
      h('div', { class: 'muted' }, `CPU ${fmt.number(t.cpu, 0)}% · RAM ${fmt.bytes(t.memory)}${t.memoryLimit ? ` / ${fmt.bytes(t.memoryLimit)}` : ''}`)));
  }
  if (layout === 'summary') return;
  if (!data.rows.length) return el.append(h('div', { class: 'empty-hint' }, 'No servers match this widget’s filters.'));

  if (layout === 'tiles') {
    el.append(h('div', { class: 'cg-tiles' }, data.rows.map((r) => wrap(r, 'cg-tile', r.icon ? h('span', { class: 'cg-ico' }, icon(r.icon)) : null, dot(r), h('span', { class: 'cg-name' }, r.name),
      show.has('cpu') && r.cpuPct != null ? h('span', { class: 'cg-mini' }, `${Math.round(r.cpuPct)}%`) : null))));
    return;
  }
  if (layout === 'list') {
    el.append(h('div', { class: 'cg-list' }, data.rows.map((r) => wrap(r, 'cg-lrow',
      dot(r), r.icon ? h('span', { class: 'cg-ico' }, icon(r.icon)) : null,
      h('div', { class: 'cg-lmain' }, h('div', { class: 'cg-name' }, r.name, ' ', address(r)), h('div', { class: 'cg-meta' }, ...meta(r))),
      h('div', { class: 'cg-lstats' },
        show.has('cpu') ? h('span', { title: 'CPU' }, `⚙ ${cpuText(r)}`) : null,
        show.has('memory') ? h('span', { title: 'Memory' }, `🧠 ${r.memory == null ? '–' : fmt.bytes(r.memory)}`) : null,
        show.has('disk') ? h('span', { title: 'Disk' }, `💾 ${r.disk == null ? '–' : fmt.bytes(r.disk)}`) : null),
      buttons(r)))));
    return;
  }
  // cards
  el.append(h('div', { class: 'cg-cards' }, data.rows.map((r) => wrap(r, 'cg-card',
    h('div', { class: 'cg-head' }, dot(r), r.icon ? h('span', { class: 'cg-ico' }, icon(r.icon)) : null, h('span', { class: 'cg-name' }, r.name),
      h('span', { class: 'cg-state' }, (STATE[r.state] || [0, r.state])[1])),
    address(r) ? h('div', {}, address(r)) : null,
    show.has('description') && r.description ? h('div', { class: 'cg-desc' }, r.description) : null,
    r.error ? h('div', { class: 'cg-err' }, `⚠️ ${r.error}`) : null,
    show.has('cpu') ? bar('CPU', r.cpuPct ?? 0, c.cpuMode === 'core' ? (r.cpuLimit || null) : 100, cpuText(r)) : null,
    show.has('memory') ? bar('Memory', r.memory ?? 0, r.memoryLimit || null, memText(r)) : null,
    show.has('disk') ? bar('Disk', r.disk ?? 0, r.diskLimit || null, diskText(r)) : null,
    h('div', { class: 'cg-meta' }, ...meta(r)),
    buttons(r)))));
}
