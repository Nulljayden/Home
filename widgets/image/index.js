// Image widget: single picture, slideshow or gallery from URLs, uploads, or a folder mounted into the container.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { uploadPath, MIME } from '../../server/uploads.js';

export const MEDIA_ROOT = path.resolve(process.env.PORTICO_MEDIA_DIR || '/media');
const EXT = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const folderCache = new Map();

// Images in a folder under MEDIA_ROOT (never outside it).
function folderImages(c) {
  const dir = path.resolve(MEDIA_ROOT, String(c.folder || '').replace(/^\/+/, ''));
  if (dir !== MEDIA_ROOT && !dir.startsWith(MEDIA_ROOT + path.sep)) throw new Error('The folder must be inside the media folder');
  const key = `${dir}|${!!c.recursive}`;
  const hit = folderCache.get(key);
  if (hit && Date.now() - hit.t < 60000) return hit.files;
  if (!fs.existsSync(dir)) throw new Error(`Folder not found: ${dir}. Mount your pictures into the container, e.g.  - /mnt/tank/photos:/media/photos:ro  then use “photos”.`);
  const files = [];
  const walk = (d, depth) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory() && c.recursive && depth < 6) walk(p, depth + 1);
      else if (e.isFile() && EXT.test(e.name)) {
        files.push({ p, name: e.name, mtime: fs.statSync(p).mtimeMs });
        if (files.length >= 5000) return;
      }
    }
  };
  walk(dir, 0);
  folderCache.set(key, { t: Date.now(), files });
  return files;
}

function sourceList(c) {
  if (c.source === 'folder') {
    let files = [...folderImages(c)];
    if (c.folderSort === 'newest') files.sort((a, b) => b.mtime - a.mtime);
    else if (c.folderSort === 'oldest') files.sort((a, b) => a.mtime - b.mtime);
    else files.sort((a, b) => a.p.localeCompare(b.p, undefined, { numeric: true }));
    return files.slice(0, Number(c.folderLimit) || 500).map((f) => ({ kind: 'file', p: f.p, caption: f.name.replace(EXT, '').replace(/[_-]+/g, ' '), mtime: f.mtime }));
  }
  return (c.images || []).filter((x) => x.src).map((x) => {
    const src = String(x.src);
    if (src.startsWith('upload:')) return { kind: 'upload', name: src.slice(7), caption: x.caption, link: x.link, focus: x.focus };
    return { kind: 'url', url: src, caption: x.caption, link: x.link, focus: x.focus };
  });
}

const proxied = (c) => c.proxy || (c.auth && c.auth !== 'none');

