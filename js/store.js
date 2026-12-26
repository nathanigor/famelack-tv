/* Famelack TV - favoritos e historico (localStorage) */
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};
  var K_FAV = 'fl:v1:favorites';
  var K_REC = 'fl:v1:recent';
  var MAX_FAV = 120;
  var MAX_RECENT = 30;

  function read(key) {
    try {
      var arr = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function write(key, arr) {
    try { localStorage.setItem(key, JSON.stringify(arr)); } catch (e) { /* sem espaco */ }
  }

  function slim(ch) {
    return {
      id: ch.id,
      name: ch.name,
      country: ch.country || '',
      languages: Array.isArray(ch.languages) ? ch.languages.slice() : [],
      streams: Array.isArray(ch.streams) ? ch.streams.slice() : [],
      youtube: Array.isArray(ch.youtube) ? ch.youtube.slice() : [],
      geo: !!ch.geo
    };
  }

  /* Canais somente-YouTube (ou sem fonte) nao aparecem enquanto o YouTube estiver desativado. */
  function enabled(ch) {
    try {
      if (FL.api && typeof FL.api.isChannelEnabled === 'function') return FL.api.isChannelEnabled(ch);
    } catch (e) {}
    return !!ch;
  }

  /* favoritos: [{ mode, channel, t }] */
  function favorites(mode) {
    return read(K_FAV)
      .filter(function (e) { return e && e.mode === mode && e.channel && enabled(e.channel); })
      .sort(function (a, b) { return (b.t || 0) - (a.t || 0); })
      .map(function (e) { return e.channel; });
  }

  function isFavorite(mode, id) {
    var arr = read(K_FAV);
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].mode === mode && arr[i].channel && arr[i].channel.id === id) return true;
    }
    return false;
  }

  /* retorna true se adicionou, false se removeu */
  function toggleFavorite(mode, ch) {
    if (!ch || !ch.id) return false;
    var arr = read(K_FAV);
    var idx = -1;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].mode === mode && arr[i].channel && arr[i].channel.id === ch.id) { idx = i; break; }
    }
    if (idx >= 0) {
      arr.splice(idx, 1);
      write(K_FAV, arr);
      return false;
    }
    arr.unshift({ mode: mode, channel: slim(ch), t: Date.now() });
    if (arr.length > MAX_FAV) arr = arr.slice(0, MAX_FAV);
    write(K_FAV, arr);
    return true;
  }

  /* recentes: [{ mode, channel, t }] */
  function recent(mode) {
    return read(K_REC)
      .filter(function (e) { return e && e.mode === mode && e.channel && enabled(e.channel); })
      .sort(function (a, b) { return (b.t || 0) - (a.t || 0); })
      .slice(0, MAX_RECENT)
      .map(function (e) { return e.channel; });
  }

  function pushRecent(mode, ch) {
    if (!ch || !ch.id) return;
    var arr = read(K_REC).filter(function (e) {
      return !(e && e.mode === mode && e.channel && e.channel.id === ch.id);
    });
    arr.unshift({ mode: mode, channel: slim(ch), t: Date.now() });
    // no maximo MAX_RECENT por modo
    var out = [];
    var counts = {};
    for (var i = 0; i < arr.length; i++) {
      var e = arr[i];
      if (!e || !e.mode) continue;
      counts[e.mode] = (counts[e.mode] || 0) + 1;
      if (counts[e.mode] <= MAX_RECENT) out.push(e);
    }
    write(K_REC, out);
  }

  /* ultima fonte que funcionou em cada canal (para sintonizar mais rapido e evitar URL morta) */
  var K_SRC = 'fl:v1:lastsource';
  function readSrc() {
    try {
      var o = JSON.parse(localStorage.getItem(K_SRC) || '{}');
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }
  function lastSource(mode, id) {
    if (!id) return '';
    var o = readSrc();
    return o[mode + ':' + id] || '';
  }
  function setLastSource(mode, id, key) {
    if (!id || !key) return;
    var o = readSrc();
    o[mode + ':' + id] = key;
    var keys = Object.keys(o);
    if (keys.length > 600) {
      for (var i = 0; i < 150; i++) delete o[keys[i]];
    }
    try { localStorage.setItem(K_SRC, JSON.stringify(o)); } catch (e) {}
  }

  /* Saude das fontes (v1.12.0): URL direta que falhou antes de tocar, numa sintonia em que outra
     fonte funcionou, fica marcada por 24 h e vai para o fim da lista nas proximas sintunias.
     Se a mesma URL tocar depois, a marca e limpa; se todas falharem (ex.: sem internet), nada e
     marcado porque so persistimos as falhas quando alguma fonte do canal comeca a tocar. */
  var K_HEALTH = 'fl:v1:srcfail';
  var HEALTH_TTL = 24 * 60 * 60 * 1000;
  var MAX_HEALTH_CH = 400;
  function readHealth() {
    try {
      var o = JSON.parse(localStorage.getItem(K_HEALTH) || '{}');
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }
  function writeHealth(o) {
    try { localStorage.setItem(K_HEALTH, JSON.stringify(o)); } catch (e) {}
  }
  function pruneHealth(o, now) {
    var changed = false;
    var chs = Object.keys(o);
    for (var c = 0; c < chs.length; c++) {
      var m = o[chs[c]];
      if (!m || typeof m !== 'object') { delete o[chs[c]]; changed = true; continue; }
      var keys = Object.keys(m), any = false;
      for (var k = 0; k < keys.length; k++) {
        var ts = Number(m[keys[k]]);
        if (!(ts > 0) || now - ts > HEALTH_TTL) { delete m[keys[k]]; changed = true; }
        else any = true;
      }
      if (!any) { delete o[chs[c]]; changed = true; }
    }
    if (chs.length > MAX_HEALTH_CH) {
      var arr = Object.keys(o).map(function (id) {
        var mk = Object.keys(o[id]), mx = 0;
        for (var i = 0; i < mk.length; i++) mx = Math.max(mx, Number(o[id][mk[i]]) || 0);
        return { id: id, t: mx };
      }).sort(function (a, b) { return a.t - b.t; });
      for (var r = 0; r < arr.length - MAX_HEALTH_CH; r++) delete o[arr[r].id];
      changed = true;
    }
    return changed;
  }
  function failedSources(mode, id) {
    if (!id) return {};
    var o = readHealth();
    if (pruneHealth(o, Date.now())) writeHealth(o);
    var m = o[mode + ':' + id];
    return (m && typeof m === 'object') ? m : {};
  }
  function markSourceFail(mode, id, key) {
    if (!id || !key) return;
    var o = readHealth(), now = Date.now();
    pruneHealth(o, now);
    var ck = mode + ':' + id;
    var m = (o[ck] && typeof o[ck] === 'object') ? o[ck] : {};
    m[key] = now;
    o[ck] = m;
    writeHealth(o);
  }
  function clearSourceFail(mode, id, key) {
    if (!id || !key) return;
    var o = readHealth(), ck = mode + ':' + id, m = o[ck];
    if (!m || typeof m !== 'object' || !m[key]) return;
    delete m[key];
    if (Object.keys(m).length) o[ck] = m; else delete o[ck];
    writeHealth(o);
  }

  function clearUserData() {
    try {
      localStorage.removeItem(K_FAV);
      localStorage.removeItem(K_REC);
      localStorage.removeItem(K_SRC);
      localStorage.removeItem(K_HEALTH);
    } catch (e) {}
  }

  FL.store = {
    favorites: favorites,
    isFavorite: isFavorite,
    toggleFavorite: toggleFavorite,
    recent: recent,
    pushRecent: pushRecent,
    lastSource: lastSource,
    setLastSource: setLastSource,
    failedSources: failedSources,
    markSourceFail: markSourceFail,
    clearSourceFail: clearSourceFail,
    clearUserData: clearUserData
  };
})();
