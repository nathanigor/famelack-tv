// Gera icon.png (512x512) sem dependencias externas.
// Uso: node tools/make-icon.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'icon.png');

const SIZE = 512;
const SS = 3;
const W = SIZE * SS;

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function lerp(a, b, t) { return a + (b - a) * t; }

function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const pos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(neg && pos);
}

function gradient(t) {
  const c0 = [70, 92, 255];
  const c1 = [37, 99, 235];
  const c2 = [6, 182, 212];
  let a, b, k;
  if (t < 0.5) { a = c0; b = c1; k = t / 0.5; }
  else { a = c1; b = c2; k = (t - 0.5) / 0.5; }
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

function sample(x, y) {
  // Fundo: quadrado arredondado com gradiente diagonal
  const dBg = sdRoundRect(x, y, 256, 256, 256, 256, 116);
  if (dBg > 0) return [0, 0, 0, 0];

  const t = clamp((x * 0.45 + y * 0.85) / 620, 0, 1);
  let col = gradient(t);

  // Tela da TV (contorno)
  const dScreen = sdRoundRect(x, y, 256, 252, 150, 106, 46);
  const stroke = 13;
  if (Math.abs(dScreen) <= stroke) col = [255, 255, 255];

  // Play
  if (inTriangle(x, y, 226, 194, 226, 310, 328, 252)) col = [255, 255, 255];

  // Selo "ao vivo" no canto superior direito da tela
  const bx = 404, by = 128;
  const dBadge = Math.hypot(x - bx, y - by);
  if (dBadge <= 34) col = [255, 255, 255];
  if (dBadge <= 22) col = [255, 71, 87];

  return [col[0], col[1], col[2], 255];
}

// Renderiza com supersampling (premultiplied alpha)
const out = Buffer.alloc(SIZE * SIZE * 4);
for (let py = 0; py < SIZE; py++) {
  for (let px = 0; px < SIZE; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const x = px + (sx + 0.5) / SS;
        const y = py + (sy + 0.5) / SS;
        const c = sample(x, y);
        const al = c[3] / 255;
        r += c[0] * al; g += c[1] * al; b += c[2] * al; a += al;
      }
    }
    const n = SS * SS;
    const af = a / n;
    const i = (py * SIZE + px) * 4;
    if (af > 0) {
      out[i] = Math.round(r / a);
      out[i + 1] = Math.round(g / a);
      out[i + 2] = Math.round(b / a);
      out[i + 3] = Math.round(af * 255);
    } else {
      out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
    }
  }
}

// ---- PNG ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 6;   // RGBA
ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  out.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

writeFileSync(OUT, png);
console.log('icon.png gerado:', OUT, png.length, 'bytes');
