// Gera js/logos.js com os icones/logos dos canais (TV via iptv-org, radio via Radio Browser).
// Uso: node tools/build-logos.mjs        (baixa os catalogos e cacheia em %TEMP%/famelack-tv-logos-cache)
//      node tools/build-logos.mjs --refresh  (ignora o cache e baixa de novo)
//
// O app NAO baixa os catalogos grandes em tempo de execucao: ele so carrega o mapa compacto
// nanoid -> URL gerado aqui. As imagens em si sao carregadas sob demanda (lazy) e cacheadas pelo
// navegador; se uma falhar, o card mantem o icone de iniciais.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_TV = join(HERE, '..', 'js', 'logos.js');            // TV: carregado no boot do app
const OUT_RADIO = join(HERE, '..', 'js', 'logos-radio.js');  // radio: carregado so ao entrar no modo Radio
const OUT_QUALITY = join(HERE, '..', 'js', 'quality.js');    // TV: qualidade por URL de stream (iptv-org)
const OUT_RADIO_META = join(HERE, '..', 'js', 'radio-meta.js'); // radio: bitrate/codec por URL (Radio Browser)
const CACHE = join(tmpdir(), 'famelack-tv-logos-cache');
const OLD_CACHE = join(tmpdir(), 'famelack-logos'); // cache de analises anteriores (aproveitado se existir)
const REFRESH = process.argv.includes('--refresh');
const UA = { 'User-Agent': 'FamelackTV-logo-builder/1.0' };

mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(url, cacheName, timeoutMs = 180000) {
  const dest = join(CACHE, cacheName);
  if (!REFRESH && existsSync(dest) && statSync(dest).size > 0) return dest;
  console.log('baixando', url);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: UA, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + url);
    const buf = Buffer.from(await r.arrayBuffer());
    writeFileSync(dest, buf);
    return dest;
  } finally {
    clearTimeout(timer);
  }
}

function ensureCache(name, oldName, url) {
  const dest = join(CACHE, name);
  if (!REFRESH && !existsSync(dest)) {
    const old = join(OLD_CACHE, oldName || name);
    if (existsSync(old)) { try { copyFileSync(old, dest); console.log('cache reaproveitado:', oldName || name); } catch (e) {} }
  }
  return download(url, name);
}

/* ------------------------------------------------------------ CSV (Radio Browser) */

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/* ------------------------------------------------------------ normalizacao */

function normUrl(u) {
  return String(u || '').trim().split('#')[0].replace(/\/+$/, '').toLowerCase();
}

function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(hd|fhd|uhd|4k|sd|tv|online|canal|channel)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function streamsOf(raw) {
  return (raw && raw.sources && Array.isArray(raw.sources.streams)) ? raw.sources.streams : [];
}

/* ------------------------------------------------------------ logos TV (iptv-org) */

function rankLogoTv(l) {
  let s = 0;
  if (l.in_use) s += 100; else s -= 60;
  if (!l.feed) s += 15; else if (/^(HD|SD|FHD)$/i.test(l.feed)) s += 2;
  const fmt = String(l.format || '').toUpperCase();
  if (fmt === 'PNG') s += 14;
  else if (fmt === 'WEBP') s += 12;
  else if (fmt === 'SVG') s += 10;
  else if (fmt === 'JPEG' || fmt === 'JPG') s += 8;
  else if (fmt === 'GIF') s -= 40;
  else s -= 30;
  const w = Number(l.width) || 0, h = Number(l.height) || 0, m = Math.max(w, h);
  if (!m) s -= 5;
  else if (m > 900) s -= 250;      // bitmap decodificado pesado demais para a RAM da TV
  else if (m > 700) s -= 40;
  if (m && m < 60) s -= 30;
  else if (m >= 120 && m <= 520) s += 12;
  if (w && h) {
    const ar = Math.max(w / h, h / w);
    if (ar > 4) s -= 10;
    if (ar > 6) s -= 25;
  }
  if (Array.isArray(l.tags) && l.tags.some((t) => /anim|video/i.test(t))) s -= 50;
  return s;
}

