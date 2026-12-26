/* Famelack TV - camada de dados (JSONs publicos de data.famelack.com) */
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};

  var DATA_ROOT = 'https://data.famelack.com/';
  var CACHE_PREFIX = 'flcache:v1:';
  var CACHE_TTL = 6 * 60 * 60 * 1000; // 6 horas
  var MAX_PERSIST = 1300000;          // nao persiste arquivos grandes (all.json)
  var REQUEST_TIMEOUT = 20000;

  var mem = {};        // path -> { t, data }
  var memKeys = [];    // ordem de insercao para o LRU do cache em memoria
  var MEM_MAX = 24;    // maximo de respostas cruas retidas em memoria por sessao
  var inflight = {};   // path -> Promise
  var normAll = {};    // mode -> canais normalizados (all.json)
  var normAllPromise = {};
  var normEnabled = {}; // mode -> { key, list } cache da filtragem por youtubeEnabled()
  var regionNames = null;
  try {
    regionNames = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
  } catch (e) {
    regionNames = null;
  }

  /* ------------------------------------------------------------------ texto */

  function fold(s) {
    return String(s == null ? '' : s)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function countryName(code, fallback) {
    var cc = String(code || '').toUpperCase();
    if (!cc) return fallback || '';
    var name = '';
    if (regionNames) {
      try { name = regionNames.of(cc) || ''; } catch (e) { name = ''; }
    }
    if (!name || name.toUpperCase() === cc) {
      return fallback || cc;
    }
    return name;
  }

  /* --------------------------------------------------------------- canais */

  function uniq(arr) {
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (v && !seen[v]) { seen[v] = 1; out.push(v); }
    }
    return out;
  }

  function isYoutubeUrl(u) {
    return /(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(u);
  }

  function normalizeYoutube(url) {
    var u = String(url || '').trim();
    if (!u) return '';
    var id = '';
    var m;
    m = /[?&]v=([A-Za-z0-9_-]{6,})/.exec(u);
    if (m) id = m[1];
    if (!id) { m = /youtu\.be\/([A-Za-z0-9_-]{6,})/.exec(u); if (m) id = m[1]; }
    if (!id) { m = /\/embed\/([A-Za-z0-9_-]{6,})/.exec(u); if (m) id = m[1]; }
    if (!id) { m = /\/live\/([A-Za-z0-9_-]{6,})/.exec(u); if (m) id = m[1]; }
    if (!id) { m = /\/shorts\/([A-Za-z0-9_-]{6,})/.exec(u); if (m) id = m[1]; }
    if (id) return 'https://www.youtube-nocookie.com/embed/' + id;
    return u;
  }

  function hashText(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function toArray(v) {
    if (!v) return [];
    return Array.isArray(v) ? v : [v];
  }

  /* YouTube: ativo por padrao via resolvedor publico (ytResolver, js/yt.js) ou via helper
     publicado (ytEmbedHelper). Com ambos desligados, canais somente-YouTube ficam fora do
     catalogo e o YouTube nao entra como fallback. */
  function youtubeEnabled() {
    try {
      var cfg = window.FL_CONFIG;
      if (!cfg) return true;
      if (cfg.ytResolver === false) {
        return !!(typeof cfg.ytEmbedHelper === 'string' && cfg.ytEmbedHelper.replace(/\s+/g, ''));
      }
      return true;
    } catch (e) { return true; }
  }

  function isChannelEnabled(ch) {
    if (!ch) return false;
    if (ch.streams && ch.streams.length) return true;
    return youtubeEnabled() && !!(ch.youtube && ch.youtube.length);
  }

  /*
   * Formato de origem:
   * { nanoid, name, sources: { streams: [url...], youtube: [url...] },
   *   languages: [..], country: 'br', isGeoBlocked: bool }
   */
  function normalizeChannel(raw) {
    raw = raw || {};
    var src = raw.sources || {};
    var streams = toArray(src.streams)
      .concat(toArray(raw.stream_urls), toArray(raw.iptv_urls), toArray(raw.streams))
      .filter(function (u) { return typeof u === 'string' && u.trim(); })
      .map(function (u) { return u.trim(); });
    var youtube = toArray(src.youtube)
      .concat(toArray(raw.youtube_urls))
      .filter(function (u) { return typeof u === 'string' && u.trim(); })
      .map(function (u) { return u.trim(); });

    streams = streams.filter(function (u) {
      if (isYoutubeUrl(u)) { youtube.push(u); return false; }
      return true;
    });
    streams = uniq(streams);
    youtube = uniq(youtube).map(normalizeYoutube).filter(Boolean);

    var name = String(raw.name == null ? '' : raw.name).trim() || 'Sem nome';
    var id = raw.nanoid ? String(raw.nanoid) : 'x' + hashText(name + '|' + (raw.country || ''));
    return {
      id: id,
      name: name,
      country: String(raw.country || '').toLowerCase(),
      languages: Array.isArray(raw.languages) ? raw.languages.slice() : [],
      streams: streams,
      youtube: youtube,
      geo: !!raw.isGeoBlocked
    };
  }

  /* ---------------------------------------------------------------- cache */

  function lsGet(path) {
    try {
      var raw = localStorage.getItem(CACHE_PREFIX + path);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (obj && obj.d != null && typeof obj.t === 'number') return obj;
    } catch (e) { /* ignora */ }
    return null;
  }

  function lsSet(path, data) {
    try {
      var raw = JSON.stringify({ t: Date.now(), d: data });
      if (raw.length > MAX_PERSIST) return;
      localStorage.setItem(CACHE_PREFIX + path, raw);
    } catch (e) {
      try {
        // Sem espaco: limpa o cache antigo do app e tenta de novo uma vez.
        var keys = [];
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.indexOf(CACHE_PREFIX) === 0) keys.push(k);
        }
        for (var j = 0; j < keys.length; j++) localStorage.removeItem(keys[j]);
        localStorage.setItem(CACHE_PREFIX + path, JSON.stringify({ t: Date.now(), d: data }));
      } catch (e2) { /* segue sem cache persistente */ }
    }
  }

  // Limpa todo o cache de rede (memoria + localStorage + listas normalizadas).
  function clearCache() {
    try { localStorage.removeItem('flcache:v1:'); } catch (e) {}
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(CACHE_PREFIX) === 0) keys.push(k);
      }
      for (var j = 0; j < keys.length; j++) localStorage.removeItem(keys[j]);
    } catch (e) {}
    mem = {};
    memKeys = [];
    inflight = {};
    normAll = {};
    normAllPromise = {};
    normEnabled = {};
    regionNames = null;
  }

  /* ---------------------------------------------------------------- fetch */

  // Cache em memoria com LRU simples: ao passar de MEM_MAX entradas, a resposta crua mais antiga
  // sai da RAM (o cache persistente em localStorage continua valendo para listas pequenas).
  function memPut(path, entry) {
    if (!mem[path]) memKeys.push(path);
    mem[path] = entry;
    while (memKeys.length > MEM_MAX) {
      var old = memKeys.shift();
      if (old && old !== path) delete mem[old];
    }
  }
  function memDrop(path) {
    delete mem[path];
    var i = memKeys.indexOf(path);
    if (i >= 0) memKeys.splice(i, 1);
  }

  function fetchJson(path, opts) {
    opts = opts || {};
    var persist = opts.persist !== false;   // false = nao guarda copia crua em localStorage
    var now = Date.now();
    if (!opts.force && mem[path] && mem[path].data != null && (now - mem[path].t) < (opts.ttl || CACHE_TTL)) {
      return Promise.resolve(mem[path].data);
    }
    if (inflight[path]) return inflight[path];

    var url = DATA_ROOT + path;
    var timeout = opts.timeout || REQUEST_TIMEOUT;

    var p = new Promise(function (resolve, reject) {
      var settled = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        var cached = persist ? lsGet(path) : null;
        if (cached) {
          memPut(path, cached);
          resolve(cached.data);
        } else {
          reject(new Error('Tempo esgotado'));
        }
      }, timeout);

      fetch(url, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
        headers: { 'Accept': 'application/json' }
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (data) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        var entry = { t: Date.now(), data: data };
        memPut(path, entry);
        if (persist) lsSet(path, data);
        resolve(data);
      }).catch(function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        var cached = persist ? lsGet(path) : null;
        if (cached) {
          memPut(path, cached);
          resolve(cached.data);
        } else {
          reject(err);
        }
      });
    });

    inflight[path] = p;
    p.then(function () { delete inflight[path]; }, function () { delete inflight[path]; });
    return p;
  }

  /* ------------------------------------------------------------ categorias */

  var CATEGORIES = {
    tv: [
      { id: 'all', label: 'Todos os canais', icon: 'tv' },
      { id: 'news', label: 'Notícias', icon: 'news' },
      { id: 'sports', label: 'Esportes', icon: 'trophy' },
      { id: 'movies', label: 'Filmes', icon: 'film' },
      { id: 'series', label: 'Séries', icon: 'film' },
      { id: 'kids', label: 'Infantil', icon: 'smile' },
      { id: 'animation', label: 'Animação', icon: 'smile' },
      { id: 'entertainment', label: 'Entretenimento', icon: 'star' },
      { id: 'music', label: 'Música', icon: 'music' },
      { id: 'documentary', label: 'Documentários', icon: 'book' },
      { id: 'general', label: 'Generalistas', icon: 'tv' },
      { id: 'religious', label: 'Religiosos', icon: 'sun' },
      { id: 'lifestyle', label: 'Estilo de vida', icon: 'heart' },
      { id: 'cooking', label: 'Culinária', icon: 'cup' },
      { id: 'travel', label: 'Viagem', icon: 'compass' },
      { id: 'outdoor', label: 'Ar livre', icon: 'compass' },
      { id: 'culture', label: 'Cultura', icon: 'book' },
      { id: 'education', label: 'Educação', icon: 'book' },
      { id: 'science', label: 'Ciência', icon: 'book' },
      { id: 'family', label: 'Família', icon: 'heart' },
      { id: 'comedy', label: 'Comédia', icon: 'smile' },
      { id: 'classic', label: 'Clássicos', icon: 'film' },
      { id: 'business', label: 'Negócios', icon: 'briefcase' },
      { id: 'auto', label: 'Automóveis', icon: 'car' },
      { id: 'weather', label: 'Clima', icon: 'sun' },
      { id: 'legislative', label: 'Legislativo', icon: 'briefcase' },
      { id: 'shop', label: 'Compras', icon: 'bag' },
      { id: 'top-news', label: 'Manchetes', icon: 'news' },
      { id: 'relax', label: 'Relaxamento', icon: 'heart' },
      { id: 'show', label: 'Programas', icon: 'star' }
    ],
    radio: [
      { id: 'all', label: 'Todas as rádios', icon: 'radio' },
      { id: 'news', label: 'Notícias', icon: 'news' },
      { id: 'talk', label: 'Conversa', icon: 'chat' },
      { id: 'sports', label: 'Esportes', icon: 'trophy' },
      { id: 'politics', label: 'Política', icon: 'news' },
      { id: 'hits', label: 'Hits', icon: 'music' },
      { id: 'pop', label: 'Pop', icon: 'music' },
      { id: 'rock', label: 'Rock', icon: 'music' },
      { id: 'hip-hop', label: 'Hip-hop', icon: 'music' },
      { id: 'soul', label: 'Soul', icon: 'music' },
      { id: 'electronic', label: 'Eletrônica', icon: 'music' },
      { id: 'country', label: 'Country', icon: 'music' },
      { id: 'latin', label: 'Latina', icon: 'music' },
      { id: 'metal', label: 'Metal', icon: 'music' },
      { id: 'indie', label: 'Indie', icon: 'music' },
      { id: 'jazz', label: 'Jazz', icon: 'music' },
      { id: 'blues', label: 'Blues', icon: 'music' },
      { id: 'classical', label: 'Clássica', icon: 'music' },
      { id: 'reggae', label: 'Reggae', icon: 'music' },
      { id: 'folk', label: 'Folk', icon: 'music' },
      { id: 'schlager', label: 'Schlager', icon: 'music' },
      { id: '70s', label: 'Anos 70', icon: 'music' },
      { id: '80s', label: 'Anos 80', icon: 'music' },
      { id: '90s', label: 'Anos 90', icon: 'music' },
      { id: 'oldies', label: 'Oldies', icon: 'music' },
      { id: 'chill', label: 'Chill', icon: 'music' },
      { id: 'easy-listening', label: 'Easy listening', icon: 'music' },
      { id: 'christmas', label: 'Natal', icon: 'star' },
      { id: 'lgbtq', label: 'LGBTQ+', icon: 'heart' },
      { id: 'religious', label: 'Religiosas', icon: 'sun' }
    ]
  };

  function getCategories(mode) {
    return CATEGORIES[mode] || CATEGORIES.tv;
  }

  /* ------------------------------------------------------------------ API */

  function getCountries(mode) {
    return fetchJson(mode + '/countries_metadata.json').then(function (raw) {
      var out = [];
      Object.keys(raw || {}).forEach(function (code) {
        var m = raw[code] || {};
        var count = typeof m.channelCount === 'number' ? m.channelCount : 0;
        var has = typeof m.hasChannels === 'boolean' ? m.hasChannels : count > 0;
        if (has && count > 0) {
          out.push({ code: code.toLowerCase(), name: countryName(code, m.country), count: count });
        }
      });
      out.sort(function (a, b) { return a.name.localeCompare(b.name, 'pt-BR'); });
      return out;
    });
  }

  function channelsFromRaw(raw) {
    var arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.channels) ? raw.channels : []);
    return arr.map(normalizeChannel).filter(isChannelEnabled);
  }

  function getChannelsByCountry(mode, code) {
    return fetchJson(mode + '/countries/' + encodeURIComponent(String(code).toLowerCase()) + '.json')
      .then(channelsFromRaw);
  }

  function getChannelsByCategory(mode, cat) {
    return fetchJson(mode + '/categories/' + encodeURIComponent(cat) + '.json')
      .then(channelsFromRaw);
  }

  // Lista normalizada do all.json filtrada pelo estado atual do YouTube. O cache por chave evita
  // refiltrar 26 mil canais a cada busca e faz a mudanca do toggle em Ajustes valer na hora.
  function enabledAll(mode) {
    var key = youtubeEnabled() ? '1' : '0';
    var c = normEnabled[mode];
    if (!c || c.key !== key) {
      c = { key: key, list: normAll[mode].filter(isChannelEnabled) };
      normEnabled[mode] = c;
    }
    return c.list;
  }

  function getAll(mode) {
    if (normAll[mode]) return Promise.resolve(enabledAll(mode));
    if (normAllPromise[mode]) return normAllPromise[mode];
    var path = mode + '/categories/all.json';
    // persist:false evita clonar/guardar o JSON gigante (7,4 MB no radio) em localStorage;
    // e depois de normalizar, a copia crua sai da memoria (fica so a lista normalizada da busca).
    normAllPromise[mode] = fetchJson(path, { timeout: 45000, persist: false })
      .then(function (raw) {
        // guarda a lista completa (inclusive somente-YouTube) e filtra sob demanda em enabledAll
        var arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.channels) ? raw.channels : []);
        normAll[mode] = arr.map(normalizeChannel);
        memDrop(path);
        return enabledAll(mode);
      });
    return normAllPromise[mode];
  }

  function search(mode, query) {
    var q = fold(query);
    if (q.length < 2) return Promise.resolve([]);
    return getAll(mode).then(function (all) {
      var tokens = q.split(' ');
      var starts = [];
      var contains = [];
      for (var i = 0; i < all.length; i++) {
        var ch = all[i];
        if (!ch._fold) ch._fold = fold(ch.name);
        var name = ch._fold;
        var ok = true;
        for (var t = 0; t < tokens.length; t++) {
          if (name.indexOf(tokens[t]) === -1) { ok = false; break; }
        }
        if (!ok) continue;
        if (name.indexOf(q) === 0) starts.push(ch);
        else contains.push(ch);
      }
      function byName(a, b) { return a.name.localeCompare(b.name, 'pt-BR'); }
      starts.sort(byName);
      contains.sort(byName);
      return starts.concat(contains).slice(0, 200);
    });
  }

  /* ------------------------------------------------------------ qualidade */

  // Qualidade (1080p/720p/576p/1080i...) vem do mapa estatico js/quality.js (iptv-org).
  // Sem custo de rede: e so consulta em memoria. Fallback: pista de resolucao no proprio URL.
  function qRank(q) {
    var m = /^(\d{3,4})/.exec(String(q || ''));
    return m ? parseInt(m[1], 10) : 0;
  }
  function urlQualityHint(url) {
    var m = /(?:^|[^0-9])(2160|1440|1080|720|576|540|480|360)(p|i)(?:[^0-9]|$)/i.exec(String(url || ''));
    return m ? (m[1] + m[2].toLowerCase()) : '';
  }
  function qualityList(ch) {
    try {
      var q = window.FL_QUALITY && window.FL_QUALITY.tv;
      return (q && ch && ch.id && Array.isArray(q[ch.id])) ? q[ch.id] : null;
    } catch (e) { return null; }
  }
  function qualityLabel(ch, idx, url) {
    var arr = qualityList(ch);
    if (arr && idx != null && arr[idx]) return String(arr[idx]);
    return urlQualityHint(url);
  }
  function qualityOf(ch) {
    var best = '';
    var arr = qualityList(ch);
    if (arr) {
      for (var i = 0; i < arr.length; i++) {
        if (arr[i] && qRank(arr[i]) > qRank(best)) best = arr[i];
      }
    }
    if (!best && ch && ch.streams) {
      for (var j = 0; j < ch.streams.length; j++) {
        var h = urlQualityHint(ch.streams[j]);
        if (h && qRank(h) > qRank(best)) best = h;
      }
    }
    return best;
  }
  function qualityRank(ch) { return qRank(qualityOf(ch)); }

  /* ------------------------------------------------------- radio: bitrate/codec */

  // Mapa gerado no build (js/radio-meta.js, carregado so no modo Radio):
  // window.FL_RADIO_META = { radio: { nanoid: ["128|MP3", "", ...] } } alinhado a sources.streams,
  // ou versao compacta { radio: { nanoid: "128|MP3" } } (best por canal) se o mapa grande passar do limite.
  function parseRadioMeta(s) {
    if (!s || typeof s !== 'string') return null;
    var p = s.split('|');
    var br = parseInt(p[0], 10) || 0;
    var codec = String(p[1] || '').trim().toUpperCase();
    if (!br && !codec) return null;
    return { bitrate: br, codec: codec };
  }
  function radioMetaRaw(id) {
    try {
      var m = window.FL_RADIO_META && window.FL_RADIO_META.radio;
      return (m && id) ? m[id] : null;
    } catch (e) { return null; }
  }
  function radioMeta(ch, idx) {
    if (!ch || !ch.id) return null;
    var raw = radioMetaRaw(ch.id);
    if (raw == null) return null;
    if (typeof raw === 'string') return idx === 0 ? parseRadioMeta(raw) : null;
    if (Array.isArray(raw)) return (idx != null && raw[idx]) ? parseRadioMeta(raw[idx]) : null;
    return null;
  }
  function radioMetaOf(ch) {
    if (!ch || !ch.id) return null;
    var raw = radioMetaRaw(ch.id);
    if (raw == null) return null;
    if (typeof raw === 'string') return parseRadioMeta(raw);
    if (!Array.isArray(raw)) return null;
    var best = null;
    for (var i = 0; i < raw.length; i++) {
      var m = parseRadioMeta(raw[i]);
      if (!m) continue;
      if (!best || m.bitrate > best.bitrate || (m.bitrate === best.bitrate && !best.codec)) best = m;
    }
    return best;
  }
  function radioBitrate(ch) {
    var m = radioMetaOf(ch);
    return m ? (m.bitrate || 0) : 0;
  }
  function radioMetaText(m) {
    if (!m) return '';
    var out = [];
    if (m.codec) out.push(m.codec);
    if (m.bitrate) out.push(m.bitrate + ' kbps');
    return out.join(' ');
  }
  // Dica de bitrate/codec no proprio URL (raro, mas barato).
  function radioUrlMeta(url) {
    var u = String(url || '');
    var m = /(?:^|[^0-9])(64|96|128|160|192|256|320)k(?:bps)?(?:[^0-9]|$)/i.exec(u);
    var br = m ? parseInt(m[1], 10) : 0;
    var codec = '';
    if (/\.m3u8(\?|$)/i.test(u)) codec = 'HLS';
    else if (/\.aac(\?|$)/i.test(u)) codec = 'AAC';
    else if (/\.mp3(\?|$)/i.test(u)) codec = 'MP3';
    else if (/\.ogg(\?|$)|\.opus(\?|$)/i.test(u)) codec = 'OGG';
    return br || codec ? { bitrate: br, codec: codec } : null;
  }

  FL.api = {
    DATA_ROOT: DATA_ROOT,
    qualityLabel: qualityLabel,
    qualityOf: qualityOf,
    qualityRank: qualityRank,
    qRank: qRank,
    radioMeta: radioMeta,
    radioMetaOf: radioMetaOf,
    radioBitrate: radioBitrate,
    radioMetaText: radioMetaText,
    radioUrlMeta: radioUrlMeta,
    clearCache: clearCache,
    normalizeChannel: normalizeChannel,
    normalizeYoutube: normalizeYoutube,
    youtubeEnabled: youtubeEnabled,
    isChannelEnabled: isChannelEnabled,
    fold: fold,
    countryName: countryName,
    getCategories: getCategories,
    getCountries: getCountries,
    getChannelsByCountry: getChannelsByCountry,
    getChannelsByCategory: getChannelsByCategory,
    getAll: getAll,
    search: search
  };
})();
