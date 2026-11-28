// Generates the PWA icons (a white calendar on green) as PNGs without any
// image library. Re-run only if the design changes: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const GREEN = [0x1f, 0x7a, 0x5c];
const WHITE = [0xff, 0xff, 0xff];
const AMBER = [0xe9, 0xa2, 0x3b];
const BLUE = [0x4a, 0x5f, 0xc1];

function pixel(x, y) {
  // Unit coordinates; content stays inside the maskable safe zone (center 80%).
  const inRect = (x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
  if (inRect(0.3, 0.32, 0.7, 0.4)) return AMBER; // calendar header bar
  if (inRect(0.36, 0.48, 0.48, 0.58) || inRect(0.52, 0.6, 0.64, 0.7)) return BLUE; // shift blocks
  if (inRect(0.26, 0.26, 0.74, 0.74)) return WHITE; // calendar page
  return GREEN;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

function png(size) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel((x + 0.5) / size, (y + 0.5) / size);
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('web/public/icons', { recursive: true });
for (const size of [180, 192, 512]) writeFileSync(`web/public/icons/icon-${size}.png`, png(size));
console.log('icons written');