function buildTv(flTv, iptvChannels, iptvStreams, iptvLogos) {
  const logosByChannel = new Map();
  for (const l of iptvLogos) {
    if (!l || !l.channel || !/^https?:\/\//i.test(l.url || '')) continue;
    if (!logosByChannel.has(l.channel)) logosByChannel.set(l.channel, []);
    logosByChannel.get(l.channel).push(l);
  }

  const urlToChannels = new Map();
  for (const s of iptvStreams) {
    if (!s || !s.channel || !s.url) continue;
    const k = normUrl(s.url);
    if (!urlToChannels.has(k)) urlToChannels.set(k, new Set());
    urlToChannels.get(k).add(s.channel);
  }

  const nameCountryToChannels = new Map();
  for (const c of iptvChannels) {
    const keys = new Set([normName(c.name), ...(Array.isArray(c.alt_names) ? c.alt_names : []).map(normName)]);
    for (const k of keys) {
      if (!k) continue;
      const key = String(c.country || '').toLowerCase() + '|' + k;
      if (!nameCountryToChannels.has(key)) nameCountryToChannels.set(key, []);
      nameCountryToChannels.get(key).push(c.id);
    }
  }

  function pickUrl(ids) {
    const cands = [];
    for (const id of ids) {
      const arr = logosByChannel.get(id);
      if (arr) for (const l of arr) cands.push(l);
    }
    if (!cands.length) return '';
    cands.sort((a, b) => rankLogoTv(b) - rankLogoTv(a));
    // Escolhe a melhor opcao aceitavel: o bitmap decodificado fica na RAM da TV enquanto o logo
    // esta em uso, entao imagens com lado > 900 px (~3,2 MB cada em RGBA) sao evitadas; se o
    // canal so tiver logo grande, fica com as iniciais (mais leve que segurar um PNG 1400 px).
    for (const c of cands) {
      const m = Math.max(Number(c.width) || 0, Number(c.height) || 0);
      if (m > 900) continue;
      const fmt = String(c.format || '').toUpperCase();
      if (fmt === 'GIF' || fmt === 'AVIF') continue;
      return c.url;
    }
    return '';
  }

  const map = {};
  let withStream = 0, byUrl = 0, byName = 0, found = 0;
  for (const raw of flTv) {
    const id = raw && raw.nanoid ? String(raw.nanoid) : '';
    if (!id) continue;
    const streams = streamsOf(raw);
    if (streams.length) withStream++;
    const ids = new Set();
    let urlHit = false;
    for (const u of streams) {
      const set = urlToChannels.get(normUrl(u));
      if (set) { urlHit = true; set.forEach((x) => ids.add(x)); }
    }
    if (urlHit) byUrl++;
    const nameKey = String(raw.country || '').toLowerCase() + '|' + normName(raw.name);
    const nameIds = nameCountryToChannels.get(nameKey) || [];
    if (!urlHit && nameIds.length) byName++;
    // ordem: canais achados pela URL primeiro; depois os achados por nome
    const ordered = [...ids, ...nameIds.filter((x) => !ids.has(x))];
    const url = pickUrl(ordered);
    if (url) { map[id] = url; found++; }
  }
  return { map, stats: { total: flTv.length, withStream, byUrl, byName, found } };
}

/* ------------------------------------------------------------ logos radio (Radio Browser) */

// Muitos "favicons" do Radio Browser sao genéricos/quebrados (icone do Google/Facebook,
// avatares gerados, "nocover", playlist .pls, favicon.ico de 16px...). Melhor manter as
// iniciais do app do que exibir lixo: filtramos esses casos.
function radioFaviconJunk(url) {
  let x;
  try { x = new URL(url); } catch (e) { return 'invalid'; }
  const h = x.hostname.toLowerCase(), p = x.pathname.toLowerCase(), full = String(url).toLowerCase();
  if (/(^|\.)facebook\.com$|(^|\.)google\.com$|(^|\.)gstatic\.com$|(^|\.)googleusercontent\.com$/.test(h)) return 'google/facebook';
  if (/ui-avatars\.com$/.test(h)) return 'ui-avatars';
  if (/nocover|no-cover|no_cover|placeholder|dummy|noimage|no-image|default-cover/.test(full)) return 'nocover';
  if (/\.(pls|m3u|m3u8|html?|php|js)(\?|$)/.test(p)) return 'not-image';
  if (/\/favicon\.ico$/.test(p)) return 'favicon.ico';
  if (/(favicon-?(16|32)|32x32)\.(png|ico)$/.test(p)) return 'tiny-favicon';
  return '';
}

function buildRadio(flRadio, csvText) {
  const rows = parseCsv(csvText);
  const head = rows[0] || [];
  const col = (n) => head.indexOf(n);
  const iU = col('url'), iR = col('url_resolved'), iF = col('favicon'), iOk = col('lastcheckok');
  const byUrl = new Map();
  function favOk(u) {
    return /^https?:\/\//i.test(u || '') && !radioFaviconJunk(u);
  }
  function stationScore(s) {
    let sc = 0;
    if (favOk(s.favicon)) sc += 10;
    if (s.ok === '1') sc += 3;
    if (/^https:/i.test(s.favicon || '')) sc += 2;
    return sc;
  }
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length <= iF) continue;
    const s = { url: r[iU], url_resolved: r[iR], favicon: (r[iF] || '').trim(), ok: r[iOk] };
    for (const u of [s.url, s.url_resolved]) {
      const k = normUrl(u);
      if (!k) continue;
      const cur = byUrl.get(k);
      if (!cur || stationScore(s) > stationScore(cur)) byUrl.set(k, s);
    }
  }
  const map = {};
  let matched = 0, fav = 0;
  for (const raw of flRadio) {
    const id = raw && raw.nanoid ? String(raw.nanoid) : '';
    if (!id) continue;
    let hit = null;
    for (const u of streamsOf(raw)) {
      const s = byUrl.get(normUrl(u));
      if (s) { hit = s; if (favOk(s.favicon)) break; }
    }
    if (hit) {
      matched++;
      if (favOk(hit.favicon)) { map[id] = hit.favicon; fav++; }
    }
  }
  return { map, stats: { total: flRadio.length, matched, fav } };
}

