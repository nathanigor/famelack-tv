/* Famelack TV - camada de dados (JSONs publicos de data.famelack.com) */
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};

  var DATA_ROOT = 'https://data.famelack.com/';
  var CACHE_PREFIX = 'flcache:v1:';
  var CACHE_TTL = 6 * 60 * 60 * 1000; // 6 horas
  var MAX_PERSIST = 1300000;          // nao persiste arquivos grandes (all.json)
  var REQUEST_TIMEOUT = 20000;

  // ISO 3166-1 alpha-2 -> alpha-3 para exibir o pais com 3 letras (ex.: BRA) e nao
  // confundir com o codigo de idioma (pt, es, en). Inclui o alias "uk" do catalogo.
  var ALPHA3 = {"ad":"AND","ae":"ARE","af":"AFG","ag":"ATG","ai":"AIA","al":"ALB","am":"ARM","ao":"AGO","aq":"ATA","ar":"ARG","as":"ASM","at":"AUT","au":"AUS","aw":"ABW","ax":"ALA","az":"AZE","ba":"BIH","bb":"BRB","bd":"BGD","be":"BEL","bf":"BFA","bg":"BGR","bh":"BHR","bi":"BDI","bj":"BEN","bl":"BLM","bm":"BMU","bn":"BRN","bo":"BOL","bq":"BES","br":"BRA","bs":"BHS","bt":"BTN","bv":"BVT","bw":"BWA","by":"BLR","bz":"BLZ","ca":"CAN","cc":"CCK","cd":"COD","cf":"CAF","cg":"COG","ch":"CHE","ci":"CIV","ck":"COK","cl":"CHL","cm":"CMR","cn":"CHN","co":"COL","cr":"CRI","cu":"CUB","cv":"CPV","cw":"CUW","cx":"CXR","cy":"CYP","cz":"CZE","de":"DEU","dj":"DJI","dk":"DNK","dm":"DMA","do":"DOM","dz":"DZA","ec":"ECU","ee":"EST","eg":"EGY","eh":"ESH","er":"ERI","es":"ESP","et":"ETH","fi":"FIN","fj":"FJI","fk":"FLK","fm":"FSM","fo":"FRO","fr":"FRA","ga":"GAB","gb":"GBR","gd":"GRD","ge":"GEO","gf":"GUF","gg":"GGY","gh":"GHA","gi":"GIB","gl":"GRL","gm":"GMB","gn":"GIN","gp":"GLP","gq":"GNQ","gr":"GRC","gs":"SGS","gt":"GTM","gu":"GUM","gw":"GNB","gy":"GUY","hk":"HKG","hm":"HMD","hn":"HND","hr":"HRV","ht":"HTI","hu":"HUN","id":"IDN","ie":"IRL","il":"ISR","im":"IMN","in":"IND","io":"IOT","iq":"IRQ","ir":"IRN","is":"ISL","it":"ITA","je":"JEY","jm":"JAM","jo":"JOR","jp":"JPN","ke":"KEN","kg":"KGZ","kh":"KHM","ki":"KIR","km":"COM","kn":"KNA","kp":"PRK","kr":"KOR","kw":"KWT","ky":"CYM","kz":"KAZ","la":"LAO","lb":"LBN","lc":"LCA","li":"LIE","lk":"LKA","lr":"LBR","ls":"LSO","lt":"LTU","lu":"LUX","lv":"LVA","ly":"LBY","ma":"MAR","mc":"MCO","md":"MDA","me":"MNE","mf":"MAF","mg":"MDG","mh":"MHL","mk":"MKD","ml":"MLI","mm":"MMR","mn":"MNG","mo":"MAC","mp":"MNP","mq":"MTQ","mr":"MRT","ms":"MSR","mt":"MLT","mu":"MUS","mv":"MDV","mw":"MWI","mx":"MEX","my":"MYS","mz":"MOZ","na":"NAM","nc":"NCL","ne":"NER","nf":"NFK","ng":"NGA","ni":"NIC","nl":"NLD","no":"NOR","np":"NPL","nr":"NRU","nu":"NIU","nz":"NZL","om":"OMN","pa":"PAN","pe":"PER","pf":"PYF","pg":"PNG","ph":"PHL","pk":"PAK","pl":"POL","pm":"SPM","pn":"PCN","pr":"PRI","ps":"PSE","pt":"PRT","pw":"PLW","py":"PRY","qa":"QAT","re":"REU","ro":"ROU","rs":"SRB","ru":"RUS","rw":"RWA","sa":"SAU","sb":"SLB","sc":"SYC","sd":"SDN","se":"SWE","sg":"SGP","sh":"SHN","si":"SVN","sj":"SJM","sk":"SVK","sl":"SLE","sm":"SMR","sn":"SEN","so":"SOM","sr":"SUR","ss":"SSD","st":"STP","sv":"SLV","sx":"SXM","sy":"SYR","sz":"SWZ","tc":"TCA","td":"TCD","tf":"ATF","tg":"TGO","th":"THA","tj":"TJK","tk":"TKL","tl":"TLS","tm":"TKM","tn":"TUN","to":"TON","tr":"TUR","tt":"TTO","tv":"TUV","tw":"TWN","tz":"TZA","ua":"UKR","ug":"UGA","uk":"GBR","um":"UMI","us":"USA","uy":"URY","uz":"UZB","va":"VAT","vc":"VCT","ve":"VEN","vg":"VGB","vi":"VIR","vn":"VNM","vu":"VUT","wf":"WLF","ws":"WSM","xk":"XKX","ye":"YEM","yt":"MYT","za":"ZAF","zm":"ZMB","zw":"ZWE"};
  function countryCode3(code) {
    var cc = String(code || '').toLowerCase();
    if (!cc) return '';
    return ALPHA3[cc] || cc.toUpperCase();
  }

  var mem = {};        // path -> { t, data }
  var memKeys = [];    // ordem de insercao para o LRU do cache em memoria
  var MEM_MAX = 24;    // maximo de respostas cruas retidas em memoria por sessao
  var inflight = {};   // path -> Promise
  var normAll = {};    // mode -> canais normalizados (all.json)
  var normAllPromise = {};
  var normEnabled = {}; // mode -> { key, list } cache da filtragem por youtubeEnabled()
  var regionNames = null;
  var regionLang = '';
  function ensureRegionNames() {
    var lang = (FL.i18n && FL.i18n.get) ? FL.i18n.get() : 'en';
    if (regionLang === lang && regionNames) return;
    regionLang = lang;
    try {
      var loc = (FL.i18n && FL.i18n.locale) ? FL.i18n.locale() : 'en-US';
      regionNames = new Intl.DisplayNames([loc], { type: 'region' });
    } catch (e) {
      regionNames = null;
    }
  }
  ensureRegionNames();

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
    ensureRegionNames();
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

    var name = String(raw.name == null ? '' : raw.name).trim() || FL.i18n.t('channel.unnamed');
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
    regionLang = '';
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
          reject(new Error(FL.i18n.t('err.timeout')));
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
      { id: 'all', icon: 'tv' },
      { id: 'news', icon: 'news' },
      { id: 'sports', icon: 'trophy' },
      { id: 'movies', icon: 'film' },
      { id: 'series', icon: 'film' },
      { id: 'kids', icon: 'smile' },
      { id: 'animation', icon: 'smile' },
      { id: 'entertainment', icon: 'star' },
      { id: 'music', icon: 'music' },
      { id: 'documentary', icon: 'book' },
      { id: 'general', icon: 'tv' },
      { id: 'religious', icon: 'sun' },
      { id: 'lifestyle', icon: 'heart' },
      { id: 'cooking', icon: 'cup' },
      { id: 'travel', icon: 'compass' },
      { id: 'outdoor', icon: 'compass' },
      { id: 'culture', icon: 'book' },
      { id: 'education', icon: 'book' },
      { id: 'science', icon: 'book' },
      { id: 'family', icon: 'heart' },
      { id: 'comedy', icon: 'smile' },
      { id: 'classic', icon: 'film' },
      { id: 'business', icon: 'briefcase' },
      { id: 'auto', icon: 'car' },
      { id: 'weather', icon: 'sun' },
      { id: 'legislative', icon: 'briefcase' },
      { id: 'shop', icon: 'bag' },
      { id: 'top-news', icon: 'news' },
      { id: 'relax', icon: 'heart' },
      { id: 'show', icon: 'star' }
    ],
    radio: [
      { id: 'all', icon: 'radio' },
      { id: 'news', icon: 'news' },
      { id: 'talk', icon: 'chat' },
      { id: 'sports', icon: 'trophy' },
      { id: 'politics', icon: 'news' },
      { id: 'hits', icon: 'music' },
      { id: 'pop', icon: 'music' },
      { id: 'rock', icon: 'music' },
      { id: 'hip-hop', icon: 'music' },
      { id: 'soul', icon: 'music' },
      { id: 'electronic', icon: 'music' },
      { id: 'country', icon: 'music' },
      { id: 'latin', icon: 'music' },
      { id: 'metal', icon: 'music' },
      { id: 'indie', icon: 'music' },
      { id: 'jazz', icon: 'music' },
      { id: 'blues', icon: 'music' },
      { id: 'classical', icon: 'music' },
      { id: 'reggae', icon: 'music' },
      { id: 'folk', icon: 'music' },
      { id: 'schlager', icon: 'music' },
      { id: '70s', icon: 'music' },
      { id: '80s', icon: 'music' },
      { id: '90s', icon: 'music' },
      { id: 'oldies', icon: 'music' },
      { id: 'chill', icon: 'music' },
      { id: 'easy-listening', icon: 'music' },
      { id: 'christmas', icon: 'star' },
      { id: 'lgbtq', icon: 'heart' },
      { id: 'religious', icon: 'sun' }
    ]
  };

  function getCategories(mode) {
    var m = CATEGORIES[mode] ? mode : 'tv';
    var src = CATEGORIES[m];
    var out = [];
    for (var i = 0; i < src.length; i++) {
      out.push({ id: src[i].id, icon: src[i].icon, label: FL.i18n.t('cat.' + m + '.' + src[i].id) });
    }
    return out;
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
      out.sort(function (a, b) { return a.name.localeCompare(b.name, FL.i18n.locale()); });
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
      function byName(a, b) { return a.name.localeCompare(b.name, FL.i18n.locale()); }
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
    countryCode3: countryCode3,
    getCategories: getCategories,
    getCountries: getCountries,
    getChannelsByCountry: getChannelsByCountry,
    getChannelsByCategory: getChannelsByCategory,
    getAll: getAll,
    search: search
  };
})();
