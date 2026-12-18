const FILTERS = {
  none: '', grayscale: 'grayscale(1)', sepia: 'sepia(.85)', vivid: 'saturate(1.6) contrast(1.1)', muted: 'saturate(.5) contrast(.9)',
  dim: 'brightness(.55)', invert: 'invert(1) hue-rotate(180deg)',
};
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export function render(el, { config: c, data, h }) {
  const images = data?.images || [];
  if (!images.length) return el.append(h('div', { class: 'empty-hint' }, 'No images yet – edit this widget to add links or upload pictures.'));

  const n = (v, d) => (v === '' || v == null || Number.isNaN(Number(v)) ? d : Number(v));
  const filter = c.filter === 'custom'
    ? `brightness(${n(c.brightness, 100)}%) contrast(${n(c.contrast, 100)}%) saturate(${n(c.saturate, 100)}%) blur(${n(c.blur, 0)}px)`
    : FILTERS[c.filter] || '';
  const fit = c.fit || 'cover';
  const transform = [n(c.zoom, 100) !== 100 ? `scale(${n(c.zoom, 100) / 100})` : '', Number(c.rotate) ? `rotate(${c.rotate}deg)` : '', c.flip ? 'scaleX(-1)' : ''].filter(Boolean).join(' ');
  const reload = n(c.reload, 0);
  const bust = (u, external) => (reload > 0 ? `${u}${u.includes('?') ? '&' : '?'}_t=${Math.floor(Date.now() / (reload * 1000))}` : u) + (external ? '' : '');

  el.classList.add('imgw');
  if (c.padding !== false) el.classList.add('imgw-flush');
  el.style.setProperty('--img-radius', `${n(c.radius, 0)}px`);
  el.style.setProperty('--img-border', n(c.borderWidth, 0) ? `${n(c.borderWidth, 0)}px solid ${c.borderColor || '#fff'}` : 'none');
  el.style.setProperty('--img-opacity', n(c.opacity, 100) / 100);
  el.style.setProperty('--img-gap', `${n(c.gap, 6)}px`);
  el.style.setProperty('--img-ms', `${n(c.transitionMs, 800)}ms`);
  if (c.shadow) el.classList.add('imgw-shadow');
  if (c.hoverZoom) el.classList.add('imgw-hoverzoom');

  const picture = (img, extra = {}) => {
    const i = h('img', { src: bust(img.url), alt: img.caption || '', loading: 'lazy', decoding: 'async', draggable: false, referrerpolicy: 'no-referrer', ...extra });
    i.style.objectFit = fit;
    i.style.objectPosition = img.focus || 'center';
    if (filter) i.style.filter = filter;
    if (transform) i.style.transform = transform;
    i.onerror = () => i.closest('.imgw-frame')?.classList.add('broken');
    return i;
  };
  const captionEl = (img) => {
    const text = [img.caption, img.date ? new Date(img.date).toLocaleDateString() : ''].filter(Boolean).join(' · ');
    return text ? h('div', { class: `imgw-cap imgw-cap-${c.captionPos || 'bottom'} imgw-cap-${c.captionSize || 'md'}`, style: { textAlign: c.captionAlign || 'left' } }, text) : null;
  };
  const frame = (img, idx) => {
    const backdrop = ['contain', 'none', 'scale-down'].includes(fit) ? c.backdrop || 'blur' : 'none';
    const f = h('div', { class: 'imgw-frame' },
      backdrop === 'blur' ? h('div', { class: 'imgw-backdrop', style: { backgroundImage: `url("${bust(img.url).replace(/"/g, '%22')}")` } }) : null,
      picture(img),
      c.captionPos !== 'below' ? captionEl(img) : null);
    if (backdrop === 'color') f.style.background = c.backdropColor || '#000';
    f.addEventListener('click', (e) => onClick(e, idx));
    if ((c.click || 'lightbox') !== 'none') f.classList.add('clickable');
    return f;
  };

  // ---- full-screen viewer
  const lightbox = (start) => {
    let i = start;
    const im = h('img', { alt: '' });
    const cap = h('div', { class: 'imgw-lb-cap' });
    const show = () => {
      im.src = bust(images[i].url);
      cap.textContent = [images[i].caption, images.length > 1 ? `${i + 1} / ${images.length}` : ''].filter(Boolean).join('   ·   ');
    };
    const go = (d) => { i = (i + d + images.length) % images.length; show(); };
    const close = () => { box.remove(); document.removeEventListener('keydown', key); };
    const key = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
    const box = h('div', { class: 'imgw-lb', onclick: (e) => e.target === box && close() },
      im, cap,
      images.length > 1 ? h('button', { class: 'imgw-lb-nav prev', onclick: () => go(-1), title: 'Previous' }, '‹') : null,
      images.length > 1 ? h('button', { class: 'imgw-lb-nav next', onclick: () => go(1), title: 'Next' }, '›') : null,
      h('button', { class: 'imgw-lb-close', onclick: close, title: 'Close (Esc)' }, '✕'));
    let sx = null;
    box.addEventListener('touchstart', (e) => (sx = e.touches[0].clientX), { passive: true });
    box.addEventListener('touchend', (e) => { if (sx != null && Math.abs(e.changedTouches[0].clientX - sx) > 40) go(e.changedTouches[0].clientX < sx ? 1 : -1); sx = null; });
    document.addEventListener('keydown', key);
    document.body.append(box);
    show();
  };

  let next = () => {};
  const onClick = (e, idx) => {
    const mode = c.click || 'lightbox';
    if (mode === 'none' || el.closest('.page.editing')) return;
    if (mode === 'next') return next();
    if (mode === 'link' && images[idx].link) return window.open(images[idx].link, '_blank', 'noopener');
    lightbox(idx);
  };

  // ---- gallery / collage
  if (c.mode === 'gallery' || c.mode === 'collage') {
    const cols = n(c.columns, 0);
    const grid = h('div', { class: c.mode === 'collage' ? 'imgw-collage' : 'imgw-grid' });
    if (c.mode === 'collage') {
      // mosaic: a big feature tile, then a repeating mix of wide / tall / normal tiles, packed to fill the box
      const nCols = cols || Math.min(4, Math.max(2, Math.ceil(Math.sqrt(images.length + 3))));
      grid.style.setProperty('--img-cols', nCols);
      const span = (i) => (images.length < 3 ? '' : i === 0 ? 'big' : i % 7 === 3 ? 'wide' : i % 7 === 5 ? 'tall' : '');
      images.forEach((img, i) => grid.append(h('div', { class: `imgw-cell ${span(i)}` }, frame(img, i), c.captionPos === 'below' ? captionEl(img) : null)));
    } else {
      if (cols) grid.style.setProperty('--img-cols', cols);
      else grid.classList.add('auto');
      images.forEach((img, i) => grid.append(h('div', { class: 'imgw-cell' }, frame(img, i), c.captionPos === 'below' ? captionEl(img) : null)));
    }
    el.append(grid);
    const t = reload > 0 ? setInterval(() => !document.hidden && grid.querySelectorAll('.imgw-frame > img').forEach((im, i) => (im.src = bust(images[i].url))), reload * 1000) : null;
    return () => clearInterval(t);
  }

  // ---- single / slideshow
  let order = images.map((_, i) => i);
  if (c.order === 'random') shuffle(order);
  let pos = 0;
  const stage = h('div', { class: `imgw-stage imgw-t-${c.transition || 'fade'}` });
  const below = h('div', { class: 'imgw-below' });
  const dots = h('div', { class: 'imgw-dots' });
  const bar = h('div', { class: 'imgw-progress' }, h('div'));
  let current = null;
  const show = (newPos, dir = 1) => {
    pos = (newPos + order.length) % order.length;
    const img = images[order[pos]];
    const f = frame(img, order[pos]);
    f.classList.add('entering');
    f.style.setProperty('--dir', dir);
    if (c.transition === 'kenburns') {
      const im = f.querySelector('img');
      const dx = (Math.random() * 6 - 3).toFixed(1);
      const dy = (Math.random() * 6 - 3).toFixed(1);
      im.style.setProperty('--kb-from', `${transform} scale(1) translate(0,0)`);
      im.style.setProperty('--kb-to', `${transform} scale(1.12) translate(${dx}%,${dy}%)`);
      im.style.animationDuration = `${Math.max(4, n(c.interval, 10)) + n(c.transitionMs, 800) / 1000}s`;
    }
    stage.append(f);
    const old = current;
    current = f;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      f.classList.remove('entering');
      if (old) { old.classList.add('leaving'); old.style.setProperty('--dir', dir); setTimeout(() => old.remove(), n(c.transitionMs, 800) + 50); }
    }));
    if (c.captionPos === 'below') below.replaceChildren(captionEl(img) || '');
    dots.querySelectorAll('button').forEach((d, i) => d.classList.toggle('on', i === order[pos]));
    // preload the next one
    if (order.length > 1) { const pre = new Image(); pre.src = bust(images[order[(pos + 1) % order.length]].url); }
    restartBar();
  };
  next = () => show(pos + 1, 1);
  const prev = () => show(pos - 1, -1);

  const interval = n(c.interval, 10);
  let paused = false;
  let timer = null;
  const restartBar = () => {
    const b = bar.firstChild;
    b.style.transition = 'none';
    b.style.width = '0%';
    if (interval > 0 && images.length > 1 && !paused) requestAnimationFrame(() => { b.style.transition = `width ${interval}s linear`; b.style.width = '100%'; });
  };
  const tick = () => {
    clearTimeout(timer);
    if (interval > 0 && images.length > 1) timer = setTimeout(() => { if (!paused && !document.hidden) next(); else restartBar(); tick(); }, interval * 1000);
  };
  const kids = [stage];
  if (images.length > 1) {
    if (c.arrows !== false) kids.push(
      h('button', { class: 'imgw-nav prev', title: 'Previous', onclick: (e) => { e.stopPropagation(); prev(); tick(); } }, '‹'),
      h('button', { class: 'imgw-nav next', title: 'Next', onclick: (e) => { e.stopPropagation(); next(); tick(); } }, '›'));
    if (c.dots !== false && images.length <= 30) {
      images.forEach((_, i) => dots.append(h('button', { title: `Picture ${i + 1}`, onclick: (e) => { e.stopPropagation(); show(order.indexOf(i), order.indexOf(i) >= pos ? 1 : -1); tick(); } })));
      kids.push(dots);
    }
    if (c.progress && interval > 0) kids.push(bar);
  }
  const box = h('div', { class: 'imgw-slides' }, ...kids);
  if (c.pauseOnHover !== false) {
    box.addEventListener('mouseenter', () => { paused = true; restartBar(); });
    box.addEventListener('mouseleave', () => { paused = false; restartBar(); });
  }
  let sx = null;
  box.addEventListener('touchstart', (e) => (sx = e.touches[0].clientX), { passive: true });
  box.addEventListener('touchend', (e) => { if (sx != null && Math.abs(e.changedTouches[0].clientX - sx) > 40) { (e.changedTouches[0].clientX < sx ? next : prev)(); tick(); } sx = null; });
  el.append(box);
  if (c.captionPos === 'below') el.append(below);
  show(0);
  tick();
  const rt = reload > 0 ? setInterval(() => !document.hidden && current && (current.querySelector('img').src = bust(images[order[pos]].url)), reload * 1000) : null;
  return () => { clearTimeout(timer); clearInterval(rt); };
}
