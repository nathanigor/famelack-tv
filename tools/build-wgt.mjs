// Empacota o app em dist/FamelackTV.wgt (zip com config.xml na raiz).
// Sem dependencias externas. Uso: node tools/build-wgt.mjs
import { deflateRawSync } from 'node:zlib';
import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, sep } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const DIST = join(ROOT, 'dist');
const OUT = join(DIST, 'FamelackTV.wgt');

const INCLUDE = ['config.xml', 'icon.png', 'index.html', 'css', 'js'];

function collect(rel) {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) throw new Error('Arquivo obrigatorio ausente: ' + rel);
  const st = statSync(abs);
  if (st.isFile()) return [{ rel: rel.split(sep).join('/'), abs }];
  const out = [];
  const names = readdirSync(abs).sort();
  for (const name of names) {
    if (name.startsWith('.')) continue;
    out.push(...collect(rel + sep + name));
  }
  return out;
}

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

function dosDateTime(d) {
  const time = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
  const date = (((d.getFullYear() - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { time, date };
}

const files = [];
for (const item of INCLUDE) files.push(...collect(item));

const locals = [];
const centrals = [];
let offset = 0;

for (const f of files) {
  const data = readFileSync(f.abs);
  const comp = deflateRawSync(data, { level: 9 });
  const useDeflate = comp.length < data.length;
  const body = useDeflate ? comp : data;
  const method = useDeflate ? 8 : 0;
  const name = Buffer.from(f.rel, 'utf8');
  const crc = crc32(data);
  const { time, date } = dosDateTime(statSync(f.abs).mtime);

  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);        // version needed
  lh.writeUInt16LE(0x0800, 6);    // flag: UTF-8
  lh.writeUInt16LE(method, 8);
  lh.writeUInt16LE(time, 10);
  lh.writeUInt16LE(date, 12);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(body.length, 18);
  lh.writeUInt32LE(data.length, 22);
  lh.writeUInt16LE(name.length, 26);
  lh.writeUInt16LE(0, 28);
  locals.push(lh, name, body);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0);
  ch.writeUInt16LE(20, 4);        // version made by
  ch.writeUInt16LE(20, 6);        // version needed
  ch.writeUInt16LE(0x0800, 8);
  ch.writeUInt16LE(method, 10);
  ch.writeUInt16LE(time, 12);
  ch.writeUInt16LE(date, 14);
  ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(body.length, 20);
  ch.writeUInt32LE(data.length, 24);
  ch.writeUInt16LE(name.length, 28);
  ch.writeUInt16LE(0, 30);        // extra
  ch.writeUInt16LE(0, 32);        // comment
  ch.writeUInt16LE(0, 34);        // disk
  ch.writeUInt16LE(0, 36);        // internal attr
  ch.writeUInt32LE(0, 38);        // external attr
  ch.writeUInt32LE(offset, 42);
  centrals.push(ch, name);

  offset += lh.length + name.length + body.length;
}

const centralBuf = Buffer.concat(centrals);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(0, 4);
eocd.writeUInt16LE(0, 6);
eocd.writeUInt16LE(files.length, 8);
eocd.writeUInt16LE(files.length, 10);
eocd.writeUInt32LE(centralBuf.length, 12);
eocd.writeUInt32LE(offset, 16);
eocd.writeUInt16LE(0, 20);

if (!existsSync(DIST)) mkdirSync(DIST, { recursive: true });
if (existsSync(OUT)) rmSync(OUT);
const zip = Buffer.concat([...locals, centralBuf, eocd]);
writeFileSync(OUT, zip);

console.log('WGT gerado:', OUT);
console.log('Tamanho:', (zip.length / 1024).toFixed(1), 'KB');
for (const f of files) {
  const size = statSync(f.abs).size;
  console.log('  ' + f.rel.padEnd(22) + String(size).padStart(7) + ' bytes');
}
