'use strict';
/* Generates the artwork and subtitle files the mock provider points at, so the
   probe's screenshots show real posters instead of empty placeholders.
   Writes into mock/media/, which is gitignored and rebuilt on every run. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', 'mock', 'media');
const ART = path.join(ROOT, 'art');
fs.mkdirSync(ART, { recursive: true });

const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return (buf) => {
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = t[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
})();

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(body), 0);
  return Buffer.concat([len, body, crc]);
}

function png(w, h, px) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const c = px(x, y);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function hsl(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/* A poster: vertical gradient in its own hue, a soft light band across the
   lower third, and a bright disc so cropping and scaling are easy to judge. */
function poster(i, w, h) {
  const hue = (i * 37) % 360;
  const disc = { x: w * (0.32 + 0.1 * (i % 3)), y: h * (0.34 + 0.06 * (i % 4)), r: Math.min(w, h) * 0.16 };
  return png(w, h, (x, y) => {
    const t = y / h;
    let [r, g, b] = hsl(hue + 12 * t, 0.55, 0.16 + 0.34 * (1 - t));
    if (t > 0.66) { const k = (t - 0.66) / 0.34; r = Math.min(255, r + 26 * k); g = Math.min(255, g + 22 * k); b = Math.min(255, b + 18 * k); }
    const d = Math.hypot(x - disc.x, y - disc.y);
    if (d < disc.r) { const k = 1 - d / disc.r; r = Math.min(255, r + 150 * k); g = Math.min(255, g + 140 * k); b = Math.min(255, b + 120 * k); }
    if (x < 2 || y < 2 || x > w - 3 || y > h - 3) return [12, 14, 18];
    return [r, g, b];
  });
}

/* A channel logo: square, saturated, with a darker inset ring. */
function logo(i, s) {
  const hue = (i * 61 + 20) % 360;
  return png(s, s, (x, y) => {
    const cx = s / 2, cy = s / 2;
    const d = Math.hypot(x - cx, y - cy) / (s / 2);
    let [r, g, b] = hsl(hue, 0.62, 0.46 - 0.16 * d);
    if (d > 0.72 && d < 0.82) { r = Math.round(r * 0.55); g = Math.round(g * 0.55); b = Math.round(b * 0.55); }
    return [r, g, b];
  });
}

for (let i = 1; i <= 14; i++) fs.writeFileSync(path.join(ART, `poster${i}.png`), poster(i, 300, 450));
for (let i = 1; i <= 8; i++) fs.writeFileSync(path.join(ART, `chan${i}.png`), logo(i, 160));
for (let i = 1; i <= 8; i++) fs.writeFileSync(path.join(ART, `still${i}.png`), poster(i + 4, 480, 270));

fs.writeFileSync(path.join(ROOT, 'en.srt'), [
  '1', '00:00:01,000 --> 00:00:04,000', 'Mock subtitle line one.',
  '', '2', '00:00:04,500 --> 00:00:08,000', 'Mock subtitle line two.', ''
].join('\r\n'));

console.log('media written to ' + ROOT);
