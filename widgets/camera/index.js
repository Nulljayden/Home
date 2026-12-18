// Camera snapshot / MJPEG view, proxied through Portico so camera passwords never reach the browser.
import { Readable } from 'node:stream';

export default {
  type: 'camera',
  name: 'Camera',
  icon: '📷',
  category: 'Smart home',
  keywords: 'cctv nvr frigate blue iris snapshot mjpeg doorbell',
  description: 'Live MJPEG or auto-refreshing snapshot from any IP camera, Frigate, Home Assistant or Blue Iris.',
  defaultSize: { w: 4, h: 4 },
  schema: [
    { key: 'url', label: 'Image or MJPEG URL', type: 'url', required: true, placeholder: 'http://frigate:5000/api/front_door/latest.jpg',
      help: 'Frigate: /api/<camera>/latest.jpg · Home Assistant: /api/camera_proxy/camera.<name> (Bearer token) · Blue Iris: /image/<cam> · Most IP cameras have a snapshot.jpg or MJPEG URL.' },
    { key: 'mode', label: 'Type', type: 'select', default: 'snapshot', options: [['snapshot', 'Snapshot (refreshes)'], ['mjpeg', 'MJPEG live stream']] },
    { key: 'interval', label: 'Snapshot refresh (seconds)', type: 'number', default: 5, min: 1 },
    { key: 'auth', label: 'Authentication', type: 'select', default: 'none', options: [['none', 'None'], ['basic', 'Username + password'], ['bearer', 'Bearer token (Home Assistant)']] },
    { key: 'username', label: 'Username', type: 'text' },
    { key: 'password', label: 'Password / token', type: 'secret' },
    { key: 'fit', label: 'Fit', type: 'select', default: 'cover', options: [['cover', 'Fill (crop)'], ['contain', 'Fit whole image']] },
    { key: 'insecure', label: 'Ignore TLS certificate errors', type: 'checkbox', default: true },
  ],
  async stream(c, { http, req, res }) {
    if (!c.url) return res.status(400).end();
    const headers = {};
    if (c.auth === 'basic') headers.Authorization = 'Basic ' + Buffer.from(`${c.username || ''}:${c.password || ''}`).toString('base64');
    if (c.auth === 'bearer') headers.Authorization = `Bearer ${c.password || ''}`;
    let r;
    try {
      r = await http.request(c.url, { headers, insecure: c.insecure !== false, stream: true });
    } catch (e) {
      return res.status(502).type('text').send(`Camera unreachable: ${e.message}`);
    }
    if (!r.ok || !r.body) return res.status(502).type('text').send(`Camera returned HTTP ${r.status}`);
    // Only pass through pictures and MJPEG. Anything else (HTML, JavaScript, SVG...) would be served from
    // Portico's own address and could run as Portico – i.e. as whoever is looking at the dashboard.
    const type = r.headers.get('content-type') || 'image/jpeg';
    if (!/^(image\/(?!svg)[\w.+-]+|multipart\/x-mixed-replace)\b/i.test(type)) {
      r.body.cancel?.().catch?.(() => {});
      return res.status(502).type('text').send(`Not a camera image (${type})`);
    }
    res.setHeader('Content-Type', type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'no-store');
    const node = Readable.fromWeb(r.body);
    req.on('close', () => node.destroy());
    node.on('error', () => res.destroy());
    node.pipe(res);
  },
};
