// Images uploaded through the widget editor. Stored in $DATA_DIR/uploads with random names and only
// served through a widget's own /api/widgets/:id/stream route, so they follow that dashboard's sharing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './db.js';

export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const MAX_UPLOAD = 25 * 1024 * 1024;

// Recognised by their first bytes, not by what the browser claims. SVG is refused: it can carry scripts.
const KINDS = [
  ['jpg', 'image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['png', 'image/png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['gif', 'image/gif', (b) => b.subarray(0, 4).toString('latin1') === 'GIF8'],
  ['webp', 'image/webp', (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
  ['avif', 'image/avif', (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' && /avi[fs]/.test(b.subarray(8, 12).toString('latin1'))],
  ['bmp', 'image/bmp', (b) => b[0] === 0x42 && b[1] === 0x4d],
];
export const MIME = Object.fromEntries(KINDS.map(([ext, mime]) => [ext, mime]));
MIME.jpeg = MIME.jpg;

export function saveUpload(buf) {
  if (!buf?.length) throw new Error('Empty upload');
  if (buf.length > MAX_UPLOAD) throw new Error('Image is larger than 25 MB');
  const kind = KINDS.find(([, , test]) => test(buf));
  if (!kind) throw new Error('Not a supported image (JPEG, PNG, GIF, WebP, AVIF or BMP)');
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.${kind[0]}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return name;
}

export function uploadPath(name) {
  if (!/^[a-f0-9]{24}\.(jpg|png|gif|webp|avif|bmp)$/.test(String(name))) return null;
  const p = path.join(UPLOAD_DIR, name);
  return fs.existsSync(p) ? p : null;
}

// Remove uploads no widget refers to any more (older than a day, so half-finished edits are safe).
export function cleanUploads(allConfigsText) {
  let removed = 0;
  try {
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      const p = path.join(UPLOAD_DIR, f);
      if (!allConfigsText.includes(f) && Date.now() - fs.statSync(p).mtimeMs > 86400000) {
        fs.rmSync(p, { force: true });
        removed++;
      }
    }
  } catch {}
  return removed;
}
