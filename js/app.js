/* Famelack TV - interface, navegacao e telas */
(function () {
  'use strict';

  var FL = window.FL;
  var $ = function (id) { return document.getElementById(id); };

  /* Renderizacao em blocos pequenos: menos nos/imagens por tela => navegacao e troca de pagina
     muito mais leves na TV. O restante entra conforme a rolagem se aproxima do fim. */
  var CHUNK = 30;            // canais por bloco nas listas
  var COUNTRIES_CHUNK = 40;  // paises por bloco
  var SEARCH_CHUNK = 30;     // resultados de busca por bloco
  var FAV_CHUNK = 40;        // favoritos por bloco
  var SHELF_MAX = 15;        // itens por prateleira na Home
  // Codigos como o Famelack/iptv-org usa nos JSONs (Reino Unido e "uk", nao "gb").
  var FEATURED = ['br', 'pt', 'us', 'ar', 'mx', 'es', 'uk', 'fr', 'de', 'it', 'jp', 'ca'];
  // flagcdn usa "gb" para o Reino Unido (nao existe uk.png). O codigo do app segue "uk".
  var FLAG_ALIAS = { uk: 'gb' };
  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
    BACK: 10009, ESC: 27, BACKSPACE: 8,
    RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
    PLAY: 415, PAUSE: 19, PLAY_PAUSE: 10252, STOP: 413,
    CH_UP: 427, CH_DOWN: 428, INFO: 457
  };

  var content, titleEl, subEl, topRightEl, dialogRoot;
  var viewToken = 0;

  var state = {
    mode: 'tv',
    view: 'home',
    list: null,
    history: [],
    views: {},          // "modo:view" -> { scrollTop, fid }
    search: { query: '', results: [], rendered: 0, loading: false, error: null, keyboardOpen: false, seq: 0, timer: null, kbFid: 'kb-A' },
    countries: null,    // { mode, list, rendered }
    fav: null,          // { mode, rendered }
    dialog: null,
    booted: false,
    focusBeforeDialog: null
  };

  /* --------------------------------------------------------------- icones */

  var ICONS = {
    tv: '<rect x="2" y="7" width="20" height="13" rx="2"/><polyline points="17 2 12 7 7 2"/>',
    radio: '<circle cx="12" cy="12" r="2.2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49M7.76 16.24a6 6 0 0 1 0-8.49M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
    grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    star: '<path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17.4 6.4 20l1.2-6.2L3 9.5l6.3-.8z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
    heart: '<path d="M12 20.3s-7.2-4.4-7.2-10A4.1 4.1 0 0 1 12 7.8a4.1 4.1 0 0 1 7.2 2.5c0 5.6-7.2 10-7.2 10z"/>',
    back: '<path d="m15 6-6 6 6 6"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    exit: '<path d="M10 4H5v16h5M14 8l4 4-4 4M8 12h10"/>',
    play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
    news: '<path d="M5 4h14v16H5z"/><path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4.5"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5.5H5a3 3 0 0 0 3 4M16 5.5h3a3 3 0 0 1-3 4M12 13v4M8 20h8"/>',
    film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.5 5v14M16.5 5v14M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9.2v.01M15 9.2v.01"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.2M12 19.8V22M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2 12h2.2M19.8 12H22M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>',
    cup: '<path d="M5 8h11v6a5 5 0 0 1-10 0z"/><path d="M16 9.5h2a2.5 2.5 0 0 1 0 5h-2M8.5 3v2.2M12.5 3v2.2"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1z"/>',
    briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12.5h18"/>',
    car: '<path d="M4 16v-4l2-5h12l2 5v4"/><path d="M2.8 16h18.4v3.2H2.8z"/><path d="M6.5 19.2v1.3M17.5 19.2v1.3"/>',
    bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    chat: '<path d="M21 11.5a8 8 0 0 1-8 8H4l2.2-3.2A8 8 0 1 1 21 11.5z"/>'
  };

  function svg(name, cls) {
    return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || ICONS.tv) + '</svg>';
  }

  /* ------------------------------------------------------------- helpers */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function t(key, vars) { return FL.i18n.t(key, vars); }
  function locale() { return FL.i18n.locale(); }

  function fmt(n) {
    try { return new Intl.NumberFormat(locale()).format(n); } catch (e) { return String(n); }
  }

  function fold(s) { return FL.api.fold(s); }

  function countLabel(n, mode) {
    var unit = mode === 'radio'
      ? t(n === 1 ? 'unit.radio.one' : 'unit.radio.other')
      : t(n === 1 ? 'unit.channel.one' : 'unit.channel.other');
    return fmt(n) + ' ' + unit;
  }

  function applyStaticTexts() {
    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute('data-i18n');
      if (key) nodes[i].textContent = t(key);
    }
    var arias = document.querySelectorAll('[data-i18n-aria]');
    for (var j = 0; j < arias.length; j++) {
      var akey = arias[j].getAttribute('data-i18n-aria');
      if (akey) arias[j].setAttribute('aria-label', t(akey));
    }
  }

  function hashStr(s) {
    var h = 2166136261;
    s = String(s || '?');
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function tileClass(ch) { return 'tg' + (hashStr(ch.id || ch.name) % 10); }

  function initialsOf(name) {
    var s = String(name || '?').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (!s) return '?';
    var words = s.split(/\s+/);
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
  }

  /* ---------------------------------------------------------- templates */

  function loadingHTML(text, small) {
    return '<div class="loading' + (small ? ' small' : '') + '"><div class="spinner"></div><div>' + esc(text) + '</div></div>';
  }

  function errorHTML(title, text, btnLabel, action, extra) {
    return '<div class="empty error">' +
      '<div class="empty-ic">!</div>' +
      '<h2>' + esc(title) + '</h2>' +
      '<p>' + esc(text) + '</p>' +
      '<button type="button" class="btn primary" data-focusable data-fid="retry-btn" data-action="' + action + '"' + (extra || '') + '>' + esc(btnLabel) + '</button>' +
      '</div>';
  }

  function emptyHTML(icon, title, text) {
    return '<div class="empty">' +
      '<div class="empty-ic">' + svg(icon) + '</div>' +
      '<h2>' + esc(title) + '</h2>' +
      '<p>' + esc(text) + '</p>' +
      '</div>';
  }

  function flagHTML(code) {
    var cc = String(code || '').toLowerCase();
    var fc = FLAG_ALIAS[cc] || cc;
    return '<span class="flag-wrap">' +
      '<img class="flag" src="https://flagcdn.com/w80/' + encodeURIComponent(fc) + '.png" alt="" data-cc="' + esc(cc) + '" draggable="false" loading="lazy" decoding="async">' +
      '<span class="flag-fallback">' + esc(FL.api.countryCode3(cc)) + '</span>' +
      '</span>';
  }
  /* Bandeiras e logos usam load/error na fase de captura (ver onLogoLoad/onLogoError no init):
     sem listeners por imagem e sem funcao de "hydrate" a cada render. */

  function ecoOn() {
    try { return !!(FL.settings && FL.settings.get && FL.settings.get('eco')); } catch (e) { return false; }
  }

  function logoFor(ch) {
    try {
      if (ecoOn()) return '';   // modo economico: sem logos (so iniciais, zero rede/decodificacao)
      var url;
      if (state.mode === 'radio') {
        // Mapa de radios e carregado sob demanda (js/logos-radio.js) so ao entrar no modo Radio.
        url = window.FL_LOGOS_RADIO && window.FL_LOGOS_RADIO[ch && ch.id];
      } else {
        url = window.FL_LOGOS && window.FL_LOGOS.tv && window.FL_LOGOS.tv[ch && ch.id];
      }
      return typeof url === 'string' ? url : '';
    } catch (e) { return ''; }
  }

  /* --------------------------- assets pesados (lazy): TV (logos/qualidade) + radio (logos/meta) */

  // 0=nao carregado, 1=carregando, 2=pronto, 3=falhou
  var tvLogosState = 0;
  var tvQualityState = 0;
  var tvAssetsPendingRender = false;
  var radioLogosState = 0;
  var radioMetaState = 0;
  var radioLogosPendingRender = false;

  function loadAssetScript(src, ok, fail) {
    var s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = ok;
    s.onerror = fail;
    document.head.appendChild(s);
  }

  function radioMetaAvailable() { return !ecoOn() && !!window.FL_RADIO_META; }
  function tvQualityAvailable() { return !!(window.FL_QUALITY && window.FL_QUALITY.tv); }

  // Em modo economico nada disso e baixado (nem logos-radio.js nem radio-meta.js); ao desligar,
  // a proxima tela que precisa de cartoes dispara o carregamento.
  function radioAssetsPending() {
    if (ecoOn()) return false;
    if (!window.FL_LOGOS_RADIO && (radioLogosState === 0 || radioLogosState === 1)) return true;
    if (!window.FL_RADIO_META && (radioMetaState === 0 || radioMetaState === 1)) return true;
    return false;
  }
  function onRadioAssetsReady() {
    if (state.list && state.list.mode === 'radio') state.list.viewKey = '';
    if (FL.player && FL.player.isActive && FL.player.isActive()) {
      try { FL.player.refreshArt(); } catch (e) {}
      radioLogosPendingRender = true;
      return;
    }
    if (state.mode === 'radio' && !(state.view === 'search' && state.search.keyboardOpen)) {
      var keepFid = FL.nav.currentFid();
      captureState();
      renderCurrent({ restore: true });
      if (keepFid && FL.nav.currentFid() !== keepFid) {
        var keepEl = FL.nav.findByFid(keepFid, document);
        if (keepEl) FL.nav.focus(keepEl, { scroll: false });
      }
    } else {
      radioLogosPendingRender = true;
    }
  }
  function onRadioAssetSettled() { if (!radioAssetsPending()) onRadioAssetsReady(); }
  function ensureRadioAssets() {
    if (ecoOn()) return;
    if (window.FL_LOGOS_RADIO) radioLogosState = 2;
    else if (radioLogosState === 0) {
      radioLogosState = 1;
      loadAssetScript('js/logos-radio.js', function () {
        radioLogosState = 2;
        onRadioAssetSettled();
      }, function () { radioLogosState = 3; onRadioAssetSettled(); });
    }
    if (window.FL_RADIO_META) radioMetaState = 2;
    else if (radioMetaState === 0) {
      radioMetaState = 1;
      loadAssetScript('js/radio-meta.js', function () {
        radioMetaState = 2;
        onRadioAssetSettled();
      }, function () { radioMetaState = 3; onRadioAssetSettled(); });
    }
  }
  // compatibilidade com o nome antigo
  function ensureRadioLogos() { ensureRadioAssets(); }

  function tvAssetsPending() {
    if (!ecoOn() && !window.FL_LOGOS && (tvLogosState === 0 || tvLogosState === 1)) return true;
    if (!window.FL_QUALITY && (tvQualityState === 0 || tvQualityState === 1)) return true;
    return false;
  }
  function onTvAssetsReady() {
    if (state.list && state.list.mode === 'tv') state.list.viewKey = '';
    if (FL.player && FL.player.isActive && FL.player.isActive()) {
      tvAssetsPendingRender = true;
      return;
    }
    if (state.mode === 'tv' && !(state.view === 'search' && state.search.keyboardOpen)) {
      var keepFid = FL.nav.currentFid();
      captureState();
      renderCurrent({ restore: true });
      if (keepFid && FL.nav.currentFid() !== keepFid) {
        var keepEl = FL.nav.findByFid(keepFid, document);
        if (keepEl) FL.nav.focus(keepEl, { scroll: false });
      }
    } else {
      tvAssetsPendingRender = true;
    }
  }
  function onTvAssetSettled() { if (!tvAssetsPending()) onTvAssetsReady(); }
  function ensureTvLogos() {
    if (window.FL_LOGOS) { tvLogosState = 2; return; }
    if (ecoOn() || tvLogosState !== 0) return;   // economico: js/logos.js nunca e baixado
    tvLogosState = 1;
    loadAssetScript('js/logos.js', function () {
      tvLogosState = 2;
      onTvAssetSettled();
    }, function () { tvLogosState = 3; onTvAssetSettled(); });
  }
  function ensureTvQuality() {
    if (window.FL_QUALITY) { tvQualityState = 2; return; }
    if (tvQualityState !== 0) return;
    tvQualityState = 1;
    loadAssetScript('js/quality.js', function () {
      tvQualityState = 2;
      onTvAssetSettled();
    }, function () { tvQualityState = 3; onTvAssetSettled(); });
  }
  function ensureTvAssets() { ensureTvQuality(); ensureTvLogos(); }

  // Carrega os mapas pesados so quando a tela atual mostra cartoes de canal (lista, favoritos,
  // busca com resultados; Home com prateleiras e disparada dentro de renderHome, que ja leu
  // recentes/favoritos, evitando uma segunda leitura do localStorage por render).
  // Home vazia/Categorias/Paises/Ajustes nao baixam nada; no Radio o carregamento tambem so
  // acontece ao abrir lista/player ou Home com prateleiras.
  function viewNeedsAssets() {
    var v = state.view;
    if (v === 'list' || v === 'favorites') return true;
    if (v === 'search') return !!(state.search && state.search.results && state.search.results.length);
    return false;
  }
  function ensureAssetsForView() {
    if (state.view === 'settings') return;
    if (!viewNeedsAssets()) return;
    if (state.mode === 'radio') ensureRadioAssets(); else ensureTvAssets();
  }

  function tileHTML(ch) {
    var badges = '';
    if (ch.geo) badges += '<span class="tile-badge geo">GEO</span>';
    if ((!ch.streams || !ch.streams.length) && ch.youtube && ch.youtube.length) badges += '<span class="tile-badge yt">YouTube</span>';
    var logo = logoFor(ch);
    if (logo) {
      // Placa clara com iniciais escuras de fallback; o <img> (lazy) so aparece quando carrega
      // (classe logo-ok no tile). Se falhar, as iniciais continuam.
      return '<span class="tile tile-has-logo ' + tileClass(ch) + '">' +
        '<img class="tile-img" src="' + esc(logo) + '" alt="" draggable="false" loading="lazy" decoding="async">' +
        '<span class="tile-ini">' + esc(initialsOf(ch.name)) + '</span>' +
        badges +
        '</span>';
    }
    return '<span class="tile ' + tileClass(ch) + '"><span class="tile-ini">' + esc(initialsOf(ch.name)) + '</span>' + badges + '</span>';
  }

  function qualityClass(q) {
    var n = parseInt(String(q || '').replace(/[^0-9]/g, ''), 10) || 0;
    return n >= 1000 ? 'q-hi' : (n >= 700 ? 'q-mid' : 'q-low');
  }

  function metaHTML(ch) {
    var cc = FL.api.countryCode3(ch.country);
    var ytOnly = (!ch.streams || !ch.streams.length) && ch.youtube && ch.youtube.length;
    var q = (state.mode === 'tv' && !ytOnly) ? FL.api.qualityOf(ch) : '';
    var radioQ = '';
    var radioCls = 'q-low';
    if (state.mode === 'radio' && !ytOnly && radioMetaAvailable() && FL.api && FL.api.radioMetaOf) {
      var rm = FL.api.radioMetaOf(ch);
      if (rm) {
        if (rm.bitrate) { radioQ = rm.bitrate + 'k'; radioCls = rm.bitrate >= 128 ? 'q-hi' : (rm.bitrate >= 64 ? 'q-mid' : 'q-low'); }
        else if (rm.codec === 'HLS') { radioQ = 'HLS'; radioCls = 'q-mid'; }
      }
    }
    var label = '';
    if (ytOnly) label = 'YouTube';
    else if (!q && !radioQ) {
      if (ch.geo) label = t('meta.geo');
      else label = state.mode === 'radio' ? t('meta.liveRadio') : t('meta.liveTv');
    }
    var out = cc ? '<span class="code">' + esc(cc) + '</span>' : '';
    if (q) out += '<span class="q ' + qualityClass(q) + '">' + esc(q) + '</span>';
    if (radioQ) out += '<span class="q ' + radioCls + '">' + esc(radioQ) + '</span>';
    if (label) out += '<span class="meta-txt">' + esc(label) + '</span>';
    return out;
  }

  function channelCard(ch, fid, attrs) {
    return '<button type="button" class="card ch-card" data-focusable data-fid="' + esc(fid) + '" ' + (attrs || '') + '>' +
      tileHTML(ch) +
      '<span class="card-name">' + esc(ch.name) + '</span>' +
      '<span class="card-meta">' + metaHTML(ch) + '</span>' +
      '</button>';
  }

  function sectionTitle(title, extra) {
    return '<div class="section-title"><span>' + esc(title) + '</span>' + (extra ? '<span class="section-extra">' + esc(extra) + '</span>' : '') + '</div>';
  }

  /* ----------------------------------------------------- estado / foco */

  function activeSection() {
    return state.list ? state.list.section : state.view;
  }

  function syncChrome() {
    var sec = activeSection();
    var navs = document.querySelectorAll('#side-nav [data-action="nav"]');
    for (var i = 0; i < navs.length; i++) {
      navs[i].classList.toggle('active', navs[i].getAttribute('data-nav') === sec);
    }
    var modes = document.querySelectorAll('#mode-switch [data-action="mode"]');
    for (var j = 0; j < modes.length; j++) {
      modes[j].classList.toggle('active', modes[j].getAttribute('data-mode') === state.mode);
    }
  }

  function focusFid(fid, root) {
    if (!fid) return false;
    var el = FL.nav.findByFid(fid, root || document);
    if (!el) return false;
    return FL.nav.focus(el, { scroll: false });
  }

  function focusContentFirst() {
    var el = FL.nav.firstFocusable(content);
    if (el) { FL.nav.focus(el, { scroll: false }); return true; }
    return false;
  }

  function focusActiveSide() {
    var fid = 'nav-' + activeSection();
    if (!focusFid(fid)) return FL.nav.focusFirst();
    return true;
  }

  function captureState() {
    if (!state.booted) return;
    var cur = FL.nav.current();
    var inContent = cur && content.contains(cur);
    var fid = inContent ? FL.nav.currentFid() : null;
    if (fid && fid.indexOf('kb-') === 0) fid = 'search-bar';
    var top = content.scrollTop;
    if (state.view === 'list' && state.list) {
      state.list.scrollTop = top;
      state.list.fid = fid;
    } else {
      state.views[state.mode + ':' + state.view] = { scrollTop: top, fid: fid };
    }
  }

  function pushHistory() {
    captureState();
    // Snapshot leve: se a tela atual e uma lista, NAO guarda o array de canais (pode ter milhares
    // de objetos). Ao voltar, a lista e recarregada do cache da API em memoria. Isso evita varios
    // MB de RAM retidos no historico.
    var snapList = null;
    if (state.list) {
      snapList = {
        type: state.list.type, id: state.list.id, mode: state.list.mode,
        title: state.list.title, subtitle: state.list.subtitle, section: state.list.section,
        channels: null, error: null, loading: true, rendered: 0,
        fid: state.list.fid, scrollTop: state.list.scrollTop
      };
    }
    state.history.push({ mode: state.mode, view: state.view, list: snapList });
    if (state.history.length > 40) state.history.shift();
  }

  function finishViewRender(opts, defaultFid) {
    opts = opts || {};
    var key = state.mode + ':' + state.view;
    if (opts.fresh) {
      content.scrollTop = 0;
      if (opts.initialFid && focusFid(opts.initialFid)) return;
      if (defaultFid && focusFid(defaultFid)) return;
      focusContentFirst() || focusActiveSide();
      return;
    }
    var saved = state.views[key];
    if (opts.restore && saved) {
      content.scrollTop = saved.scrollTop || 0;
      if (saved.fid && focusFid(saved.fid)) return;
      content.scrollTop = 0;
      focusContentFirst() || focusActiveSide();
      return;
    }
    content.scrollTop = 0;
    if (defaultFid && focusFid(defaultFid)) return;
    focusContentFirst() || focusActiveSide();
  }

  /* -------------------------------------------------------------- topo */

  function modeChip() {
    if (state.mode === 'tv') return '<span class="chip chip-mode chip-tv"><i></i>' + t('chip.tv') + '</span>';
    return '<span class="chip chip-mode chip-radio"><i></i>' + t('chip.radio') + '</span>';
  }

  function setTopbar(title, sub, showBack) {
    titleEl.textContent = title;
    subEl.textContent = sub || '';
    topRightEl.innerHTML = (showBack ? '<span class="chip chip-back">' + svg('back') + t('common.back') + '</span>' : '') + modeChip();
  }

  function updateTopbarForView(view) {
    var mode = state.mode;
    var showBack = state.history.length > 0;
    if (CORE_VIEWS.indexOf(view) >= 0) {
      setTopbar(t('topbar.' + view + '.title'), t('topbar.' + view + '.sub.' + (mode === 'radio' ? 'radio' : 'tv')), showBack);
    } else if (view === 'settings') {
      setTopbar(t('topbar.settings.title'), t('topbar.settings.sub'), showBack);
    } else {
      setTopbar('', '', showBack);
    }
  }

  var CORE_VIEWS = ['home', 'categories', 'countries', 'favorites', 'search'];

  function listCountText(L) {
    if (!L || !L.channels) return (L && L.subtitle) || '';
    var total = L.channels.length;
    var shown = L.view ? L.view.length : total;
    if (shown === total) return countLabel(total, L.mode);
    return t('list.shownOf', { shown: fmt(shown), total: countLabel(total, L.mode) });
  }

  function updateListTopbar() {
    var L = state.list;
    if (!L) return;
    setTopbar(L.title, listCountText(L), true);
  }

  /* -------------------------------------------------------------- telas */

  function renderCurrent(opts) {
    opts = opts || {};
    FL.nav.clearFocus();   // solta a referencia ao card antigo antes de trocar o DOM
    FL.nav.setScope(null);
    viewToken++;
    var v = state.view;
    ensureAssetsForView();
    if (v === 'list') {
      renderList(opts);
      return;
    }
    updateTopbarForView(v);
    if (v === 'home') renderHome(opts);
    else if (v === 'categories') renderCategories(opts);
    else if (v === 'countries') renderCountries(opts);
    else if (v === 'favorites') renderFavorites(opts);
    else if (v === 'search') renderSearch(opts);
    else if (v === 'settings') renderSettings(opts);
  }

  /* --------------------------------------------------------------- home */

  function shelfHTML(list, shelf, fidPrefix) {
    var html = '<div class="shelf">';
    for (var i = 0; i < list.length; i++) {
      var ch = list[i];
      html += channelCard(ch, fidPrefix + ch.id, 'data-action="play-shelf" data-shelf="' + shelf + '" data-index="' + i + '"');
    }
    html += '</div>';
    return html;
  }

  function quickCountriesHTML() {
    var html = '<div class="quick-grid">';
    for (var i = 0; i < FEATURED.length; i++) {
      var cc = FEATURED[i];
      var name = FL.api.countryName(cc);
      html += '<button type="button" class="quick-country" data-focusable data-fid="home-country-' + cc + '" data-action="open-country" data-id="' + cc + '" data-name="' + esc(name) + '">' +
        flagHTML(cc) +
        '<span class="quick-name">' + esc(name) + '</span>' +
        '<span class="quick-arrow">' + svg('chev') + '</span>' +
        '</button>';
    }
    html += '</div>';
    return html;
  }

  function renderHome(opts) {
    var mode = state.mode;
    var recents = FL.store.recent(mode);
    var favs = FL.store.favorites(mode);
    var html = '';
    var hasShelves = recents.length > 0 || favs.length > 0;
    // Aproveita os arrays ja lidos acima: so carrega mapas pesados se a Home tem cartoes.
    if (hasShelves) { if (mode === 'radio') ensureRadioAssets(); else ensureTvAssets(); }

    if (!hasShelves) {
      html += '<section class="hero">' +
        '<div class="hero-kicker">' + (mode === 'tv' ? t('chip.tv') : t('chip.radio')) + '</div>' +
        '<h2>' + t('home.title') + '</h2>' +
        '<p>' + (mode === 'tv' ? t('home.text.tv') : t('home.text.radio')) + '</p>' +
        '<div class="hero-actions">' +
          '<button type="button" class="cta primary" data-focusable data-fid="home-cta-categories" data-action="nav" data-nav="categories">' + svg('grid') + '<span>' + t('home.cta.categories') + '</span></button>' +
          '<button type="button" class="cta" data-focusable data-fid="home-cta-countries" data-action="nav" data-nav="countries">' + svg('globe') + '<span>' + t('home.cta.countries') + '</span></button>' +
          '<button type="button" class="cta" data-focusable data-fid="home-cta-search" data-action="nav" data-nav="search">' + svg('search') + '<span>' + t('home.cta.search') + '</span></button>' +
        '</div>' +
        '</section>';
    }
    if (recents.length) {
      html += sectionTitle(t(mode === 'radio' ? 'home.continue.radio' : 'home.continue.tv'), countLabel(recents.length, mode)) + shelfHTML(recents.slice(0, SHELF_MAX), 'recent', 'shelf-recent-');
    }
    if (favs.length) {
      html += sectionTitle(t('home.favorites'), countLabel(favs.length, mode)) + shelfHTML(favs.slice(0, SHELF_MAX), 'favorites', 'shelf-fav-');
    }
    html += sectionTitle(t('home.quick'), t('home.quickExtra')) + quickCountriesHTML();
    content.innerHTML = html;
    finishViewRender(opts, null);
  }

  /* --------------------------------------------------------- categorias */

  function renderCategories(opts) {
    var cats = FL.api.getCategories(state.mode);
    var html = '<div class="grid cat-grid">';
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i];
      html += '<button type="button" class="card cat-card" data-focusable data-fid="cat-' + esc(c.id) + '" data-action="open-category" data-id="' + esc(c.id) + '">' +
        '<span class="cat-ic">' + svg(c.icon) + '</span>' +
        '<span class="cat-name">' + esc(c.label) + '</span>' +
        '</button>';
    }
    html += '</div>';
    content.innerHTML = html;
    finishViewRender(opts, null);
  }

  /* ------------------------------------------------------------- paises */

  function countryCardsHTML(list, from, to) {
    var mode = state.mode;
    var html = '';
    for (var i = from; i < to; i++) {
      var c = list[i];
      html += '<button type="button" class="card country-card" data-focusable data-fid="country-' + esc(c.code) + '" data-action="open-country" data-id="' + esc(c.code) + '" data-name="' + esc(c.name) + '">' +
        flagHTML(c.code) +
        '<span class="country-info">' +
          '<span class="country-name">' + esc(c.name) + '</span>' +
          '<span class="country-count">' + countLabel(c.count, mode) + '</span>' +
        '</span>' +
        '</button>';
    }
    return html;
  }

  function appendCountriesChunk() {
    var C = state.countries;
    if (!C || C.mode !== state.mode || C.rendered >= C.list.length) return false;
    var cg = $('country-grid');
    if (!cg) return false;
    var cf = C.rendered;
    var ct = Math.min(C.list.length, cf + COUNTRIES_CHUNK);
    cg.insertAdjacentHTML('beforeend', countryCardsHTML(C.list, cf, ct));
    C.rendered = ct;
    return true;
  }

  // Em telas altas (TV 1080p em tela cheia) os 40 primeiros cards cabem sem rolagem; sem isso
  // nao haveria evento de scroll e o resto da lista nunca apareceria. Completa o primeiro bloco
  // ate a grade ultrapassar a area visivel, para o D-pad sempre alcancar o proximo lote.
  function fillCountriesViewport() {
    var C = state.countries;
    if (!C || state.view !== 'countries') return;
    var guard = 0;
    while (C.rendered < C.list.length && guard++ < 20) {
      var cards = content.querySelectorAll('#country-grid .country-card');
      if (!cards.length) break;
      var last = cards[cards.length - 1].getBoundingClientRect();
      var box = content.getBoundingClientRect();
      if (last.bottom > box.bottom + 30) break;
      if (!appendCountriesChunk()) break;
    }
  }

  function renderCountriesGrid(opts) {
    var C = state.countries;
    if (!C) return;
    var list = C.list;
    var total = list.length;
    var count = COUNTRIES_CHUNK;
    var saved = state.views[state.mode + ':countries'];
    if (opts && opts.restore && saved && saved.fid && saved.fid.indexOf('country-') === 0) {
      var code = saved.fid.slice(8);
      for (var k = 0; k < total; k++) {
        if (list[k].code === code) { count = Math.min(total, Math.max(COUNTRIES_CHUNK, Math.ceil((k + 1) / COUNTRIES_CHUNK) * COUNTRIES_CHUNK)); break; }
      }
    }
    count = Math.min(total, count);
    C.rendered = count;
    content.innerHTML = '<div class="grid country-grid" id="country-grid">' + countryCardsHTML(list, 0, count) + '</div>';
    finishViewRender(opts, null);
    fillCountriesViewport();
  }

  function renderCountries(opts) {
    var mode = state.mode;
    if (state.countries && state.countries.mode === mode && state.countries.list) {
      renderCountriesGrid(opts);
      return;
    }
    var token = viewToken;
    content.innerHTML = loadingHTML(t('list.loadingCountries'));
    FL.api.getCountries(mode).then(function (list) {
      if (token !== viewToken || state.view !== 'countries' || state.mode !== mode) return;
      state.countries = { mode: mode, list: list, rendered: 0 };
      renderCountriesGrid(opts);
    }).catch(function () {
      if (token !== viewToken || state.view !== 'countries') return;
      content.innerHTML = errorHTML(t('err.countries.title'), t('err.checkConnection'), t('common.retry'), 'retry-view');
      content.scrollTop = 0;
      focusContentFirst() || focusActiveSide();
    });
  }

  /* ---------------------------------------------------------- favoritos */

  function favCardsHTML(favs, from, to) {
    var html = '';
    for (var i = from; i < to; i++) {
      var ch = favs[i];
      html += channelCard(ch, 'fav-' + ch.id, 'data-action="play-shelf" data-shelf="favorites" data-index="' + i + '"');
    }
    return html;
  }

  function renderFavorites(opts) {
    var favs = FL.store.favorites(state.mode);
    if (!favs.length) {
      state.fav = null;
      content.innerHTML = emptyHTML('star', t('favorites.empty.title'), t('favorites.empty.text'));
      finishViewRender(opts, null);
      return;
    }
    var count = FAV_CHUNK;
    if (opts && opts.restore) {
      var saved = state.views[state.mode + ':favorites'];
      if (saved && saved.fid && saved.fid.indexOf('fav-') === 0) {
        for (var k = 0; k < favs.length; k++) {
          if ('fav-' + favs[k].id === saved.fid) { count = Math.min(favs.length, Math.max(FAV_CHUNK, Math.ceil((k + 1) / FAV_CHUNK) * FAV_CHUNK)); break; }
        }
      }
    }
    count = Math.min(favs.length, count);
    state.fav = { mode: state.mode, rendered: count };
    content.innerHTML = '<div class="grid ch-grid" id="fav-grid">' + favCardsHTML(favs, 0, count) + '</div>';
    finishViewRender(opts, 'fav-' + favs[0].id);
  }

  /* --------------------------------------------------------------- lista */

  function listToolDefs(mode) {
    if (mode === 'radio') {
      // Sem o mapa de bitrate (modo economico ou antes de carregar) nao anuncia filtro vazio.
      if (!radioMetaAvailable()) {
        return {
          qLabel: t('list.bitrate'),
          q: [{ val: 'all', label: t('list.all') }],
          sortLabel: t('list.sort'),
          sort: [{ val: 'default', label: t('list.default') }, { val: 'az', label: 'A–Z' }]
        };
      }
      return {
        qLabel: t('list.bitrate'),
        q: [{ val: 'all', label: t('list.all') }, { val: '128', label: '128k+' }, { val: 'has', label: t('list.withBitrate') }],
        sortLabel: t('list.sort'),
        sort: [{ val: 'default', label: t('list.default') }, { val: 'bitrate', label: t('list.bitrate') }, { val: 'az', label: 'A–Z' }]
      };
    }
    return {
      qLabel: t('list.quality'),
      q: [{ val: 'all', label: t('list.all') }, { val: '1080', label: '1080p+' }, { val: '720', label: '720p+' }],
      sortLabel: t('list.sort'),
      sort: [{ val: 'default', label: t('list.default') }, { val: 'quality', label: t('list.quality') }, { val: 'az', label: 'A–Z' }]
    };
  }

  function listPrefFor(mode) {
    var p = null;
    try { p = FL.settings && FL.settings.get(mode === 'radio' ? 'listRadio' : 'listTv'); } catch (e) {}
    if (!p || typeof p !== 'object') p = { q: 'all', sort: 'default' };
    return p;
  }

  // Aplica filtro/ordem preferidos na lista (uma vez por abertura ou troca de chip):
  // L.channels e a lista completa; L.view e a derivada (referencias, sem clonar canais).
  function computeListView(L) {
    if (!L || !L.channels) { if (L) { L.view = null; L.viewKey = ''; } return; }
    var isRadio = L.mode === 'radio';
    var defs = listToolDefs(L.mode);
    var pref = listPrefFor(L.mode);
    var q = 'all', sort = 'default', i;
    for (i = 0; i < defs.q.length; i++) if (defs.q[i].val === pref.q) { q = pref.q; break; }
    for (i = 0; i < defs.sort.length; i++) if (defs.sort[i].val === pref.sort) { sort = pref.sort; break; }
    // Qualidade da TV ainda carregando: nao filtra com nota zero (o mapa invalida viewKey ao chegar).
    if (!isRadio && q !== 'all' && !tvQualityAvailable()) q = 'all';
    var key = q + '|' + sort;
    if (L.view && L.viewKey === key) return;

    var src = L.channels;
    var out;
    if (q === 'all' && sort === 'default') {
      out = src;
    } else {
      var filtered = src;
      if (q !== 'all') {
        filtered = [];
        for (i = 0; i < src.length; i++) {
          var ch = src[i];
          if (isRadio) {
            var br = FL.api.radioBitrate ? FL.api.radioBitrate(ch) : 0;
            if (q === '128' ? br >= 128 : (q === 'has' ? (br > 0 || !!FL.api.radioMetaOf(ch)) : true)) filtered.push(ch);
          } else {
            var r = FL.api.qualityRank ? FL.api.qualityRank(ch) : 0;
            if (r >= (q === '1080' ? 1000 : 700)) filtered.push(ch);
          }
        }
      }
      if (sort === 'default') {
        out = filtered;
      } else if (sort === 'az') {
        out = filtered.slice();
        out.sort(function (a, b) { return a.name.localeCompare(b.name, locale()); });
      } else {
        // ordena por chave numerica pre-computada (qualidade na TV, bitrate no radio), estavel
        var keyed = [];
        for (i = 0; i < filtered.length; i++) {
          var c = filtered[i];
          keyed.push({ c: c, i: i, k: isRadio ? (FL.api.radioBitrate ? FL.api.radioBitrate(c) : 0) : (FL.api.qualityRank ? FL.api.qualityRank(c) : 0) });
        }
        keyed.sort(function (a, b) { return (b.k - a.k) || (a.i - b.i); });
        out = [];
        for (i = 0; i < keyed.length; i++) out.push(keyed[i].c);
      }
    }
    L.view = out;
    L.viewKey = key;
    L.filtered = (q !== 'all' || sort !== 'default');
    L.q = q;
    L.sort = sort;
    L.rendered = 0;
  }

  function listToolsHTML(L) {
    var defs = listToolDefs(L.mode);
    var html = '<div id="list-tools" class="list-tools">';
    function group(label, items, prefix, action, activeVal) {
      var g = '<div class="tool-group"><span class="tool-label">' + esc(label) + '</span>';
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        g += '<button type="button" class="tool-chip' + (it.val === activeVal ? ' active' : '') + '" data-focusable data-fid="' +
          prefix + esc(it.val) + '" data-action="' + action + '" data-val="' + esc(it.val) + '">' + esc(it.label) + '</button>';
      }
      return g + '</div>';
    }
    html += group(defs.qLabel, defs.q, 'lf-', 'list-filter', L.q || 'all');
    html += group(defs.sortLabel, defs.sort, 'ls-', 'list-sort', L.sort || 'default');
    return html + '</div>';
  }

  function setListTool(kind, val) {
    var L = state.list;
    if (!L || state.view !== 'list') return;
    var key = L.mode === 'radio' ? 'listRadio' : 'listTv';
    var cur = listPrefFor(L.mode);
    var next = { q: cur.q || 'all', sort: cur.sort || 'default' };
    if (kind === 'filter') next.q = val; else next.sort = val;
    try { FL.settings.set(key, next); } catch (e) {}
    L.viewKey = '';
    L.rendered = 0;
    L.fid = null;
    renderList({ chip: (kind === 'filter' ? 'lf-' : 'ls-') + val });
  }

  function renderChannelChunk(L, from, to) {
    var html = '';
    var view = L.view || L.channels || [];
    for (var i = from; i < to; i++) {
      var ch = view[i];
      if (!ch) continue;
      html += channelCard(ch, 'ch-' + i, 'data-action="play-channel" data-index="' + i + '"');
    }
    return html;
  }

  function renderList(opts) {
    opts = opts || {};
    var L = state.list;
    if (!L) return;
    updateListTopbar();

    if (!L.channels) {
      if (L.error) {
        content.innerHTML = errorHTML(t('err.channels.title'), L.error, t('common.retry'), 'retry-list');
        content.scrollTop = 0;
        var rb = FL.nav.firstFocusable(content);
        if (rb) FL.nav.focus(rb, { scroll: false });
      } else {
        content.innerHTML = loadingHTML(t('list.loadingShort'));
        content.scrollTop = 0;
      }
      return;
    }

    if (!L.channels.length) {
      content.innerHTML = emptyHTML('tv', t('list.empty.title'), t('list.empty.text'));
      content.scrollTop = 0;
      focusContentFirst() || focusActiveSide();
      return;
    }

    computeListView(L);
    updateListTopbar();
    var total = L.view.length;
    var tools = listToolsHTML(L);

    if (!total) {
      L.rendered = 0;
      var isR = L.mode === 'radio';
      content.innerHTML = tools +
        '<div class="empty small list-empty"><div class="empty-ic">!</div>' +
        '<h2>' + t(isR ? 'list.emptyFilter.radio.title' : 'list.emptyFilter.tv.title') + '</h2>' +
        '<p>' + t(isR ? 'list.emptyFilter.radio.text' : 'list.emptyFilter.tv.text') + '</p></div>';
      content.scrollTop = 0;
      if (!(opts.chip && focusFid(opts.chip, content))) focusFid('lf-all', content) || focusContentFirst() || focusActiveSide();
      return;
    }

    var restore = !!(opts.restore && L.fid);
    var want = CHUNK;
    if (restore) {
      var m = /^ch-(\d+)$/.exec(L.fid);
      var idx = m ? parseInt(m[1], 10) : 0;
      want = Math.min(total, Math.max(CHUNK, Math.ceil((idx + 1) / CHUNK) * CHUNK));
    }
    var count = restore ? Math.min(total, Math.max(L.rendered || 0, want)) : Math.min(total, CHUNK);
    L.rendered = count;
    content.innerHTML = tools + '<div class="grid ch-grid" id="ch-grid">' + renderChannelChunk(L, 0, count) + '</div>';

    if (restore) {
      content.scrollTop = L.scrollTop || 0;
      if (L.fid && focusFid(L.fid, content)) return;
      content.scrollTop = 0;
      focusContentFirst() || focusActiveSide();
      return;
    }
    content.scrollTop = 0;
    if (opts.chip && focusFid(opts.chip, content)) return;
    focusFid('ch-0', content) || focusContentFirst() || focusActiveSide();
  }

  function loadListChannels(L) {
    L.loading = true;
    L.error = null;
    var mode = L.mode;
    var p = L.type === 'country'
      ? FL.api.getChannelsByCountry(mode, L.id)
      : FL.api.getChannelsByCategory(mode, L.id);
    p.then(function (list) {
      if (state.list !== L) return;
      L.channels = list;
      L.view = null;
      L.viewKey = '';
      L.loading = false;
      L.subtitle = countLabel(list.length, mode);
      updateListTopbar();
      if (state.view === 'list') renderList({ restore: !!L.fid });
    }).catch(function () {
      if (state.list !== L) return;
      L.loading = false;
      L.error = t('err.checkConnection');
      if (state.view === 'list') renderList({});
    });
  }

  // Coalesce eventos de scroll em um requestAnimationFrame: durante rolagem continua (ou teclas
  // repetidas) o trabalho e feito no maximo 1x por frame, em vez de a cada evento.
  var scrollRafPending = false;
  function onContentScroll() {
    if (scrollRafPending) return;
    scrollRafPending = true;
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    raf(function () { scrollRafPending = false; processContentScroll(); });
  }

  // Anexa o proximo bloco de cards quando a rolagem chega perto do fim (listas, busca, paises,
  // favoritos). Mantem o DOM pequeno (30-40 cards por vez) em vez de renderizar centenas de uma vez.
  function processContentScroll() {
    if (content.scrollTop + content.clientHeight < content.scrollHeight - 700) return;
    if (state.view === 'list') {
      var L = state.list;
      if (!L || !L.view || L.rendered >= L.view.length) return;
      var grid = $('ch-grid');
      if (!grid) return;
      var from = L.rendered;
      var to = Math.min(L.view.length, from + CHUNK);
      grid.insertAdjacentHTML('beforeend', renderChannelChunk(L, from, to));
      L.rendered = to;
      return;
    }
    if (state.view === 'search') {
      var s = state.search;
      if (!s.results.length || s.rendered >= s.results.length) return;
      var box = content.querySelector('#search-results .grid');
      if (!box) return;
      var sf = s.rendered;
      var st = Math.min(s.results.length, sf + SEARCH_CHUNK);
      var shtml = '';
      for (var i = sf; i < st; i++) {
        shtml += channelCard(s.results[i], 'res-' + s.results[i].id, 'data-action="play-search" data-index="' + i + '"');
      }
      box.insertAdjacentHTML('beforeend', shtml);
      s.rendered = st;
      return;
    }
    if (state.view === 'countries') {
      if (appendCountriesChunk()) fillCountriesViewport();
      return;
    }
    if (state.view === 'favorites') {
      var F = state.fav;
      if (!F || F.mode !== state.mode) return;
      var favs = FL.store.favorites(state.mode);
      if (F.rendered >= favs.length) return;
      var fg = $('fav-grid');
      if (!fg) return;
      var ff = F.rendered;
      var ft = Math.min(favs.length, ff + FAV_CHUNK);
      fg.insertAdjacentHTML('beforeend', favCardsHTML(favs, ff, ft));
      F.rendered = ft;
      return;
    }
  }

  function openList(type, id, name) {
    var mode = state.mode;
    pushHistory();
    FL.nav.setScope(null);
    var title, sub;
    if (type === 'country') {
      title = name || FL.api.countryName(id);
      sub = t('list.loadingShort');
    } else {
      var cats = FL.api.getCategories(mode);
      var found = null;
      for (var i = 0; i < cats.length; i++) if (cats[i].id === id) { found = cats[i]; break; }
      title = found ? found.label : id;
      sub = t('list.loadingShort');
    }
    // a secao de origem e a view anterior (antes de virar 'list')
    var prev = state.history.length ? state.history[state.history.length - 1] : null;
    var section = (prev && prev.list) ? prev.list.section : (prev ? prev.view : 'home');
    var L = {
      type: type, id: id, mode: mode, title: title, subtitle: sub,
      channels: null, error: null, loading: true, rendered: 0, fid: null, scrollTop: 0,
      section: section
    };
    state.list = L;
    state.view = 'list';
    ensureAssetsForView();
    renderList({});
    syncChrome();
    loadListChannels(L);
  }

  /* -------------------------------------------------------------- busca */

  function resultsInner() {
    var s = state.search;
    var q = s.query.trim();
    if (fold(q).length < 2) {
      return '<div class="empty small">' +
        '<div class="empty-ic">' + svg('search') + '</div>' +
        '<h2>' + t('search.empty.title') + '</h2>' +
        '<p>' + t(state.mode === 'tv' ? 'search.empty.text.tv' : 'search.empty.text.radio') + '</p>' +
        '</div>';
    }
    if (s.loading) return loadingHTML(t('search.loading'), true);
    if (s.error) {
      return '<div class="empty small"><div class="empty-ic">!</div><h2>' + t('search.error.title') + '</h2><p>' + esc(s.error) + '</p></div>';
    }
    if (!s.results.length) {
      return '<div class="empty small"><div class="empty-ic">' + svg('search') + '</div><h2>' + t('search.none.title') + '</h2><p>' + esc(t('search.none.text', { q: q })) + '</p></div>';
    }
    var resTitle = s.results.length >= 200
      ? t('search.first200')
      : fmt(s.results.length) + ' ' + t(s.results.length === 1 ? 'search.result.one' : 'search.result.other');
    var shown = s.rendered > 0 ? Math.min(s.results.length, s.rendered) : Math.min(s.results.length, SEARCH_CHUNK);
    s.rendered = shown;
    var html = sectionTitle(resTitle, '“' + q + '”');
    html += '<div class="grid ch-grid">';
    for (var i = 0; i < shown; i++) {
      var ch = s.results[i];
      html += channelCard(ch, 'res-' + ch.id, 'data-action="play-search" data-index="' + i + '"');
    }
    html += '</div>';
    return html;
  }

  function searchHTML() {
    var s = state.search;
    return '<button type="button" class="search-bar" data-focusable data-fid="search-bar" data-action="open-kb">' +
        svg('search', 'search-ic') +
        '<span id="search-query-text" class="search-query" data-ph="' + esc(t('search.placeholder')) + '">' + esc(s.query) + '</span>' +
        '<span class="search-hint">' + t('search.hint') + '</span>' +
      '</button>' +
      '<div id="search-results" class="search-results">' + resultsInner() + '</div>' +
      (s.keyboardOpen ? keyboardHTML() : '');
  }

  function renderSearch(opts) {
    content.innerHTML = searchHTML();
    if (state.search.keyboardOpen) return;
    finishViewRender(opts, 'search-bar');
  }

  function updateSearchResults() {
    var box = $('search-results');
    if (box) box.innerHTML = resultsInner();
    if (state.view === 'search' && state.search.results.length) ensureAssetsForView();
  }

  function updateKbQuery() {
    var q = state.search.query;
    var kbText = $('kb-query-text');
    if (kbText) kbText.textContent = q;
    var barText = $('search-query-text');
    if (barText) barText.textContent = q;
  }

  function resetSearch() {
    var s = state.search;
    if (s.timer) clearTimeout(s.timer);
    s.query = '';
    s.results = [];
    s.rendered = 0;
    s.loading = false;
    s.error = null;
    s.keyboardOpen = false;
    s.kbFid = 'kb-A';
    s.seq++;
  }

  function scheduleSearch() {
    var s = state.search;
    if (s.timer) clearTimeout(s.timer);
    var q = s.query.trim();
    if (fold(q).length < 2) {
      s.seq++;
      s.results = [];
      s.rendered = 0;
      s.loading = false;
      s.error = null;
      updateSearchResults();
      return;
    }
    s.loading = true;
    s.error = null;
    s.results = [];
    s.rendered = 0;
    updateSearchResults();
    var seq = ++s.seq;
    var mode = state.mode;
    s.timer = setTimeout(function () {
      FL.api.search(mode, q).then(function (res) {
        if (seq !== state.search.seq) return;
        s.loading = false;
        s.results = res;
        s.rendered = Math.min(res.length, SEARCH_CHUNK);
        updateSearchResults();
      }).catch(function () {
        if (seq !== state.search.seq) return;
        s.loading = false;
        s.results = [];
        s.rendered = 0;
        s.error = t('err.checkConnection');
        updateSearchResults();
      });
    }, 340);
  }

  function kbKeyHTML(k, fid, label, cls) {
    return '<button type="button" class="kb-key ' + (cls || '') + '" data-focusable data-fid="' + fid + '" data-action="kb" data-k="' + k + '">' + esc(label) + '</button>';
  }

  function keyboardHTML() {
    var rows = ['ABCDEF', 'GHIJKL', 'MNOPQR', 'STUVWX'];
    var html = '<div class="kb-layer" id="kb-layer"><div class="kb-panel">' +
      '<div class="kb-query"><span id="kb-query-text" class="kb-query-text" data-ph="' + esc(t('kb.placeholder')) + '">' + esc(state.search.query) + '</span><span class="kb-caret"></span></div>' +
      '<div class="kb-hint">' + t('kb.hint') + '</div>' +
      '<div class="kb-grid">';
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < 6; c++) {
        var ch = rows[r].charAt(c);
        html += kbKeyHTML(ch, 'kb-' + ch, ch, '');
      }
    }
    html += kbKeyHTML('Y', 'kb-Y', 'Y', '');
    html += kbKeyHTML('Z', 'kb-Z', 'Z', '');
    html += kbKeyHTML('BKSP', 'kb-bksp', t('kb.bksp'), 'wide');
    html += kbKeyHTML('SPACE', 'kb-space', t('kb.space'), 'wide');
    html += kbKeyHTML('CLEAR', 'kb-clear', t('kb.clear'), 'wide');
    html += kbKeyHTML('DONE', 'kb-done', t('kb.done'), 'wide primary');
    html += '</div></div></div>';
    return html;
  }

  function openKeyboard() {
    if (state.view !== 'search' || state.search.keyboardOpen) return;
    state.search.keyboardOpen = true;
    content.insertAdjacentHTML('beforeend', keyboardHTML());
    var layer = $('kb-layer');
    if (!layer) return;
    layer.addEventListener('focusin', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-fid')) state.search.kbFid = t.getAttribute('data-fid');
    });
    FL.nav.setScope(layer);
    var el = FL.nav.findByFid(state.search.kbFid, layer) || FL.nav.firstFocusable(layer);
    if (el) FL.nav.focus(el, { scroll: false });
  }

  function closeKeyboard(focusResults) {
    if (!state.search.keyboardOpen) return;
    state.search.keyboardOpen = false;
    var layer = $('kb-layer');
    if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
    FL.nav.setScope(null);
    if (radioLogosPendingRender && state.mode === 'radio') {
      radioLogosPendingRender = false;
      renderCurrent({});
    }
    if (tvAssetsPendingRender && state.mode === 'tv') {
      tvAssetsPendingRender = false;
      renderCurrent({});
    }
    if (focusResults) {
      var card = content.querySelector('#search-results [data-focusable]');
      if (card && !state.search.loading) {
        FL.nav.focus(card);
        return;
      }
    }
    focusFid('search-bar');
  }

  function handleKb(k) {
    var s = state.search;
    if (k === 'DONE') { closeKeyboard(true); return; }
    if (k === 'CLEAR') {
      s.query = '';
      updateKbQuery();
      scheduleSearch();
      return;
    }
    if (k === 'BKSP') {
      s.query = s.query.slice(0, -1);
      updateKbQuery();
      scheduleSearch();
      return;
    }
    if (k === 'SPACE') {
      if (s.query && !/\s$/.test(s.query) && s.query.length < 48) s.query += ' ';
      updateKbQuery();
      scheduleSearch();
      return;
    }
    if (k && k.length === 1 && s.query.length < 48) {
      s.query += k;
      updateKbQuery();
      scheduleSearch();
    }
  }

  /* -------------------------------------------------------------- player */

  function onPlayerStarted(ch, mode) {
    FL.store.pushRecent(mode, ch);
  }

  function onPlayerExit() {
    // Logos/mapas carregaram durante o player: re-renderiza para aplica-los na tela de fundo.
    var pendingRadio = radioLogosPendingRender && state.mode === 'radio';
    var pendingTv = tvAssetsPendingRender && state.mode === 'tv';
    if (pendingRadio || pendingTv) {
      radioLogosPendingRender = false;
      tvAssetsPendingRender = false;
      captureState();
      renderCurrent({ restore: true });
      return;
    }
    // O player fecha; se a tela de fundo mudou (recentes/favoritos), re-renderiza.
    if (state.view === 'home' || state.view === 'favorites') {
      captureState();
      renderCurrent({ restore: true });
    }
  }

  function startPlayer(playlist, index, context) {
    if (!playlist || !playlist[index]) return;
    // Garante os mapas necessarios tambem quando o player e aberto direto (ex.: rota sem lista).
    if (state.mode === 'radio') ensureRadioAssets(); else ensureTvAssets();
    FL.player.play({ playlist: playlist, index: index, mode: state.mode, context: context || '' });
  }

  /* ---------------------------------------------------------- navegacao */

  function navigate(view) {
    if (view === state.view && !state.list) {
      focusContentFirst() || focusActiveSide();
      return;
    }
    pushHistory();
    FL.nav.setScope(null);
    state.view = view;
    state.list = null;
    renderCurrent({});
    syncChrome();
  }

  function switchMode(mode) {
    if (!mode || mode === state.mode) {
      var cur = FL.nav.current();
      if (cur && cur.getAttribute('data-action') === 'mode') return;
      return;
    }
    pushHistory();
    FL.nav.setScope(null);
    state.mode = mode === 'radio' ? 'radio' : 'tv';
    state.view = 'home';
    state.list = null;
    resetSearch();
    renderCurrent({ fresh: true, initialFid: 'mode-' + state.mode });
    syncChrome();
  }

  function goBack() {
    if (state.view === 'search' && state.search.keyboardOpen) {
      closeKeyboard(false);
      return;
    }
    if (!state.history.length) {
      if (state.view === 'home') { openExitDialog(); return; }
      navigate('home');
      return;
    }
    var snap = state.history.pop();
    FL.nav.setScope(null);
    if (state.search.keyboardOpen) closeKeyboardSilent();
    state.mode = snap.mode;
    state.view = snap.view;
    state.list = snap.list;
    renderCurrent({ restore: true });
    // Lista do historico vem sem os canais (snapshot leve): recarrega do cache da API e restaura
    // foco/rolagem quando os dados chegam.
    if (state.view === 'list' && state.list && !state.list.channels) loadListChannels(state.list);
    syncChrome();
  }

  function closeKeyboardSilent() {
    state.search.keyboardOpen = false;
    var layer = $('kb-layer');
    if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
    FL.nav.setScope(null);
  }

  /* ------------------------------------------------------------- dialogo */

  // Dialogo generico (saida e confirmacoes). Foco inicial em Cancelar; OK executa onOk depois de fechar.
  function openDialog(cfg) {
    cfg = cfg || {};
    state.focusBeforeDialog = FL.nav.current();
    state.dialog = cfg.name || 'confirm';
    state.dialogOk = cfg.onOk || null;
    var dlg = dialogRoot;
    var cancelFid = cfg.cancelFid || 'dlg-cancel';
    var okFid = cfg.okFid || 'dlg-confirm';
    dlg.innerHTML = '<div class="dialog-card' + (cfg.danger ? ' danger' : '') + '">' +
      '<div class="dialog-ic">' + svg(cfg.icon || 'tv') + '</div>' +
      '<h2>' + esc(cfg.title || '') + '</h2>' +
      '<p>' + esc(cfg.text || '') + '</p>' +
      '<div class="dialog-actions">' +
        '<button type="button" class="btn" data-focusable data-fid="' + esc(cancelFid) + '" data-action="dialog-cancel">' + esc(cfg.cancelLabel || t('common.cancel')) + '</button>' +
        '<button type="button" class="btn primary' + (cfg.danger ? ' danger' : '') + '" data-focusable data-fid="' + esc(okFid) + '" data-action="dialog-ok">' + esc(cfg.okLabel || t('common.confirm')) + '</button>' +
      '</div>' +
      '</div>';
    dlg.classList.remove('hidden');
    dlg.setAttribute('aria-hidden', 'false');
    FL.nav.setScope(dlg);
    var btn = dlg.querySelector('[data-fid="' + cancelFid + '"]');
    if (btn) FL.nav.focus(btn, { scroll: false });
  }

  function closeDialog() {
    state.dialog = null;
    state.dialogOk = null;
    dialogRoot.classList.add('hidden');
    dialogRoot.setAttribute('aria-hidden', 'true');
    dialogRoot.innerHTML = '';
    FL.nav.setScope(null);
    var prev = state.focusBeforeDialog;
    state.focusBeforeDialog = null;
    if (prev && document.body.contains(prev)) FL.nav.focus(prev, { scroll: false });
    else FL.nav.refresh();
  }

  function openExitDialog() {
    openDialog({
      name: 'exit',
      icon: 'tv',
      title: t('exit.title'),
      text: t('exit.text'),
      okLabel: t('exit.ok'),
      cancelFid: 'dlg-cancel',
      okFid: 'dlg-exit',
      onOk: exitApp
    });
  }
  function closeExitDialog() { closeDialog(); }

  function exitApp() {
    try {
      if (window.tizen && tizen.application && tizen.application.getCurrentApplication) {
        tizen.application.getCurrentApplication().exit();
        return;
      }
    } catch (e) {}
    try { window.close(); } catch (e) {}
    try { closeDialog(); } catch (e) {}
  }

  /* ------------------------------------------------------------- idioma */

  function listTitleFor(type, id, mode, fallback) {
    try {
      if (type === 'country') return FL.api.countryName(id) || fallback || id;
      var cats = FL.api.getCategories(mode);
      for (var i = 0; i < cats.length; i++) if (cats[i].id === id) return cats[i].label;
    } catch (e) {}
    return fallback || id;
  }

  function relabelList(L) {
    if (!L) return;
    L.title = listTitleFor(L.type, L.id, L.mode, L.title);
    L.subtitle = L.channels ? countLabel(L.channels.length, L.mode) : t('list.loadingShort');
    if (L.error) L.error = t('err.checkConnection');
  }

  function relabelHistory() {
    for (var i = 0; i < state.history.length; i++) {
      var snap = state.history[i];
      if (snap && snap.list) relabelList(snap.list);
    }
    relabelList(state.list);
  }

  function applyLanguageChange() {
    var keepFid = state.booted ? FL.nav.currentFid() : null;
    applyStaticTexts();
    state.views = {};
    state.countries = null;
    if (state.search && state.search.error) state.search.error = t('err.checkConnection');
    relabelHistory();
    if (!state.booted) return;
    FL.nav.clearFocus();
    renderCurrent({});
    if (keepFid) {
      var keepEl = FL.nav.findByFid(keepFid, document);
      if (keepEl) FL.nav.focus(keepEl, { scroll: false });
    }
    syncChrome();
  }

  /* ------------------------------------------------------------- ajustes */

  var appToastTimer = null;
  function appToast(msg) {
    var el = $('app-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(appToastTimer);
    appToastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2600);
  }

  function settingRowDefs() {
    var sec = {
      language: t('settings.section.language'),
      playback: t('settings.section.playback'),
      ui: t('settings.section.interface'),
      youtube: t('settings.section.youtube'),
      data: t('settings.section.data')
    };
    return [
      { key: 'language', section: sec.language, type: 'choice', label: t('settings.language.label'), desc: t('settings.language.desc') },
      { key: 'preferQuality', section: sec.playback, type: 'toggle', label: t('settings.preferQuality.label'), desc: t('settings.preferQuality.desc') },
      { key: 'connProfile', section: sec.playback, type: 'choice', label: t('settings.connProfile.label'), desc: t('settings.connProfile.desc') },
      { key: 'bufferPreset', section: sec.playback, type: 'choice', label: t('settings.bufferPreset.label'), desc: t('settings.bufferPreset.desc') },
      { key: 'tuneSec', section: sec.playback, type: 'choice', label: t('settings.tuneSec.label'), desc: t('settings.tuneSec.desc') },
      { key: 'watchdogSec', section: sec.playback, type: 'choice', label: t('settings.watchdogSec.label'), desc: t('settings.watchdogSec.desc') },
      { key: 'animations', section: sec.ui, type: 'toggle', label: t('settings.animations.label'), desc: t('settings.animations.desc') },
      { key: 'eco', section: sec.ui, type: 'toggle', label: t('settings.eco.label'), desc: t('settings.eco.desc') },
      { key: 'sleepMin', section: sec.ui, type: 'choice', label: t('settings.sleepMin.label'), desc: t('settings.sleepMin.desc') },
      { key: 'ytResolver', section: sec.youtube, type: 'toggle', label: t('settings.ytResolver.label'), desc: t('settings.ytResolver.desc') },
      { key: 'clearFav', section: sec.data, type: 'action', label: t('settings.clearFav.label'), desc: t('settings.clearFav.desc') },
      { key: 'clearCache', section: sec.data, type: 'action', label: t('settings.clearCache.label'), desc: t('settings.clearCache.desc') },
      { key: 'resetSettings', section: sec.data, type: 'action', label: t('settings.resetSettings.label'), desc: t('settings.resetSettings.desc') },
      { key: 'wipeAll', section: sec.data, type: 'action', label: t('settings.wipeAll.label'), desc: t('settings.wipeAll.desc') }
    ];
  }

  function settingChoices(key) {
    try {
      if (key === 'language') {
        var lv = FL.i18n.langs(), lvals = [], llabels = [];
        for (var li = 0; li < lv.length; li++) { lvals.push(lv[li].val); llabels.push(lv[li].label); }
        return { vals: lvals, labels: llabels };
      }
      if (key === 'connProfile') {
        var cvals = FL.settings.CONN_OPTS.slice(), clabels = [];
        for (var ci = 0; ci < cvals.length; ci++) clabels.push(FL.settings.CONN_PROFILES[cvals[ci]].label);
        return { vals: cvals, labels: clabels };
      }
      if (key === 'bufferPreset') {
        var vals = FL.settings.BUFFER_OPTS, labels = [];
        for (var i = 0; i < vals.length; i++) labels.push(FL.settings.BUFFERS[vals[i]].label);
        return { vals: vals, labels: labels };
      }
      if (key === 'tuneSec') return { vals: FL.settings.TUNE_OPTS.slice(), labels: FL.settings.TUNE_OPTS.map(function (v) { return v + ' s'; }) };
      if (key === 'watchdogSec') return { vals: FL.settings.WATCH_OPTS.slice(), labels: FL.settings.WATCH_OPTS.map(function (v) { return v + ' s'; }) };
      if (key === 'sleepMin') {
        var sv = FL.settings.SLEEP_OPTS.slice();
        return { vals: sv, labels: sv.map(function (v) { return v > 0 ? (v + ' min') : t('common.off'); }) };
      }
    } catch (e) {}
    return { vals: [], labels: [] };
  }

  function currentChoiceValue(key) {
    if (key === 'sleepMin') return (FL.sleep && FL.sleep.isActive && FL.sleep.isActive()) ? FL.sleep.chosenMin() : 0;
    var v = FL.settings ? FL.settings.get(key) : null;
    return v == null ? '' : v;
  }

  function settingBoolValue(key) {
    if (key === 'ytResolver') {
      var v = FL.settings ? FL.settings.get('ytResolver') : null;
      if (v === null || v === undefined) return !(window.FL_CONFIG && window.FL_CONFIG.ytResolver === false);
      return !!v;
    }
    return !!(FL.settings && FL.settings.get(key));
  }

  function settingValueHTML(def) {
    if (def.type === 'toggle') {
      var on = settingBoolValue(def.key);
      return '<span class="set-switch' + (on ? ' on' : '') + '"><i></i></span><span class="set-val-txt">' + (on ? t('common.on') : t('common.off')) + '</span>';
    }
    if (def.type === 'choice') {
      var c = settingChoices(def.key);
      var cur = currentChoiceValue(def.key);
      var idx = c.vals.indexOf(cur);
      var txt = idx >= 0 ? c.labels[idx] : (def.key === 'connProfile' && cur === 'personalizado' ? t('conn.personalizado') : '—');
      if (def.key === 'sleepMin' && FL.sleep && FL.sleep.isActive && FL.sleep.isActive()) {
        txt += ' ' + t('settings.sleepLeft', { n: FL.sleep.remainingMin() });
      }
      return '<span class="set-val-txt">' + esc(txt) + '</span><span class="set-arrows">◀ ▶</span>';
    }
    return '<span class="set-val-txt set-more">…</span>';
  }

  function renderSettingValue(key) {
    var cell = $('set-val-' + key);
    if (!cell) return;
    var defs = settingRowDefs();
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].key === key) { cell.innerHTML = settingValueHTML(defs[i]); return; }
    }
  }

  function updateAllSettingRows() {
    if (state.view !== 'settings') return;
    var defs = settingRowDefs();
    for (var i = 0; i < defs.length; i++) renderSettingValue(defs[i].key);
  }

  function renderSettings(opts) {
    var defs = settingRowDefs();
    var html = '<div class="settings-list">';
    var curSec = null;
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      if (d.section !== curSec) {
        if (curSec !== null) html += '</section>';
        curSec = d.section;
        html += '<section class="set-section"><div class="set-group-title">' + esc(curSec) + '</div>';
      }
      html += '<button type="button" class="set-row set-' + d.type + '" data-focusable data-fid="set-' + esc(d.key) + '" data-action="setting-' + d.type + '" data-key="' + esc(d.key) + '">' +
        '<span class="set-info"><span class="set-label">' + esc(d.label) + '</span><span class="set-desc">' + esc(d.desc) + '</span></span>' +
        '<span class="set-value" id="set-val-' + esc(d.key) + '">' + settingValueHTML(d) + '</span>' +
        '</button>';
    }
    if (curSec !== null) html += '</section>';
    html += '</div><div class="settings-foot">Famelack TV ' + (window.FL_VERSION || '1.13.0') + ' &nbsp;·&nbsp; ' + esc(t('settings.foot')) + '</div>';
    content.innerHTML = html;
    finishViewRender(opts, 'set-language');
  }

  function resetAfterDataClear() {
    state.views = {};
    state.countries = null;
    state.fav = null;
    resetSearch();
  }

  function applySettingValue(key, val) {
    if (key === 'language') {
      try { FL.settings.set('language', val); } catch (e) {}
      var langs = FL.i18n.langs(), langLabel = val;
      for (var li = 0; li < langs.length; li++) if (langs[li].val === val) langLabel = langs[li].label;
      appToast(t('toast.language', { lang: langLabel }));
      return;
    }
    if (key === 'sleepMin') {
      if (FL.sleep) { if (val > 0) FL.sleep.set(val); else FL.sleep.cancel(); }
      updateAllSettingRows();
      return;
    }
    if (key === 'ytResolver') {
      try { FL.settings.set('ytResolver', !!val); } catch (e) {}
      resetSearch();
      state.views = {};
      appToast(val ? t('toast.youtubeOn') : t('toast.youtubeOff'));
      updateAllSettingRows();
      return;
    }
    try { FL.settings.set(key, val); } catch (e) {}
    if (key === 'eco') {
      // Ao desligar, os mapas sao carregados quando a proxima tela de cartoes for aberta.
      appToast(val ? t('toast.ecoOn') : t('toast.ecoOff'));
    } else if (key === 'animations') {
      appToast(val ? t('toast.animOn') : t('toast.animOff'));
    } else if (key === 'connProfile') {
      var prof = FL.settings.CONN_PROFILES && FL.settings.CONN_PROFILES[val];
      appToast(t('toast.connProfile', { label: prof ? prof.label : val }));
    }
    updateAllSettingRows();
  }

  function toggleSetting(key) {
    applySettingValue(key, !settingBoolValue(key));
  }

  function stepSetting(key, dir) {
    var c = settingChoices(key);
    if (!c.vals.length) return;
    var cur = currentChoiceValue(key);
    var idx = c.vals.indexOf(cur);
    if (idx < 0) idx = 0;
    var next = c.vals[(idx + dir + c.vals.length) % c.vals.length];
    applySettingValue(key, next);
  }

  function runSettingAction(key) {
    if (key === 'clearFav') {
      openDialog({
        name: 'confirm', icon: 'star', danger: true,
        title: t('dialog.clearFav.title'),
        text: t('dialog.clearFav.text'),
        okLabel: t('dialog.clearFav.ok'),
        onOk: function () {
          try { FL.store.clearUserData(); } catch (e) {}
          resetAfterDataClear();
          appToast(t('toast.clearFavDone'));
        }
      });
      return;
    }
    if (key === 'clearCache') {
      openDialog({
        name: 'confirm', icon: 'globe', danger: true,
        title: t('dialog.clearCache.title'),
        text: t('dialog.clearCache.text'),
        okLabel: t('dialog.clearCache.ok'),
        onOk: function () {
          try { FL.api.clearCache(); } catch (e) {}
          try { if (FL.yt && FL.yt.clearCache) FL.yt.clearCache(); } catch (e) {}
          resetAfterDataClear();
          appToast(t('toast.clearCacheDone'));
        }
      });
      return;
    }
    if (key === 'resetSettings') {
      openDialog({
        name: 'confirm', icon: 'compass', danger: true,
        title: t('dialog.reset.title'),
        text: t('dialog.reset.text'),
        okLabel: t('dialog.reset.ok'),
        onOk: function () {
          try { FL.settings.reset(); } catch (e) {}
          resetAfterDataClear();
          updateAllSettingRows();
          appToast(t('toast.resetDone'));
        }
      });
      return;
    }
    if (key === 'wipeAll') {
      openDialog({
        name: 'confirm', icon: 'exit', danger: true,
        title: t('dialog.wipe.title'),
        text: t('dialog.wipe.text'),
        okLabel: t('dialog.wipe.ok'),
        onOk: function () {
          try { FL.store.clearUserData(); } catch (e) {}
          try { FL.api.clearCache(); } catch (e) {}
          try { if (FL.yt && FL.yt.clearCache) FL.yt.clearCache(); } catch (e) {}
          try { FL.settings.reset(); } catch (e) {}
          resetAfterDataClear();
          updateAllSettingRows();
          appToast(t('toast.wipeDone'));
        }
      });
      return;
    }
  }

  /* ------------------------------------------------------------ acoes */

  function activateCurrent() {
    var el = FL.nav.current();
    if (el) activate(el);
  }

  function activate(el) {
    if (!el) return;
    var d = el.dataset;
    var action = d.action;
    if (action === 'mode') { switchMode(d.mode); return; }
    if (action === 'nav') { navigate(d.nav); return; }
    if (action === 'open-category') { openList('category', d.id); return; }
    if (action === 'open-country') { openList('country', d.id, d.name); return; }
    if (action === 'play-shelf') {
      var shelf = d.shelf === 'recent' ? FL.store.recent(state.mode) : FL.store.favorites(state.mode);
      var idx = parseInt(d.index, 10) || 0;
      var ctx = d.shelf === 'recent' ? t(state.mode === 'radio' ? 'home.continue.radio' : 'home.continue.tv') : t('home.favorites');
      startPlayer(shelf, idx, ctx);
      return;
    }
    if (action === 'play-channel') {
      if (state.list && state.list.channels) {
        var i2 = parseInt(d.index, 10) || 0;
        startPlayer(state.list.view || state.list.channels, i2, state.list.title);
      }
      return;
    }
    if (action === 'list-filter') { setListTool('filter', d.val); return; }
    if (action === 'list-sort') { setListTool('sort', d.val); return; }
    if (action === 'setting-toggle') { toggleSetting(d.key); return; }
    if (action === 'setting-choice') { stepSetting(d.key, 1); return; }
    if (action === 'setting-action') { runSettingAction(d.key); return; }
    if (action === 'play-search') {
      var i3 = parseInt(d.index, 10) || 0;
      startPlayer(state.search.results, i3, t('context.search', { q: state.search.query.trim() }));
      return;
    }
    if (action === 'retry-list') {
      if (state.list) loadListChannels(state.list);
      return;
    }
    if (action === 'retry-view') { renderCurrent({}); return; }
    if (action === 'open-kb') { openKeyboard(); return; }
    if (action === 'kb') { handleKb(d.k); return; }
    if (action === 'dialog-cancel') { closeDialog(); return; }
    if (action === 'dialog-ok') {
      var dlgCb = state.dialogOk;
      closeDialog();
      if (dlgCb) { try { dlgCb(); } catch (e) {} }
      return;
    }
    if (action === 'dialog-exit') { closeDialog(); exitApp(); return; }
  }

  /* -------------------------------------------------------------- teclado */

  function onKeyDown(e) {
    var k = e.keyCode || e.which || 0;
    // Alguns modelos/firmwares entregam keyCodes diferentes para teclas registradas
    // (getSupportedKeys); traduz para os codigos canonicos usados no app.
    if (FL.keyAlias && FL.keyAlias[k]) k = FL.keyAlias[k];
    var key = e.key || '';
    var s = state.search;

    if (FL.player.isActive()) {
      if (FL.player.handleKey(k, e)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    if (state.dialog) {
      if (k === KEY.LEFT) { e.preventDefault(); FL.nav.move('left'); }
      else if (k === KEY.RIGHT) { e.preventDefault(); FL.nav.move('right'); }
      else if (k === KEY.UP) { e.preventDefault(); FL.nav.move('up'); }
      else if (k === KEY.DOWN) { e.preventDefault(); FL.nav.move('down'); }
      else if (k === KEY.ENTER) { e.preventDefault(); activateCurrent(); }
      else if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE) { e.preventDefault(); closeDialog(); }
      return;
    }

    if (state.view === 'search' && s.keyboardOpen) {
      if (k === KEY.BACK || k === KEY.ESC) { e.preventDefault(); closeKeyboard(false); return; }
      if (key === 'Backspace') { e.preventDefault(); handleKb('BKSP'); return; }
      if (key && key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (/\p{L}|\p{N}/u.test(key)) { e.preventDefault(); handleKb(key.toUpperCase()); return; }
        if (key === ' ') { e.preventDefault(); handleKb('SPACE'); return; }
      }
      if (k === KEY.LEFT) { e.preventDefault(); FL.nav.move('left'); return; }
      if (k === KEY.RIGHT) { e.preventDefault(); FL.nav.move('right'); return; }
      if (k === KEY.UP) { e.preventDefault(); FL.nav.move('up'); return; }
      if (k === KEY.DOWN) { e.preventDefault(); FL.nav.move('down'); return; }
      if (k === KEY.ENTER) { e.preventDefault(); activateCurrent(); return; }
      return;
    }

    if (state.view === 'search' && key && key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && /\p{L}|\p{N}/u.test(key)) {
      e.preventDefault();
      openKeyboard();
      handleKb(key.toUpperCase());
      return;
    }

    // Ajustes: em linhas de escolha, ◀ ▶ alteram o valor direto sem mover o foco.
    if (state.view === 'settings' && (k === KEY.LEFT || k === KEY.RIGHT)) {
      var curSet = FL.nav.current();
      if (curSet && curSet.dataset && curSet.dataset.action === 'setting-choice') {
        e.preventDefault();
        stepSetting(curSet.dataset.key, k === KEY.RIGHT ? 1 : -1);
        return;
      }
    }

    switch (k) {
      case KEY.LEFT: e.preventDefault(); FL.nav.move('left'); break;
      case KEY.RIGHT: e.preventDefault(); FL.nav.move('right'); break;
      case KEY.UP: e.preventDefault(); FL.nav.move('up'); break;
      case KEY.DOWN: e.preventDefault(); FL.nav.move('down'); break;
      case KEY.ENTER: e.preventDefault(); activateCurrent(); break;
      case KEY.BACK: case KEY.ESC: case KEY.BACKSPACE: e.preventDefault(); goBack(); break;
      default: break;
    }
  }

  // Codigos canonicos usados pelo app (o Tizen documenta esses valores, mas getSupportedKeys()
  // pode variar por modelo/firmware; nesse caso o evento e traduzido em onKeyDown).
  var REGISTER_CANON = {
    MediaPlay: 415, MediaPause: 19, MediaStop: 413, MediaPlayPause: 10252, MediaFastForward: 417, MediaRewind: 412,
    Info: 457, ColorF0Red: 403, ColorF1Green: 404, ColorF2Yellow: 405, ColorF3Blue: 406,
    ChannelUp: 427, ChannelDown: 428
  };

  function registerKeys() {
    var alias = {};
    try {
      if (window.tizen && tizen.tvinputdevice && tizen.tvinputdevice.registerKey) {
        var got = {};
        try {
          if (typeof tizen.tvinputdevice.getSupportedKeys === 'function') {
            var list = tizen.tvinputdevice.getSupportedKeys() || [];
            for (var j = 0; j < list.length; j++) {
              if (list[j] && list[j].name) got[list[j].name] = Number(list[j].code) || 0;
            }
          }
        } catch (e) {}
        var names = Object.keys(REGISTER_CANON);
        for (var i = 0; i < names.length; i++) {
          var name = names[i];
          try { tizen.tvinputdevice.registerKey(name); } catch (e) {}
          var code = got[name] || 0;
          if (code && code !== REGISTER_CANON[name]) alias[code] = REGISTER_CANON[name];
        }
      }
    } catch (e) {}
    FL.keyAlias = alias;
  }

  /* ------------------------------------------------------- imagens (load/error) */

  // Logos de canal (.tile-img, filho direto do .tile) e bandeiras (.flag dentro de .flag-wrap).
  function onLogoLoad(e) {
    var t = e.target;
    if (!t || !t.classList) return;
    if (t.classList.contains('tile-img')) {
      if (t.parentNode && t.parentNode.classList.contains('tile')) t.parentNode.classList.add('logo-ok');
    } else if (t.classList.contains('flag')) {
      var wrap = t.parentNode;
      var fb = wrap && wrap.querySelector('.flag-fallback');
      if (fb) fb.classList.remove('show');
    }
  }
  function onLogoError(e) {
    var t = e.target;
    if (!t || !t.classList) return;
    if (t.classList.contains('tile-img')) {
      if (t.parentNode && t.parentNode.classList.contains('tile')) t.parentNode.classList.add('logo-fail');
    } else if (t.classList.contains('flag')) {
      t.style.display = 'none';
      var wrap = t.parentNode;
      var fb = wrap && wrap.querySelector('.flag-fallback');
      if (fb) fb.classList.add('show');
    }
  }

  /* --------------------------------------------------------------- boot */

  function init() {
    content = $('content');
    titleEl = $('view-title');
    subEl = $('view-sub');
    topRightEl = $('topbar-right');
    dialogRoot = $('dialog-root');

    try { FL.settings.init(); } catch (e) {}
    applyStaticTexts();
    try {
      FL.settings.onChange(function (key) {
        if (key === 'language' || key === 'reset') { applyLanguageChange(); return; }
        if (state.view === 'settings') updateAllSettingRows();
      });
    } catch (e) {}
    // Timer de sono: ao vencer, para o player e desliga a tela (se a API existir) ou sai do app.
    try {
      FL.sleep.onExpire(function () {
        try { if (FL.player && FL.player.isActive && FL.player.isActive()) FL.player.stop(); } catch (e) {}
        var screenOff = false;
        try {
          if (window.tizen && tizen.power) {
            if (typeof tizen.power.turnScreenOff === 'function') { tizen.power.turnScreenOff(); screenOff = true; }
            else if (typeof tizen.power.request === 'function') { tizen.power.request('SCREEN', 'SCREEN_OFF'); screenOff = true; }
          }
        } catch (e) {}
        if (!screenOff) { try { exitApp(); } catch (e) {} }
      });
    } catch (e) {}

    FL.nav.init();
    FL.player.init({ onExit: onPlayerExit, onStarted: onPlayerStarted });
    registerKeys();

    document.addEventListener('keydown', onKeyDown, true);
    content.addEventListener('scroll', onContentScroll, { passive: true });
    // Eventos de load/error nao borbulham, mas passam pela fase de captura.
    document.addEventListener('load', onLogoLoad, true);
    document.addEventListener('error', onLogoError, true);

    state.mode = 'tv';
    state.view = 'home';
    state.list = null;
    syncChrome();
    renderCurrent({ fresh: true, initialFid: 'nav-home' });
    state.booted = true;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // exposto apenas para depuracao/testes
  window.__famelack = { state: state };
})();
