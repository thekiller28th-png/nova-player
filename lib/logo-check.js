'use strict';
/* Is a logo mark effectively one colour, and is it dark or light?

   TMDB tells us nothing about colour, and the renderer cannot read pixels
   because image.tmdb.org sends no CORS headers, so the check happens here on
   the downloaded file. A small PNG reader, no dependencies.

   Anti-aliasing means a "single colour" mark is really one colour plus its
   blend towards transparent, so we call it single-colour when nearly all opaque
   pixels sit inside a narrow hue and saturation band. Verdicts: 'dark' (tint to
   the UI foreground), 'light' (leave alone), 'colour' (leave alone), 'unknown'
   (leave alone). */
const zlib = require('zlib');

function readPNG(buf) {
  if (!buf || buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a png');
  let pos = 8, width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  const idat = [];
  let palette = null, trns = null;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.slice(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      depth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!width || !height) throw new Error('no header');
  if (depth !== 8 || interlace) return { width, height, unsupported: true };
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) return { width, height, unsupported: true };
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = channels;
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    const row = raw.slice(rp, rp + stride); rp += stride;
    const prev = y ? out.slice((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    const cur = out.slice(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
  }
  return { width, height, colorType, channels, palette, trns, pixels: out };
}

function rgbAt(img, i) {
  const { channels, colorType, palette, trns, pixels } = img;
  if (colorType === 3) {
    const idx = pixels[i];
    if (!palette || idx * 3 + 2 >= palette.length) return null;
    const alpha = trns && idx < trns.length ? trns[idx] : 255;
    return [palette[idx * 3], palette[idx * 3 + 1], palette[idx * 3 + 2], alpha];
  }
  if (colorType === 0) return [pixels[i], pixels[i], pixels[i], 255];
  if (colorType === 4) return [pixels[i], pixels[i], pixels[i], pixels[i + 1]];
  if (colorType === 2) return [pixels[i], pixels[i + 1], pixels[i + 2], 255];
  return [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
}

function hueSat(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  const sat = max === 0 ? 0 : d / max;
  let hue = 0;
  if (d) {
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60; if (hue < 0) hue += 360;
  }
  return { hue, sat, val: max / 255 };
}

function classify(buf) {
  let img;
  try { img = readPNG(buf); } catch (e) { return { verdict: 'unknown', reason: 'decode: ' + e.message }; }
  if (img.unsupported) return { verdict: 'unknown', reason: 'unsupported png variant' };
  const total = img.width * img.height;
  const step = Math.max(1, Math.floor(total / 4000));
  let n = 0, opaque = 0, dark = 0, light = 0;
  let hueSum = 0, hueCount = 0, satSum = 0, satMax = 0, satMin = 1;
  const hues = [];
  for (let i = 0; i < total; i += step) {
    const px = rgbAt(img, i * img.channels);
    if (!px) continue;
    n++;
    const [r, g, b, a] = px;
    if (a < 40) continue;                 // fully or nearly transparent
    opaque++;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (lum < 0.22) dark++;
    if (lum > 0.85) light++;
    const hs = hueSat(r, g, b);
    if (hs.sat > 0.18) { hues.push(hs.hue); hueSum += hs.hue; hueCount++; satSum += hs.sat; if (hs.sat > satMax) satMax = hs.sat; if (hs.sat < satMin) satMin = hs.sat; }
  }
  if (!opaque) return { verdict: 'unknown', reason: 'no opaque pixels' };
  const darkShare = dark / opaque, lightShare = light / opaque, colourShare = hueCount / opaque;
  // effectively one colour: most opaque pixels share a narrow hue/sat band
  if (colourShare < 0.25) {
    if (darkShare > 0.6) return { verdict: 'dark', darkShare, lightShare, colourShare };
    if (lightShare > 0.6) return { verdict: 'light', darkShare, lightShare, colourShare };
    return { verdict: 'unknown', reason: 'mixed luminance, no dominant hue' };
  }
  const meanHue = hueSum / hueCount;
  let spread = 0;
  for (const h of hues) { let d = Math.abs(h - meanHue); if (d > 180) d = 360 - d; if (d > spread) spread = d; }
  if (spread <= 25 && (satMax - satMin) < 0.55) return { verdict: 'colour', hue: Math.round(meanHue), spread, colourShare };
  return { verdict: 'unknown', reason: 'wide hue spread', spread };
}

module.exports = { classify, readPNG };
