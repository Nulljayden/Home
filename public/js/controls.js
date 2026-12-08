// Shared renderer for widgets that control things (Home Assistant, Hue, WLED, Shelly, Docker, MQTT …).
// Server returns data.items = [{ id, name, icon, kind, on, state, sub, value, unit, min, max, step, level, options, buttons, status }]
//   kind: toggle | button | value | select | number | climate | buttons
// Interacting calls ctx.action({ item, action, value }).
import { h, icon as iconEl, toast } from './ui.js';

export function renderControls(el, ctx, { emptyText = 'Nothing configured yet – edit this widget.' } = {}) {
  const { data, config = {}, canControl, action } = ctx;
  const items = data?.items || [];
  if (data?.message) el.append(h('div', { class: 'ctl-msg' }, data.message));
  if (!items.length) return el.append(h('div', { class: 'empty-hint' }, emptyText));
  const layout = config.layout || 'tiles';
  const wrap = h('div', { class: `ctl ctl-${layout}` });

  const run = async (item, act, value, btn) => {
    if (!canControl) return toast('You can only view this widget', 'error');
    if (btn) btn.classList.add('busy');
    try {
      await action({ item: item.id, action: act, value });
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btn?.classList.remove('busy');
    }
  };

  for (const it of items) {
    const isOn = it.on === true;
    const unavailable = it.status === 'unavailable';
    const card = h('div', { class: `ctl-item kind-${it.kind}${isOn ? ' on' : ''}${unavailable ? ' unavailable' : ''}${canControl ? '' : ' readonly'}` });
    const ico = h('span', { class: 'ctl-icon' }, iconEl(it.icon || defaultIcon(it), '•'));
    const text = h('div', { class: 'ctl-text' },
      h('div', { class: 'ctl-name', title: it.name }, it.name),
      h('div', { class: 'ctl-state' }, stateText(it)));
    card.append(ico, text);

    if (it.kind === 'toggle' && !unavailable) {
      const sw = h('button', { class: 'ctl-switch' + (isOn ? ' on' : ''), title: isOn ? 'Turn off' : 'Turn on', disabled: !canControl, onclick: (e) => { e.stopPropagation(); run(it, 'toggle', undefined, card); } }, h('span'));
      card.append(sw);
      if (layout === 'tiles' && canControl) card.addEventListener('click', () => run(it, 'toggle', undefined, card));
    }
    if (it.kind === 'button' && !unavailable) {
      const b = h('button', { class: 'btn sm', disabled: !canControl, onclick: (e) => { e.stopPropagation(); run(it, 'press', undefined, card); } }, it.buttonLabel || 'Run');
      card.append(b);
    }
    if (it.kind === 'buttons' && !unavailable) {
      card.append(h('div', { class: 'ctl-btns' }, (it.buttons || []).map((b) =>
        h('button', { class: 'btn sm', title: b.title || b.label, disabled: !canControl || b.disabled, onclick: (e) => { e.stopPropagation(); if (b.confirm && !confirm(b.confirm)) return; run(it, b.op, b.value, card); } }, b.label))));
    }
    if ((it.kind === 'select' || it.options) && !unavailable) {
      const s = h('select', { disabled: !canControl, onclick: (e) => e.stopPropagation(), onchange: () => run(it, 'select', s.value, card) },
        (it.options || []).map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v }, l); }));
      s.value = it.value ?? '';
      card.append(h('div', { class: 'ctl-extra' }, s));
    }
    if ((it.kind === 'number' || typeof it.level === 'number') && !unavailable) {
      const isLevel = it.kind !== 'number';
      const r = h('input', {
        type: 'range', class: 'ctl-range', min: isLevel ? 1 : it.min ?? 0, max: isLevel ? 100 : it.max ?? 100, step: isLevel ? 1 : it.step ?? 1,
        value: isLevel ? it.level : it.value, disabled: !canControl,
        onclick: (e) => e.stopPropagation(), onpointerdown: (e) => e.stopPropagation(),
        onchange: () => run(it, isLevel ? 'level' : 'set', Number(r.value), card),
      });
      card.append(h('div', { class: 'ctl-extra' }, r));
    }
    if (it.kind === 'climate' && !unavailable) {
      const step = it.step || 0.5;
      card.append(h('div', { class: 'ctl-btns' },
        h('button', { class: 'btn sm', disabled: !canControl, onclick: (e) => { e.stopPropagation(); run(it, 'set', Number(it.target) - step, card); } }, '−'),
        h('span', { class: 'ctl-target' }, it.target != null ? `${it.target}${it.unit || '°'}` : '–'),
        h('button', { class: 'btn sm', disabled: !canControl, onclick: (e) => { e.stopPropagation(); run(it, 'set', Number(it.target) + step, card); } }, '+')));
    }
    wrap.append(card);
  }
  el.append(wrap);
}

function stateText(it) {
  if (it.status === 'unavailable') return 'Unavailable';
  if (it.sub) return it.sub;
  if (it.kind === 'toggle') return it.on ? (typeof it.level === 'number' ? `On · ${Math.round(it.level)}%` : 'On') : 'Off';
  if (it.kind === 'climate') return it.value != null ? `${it.value}${it.unit || '°'} · ${it.state || ''}` : it.state || '';
  if (it.value !== undefined && it.value !== null && it.kind !== 'select' && it.kind !== 'number') return `${it.value}${it.unit ? ' ' + it.unit : ''}`;
  if (it.kind === 'number') return `${it.value}${it.unit ? ' ' + it.unit : ''}`;
  return it.state ?? '';
}

function defaultIcon(it) {
  return { toggle: it.on ? '💡' : '⚪', button: '▶️', climate: '🌡️', select: '🔽', number: '🎚️', buttons: '⚙️' }[it.kind] || '📟';
}