export default {
  type: 'image',
  name: 'Image / photo frame',
  icon: '🖼️',
  category: 'Basics',
  keywords: 'picture photo slideshow gallery frame wallpaper webcam logo upload album',
  description: 'A picture, slideshow or gallery – from links, uploads or a photo folder – with fit, filters, transitions, captions and a full-screen viewer.',
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 1, h: 1 },
  schema: [
    { type: 'section', label: 'Images' },
    { key: 'source', label: 'Where the images come from', type: 'select', default: 'list', options: [['list', 'Links and uploads'], ['folder', 'A folder on the server (photo frame)']] },
    { key: 'images', label: 'Images', type: 'list', addLabel: 'Add image', showIf: { source: 'list' }, help: 'Paste a link, click Upload, or drag a file onto the row.', fields: [
      { key: 'src', label: 'Image', type: 'image', required: true },
      { key: 'caption', label: 'Caption (optional)', type: 'text' },
      { key: 'link', label: 'Opens this link when clicked (optional)', type: 'url' },
      { key: 'focus', label: 'Keep this part in view when cropped', type: 'select', default: 'center', options: [['center', 'Center'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['top left', 'Top left'], ['top right', 'Top right'], ['bottom left', 'Bottom left'], ['bottom right', 'Bottom right']] },
    ] },
    { key: 'folder', label: 'Folder', type: 'text', placeholder: 'photos/family', showIf: { source: 'folder' }, help: `Relative to ${MEDIA_ROOT} in the container. Mount it in docker-compose.yml, e.g.  - /mnt/tank/photos:${MEDIA_ROOT}/photos:ro` },
    { key: 'recursive', label: 'Include sub-folders', type: 'checkbox', default: true, showIf: { source: 'folder' } },
    { key: 'folderSort', label: 'Folder order', type: 'select', default: 'name', options: [['name', 'By name'], ['newest', 'Newest first'], ['oldest', 'Oldest first']], showIf: { source: 'folder' } },
    { key: 'folderLimit', label: 'Use at most this many pictures', type: 'number', default: 500, min: 1, max: 5000, showIf: { source: 'folder' } },

    { type: 'section', label: 'Layout' },
    { key: 'mode', label: 'Show', type: 'select', default: 'slideshow', options: [['slideshow', 'One at a time (slideshow if several)'], ['gallery', 'Gallery grid'], ['collage', 'Collage (mosaic of big & small tiles)']] },
    { key: 'columns', label: 'Columns (0 = automatic)', type: 'number', default: 0, min: 0, max: 12, showIf: { mode: ['gallery', 'collage'] } },
    { key: 'gap', label: 'Gap between pictures (px)', type: 'number', default: 6, min: 0, max: 40, showIf: { mode: ['gallery', 'collage'] } },
    { key: 'fit', label: 'Fit', type: 'select', default: 'cover', options: [['cover', 'Fill the widget (crop edges)'], ['contain', 'Show the whole picture'], ['fill', 'Stretch to fill'], ['none', 'Actual size'], ['scale-down', 'Actual size, shrink if too big']] },
    { key: 'backdrop', label: 'Empty space behind the picture', type: 'select', default: 'blur', options: [['blur', 'Blurred copy of the picture'], ['color', 'A solid colour'], ['none', 'Transparent']], showIf: { fit: ['contain', 'none', 'scale-down'] } },
    { key: 'backdropColor', label: 'Background colour', type: 'color', default: '#000000', showIf: { backdrop: 'color' } },
    { key: 'zoom', label: 'Zoom (%)', type: 'number', default: 100, min: 50, max: 400 },
    { key: 'rotate', label: 'Rotate', type: 'select', default: '0', options: [['0', 'None'], ['90', '90°'], ['180', '180°'], ['270', '270°']] },
    { key: 'flip', label: 'Mirror horizontally', type: 'checkbox' },
    { key: 'padding', label: 'Fill the whole card (no padding)', type: 'checkbox', default: true },

    { type: 'section', label: 'Slideshow' },
    { key: 'interval', label: 'Change picture every (seconds, 0 = never)', type: 'number', default: 10, min: 0, max: 86400 },
    { key: 'order', label: 'Order', type: 'select', default: 'sequential', options: [['sequential', 'In order'], ['random', 'Shuffle']] },
    { key: 'transition', label: 'Transition', type: 'select', default: 'fade', options: [['fade', 'Cross-fade'], ['slide', 'Slide'], ['zoom', 'Zoom in'], ['kenburns', 'Ken Burns (slow pan & zoom)'], ['none', 'None']] },
    { key: 'transitionMs', label: 'Transition length (ms)', type: 'number', default: 800, min: 0, max: 5000 },
    { key: 'pauseOnHover', label: 'Pause while the mouse is over it', type: 'checkbox', default: true },
    { key: 'arrows', label: 'Show ‹ › arrows', type: 'checkbox', default: true },
    { key: 'dots', label: 'Show position dots', type: 'checkbox', default: true },
    { key: 'progress', label: 'Show a progress bar', type: 'checkbox', default: false },

    { type: 'section', label: 'Captions' },
    { key: 'captions', label: 'Captions', type: 'select', default: 'custom', options: [['custom', 'Show captions I typed'], ['filename', 'Typed caption, otherwise the file name'], ['none', 'No captions']] },
    { key: 'captionPos', label: 'Caption position', type: 'select', default: 'bottom', options: [['bottom', 'Bottom (over the picture)'], ['top', 'Top (over the picture)'], ['below', 'Below the picture']] },
    { key: 'captionSize', label: 'Caption size', type: 'select', default: 'md', options: [['sm', 'Small'], ['md', 'Medium'], ['lg', 'Large'], ['xl', 'Extra large']] },
    { key: 'captionAlign', label: 'Caption alignment', type: 'select', default: 'left', options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },
    { key: 'showDate', label: 'Show the file date (folder pictures)', type: 'checkbox', default: false, showIf: { source: 'folder' } },

    { type: 'section', label: 'Look' },
    { key: 'radius', label: 'Rounded corners (px)', type: 'number', default: 0, min: 0, max: 200 },
    { key: 'borderWidth', label: 'Border width (px)', type: 'number', default: 0, min: 0, max: 30 },
    { key: 'borderColor', label: 'Border colour', type: 'color', default: '#ffffff' },
    { key: 'shadow', label: 'Drop shadow', type: 'checkbox', default: false },
    { key: 'opacity', label: 'Opacity (%)', type: 'number', default: 100, min: 5, max: 100 },
    { key: 'filter', label: 'Filter', type: 'select', default: 'none', options: [['none', 'None'], ['grayscale', 'Black & white'], ['sepia', 'Sepia'], ['vivid', 'Vivid'], ['muted', 'Muted'], ['dim', 'Dimmed (good behind text)'], ['invert', 'Inverted'], ['custom', 'Custom…']] },
    { key: 'brightness', label: 'Brightness (%)', type: 'number', default: 100, min: 0, max: 300, showIf: { filter: 'custom' } },
    { key: 'contrast', label: 'Contrast (%)', type: 'number', default: 100, min: 0, max: 300, showIf: { filter: 'custom' } },
    { key: 'saturate', label: 'Saturation (%)', type: 'number', default: 100, min: 0, max: 300, showIf: { filter: 'custom' } },
    { key: 'blur', label: 'Blur (px)', type: 'number', default: 0, min: 0, max: 40, showIf: { filter: 'custom' } },
    { key: 'hoverZoom', label: 'Slight zoom on hover', type: 'checkbox', default: false },

    { type: 'section', label: 'Clicking & updates' },
    { key: 'click', label: 'Clicking a picture', type: 'select', default: 'lightbox', options: [['lightbox', 'Opens it full screen'], ['link', 'Opens its link (full screen if none)'], ['next', 'Shows the next picture'], ['none', 'Does nothing']] },
    { key: 'reload', label: 'Reload pictures every (seconds, 0 = never)', type: 'number', default: 0, min: 0, max: 86400, help: 'For webcam snapshots, charts or “picture of the day” links that change behind the same address.' },
    { key: 'proxy', label: 'Load link images through Portico', type: 'checkbox', default: false, help: 'Needed for images on your LAN when viewing from outside, or that need a password. The password never reaches the browser.' },
    { key: 'auth', label: 'Image server login', type: 'select', default: 'none', options: [['none', 'None'], ['basic', 'Username + password'], ['bearer', 'Bearer token']], showIf: { proxy: true } },
    { key: 'username', label: 'Username', type: 'text', showIf: { auth: 'basic' } },
    { key: 'password', label: 'Password / token', type: 'secret', showIf: { auth: ['basic', 'bearer'] } },
    { key: 'insecure', label: 'Ignore TLS certificate errors', type: 'checkbox', default: true, showIf: { proxy: true } },
  ],

  async fetch(c, { widget }) {
    const items = sourceList(c);
    if (!items.length) {
      if (c.source === 'folder') throw new Error(`No pictures found in that folder (looked for JPEG, PNG, GIF, WebP, AVIF, BMP)`);
      return { images: [] };
    }
    const stream = (i, v) => `/api/widgets/${widget.id}/stream?i=${i}&v=${v}`;
    return {
      images: items.map((x, i) => {
        let url;
        if (x.kind === 'url') url = proxied(c) ? stream(i, encodeURIComponent(x.url).slice(-24)) : x.url;
        else if (x.kind === 'upload') url = stream(i, x.name.slice(0, 10));
        else url = stream(i, Math.round(x.mtime).toString(36));
        const caption = x.caption || (c.captions === 'filename' && (x.kind === 'file' ? x.caption : decodeURIComponent((x.url || '').split('/').pop()?.split('?')[0] || '').replace(EXT, ''))) || '';
        return {
          url, link: x.link || null, focus: x.focus || 'center', external: x.kind === 'url' && !proxied(c),
          caption: c.captions === 'none' ? '' : x.kind === 'file' && c.captions !== 'filename' ? '' : caption,
          date: x.kind === 'file' && c.showDate ? x.mtime : null,
        };
      }),
    };
  },

  // Serves uploads, folder pictures and proxied links: /api/widgets/:id/stream?i=<index>
  async stream(c, { http, req, res }) {
    const items = sourceList(c);
    const x = items[Number(req.query.i)];
    if (!x) return res.status(404).end();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    if (x.kind === 'upload' || x.kind === 'file') {
      const p = x.kind === 'upload' ? uploadPath(x.name) : x.p;
      if (!p || !fs.existsSync(p)) return res.status(404).end();
      res.setHeader('Content-Type', MIME[path.extname(p).slice(1).toLowerCase()] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      return fs.createReadStream(p).pipe(res);
    }
    if (!proxied(c)) return res.redirect(x.url);
    const headers = {};
    if (c.auth === 'basic') headers.Authorization = 'Basic ' + Buffer.from(`${c.username || ''}:${c.password || ''}`).toString('base64');
    if (c.auth === 'bearer') headers.Authorization = `Bearer ${c.password || ''}`;
    let r;
    try {
      r = await http.request(x.url, { headers, insecure: c.insecure !== false, stream: true });
    } catch (e) {
      return res.status(502).type('text').send(e.message);
    }
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !r.body) return res.status(502).type('text').send(`Image server answered HTTP ${r.status}`);
    if (!/^image\/(?!svg)/i.test(type)) return res.status(502).type('text').send(`Not an image (${type || 'unknown type'})`);
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', Number(c.reload) > 0 ? 'no-store' : 'private, max-age=300');
    const node = Readable.fromWeb(r.body);
    req.on('close', () => node.destroy());
    node.on('error', () => res.destroy());
    node.pipe(res);
  },
};
