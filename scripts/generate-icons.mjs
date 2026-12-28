import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve('public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

// Precompute CRC32 lookup table
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter: None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpColor(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

function roundedRectSdf(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const a = clamp01(alpha);
  if (a <= 0) return;
  const sr = buf[idx];
  const sg = buf[idx + 1];
  const sb = buf[idx + 2];
  const sa = buf[idx + 3] / 255;
  const outA = a + sa * (1 - a);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * a + sr * sa * (1 - a)) / outA);
  buf[idx + 1] = Math.round((g * a + sg * sa * (1 - a)) / outA);
  buf[idx + 2] = Math.round((b * a + sb * sa * (1 - a)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function fillRoundedRect(buf, size, x, y, w, h, r, color, opacity = 1) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hw = w / 2;
  const hh = h / 2;
  const minX = Math.max(0, Math.floor(x - 2));
  const maxX = Math.min(size - 1, Math.ceil(x + w + 2));
  const minY = Math.max(0, Math.floor(y - 2));
  const maxY = Math.min(size - 1, Math.ceil(y + h + 2));
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const d = roundedRectSdf(px + 0.5, py + 0.5, cx, cy, hw, hh, r);
      const cov = clamp01(0.5 - d) * opacity;
      if (cov > 0) {
        const idx = (py * size + px) * 4;
        blendPixel(buf, idx, color[0], color[1], color[2], cov);
      }
    }
  }
}

function drawFinder(buf, size, x, y, s, innerColor) {
  const dark = [15, 23, 42];
  const white = [255, 255, 255];
  fillRoundedRect(buf, size, x, y, s, s, s * 0.19, dark);
  fillRoundedRect(buf, size, x + s * 0.19, y + s * 0.19, s * 0.62, s * 0.62, s * 0.1, white);
  fillRoundedRect(buf, size, x + s * 0.33, y + s * 0.33, s * 0.34, s * 0.34, s * 0.08, innerColor);
}

function renderIcon(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  const cStart = [15, 118, 110]; // #0f766e
  const cMid = [2, 132, 199]; // #0284c7
  const cEnd = [67, 56, 202]; // #4338ca
  const cornerR = maskable ? 0 : size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = clamp01((x + y) / (2 * size));
      const base = t < 0.55 ? lerpColor(cStart, cMid, t / 0.55) : lerpColor(cMid, cEnd, (t - 0.55) / 0.45);
      // subtle top highlight
      const shine = clamp01(1 - y / (size * 0.55)) * 0.18;
      const r = base[0] + (255 - base[0]) * shine;
      const g = base[1] + (255 - base[1]) * shine;
      const b = base[2] + (255 - base[2]) * shine;

      let alpha = 1;
      if (cornerR > 0) {
        const d = roundedRectSdf(x + 0.5, y + 0.5, size / 2, size / 2, size / 2, size / 2, cornerR);
        alpha = clamp01(0.5 - d);
      }
      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(r);
      buf[idx + 1] = Math.round(g);
      buf[idx + 2] = Math.round(b);
      buf[idx + 3] = Math.round(alpha * 255);
    }
  }

  // Scale inner QR wallet motif (smaller for maskable safe-zone)
  const scale = maskable ? 0.54 : 0.66;
  const cardW = size * scale;
  const cardH = size * scale * 0.92;
  const cardX = (size - cardW) / 2;
  const cardY = (size - cardH) / 2;

  // Soft shadow
  fillRoundedRect(buf, size, cardX, cardY + size * 0.025, cardW, cardH, cardW * 0.14, [15, 23, 42], 0.22);
  // White wallet card
  fillRoundedRect(buf, size, cardX, cardY, cardW, cardH, cardW * 0.14, [255, 255, 255]);
  // Inner subtle mat
  const pad = cardW * 0.085;
  fillRoundedRect(buf, size, cardX + pad, cardY + pad, cardW - pad * 2, cardH - pad * 2, cardW * 0.085, [248, 250, 252]);

  // QR content box
  const innerSize = Math.min(cardW, cardH) - pad * 3.1;
  const gx = (size - innerSize) / 2;
  const gy = (size - innerSize) / 2;
  const finder = innerSize * 0.4;
  const gap = innerSize - finder * 2;

  drawFinder(buf, size, gx, gy, finder, [15, 118, 110]);
  drawFinder(buf, size, gx + finder + gap, gy, finder, [2, 132, 199]);
  drawFinder(buf, size, gx, gy + finder + gap, finder, [67, 56, 202]);

  // Bottom-right QR dots
  const bx = gx + finder + gap;
  const by = gy + finder + gap;
  const dot = finder * 0.4;
  const dgap = finder - dot * 2;
  const dr = dot * 0.24;
  fillRoundedRect(buf, size, bx, by, dot, dot, dr, [15, 23, 42]);
  fillRoundedRect(buf, size, bx + dot + dgap, by, dot, dot, dr, [15, 118, 110]);
  fillRoundedRect(buf, size, bx, by + dot + dgap, dot, dot, dr, [2, 132, 199]);
  fillRoundedRect(buf, size, bx + dot + dgap, by + dot + dgap, dot, dot, dr, [15, 23, 42]);

  return encodePng(size, size, buf);
}

const targets = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
  { file: 'apple-touch-icon.png', size: 180, maskable: false },
];

for (const t of targets) {
  const png = renderIcon(t.size, t.maskable);
  const fullPath = path.join(outDir, t.file);
  fs.writeFileSync(fullPath, png);
  console.log(`Generated ${t.file} (${t.size}x${t.size}, ${png.length} bytes)`);
}