/* ------------------------------------------------------------ bitrate/codec radio (Radio Browser) */

// O CSV do Radio Browser tem codec, bitrate (kbps), hls e lastcheckok por estacao. Montamos um
// mapa nanoid -> [meta por stream na ordem de sources.streams] compacto ("128|MP3", "").
// Formato alternativo (best por canal) e usado automaticamente se o mapa alinhado ficar pesado.
function buildRadioMeta(flRadio, csvText) {
  const rows = parseCsv(csvText);
  const head = rows[0] || [];
  const col = (n) => head.indexOf(n);
  const iU = col('url'), iR = col('url_resolved'), iOk = col('lastcheckok');
  const iC = col('codec'), iB = col('bitrate'), iH = col('hls');
  function normCodec(c, hls) {
    let codec = String(c || '').trim().toUpperCase();
    if (codec === 'UNKNOWN' || codec === 'NONE') codec = '';
    if (hls === '1' && !codec) codec = 'HLS';
    if (hls === '1' && !(parseInt(c, 10) > 0)) codec = codec || 'HLS';
    return codec;
  }
  function metaObj(row) {
    const br = parseInt(row[iB], 10);
    const bitrate = (isFinite(br) && br > 0 && br <= 20000) ? br : 0;
    const codec = normCodec(row[iC], String(row[iH] || '').trim());
    if (!bitrate && !codec) return null;
    return { bitrate, codec, ok: String(row[iOk] || '') };
  }
  function score(m) {
    let s = m.bitrate;
    if (m.ok === '1') s += 100000;
    if (m.codec) s += 1;
    return s;
  }
  function toStr(m) {
    if (!m) return '';
    let codec = m.codec;
    if (!m.bitrate && !codec) return '';
    if (!m.bitrate && codec === '') codec = 'HLS';
    return String(m.bitrate || 0) + '|' + codec;
  }
  const byUrl = new Map();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length <= Math.max(iU, iR, iOk, iC, iB, iH)) continue;
    const m = metaObj(r);
    if (!m) continue;
    for (const u of [r[iU], r[iR]]) {
      const k = normUrl(u);
      if (!k) continue;
      const cur = byUrl.get(k);
      if (!cur || score(m) > score(cur)) byUrl.set(k, m);
    }
  }
  const aligned = {};
  const best = {};
  let matched = 0, withMeta = 0;
  const dist = {};
  for (const raw of flRadio) {
    const id = raw && raw.nanoid ? String(raw.nanoid) : '';
    if (!id) continue;
    const streams = streamsOf(raw);
    if (!streams.length) continue;
    let hitAny = false;
    const arr = [];
    let bestStr = '', bestBr = -1, bestCodec = '';
    for (const u of streams) {
      const m = byUrl.get(normUrl(u));
      const s = m ? toStr(m) : '';
      arr.push(s);
      if (m) {
        hitAny = true;
        const br = m.bitrate || 0;
        if (br > bestBr || (br === bestBr && m.codec && !bestCodec)) {
          bestBr = br; bestCodec = m.codec; bestStr = s;
          if (bestCodec) dist[bestCodec] = (dist[bestCodec] || 0) + 1;
        }
      }
    }
    if (!hitAny) continue;
    matched++;
    aligned[id] = arr;
    if (bestStr) best[id] = bestStr;
    if (arr.some(Boolean)) withMeta++;
  }
  return { aligned, best, stats: { total: flRadio.length, matched, withMeta, dist } };
}

