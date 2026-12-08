export function render(el, { widget, config, h }) {
  const src = () => `/api/widgets/${widget.id}/stream?t=${Date.now()}`;
  const img = h('img', { class: 'cam-img', alt: widget.title || 'Camera', src: src(), style: { objectFit: config.fit || 'cover' } });
  const err = h('div', { class: 'cam-err muted small', hidden: true }, 'Camera unavailable – retrying…');
  img.onerror = () => { err.hidden = false; };
  img.onload = () => { err.hidden = true; };
  img.ondblclick = () => (document.fullscreenElement ? document.exitFullscreen() : img.requestFullscreen?.());
  el.classList.add('cam-body');
  el.append(img, err);
  let t;
  if (config.mode === 'mjpeg') t = setInterval(() => !err.hidden && (img.src = src()), 10000);
  else t = setInterval(() => !document.hidden && (img.src = src()), Math.max(1, Number(config.interval) || 5) * 1000);
  return () => { clearInterval(t); img.src = ''; };
}
