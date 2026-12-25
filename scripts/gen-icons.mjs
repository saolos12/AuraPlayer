// Generates crisp geometric AuraPlayer PNG and ICO icons without extra deps.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve('src-tauri/icons');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function renderIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const r = size * 0.46;
  const corner = size * 0.24;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square SDF
      const dx = Math.abs(x - cx) - (r - corner);
      const dy = Math.abs(y - cy) - (r - corner);
      const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - corner;
      const alpha = Math.max(0, Math.min(1, 0.5 - outside));

      // Background obsidian with subtle radial warm-amber studio light
      const dist = Math.hypot(x - cx, y - cy) / r;
      const ring1 = Math.exp(-Math.pow((dist - 0.56) * 9.0, 2));
      const ring2 = Math.exp(-Math.pow((dist - 0.34) * 11.0, 2));
      const core = Math.exp(-Math.pow(dist * 3.8, 2));

      let cr = 11 + 26 * ring1 + 18 * core;
      let cg = 11 + 20 * ring1 + 14 * core;
      let cb = 15 + 30 * ring1 + 18 * core;

      // Crisp warm ivory / gold concentric vinyl wave mark
      cr = cr + ring1 * 215 + ring2 * 165;
      cg = cg + ring1 * 185 + ring2 * 145;
      cb = cb + ring1 * 135 + ring2 * 115;

      // Center play-dot aperture
      const ap = Math.max(0, Math.min(1, 1.0 - (Math.hypot(x - cx, y - cy) - size * 0.085)));
      cr = cr * (1 - ap) + 245 * ap;
      cg = cg * (1 - ap) + 238 * ap;
      cb = cb * (1 - ap) + 225 * ap;

      // Subtle rim highlight
      const rim = Math.max(0, 1 - Math.abs(outside + 1.0) * 0.85) * 0.25;
      cr += rim * 255;
      cg += rim * 248;
      cb += rim * 238;

      const idx = (y * size + x) * 4;
      buf[idx] = Math.min(255, Math.max(0, Math.round(cr)));
      buf[idx + 1] = Math.min(255, Math.max(0, Math.round(cg)));
      buf[idx + 2] = Math.min(255, Math.max(0, Math.round(cb)));
      buf[idx + 3] = Math.round(alpha * 255);
    }
  }
  return buf;
}

function encodePNG(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeICO(pngBuffersWithSizes) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngBuffersWithSizes.length, 4);
  let offset = 6 + pngBuffersWithSizes.length * 16;
  const entries = [];
  for (const { size, png } of pngBuffersWithSizes) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0;
    e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...pngBuffersWithSizes.map((x) => x.png)]);
}

const p32 = encodePNG(32, renderIconRGBA(32));
const p128 = encodePNG(128, renderIconRGBA(128));
const p256 = encodePNG(256, renderIconRGBA(256));

fs.writeFileSync(path.join(outDir, '32x32.png'), p32);
fs.writeFileSync(path.join(outDir, '128x128.png'), p128);
fs.writeFileSync(path.join(outDir, '128x128@2x.png'), p256);
fs.writeFileSync(path.join(outDir, 'icon.ico'), encodeICO([{ size: 32, png: p32 }, { size: 128, png: p128 }, { size: 256, png: p256 }]));
console.log('Generated icons in', outDir);