/* ------------------------------------------------------------ qualidade TV (iptv-org) */

// O Famelack nao informa qualidade; o iptv-org tem o campo "quality" por URL de stream
// (1080p, 720p, 576p, 1080i...). Montamos um mapa nanoid -> [qualidade por stream na ordem
// original de sources.streams] para o app mostrar a qualidade sem abrir o canal.
function buildQuality(flTv, iptvStreams) {
  const byUrl = new Map();
  for (const s of iptvStreams) {
    if (!s || !s.url || !s.quality) continue;
    const k = normUrl(s.url);
    const q = String(s.quality).trim().toLowerCase();
    if (k && q && !byUrl.has(k)) byUrl.set(k, q);
  }
  const map = {};
  let withQ = 0, total = 0, skipped = 0;
  for (const raw of flTv) {
    const id = raw && raw.nanoid ? String(raw.nanoid) : '';
    if (!id) continue;
    const streams = streamsOf(raw);
    if (!streams.length) continue;
    total++;
    // se houver URL de YouTube no meio de sources.streams a ordem normalizada do app mudaria;
    // nesse caso (raro) nao mapeia para nao arriscar alinhamento errado.
    if (streams.some((u) => /youtube\.com|youtu\.be|youtube-nocookie\.com/i.test(String(u)))) { skipped++; continue; }
    const arr = streams.map((u) => byUrl.get(normUrl(u)) || '');
    if (arr.some(Boolean)) { map[id] = arr; withQ++; }
  }
  return { map, stats: { total, withQ, skipped } };
}

/* ------------------------------------------------------------ main */

console.log('cache:', CACHE);
const flTvPath = await ensureCache('fl_tv_all.json', 'fl_tv.json', 'https://data.famelack.com/tv/categories/all.json');
const flRadioPath = await ensureCache('fl_radio_all.json', 'fl_radio.json', 'https://data.famelack.com/radio/categories/all.json');
const chPath = await ensureCache('iptv_channels.json', null, 'https://iptv-org.github.io/api/channels.json');
const stPath = await ensureCache('iptv_streams.json', null, 'https://iptv-org.github.io/api/streams.json');
const lgPath = await ensureCache('iptv_logos.json', null, 'https://iptv-org.github.io/api/logos.json');
const rbPath = await ensureCache('rb_stations.csv', 'rb_stations_full.csv', 'https://de1.api.radio-browser.info/csv/stations?hidebroken=true&limit=100000');

