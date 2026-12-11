/**
 * Pure Node.js PNG icon generator for StreamDM desktop app and browser extensions.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width || y >= width) return;
  const idx = (y * width + x) * 4;
  const alpha = a / 255;
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = Math.min(255, Math.round(a + buf[idx + 3] * inv));
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const s = ay * cx - ax * cy + (cy - ay) * px + (ax - cx) * py;
  const t = ax * by - ay * bx + (ay - by) * px + (bx - ax) * py;
  if ((s < 0) !== (t < 0)) return false;
  const area = -by * cx + ay * (cx - bx) + ax * (by - cy) + bx * cy;
  return area < 0 ? s <= 0 && s + t >= area : s >= 0 && s + t <= area;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * 0.44;
  const corner = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square SDF
      const qx = Math.abs(x - cx) - (radius - corner);
      const qy = Math.abs(y - cy) - (radius - corner);
      const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - corner;

      if (sdf <= 1) {
        const edgeAlpha = sdf <= 0 ? 255 : Math.max(0, Math.min(255, Math.round((1 - sdf) * 255)));
        const t = (x + y) / (2 * size);
        // Rich IDM-inspired emerald-teal gradient
        const r = Math.round(12 + t * 18);
        const g = Math.round(165 - t * 35);
        const b = Math.round(115 + t * 55);
        blendPixel(rgba, size, x, y, r, g, b, edgeAlpha);

        // Subtle inner highlight ring
        if (sdf > -size * 0.05 && sdf <= 0) {
          blendPixel(rgba, size, x, y, 255, 255, 255, Math.round(40 * (edgeAlpha / 255)));
        }
      }

      // White downward download arrow + tray bar
      const nx = x / size;
      const ny = y / size;

      // Vertical stem: x in [0.43, 0.57], y in [0.22, 0.56]
      const inStem = nx >= 0.43 && nx <= 0.57 && ny >= 0.22 && ny <= 0.56;
      // Arrow head triangle: (0.29, 0.50), (0.71, 0.50), (0.50, 0.72)
      const inHead = pointInTriangle(nx, ny, 0.28, 0.49, 0.72, 0.49, 0.50, 0.73);
      // Bottom tray bar
      const barDist = distToSegment(nx, ny, 0.27, 0.79, 0.73, 0.79);
      const inBar = barDist <= 0.042;

      if (inStem || inHead || inBar) {
        blendPixel(rgba, size, x, y, 255, 255, 255, 248);
      }
    }
  }
  return encodePng(size, size, rgba);
}

function encodeIco(frames) {
  // ICONDIR (6 bytes) + N * ICONDIRENTRY (16 bytes) + PNG payloads
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(frames.length, 4);

  const entries = [];
  let offset = 6 + frames.length * 16;
  for (const { size, png } of frames) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size; // width (0 = 256)
    entry[1] = size >= 256 ? 0 : size; // height (0 = 256)
    entry[2] = 0; // palette colors
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...entries, ...frames.map((f) => f.png)]);
}

function main() {
  const root = path.resolve(__dirname, '..');
  const desktopAssets = path.join(root, 'desktop', 'assets');
  const extIcons = path.join(root, 'extension', 'src', 'icons');
  fs.mkdirSync(desktopAssets, { recursive: true });
  fs.mkdirSync(extIcons, { recursive: true });

  const png16 = renderIcon(16);
  const png32 = renderIcon(32);
  const png48 = renderIcon(48);
  const png128 = renderIcon(128);
  const png256 = renderIcon(256);

  fs.writeFileSync(path.join(desktopAssets, 'icon.png'), png256);
  fs.writeFileSync(path.join(desktopAssets, 'tray.png'), png32);
  fs.writeFileSync(
    path.join(desktopAssets, 'icon.ico'),
    encodeIco([
      { size: 16, png: png16 },
      { size: 32, png: png32 },
      { size: 48, png: png48 },
      { size: 256, png: png256 },
    ])
  );
  fs.writeFileSync(path.join(extIcons, 'icon16.png'), png16);
  fs.writeFileSync(path.join(extIcons, 'icon48.png'), png48);
  fs.writeFileSync(path.join(extIcons, 'icon128.png'), png128);

  console.log('Generated StreamDM PNG and ICO icons successfully.');
}

main();
