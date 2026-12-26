/* Famelack TV - resolvedor do YouTube sem hospedagem propria.
 *
 * Como funciona: consulta instancias publicas do Invidious (api.invidious.io) e, como alternativa,
 * instancias publicas do Piped. Pede os dados do video e toca a URL HLS (ou MP4) direto no
 * AVPlay/HTML5 do app. Nada e hospedado por nos.
 *
 * Resiliencia (v1.8.0): corrida "hedged" em paralelo (no maximo 3 requisicoes ativas, 4 hosts por
 * resolucao, orcamento total de 12 s), preferencia persistida por provedor+host, cooldown de hosts
 * com falha de transporte, cache por video limitado pelo expire da URL e cancelamento das
 * requisicoes perdedoras via AbortController.
 */
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};

  var INSTANCES_URL = 'https://api.invidious.io/instances.json?sort_by=health';
  var PIPED_LIST_URL = 'https://piped-instances.kavin.rocks/';
  var LS_INSTANCES = 'flyt:v1:instances';
  var LS_PIPED = 'flyt:v1:piped';
  var LS_PREF = 'flyt:v1:preferred';
  var INSTANCES_TTL = 6 * 60 * 60 * 1000;   // lista de instancias vale 6 h
  var VIDEO_CACHE_TTL = 30 * 60 * 1000;     // resolucao vale ate 30 min (ou o expire da URL)
  var NEGATIVE_TTL = 2500;                  // "nao deu" fica em cache so 2,5 s (Tentar novamente resolve de novo)
  var LIST_TIMEOUT = 6000;
  var REQUEST_TIMEOUT = 6500;
  var HEDGE_DELAY_MS = 1200;                // espera antes de disparar a proxima instancia em paralelo
  var MAX_PARALLEL = 3;
  var MAX_HOSTS = 4;
  var RESOLVE_BUDGET_MS = 12000;
  var PIPED_RESERVE_MS = 3000;              // parte do orcamento guardada para a fase Piped se o Invidious falhar
  var EMPTY_RETRY_DELAY = 250;
  var MAX_SOFT_RETRIES = 2;
  var FAIL_COOLDOWN = 90 * 1000;
  var FALLBACK_INVIDIOUS = ['yt.chocolatemoo53.com'];
  var FALLBACK_PIPED = ['pipedapi.kavin.rocks', 'pipedapi.adminforge.de'];

  var memCache = {};      // videoId -> { exp, sources, meta }
  var negCache = {};      // videoId -> exp
  var inflight = {};      // videoId -> Promise
  var invidiousList = null;   // { t, entries: [{provider, host}] }
  var pipedList = null;
  var invidiousInflight = null;
  var pipedInflight = null;
  var cooldown = {};      // "provider|host" -> until
  var preferred = readPreferred();  // { provider, host }
  var last = null;        // metadados da ultima resolucao (diagnostico)

  /* ------------------------------------------------------------- helpers */

  function config() {
    try { return window.FL_CONFIG || {}; } catch (e) { return {}; }
  }

  function enabled() {
    var cfg = config();
    return cfg.ytResolver !== false;
  }

  function videoId(url) {
    var u = String(url || '');
    var m;
    m = /\/embed\/([A-Za-z0-9_-]{6,})/.exec(u);
    if (m) return m[1];
    m = /[?&]v=([A-Za-z0-9_-]{6,})/.exec(u);
    if (m) return m[1];
    m = /youtu\.be\/([A-Za-z0-9_-]{6,})/.exec(u);
    if (m) return m[1];
    m = /\/live\/([A-Za-z0-9_-]{6,})/.exec(u);
    if (m) return m[1];
    m = /\/shorts\/([A-Za-z0-9_-]{6,})/.exec(u);
    if (m) return m[1];
    return '';
  }

  function cleanHost(h) {
    return String(h || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  }

  function cleanProvider(p) {
    return p === 'piped' ? 'piped' : 'invidious';
  }

  function entryKey(e) { return e.provider + '|' + e.host; }

  function absUrl(host, u) {
    var s = String(u || '');
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.charAt(0) === '/') return 'https://' + host + s;
    return '';
  }

  function readJson(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var o = JSON.parse(raw);
      return (o && typeof o === 'object') ? o : null;
    } catch (e) { return null; }
  }

  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  function readPreferred() {
    var o = readJson(LS_PREF);
    if (!o) return { provider: '', host: '' };
    // formato antigo (v1.2): { host, t } -> assume Invidious
    var provider = o.provider ? cleanProvider(o.provider) : 'invidious';
    var host = cleanHost(o.host);
    return host ? { provider: provider, host: host } : { provider: '', host: '' };
  }

  function setPreferred(provider, host) {
    provider = cleanProvider(provider);
    host = cleanHost(host);
    if (!host) return;
    preferred = { provider: provider, host: host };
    writeJson(LS_PREF, { provider: provider, host: host, t: Date.now() });
  }

  function sleepMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  // GET JSON com timeout e cancelamento externo. Devolve uma Promise com metodo .abort().
  function requestJson(url, timeoutMs) {
    var done = false;
    var ctrl = null;
    try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
    var timer = null;
    var settleReject = null;
    var p = new Promise(function (resolve, reject) {
      settleReject = reject;
      function finish(err, val) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) reject(err); else resolve(val);
      }
      timer = setTimeout(function () {
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        finish(new Error('timeout'));
      }, Math.max(1, timeoutMs));
      var opts = { method: 'GET', mode: 'cors', cache: 'no-store', headers: { 'Accept': 'application/json' } };
      if (ctrl) opts.signal = ctrl.signal;
      try {
        fetch(url, opts).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (j) {
          finish(null, j);
        }, function (err) {
          finish(err || new Error('fetch'));
        });
      } catch (e) {
        finish(e || new Error('fetch'));
      }
    });
    p.abort = function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { if (ctrl) ctrl.abort(); } catch (e) {}
      if (settleReject) { try { settleReject(new Error('aborted')); } catch (e) {} }
    };
    return p;
  }

  function fetchJson(url, timeoutMs) {
    return requestJson(url, timeoutMs);
  }

  /* ---------------------------------------------------- listas de instancias */

  function normalizeEntries(arr, provider) {
    var out = [];
    var seen = {};
    function push(host) {
      host = cleanHost(host);
      if (!host) return;
      var k = provider + '|' + host;
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ provider: provider, host: host });
    }
    (arr || []).forEach(function (e) { if (e) push(e.host || e); });
    return out;
  }

  function fetchInvidiousList() {
    var now = Date.now();
    if (invidiousList && (now - invidiousList.t) < INSTANCES_TTL) return Promise.resolve(invidiousList.entries);
    var stored = readJson(LS_INSTANCES);
    if (stored && Array.isArray(stored.hosts) && (now - stored.t) < INSTANCES_TTL) {
      invidiousList = { t: stored.t, entries: normalizeEntries(stored.hosts, 'invidious') };
      return Promise.resolve(invidiousList.entries);
    }
    if (stored && Array.isArray(stored.entries) && (now - stored.t) < INSTANCES_TTL) {
      invidiousList = { t: stored.t, entries: normalizeEntries(stored.entries, 'invidious') };
      return Promise.resolve(invidiousList.entries);
    }
    if (invidiousInflight) return invidiousInflight;
    var hosts = [];
    function push(h) { h = cleanHost(h); if (h && hosts.indexOf(h) === -1) hosts.push(h); }
    FALLBACK_INVIDIOUS.forEach(push);
    invidiousInflight = fetchJson(INSTANCES_URL, LIST_TIMEOUT).then(function (arr) {
      if (Array.isArray(arr)) {
        for (var i = 0; i < arr.length; i++) {
          var entry = arr[i];
          if (!entry || !entry.length) continue;
          var info = entry[1] || {};
          if (info.type !== 'https' && info.type !== 'http') continue;
          // So instancias com a API habilitada: as demais respondem "Endpoint disabled"/bot check
          // e so fariam a resolucao de um video sem stream demorar varios segundos.
          if (info.api !== true) continue;
          var host = cleanHost(entry[0]);
          if (info.uri) { try { host = cleanHost(new URL(info.uri).host); } catch (e) {} }
          if (host) push(host);
        }
      }
    }).catch(function () {
      // usa cache vencido se existir
      if (stored && Array.isArray(stored.hosts)) stored.hosts.forEach(push);
    }).then(function () {
      var entries = normalizeEntries(hosts, 'invidious');
      invidiousList = { t: Date.now(), entries: entries };
      writeJson(LS_INSTANCES, { t: invidiousList.t, entries: entries });
      invidiousInflight = null;
      return entries;
    });
    return invidiousInflight;
  }

  function fetchPipedList() {
    var now = Date.now();
    if (pipedList && (now - pipedList.t) < INSTANCES_TTL) return Promise.resolve(pipedList.entries);
    var stored = readJson(LS_PIPED);
    if (stored && Array.isArray(stored.entries) && (now - stored.t) < INSTANCES_TTL) {
      pipedList = { t: stored.t, entries: normalizeEntries(stored.entries, 'piped') };
      return Promise.resolve(pipedList.entries);
    }
    if (pipedInflight) return pipedInflight;
    var hosts = [];
    function push(h) { h = cleanHost(h); if (h && hosts.indexOf(h) === -1) hosts.push(h); }
    FALLBACK_PIPED.forEach(push);
    pipedInflight = fetchJson(PIPED_LIST_URL, LIST_TIMEOUT).then(function (arr) {
      if (Array.isArray(arr)) {
        for (var i = 0; i < arr.length; i++) {
          var info = arr[i] || {};
          var host = '';
          if (info.api_url) { try { host = cleanHost(new URL(info.api_url).host); } catch (e) { host = cleanHost(info.api_url); } }
          if (!host && info.urls && info.urls[0]) { try { host = cleanHost(new URL(info.urls[0]).host); } catch (e) {} }
          if (host) push(host);
        }
      }
    }).catch(function () {}).then(function () {
      var entries = normalizeEntries(hosts, 'piped');
      pipedList = { t: Date.now(), entries: entries };
      writeJson(LS_PIPED, { t: pipedList.t, entries: entries });
      pipedInflight = null;
      return entries;
    });
    return pipedInflight;
  }

  // Fase 1: preferida (qualquer provedor) + Invidious. Nao baixa a lista do Piped aqui.
  function listInvidiousCandidates() {
    return fetchInvidiousList().catch(function () { return normalizeEntries(FALLBACK_INVIDIOUS, 'invidious'); })
      .then(function (entries) {
        var invE = normalizeEntries(entries, 'invidious');
        var out = [];
        var seen = {};
        function push(e) {
          if (!e || !e.host) return;
          var k = entryKey(e);
          if (seen[k]) return;
          seen[k] = 1;
          out.push({ provider: cleanProvider(e.provider), host: cleanHost(e.host) });
        }
        if (preferred.host) push(preferred);
        invE.forEach(push);
        return out;
      });
  }

  // Fase 2 (so quando o Invidious falha): a lista publica do Piped so e buscada aqui.
  function listPipedCandidates() {
    return fetchPipedList().catch(function () { return normalizeEntries(FALLBACK_PIPED, 'piped'); })
      .then(function (entries) {
        var pipE = normalizeEntries(entries, 'piped');
        var out = [];
        var seen = {};
        function push(e) {
          if (!e || !e.host) return;
          var k = entryKey(e);
          if (seen[k]) return;
          seen[k] = 1;
          out.push({ provider: cleanProvider(e.provider), host: cleanHost(e.host) });
        }
        if (preferred.host && preferred.provider === 'piped') push(preferred);
        pipE.forEach(push);
        return out;
      });
  }

  // Ordena candidatos: frescos primeiro (preferida ja vem na frente), hosts em cooldown no fim.
  function orderForRace(all, now) {
    var fresh = [], cooling = [], seen = {};
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (!e || !e.host) continue;
      var k = entryKey(e);
      if (seen[k]) continue;
      seen[k] = 1;
      if (cooldown[k] && cooldown[k] > now) cooling.push(e);
      else fresh.push(e);
    }
    return fresh.concat(cooling).slice(0, 12);
  }

  // Poda entradas expiradas dos caches em memoria (chamado a cada resolve; custo desprezivel).
  function pruneCaches(now) {
    var k;
    for (k in memCache) { if (memCache[k] && now >= memCache[k].exp) delete memCache[k]; }
    for (k in negCache) { if (now >= negCache[k]) delete negCache[k]; }
  }

  // Limita uma promessa (ex.: busca da lista Piped) ao tempo restante do orcamento.
  function boundedList(promise, ms, fallback) {
    return new Promise(function (resolve) {
      var done = false;
      var t = setTimeout(function () { if (done) return; done = true; resolve(fallback); }, Math.max(50, ms));
      promise.then(function (v) {
        if (done) return;
        done = true; clearTimeout(t); resolve(v);
      }, function () {
        if (done) return;
        done = true; clearTimeout(t); resolve(fallback);
      });
    });
  }

  /* ------------------------------------------------------------- consulta */

  function invidiousRequest(host, id) {
    var raw = fetchJson('https://' + host + '/api/v1/videos/' + encodeURIComponent(id), REQUEST_TIMEOUT);
    var p = raw.then(function (j) {
      if (!j || typeof j !== 'object') return { ok: false, transport: true };
      var hasData = j.title || j.hlsUrl || (j.formatStreams && j.formatStreams.length) || (j.adaptiveFormats && j.adaptiveFormats.length) || j.liveNow === true;
      if (!hasData) return { ok: false, transport: true };
      return { ok: true, json: j };
    }, function () {
      return { ok: false, transport: true };
    });
    p.abort = function () { try { raw.abort(); } catch (e) {} };
    return p;
  }

  function pipedRequest(host, id) {
    var raw = fetchJson('https://' + host + '/streams/' + encodeURIComponent(id), REQUEST_TIMEOUT);
    var p = raw.then(function (j) {
      if (!j || typeof j !== 'object') return { ok: false, transport: true };
      // Piped devolve { error, message } para video indisponivel/erro de extracao (instancia viva).
      var list = (j.videoStreams && j.videoStreams.length) || j.hls;
      if (j.error || j.message) {
        if (!list) return { ok: false, transport: false };
      }
      if (!list && !j.title) return { ok: false, transport: true };
      return { ok: true, json: j };
    }, function () {
      return { ok: false, transport: true };
    });
    p.abort = function () { try { raw.abort(); } catch (e) {} };
    return p;
  }

  function pushProgressive(out, seen, host, f) {
    var url = absUrl(host, f.url);
    if (!url) return;
    var h = parseInt(f.height, 10) || parseInt(String(f.qualityLabel || f.quality || '').replace(/[^0-9]/g, ''), 10) || 0;
    out.push({ item: { kind: 'progressive', url: url }, h: h, bitrate: Number(f.bitrate) || 0 });
  }

  function pickSourcesInvidious(host, j) {
    var out = [];
    var seen = {};
    if (j && j.hlsUrl) {
      var hls = absUrl(host, j.hlsUrl);
      if (hls) { seen[hls] = 1; out.push({ kind: 'hls', url: hls }); }
    }
    var fs = (j && Array.isArray(j.formatStreams)) ? j.formatStreams : [];
    var mp4 = [];
    for (var i = 0; i < fs.length; i++) {
      var f = fs[i];
      if (!f || !f.url) continue;
      if (String(f.type || '').toLowerCase().indexOf('video/mp4') === -1) continue;
      pushProgressive(mp4, seen, host, f);
    }
    // pushProgressive empilha objetos {item,h,bitrate}; conclui os 2 melhores
    var cands = mp4;
    cands.sort(function (a, b) { return (b.h - a.h) || (b.bitrate - a.bitrate); });
    for (var k = 0; k < cands.length && k < 2; k++) {
      var item = cands[k].item;
      if (!item || !item.url || seen[item.url]) continue;
      seen[item.url] = 1;
      out.push(item);
    }
    return out;
  }

  function pickSourcesPiped(host, j) {
    var out = [];
    var seen = {};
    if (j && j.hls) {
      var hls = absUrl(host, j.hls);
      if (hls) { seen[hls] = 1; out.push({ kind: 'hls', url: hls }); }
    }
    var vs = (j && Array.isArray(j.videoStreams)) ? j.videoStreams : [];
    var cands = [];
    for (var i = 0; i < vs.length; i++) {
      var f = vs[i];
      if (!f || !f.url || f.videoOnly === true) continue;
      var mime = String(f.mimeType || f.type || '').toLowerCase();
      if (mime && mime.indexOf('video/mp4') === -1) continue;
      pushProgressive(cands, seen, host, f);
    }
    cands.sort(function (a, b) { return (b.h - a.h) || (b.bitrate - a.bitrate); });
    for (var k = 0; k < cands.length && k < 2; k++) {
      var item = cands[k].item;
      if (!item || !item.url || seen[item.url]) continue;
      seen[item.url] = 1;
      out.push(item);
    }
    return out;
  }

  function parseExpire(url) {
    var s = String(url || '');
    var m = /\/expire\/(\d+)/.exec(s);
    if (m) return parseInt(m[1], 10);
    m = /[?&]expire=(\d+)/.exec(s);
    return m ? parseInt(m[1], 10) : 0;
  }

  function metaOfResult(cand, j) {
    return {
      provider: cand.provider,
      title: j.title || '',
      author: j.author || j.uploader || '',
      live: !!(j.liveNow || j.livestream)
    };
  }

  // Resolve um video com corrida hedged entre os candidatos de uma fase.
  function runRace(cands, id, startedAt, hostOffset, deadlineAt) {
    hostOffset = hostOffset || 0;
    return new Promise(function (resolve) {
      var settled = false;
      var launched = 0;
      var active = {};       // "provider|host" -> { abort }
      var activeCount = 0;
      var hedgeTimer = null;
      var budgetTimer = null;
      var softRetry = [];    // candidatos que responderam vazio (tentativa extra curta)
      var softRetriesLeft = MAX_SOFT_RETRIES;
      var softTimer = null;
      var cap = Math.min(cands.length, MAX_HOSTS);

      function cleanup() {
        clearTimeout(hedgeTimer); hedgeTimer = null;
        clearTimeout(budgetTimer); budgetTimer = null;
        clearTimeout(softTimer); softTimer = null;
        Object.keys(active).forEach(function (k) {
          var a = active[k];
          if (a && a.abort) { try { a.abort(); } catch (e) {} }
        });
        active = {};
        activeCount = 0;
      }

      function finish(result, extra) {
        if (settled) return;
        settled = true;
        cleanup();
        if (!result) {
          last = { ok: false, ms: Date.now() - startedAt, hostsTried: hostOffset + launched };
          resolve(null);
          return;
        }
        var now = Date.now();
        var info = {
          ok: true,
          provider: result.cand.provider,
          instance: result.cand.host,
          ms: now - startedAt,
          hostsTried: hostOffset + launched,
          hedged: hostOffset > 0 || launched > 1 || !!(extra && extra.retry)
        };
        last = info;
        resolve({
          videoId: id,
          instance: info.instance,
          provider: info.provider,
          ms: info.ms,
          cached: false,
          hedged: info.hedged,
          title: result.json.title || '',
          author: result.json.author || result.json.uploader || '',
          live: !!(result.json.liveNow || result.json.livestream),
          sources: result.sources
        });
      }

      function armHedge() {
        if (settled) return;
        clearTimeout(hedgeTimer); hedgeTimer = null;
        if (launched >= cap || activeCount >= MAX_PARALLEL) return;
        hedgeTimer = setTimeout(function () {
          hedgeTimer = null;
          launch();
        }, HEDGE_DELAY_MS);
      }

      function maybeRetryOrFinish() {
        if (settled) return;
        if (launched >= cap) {
          if (activeCount === 0) {
            if (softRetry.length && softRetriesLeft > 0) {
              var c = softRetry.shift();
              softRetriesLeft--;
              softTimer = setTimeout(function () {
                softTimer = null;
                if (settled) return;
                startHost(c, true);
              }, EMPTY_RETRY_DELAY);
              return;
            }
            finish(null);
          }
          return;
        }
        launch();
      }

      function launch() {
        if (settled) return;
        if (launched >= cap) { maybeRetryOrFinish(); return; }
        if (activeCount >= MAX_PARALLEL) return;
        clearTimeout(hedgeTimer); hedgeTimer = null;
        var cand = cands[launched++];
        startHost(cand, false);
        armHedge();
      }

      function startHost(cand, isRetry) {
        if (settled) return;
        var key = entryKey(cand);
        // se o mesmo host ja esta ativo, nao duplica
        if (active[key]) return;
        var request = cand.provider === 'piped' ? pipedRequest(cand.host, id) : invidiousRequest(cand.host, id);
        active[key] = { abort: request.abort };
        activeCount++;
        request.then(function (r) {
          if (settled) return;
          if (active[key]) { delete active[key]; activeCount--; }
          if (r && r.ok) {
            var j = r.json;
            var sources = cand.provider === 'piped' ? pickSourcesPiped(cand.host, j) : pickSourcesInvidious(cand.host, j);
            if (sources.length) {
              cooldown[key] = 0;
              setPreferred(cand.provider, cand.host);
              var now = Date.now();
              var ttl = VIDEO_CACHE_TTL;
              var exp = parseExpire(sources[0].url);
              if (exp) {
                var until = exp * 1000 - 60000 - now;
                if (until > 0) ttl = Math.min(ttl, until);
                else ttl = NEGATIVE_TTL;
              }
              var meta = metaOfResult(cand, j);
              meta.provider = cand.provider;
              meta.instance = cand.host;
              memCache[id] = { exp: now + Math.max(NEGATIVE_TTL, ttl), sources: sources, meta: meta };
              finish({ cand: cand, json: j, sources: sources }, { retry: isRetry });
              return;
            }
            // instancia viva, mas sem stream deste video: tenta de novo mais tarde (sem cooldown)
            if (softRetriesLeft > 0) softRetry.push(cand);
          } else if (r && r.transport) {
            cooldown[key] = Date.now() + FAIL_COOLDOWN;
          } else {
            // erro de conteudo da instancia (ex.: video indisponivel): sem cooldown, tenta outro host
            if (softRetriesLeft > 0) softRetry.push(cand);
          }
          // falhou: se ainda ha espaco em paralelo, adianta o proximo host; senao, espera o hedge
          if (settled) return;
          if (launched < cap && activeCount < MAX_PARALLEL) {
            launch();
          } else if (activeCount === 0) {
            maybeRetryOrFinish();
          } else if (!hedgeTimer) {
            armHedge();
          }
        }, function () {
          // requestJson nunca rejeita com .then(error) porque requestVideo ja converte; fallback defensivo
          if (settled) return;
          if (active[key]) { delete active[key]; activeCount--; }
          cooldown[key] = Date.now() + FAIL_COOLDOWN;
          if (launched < cap && activeCount < MAX_PARALLEL) launch();
          else if (activeCount === 0) maybeRetryOrFinish();
        });
      }

      var deadline = deadlineAt || (startedAt + RESOLVE_BUDGET_MS);
      budgetTimer = setTimeout(function () {
        finish(null);
      }, Math.max(150, deadline - Date.now()));

      if (!cands.length) { finish(null); return; }
      launch();
    });
  }

  function resolve(videoIdArg, opts) {
    var id = String(videoIdArg || '');
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return Promise.resolve(null);
    var force = !!(opts && opts.force);   // "Tentar novamente" ignora o cache negativo curto e cooldowns
    var now = Date.now();
    pruneCaches(now);
    var c = memCache[id];
    if (c && now < c.exp && c.sources && c.sources.length) {
      var meta = c.meta || {};
      return Promise.resolve({
        videoId: id,
        cached: true,
        instance: meta.instance || '',
        provider: meta.provider || '',
        title: meta.title || '',
        author: meta.author || '',
        live: !!meta.live,
        ms: 0,
        hedged: false,
        sources: c.sources
      });
    }
    if (!force && negCache[id] && now < negCache[id]) return Promise.resolve(null);
    if (inflight[id]) return inflight[id];
    if (!enabled()) return Promise.resolve(null);
    if (force) cooldown = {};
    var startedAt = Date.now();

    var p = listInvidiousCandidates().then(function (invAll) {
      // Fase 1: Invidious (com a preferida). Guarda PIPED_RESERVE_MS do orcamento para o Piped.
      var order = orderForRace(invAll, Date.now());
      var deadline1 = startedAt + (RESOLVE_BUDGET_MS - PIPED_RESERVE_MS);
      return runRace(order, id, startedAt, 0, deadline1);
    }).then(function (res) {
      if (res) return res;
      // Fase 2: so aqui a lista do Piped e buscada/cacheada. Se o orcamento acabou, desiste.
      var remaining = startedAt + RESOLVE_BUDGET_MS - Date.now();
      if (remaining <= 500) return null;
      var triedFirst = (last && last.hostsTried) || 0;
      var fallbackCands = normalizeEntries(FALLBACK_PIPED, 'piped');
      return boundedList(listPipedCandidates(), Math.min(remaining - 400, LIST_TIMEOUT), fallbackCands).then(function (pipedAll) {
        var order = orderForRace(pipedAll, Date.now());
        if (!order.length) return null;
        return runRace(order, id, startedAt, triedFirst, startedAt + RESOLVE_BUDGET_MS);
      });
    }).then(function (res) {
      if (!res) {
        negCache[id] = Date.now() + NEGATIVE_TTL;
        if (!last || last.ok !== false) last = { ok: false, ms: Date.now() - startedAt, hostsTried: last ? last.hostsTried : 0 };
        else last.ms = Date.now() - startedAt;
      }
      return res;
    }, function () {
      negCache[id] = Date.now() + NEGATIVE_TTL;
      last = { ok: false, ms: Date.now() - startedAt, hostsTried: 0 };
      return null;
    }).then(function (res) {
      delete inflight[id];
      return res;
    });
    inflight[id] = p;
    return p;
  }

  function clearCache() {
    memCache = {};
    negCache = {};
    inflight = {};
    cooldown = {};
    invidiousList = null;
    pipedList = null;
    invidiousInflight = null;
    pipedInflight = null;
    preferred = { provider: '', host: '' };
    last = null;
    try {
      localStorage.removeItem(LS_INSTANCES);
      localStorage.removeItem(LS_PIPED);
      localStorage.removeItem(LS_PREF);
    } catch (e) {}
  }

  FL.yt = {
    enabled: enabled,
    videoId: videoId,
    resolve: resolve,
    clearCache: clearCache,
    lastResolve: function () { return last ? JSON.parse(JSON.stringify(last)) : null; },
    // usado apenas por testes/depuracao
    _clearCache: function () { memCache = {}; negCache = {}; cooldown = {}; last = null; },
    _state: function () {
      var prefs = preferred;
      return { preferred: prefs.host ? prefs.provider + '|' + prefs.host : '', provider: prefs.provider, host: prefs.host, cooldown: cooldown, list: invidiousList, piped: pipedList, last: last };
    }
  };
})();
