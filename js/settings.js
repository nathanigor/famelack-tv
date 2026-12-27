/* Famelack TV - preferencias do usuario e timer de sono (localStorage) */
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};
  var KEY = 'fl:v1:settings';

  var BUFFERS = {
    rapido: { play: 2, resume: 6, get label() { return FL.i18n.t('buffer.rapido'); } },
    padrao: { play: 4, resume: 10, get label() { return FL.i18n.t('buffer.padrao'); } },
    folgado: { play: 6, resume: 15, get label() { return FL.i18n.t('buffer.folgado'); } }
  };
  var BUFFER_OPTS = ['rapido', 'padrao', 'folgado'];
  var TUNE_OPTS = [8, 15, 25];
  var WATCH_OPTS = [6, 9, 15];
  // Perfis de conexao (v1.11.0): aplicam buffer + tempo de sintonia + watchdog de uma vez.
  // 'personalizado' e derivado quando o usuario altera um dos tres controles individualmente.
  var CONN_PROFILES = {
    equilibrado: { bufferPreset: 'padrao', tuneSec: 15, watchdogSec: 9, get label() { return FL.i18n.t('conn.equilibrado'); } },
    rapido: { bufferPreset: 'rapido', tuneSec: 8, watchdogSec: 6, get label() { return FL.i18n.t('conn.rapido'); } },
    estavel: { bufferPreset: 'folgado', tuneSec: 15, watchdogSec: 6, get label() { return FL.i18n.t('conn.estavel'); } }
  };
  var CONN_OPTS = ['equilibrado', 'rapido', 'estavel'];
  var SLEEP_OPTS = [0, 15, 30, 45, 60, 90];
  var TV_Q = ['all', '1080', '720'];
  var TV_SORT = ['default', 'quality', 'az'];
  var RADIO_Q = ['all', '128', 'has'];
  var RADIO_SORT = ['default', 'bitrate', 'az'];

  // Snapshot do FL_CONFIG de fabrica (antes de qualquer override do usuario).
  var base = (function () {
    var c = window.FL_CONFIG || {};
    var out = {};
    ['stallMs', 'tuneTimeoutMs', 'bufferPlaySec', 'bufferResumeSec', 'ytResolver', 'ytEmbedHelper'].forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(c, k)) out[k] = c[k];
    });
    return out;
  })();

  function defaults() {
    var w = 9;
    if (base.stallMs && Number(base.stallMs) > 0) {
      var s = Math.round(Number(base.stallMs) / 1000);
      w = (WATCH_OPTS.indexOf(s) >= 0) ? s : Math.max(3, Math.min(60, s));
    }
    return {
      language: 'en',              // en (padrao), pt ou es
      preferQuality: false,
      connProfile: 'equilibrado',
      bufferPreset: 'padrao',
      tuneSec: 15,
      watchdogSec: w,
      animations: true,
      eco: false,
      ytResolver: null,          // null = segue o FL_CONFIG de fabrica
      listTv: { q: 'all', sort: 'default' },
      listRadio: { q: 'all', sort: 'default' },
      sleepMin: 0                // so exibicao na tela Ajustes; estado real fica em FL.sleep
    };
  }

  var values = defaults();
  var listeners = [];

  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }

  function sanitizeList(raw, isRadio) {
    var qs = isRadio ? RADIO_Q : TV_Q;
    var ss = isRadio ? RADIO_SORT : TV_SORT;
    var out = { q: 'all', sort: 'default' };
    if (!raw || typeof raw !== 'object') return out;
    if (qs.indexOf(raw.q) >= 0) out.q = raw.q;
    if (ss.indexOf(raw.sort) >= 0) out.sort = raw.sort;
    return out;
  }

  function sanitize(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    if (FL.i18n && FL.i18n.isValid(raw.language)) out.language = raw.language;
    if (typeof raw.preferQuality === 'boolean') out.preferQuality = raw.preferQuality;
    if (raw.connProfile === 'personalizado' || CONN_OPTS.indexOf(raw.connProfile) >= 0) out.connProfile = raw.connProfile;
    if (BUFFERS[raw.bufferPreset]) out.bufferPreset = raw.bufferPreset;
    if (TUNE_OPTS.indexOf(num(raw.tuneSec)) >= 0) out.tuneSec = num(raw.tuneSec);
    if (WATCH_OPTS.indexOf(num(raw.watchdogSec)) >= 0) out.watchdogSec = num(raw.watchdogSec);
    if (typeof raw.animations === 'boolean') out.animations = raw.animations;
    if (typeof raw.eco === 'boolean') out.eco = raw.eco;
    if (typeof raw.ytResolver === 'boolean') out.ytResolver = raw.ytResolver;
    if (raw.listTv && typeof raw.listTv === 'object') out.listTv = sanitizeList(raw.listTv, false);
    if (raw.listRadio && typeof raw.listRadio === 'object') out.listRadio = sanitizeList(raw.listRadio, true);
    return out;
  }

  function profileFor(v) {
    for (var i = 0; i < CONN_OPTS.length; i++) {
      var p = CONN_PROFILES[CONN_OPTS[i]];
      if (p.bufferPreset === v.bufferPreset && p.tuneSec === v.tuneSec && p.watchdogSec === v.watchdogSec) return CONN_OPTS[i];
    }
    return 'personalizado';
  }

  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return null;
      if (o.v !== 1) return null;
      return sanitize(o);
    } catch (e) { return null; }
  }

  function save() {
    try {
      var o = {
        v: 1,
        language: values.language,
        preferQuality: values.preferQuality,
        connProfile: values.connProfile,
        bufferPreset: values.bufferPreset,
        tuneSec: values.tuneSec,
        watchdogSec: values.watchdogSec,
        animations: values.animations,
        eco: values.eco,
        listTv: values.listTv,
        listRadio: values.listRadio
      };
      if (values.ytResolver === true || values.ytResolver === false) o.ytResolver = values.ytResolver;
      localStorage.setItem(KEY, JSON.stringify(o));
    } catch (e) { /* sem espaco / storage bloqueado */ }
  }

  function applyClasses() {
    try {
      var de = document.documentElement;
      de.classList.toggle('no-anim', !values.animations);
      de.classList.toggle('eco', !!values.eco);
    } catch (e) {}
  }

  function applyConfig(key) {
    var cfg = window.FL_CONFIG = window.FL_CONFIG || {};
    if (key === 'watchdogSec') cfg.stallMs = values.watchdogSec * 1000;
    else if (key === 'tuneSec') cfg.tuneTimeoutMs = values.tuneSec * 1000;
    else if (key === 'bufferPreset') {
      var b = BUFFERS[values.bufferPreset] || BUFFERS.padrao;
      cfg.bufferPlaySec = b.play;
      cfg.bufferResumeSec = b.resume;
    } else if (key === 'ytResolver') {
      cfg.ytResolver = (values.ytResolver === null) ? (base.ytResolver !== false) : !!values.ytResolver;
    }
  }

  function notify(key) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](key, values); } catch (e) {}
    }
  }

  function init() {
    values = defaults();
    var saved = read();
    if (saved) {
      Object.keys(saved).forEach(function (k) { values[k] = saved[k]; });
    }
    // Preferencias antigas (sem connProfile) ou alteradas por fora: deriva o perfil dos 3 controles.
    if (values.connProfile !== 'personalizado') values.connProfile = profileFor(values);
    // Idioma ativo deve refletir o valor persistido antes de qualquer texto ser renderizado.
    try { FL.i18n.set(values.language); } catch (e) {}
    // eco e animacoes sao independentes em runtime; nada a forcar aqui.
    applyClasses();
    ['watchdogSec', 'tuneSec', 'bufferPreset', 'ytResolver'].forEach(applyConfig);
    values.sleepMin = (FL.sleep && FL.sleep.isActive && FL.sleep.isActive()) ? FL.sleep.chosenMin() : 0;
    return values;
  }

  function get(key) {
    if (key === 'sleepMin') return (FL.sleep && FL.sleep.isActive && FL.sleep.isActive()) ? FL.sleep.chosenMin() : 0;
    return values[key];
  }

  function set(key, val) {
    var old = values[key];
    if (key === 'language') {
      if (!FL.i18n || !FL.i18n.isValid(val)) return values.language;
      values.language = val;
      FL.i18n.set(val);
      save();
      notify('language');
      return values.language;
    }
    if (key === 'connProfile') {
      var prof = CONN_PROFILES[val];
      if (!prof) return values.connProfile;
      values.connProfile = val;
      values.bufferPreset = prof.bufferPreset;
      values.tuneSec = prof.tuneSec;
      values.watchdogSec = prof.watchdogSec;
      applyConfig('watchdogSec');
      applyConfig('tuneSec');
      applyConfig('bufferPreset');
      save();
      notify('connProfile');
      return values.connProfile;
    }
    if (key === 'preferQuality' || key === 'animations' || key === 'eco') {
      values[key] = !!val;
    } else if (key === 'bufferPreset') {
      values[key] = BUFFERS[val] ? val : 'padrao';
    } else if (key === 'tuneSec') {
      values[key] = TUNE_OPTS.indexOf(num(val)) >= 0 ? num(val) : 15;
    } else if (key === 'watchdogSec') {
      values[key] = WATCH_OPTS.indexOf(num(val)) >= 0 ? num(val) : 9;
    } else if (key === 'ytResolver') {
      values[key] = (val === null || val === undefined) ? null : !!val;
    } else if (key === 'listTv') {
      values[key] = sanitizeList(val, false);
    } else if (key === 'listRadio') {
      values[key] = sanitizeList(val, true);
    } else {
      return values[key];
    }
    // Alterar um dos tres controles individualmente recalcula o perfil (vira 'personalizado'
    // quando os valores nao batem com nenhum preset; volta ao preset se voltarem a bater).
    if (key === 'bufferPreset' || key === 'tuneSec' || key === 'watchdogSec') {
      values.connProfile = profileFor(values);
    }
    // Modo economico liga desligando animacoes decorativas (o usuario pode religar depois).
    if (key === 'eco' && values.eco) {
      values.animations = false;
      applyClasses();
    }
    if (key === 'animations' || key === 'eco') applyClasses();
    else applyConfig(key);
    save();
    if (old !== values[key] || key === 'listTv' || key === 'listRadio') notify(key);
    return values[key];
  }

  function reset() {
    try { localStorage.removeItem(KEY); } catch (e) {}
    values = defaults();
    values.sleepMin = (FL.sleep && FL.sleep.isActive && FL.sleep.isActive()) ? FL.sleep.chosenMin() : 0;
    try { FL.i18n.set(values.language); } catch (e) {}
    applyClasses();
    var cfg = window.FL_CONFIG = window.FL_CONFIG || {};
    var has = Object.prototype.hasOwnProperty;
    cfg.stallMs = has.call(base, 'stallMs') ? base.stallMs : 9000;
    cfg.tuneTimeoutMs = has.call(base, 'tuneTimeoutMs') ? base.tuneTimeoutMs : 15000;
    cfg.bufferPlaySec = has.call(base, 'bufferPlaySec') ? base.bufferPlaySec : 4;
    cfg.bufferResumeSec = has.call(base, 'bufferResumeSec') ? base.bufferResumeSec : 10;
    cfg.ytResolver = has.call(base, 'ytResolver') ? base.ytResolver : true;
    cfg.ytEmbedHelper = has.call(base, 'ytEmbedHelper') ? base.ytEmbedHelper : '';
    notify('reset');
    return values;
  }

  function onChange(fn) {
    if (typeof fn === 'function') listeners.push(fn);
  }

  function tuneTimeoutMs() {
    var v = window.FL_CONFIG && Number(window.FL_CONFIG.tuneTimeoutMs);
    return v > 0 ? v : 15000;
  }
  function bufferPlaySec() {
    var v = window.FL_CONFIG && Number(window.FL_CONFIG.bufferPlaySec);
    return v > 0 ? v : 4;
  }
  function bufferResumeSec() {
    var v = window.FL_CONFIG && Number(window.FL_CONFIG.bufferResumeSec);
    return v > 0 ? v : 10;
  }

  /* ------------------------------------------------------------ timer de sono */

  // Um unico setTimeout ate o vencimento; nenhum intervalo em repouso.
  var sleep = { endAt: 0, chosen: 0, timer: null };
  var sleepExpireCb = null;

  function sleepActive() { return sleep.endAt > Date.now(); }
  function sleepRemainingMs() { return sleepActive() ? Math.max(0, sleep.endAt - Date.now()) : 0; }
  function sleepRemainingMin() {
    var ms = sleepRemainingMs();
    return ms > 0 ? Math.max(1, Math.ceil(ms / 60000)) : 0;
  }
  function sleepFire() {
    var cb = sleepExpireCb;
    sleep.endAt = 0;
    sleep.chosen = 0;
    sleep.timer = null;
    values.sleepMin = 0;
    notify('sleep');
    if (cb) { try { cb(); } catch (e) {} }
  }
  function sleepSet(min) {
    min = num(min);
    if (sleep.timer) { clearTimeout(sleep.timer); sleep.timer = null; }
    sleep.endAt = 0;
    sleep.chosen = 0;
    values.sleepMin = 0;
    if (min > 0) {
      sleep.chosen = min;
      sleep.endAt = Date.now() + min * 60000;
      values.sleepMin = min;
      sleep.timer = setTimeout(function () { sleep.timer = null; sleepFire(); }, min * 60000);
    }
    notify('sleep');
    return sleepActive();
  }
  function sleepCancel() { return sleepSet(0); }
  function sleepOnExpire(fn) { if (typeof fn === 'function') sleepExpireCb = fn; }

  FL.settings = {
    init: init,
    get: get,
    set: set,
    reset: reset,
    onChange: onChange,
    BUFFERS: BUFFERS,
    BUFFER_OPTS: BUFFER_OPTS,
    CONN_PROFILES: CONN_PROFILES,
    CONN_OPTS: CONN_OPTS,
    TUNE_OPTS: TUNE_OPTS,
    WATCH_OPTS: WATCH_OPTS,
    SLEEP_OPTS: SLEEP_OPTS,
    tuneTimeoutMs: tuneTimeoutMs,
    bufferPlaySec: bufferPlaySec,
    bufferResumeSec: bufferResumeSec,
    _base: function () { return base; }
  };

  FL.sleep = {
    set: sleepSet,
    cancel: sleepCancel,
    isActive: sleepActive,
    remainingMs: sleepRemainingMs,
    remainingMin: sleepRemainingMin,
    chosenMin: function () { return sleepActive() ? sleep.chosen : 0; },
    onExpire: sleepOnExpire,
    _expireNow: function () {
      if (sleep.timer) { clearTimeout(sleep.timer); sleep.timer = null; }
      sleepFire();
    }
  };
})();