const flTv = JSON.parse(readFileSync(flTvPath, 'utf8'));
const flRadio = JSON.parse(readFileSync(flRadioPath, 'utf8'));
const iptvChannels = JSON.parse(readFileSync(chPath, 'utf8'));
const iptvStreams = JSON.parse(readFileSync(stPath, 'utf8'));
const iptvLogos = JSON.parse(readFileSync(lgPath, 'utf8'));
const rbCsv = readFileSync(rbPath, 'utf8');

const tv = buildTv(flTv, iptvChannels, iptvStreams, iptvLogos);
const radio = buildRadio(flRadio, rbCsv);
const quality = buildQuality(flTv, iptvStreams);
const radioMeta = buildRadioMeta(flRadio, rbCsv);

const outTv = '/* Gerado por tools/build-logos.mjs - nao edite a mao. */\n' +
  'window.FL_LOGOS = { tv: ' + JSON.stringify(tv.map) + ' };\n';
const outRadio = '/* Gerado por tools/build-logos.mjs - nao edite a mao. */\n' +
  'window.FL_LOGOS_RADIO = ' + JSON.stringify(radio.map) + ';\n';
const outQuality = '/* Gerado por tools/build-logos.mjs - nao edite a mao. */\n' +
  'window.FL_QUALITY = { tv: ' + JSON.stringify(quality.map) + ' };\n';

// Mapa de bitrate/codec do radio: tenta o formato alinhado por stream; se ficar acima de
// ~600 KB crus ou ~150 KB gzip, degrada para "melhor por canal" (string unica) para poupar RAM.
const META_RAW_LIMIT = 600 * 1024;
const META_GZIP_LIMIT = 150 * 1024;
let metaMode = 'alinhado';
let outRadioMeta = '/* Gerado por tools/build-logos.mjs - nao edite a mao. */\n' +
  'window.FL_RADIO_META = { radio: ' + JSON.stringify(radioMeta.aligned) + ' };\n';
if (Buffer.byteLength(outRadioMeta) > META_RAW_LIMIT || gzipSync(Buffer.from(outRadioMeta)).length > META_GZIP_LIMIT) {
  metaMode = 'melhor-por-canal';
  outRadioMeta = '/* Gerado por tools/build-logos.mjs - nao edite a mao. */\n' +
    'window.FL_RADIO_META = { radio: ' + JSON.stringify(radioMeta.best) + ' };\n';
}

writeFileSync(OUT_TV, outTv);
writeFileSync(OUT_RADIO, outRadio);
writeFileSync(OUT_QUALITY, outQuality);
writeFileSync(OUT_RADIO_META, outRadioMeta);

const kb = (n) => (n / 1024).toFixed(1) + ' KB';
console.log('TV:', tv.stats, '-> com logo:', Object.keys(tv.map).length);
console.log('Radio:', radio.stats, '-> com favicon:', Object.keys(radio.map).length);
console.log('Qualidade TV:', quality.stats, '-> canais com qualidade:', Object.keys(quality.map).length);
console.log('Radio bitrate/codec:', radioMeta.stats, '-> canais com meta:', Object.keys(radioMeta.aligned).length, '| formato:', metaMode);
console.log('js/logos.js (TV):', kb(Buffer.byteLength(outTv)), '| gzip:', kb(gzipSync(Buffer.from(outTv)).length));
console.log('js/logos-radio.js (radio):', kb(Buffer.byteLength(outRadio)), '| gzip:', kb(gzipSync(Buffer.from(outRadio)).length));
console.log('js/quality.js (TV):', kb(Buffer.byteLength(outQuality)), '| gzip:', kb(gzipSync(Buffer.from(outQuality)).length));
console.log('js/radio-meta.js (radio, ' + metaMode + '):', kb(Buffer.byteLength(outRadioMeta)), '| gzip:', kb(gzipSync(Buffer.from(outRadioMeta)).length));
