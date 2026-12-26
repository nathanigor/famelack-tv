/* Famelack TV - player: AVPlay (HLS), HTML5 audio/video e YouTube (resolver publico / helper) */
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};

  var UI_HIDE_MS = 5000;
  var TIMEOUT_PREPARE = 15000;
  var TIMEOUT_YOUTUBE = 30000;
  var BUFFER_FOR_PLAY_SEC = 4;      // AVPlay: segundos de buffer antes do 1o frame (zapping rapido)
  var BUFFER_FOR_RESUME_SEC = 10;   // AVPlay: segundos de buffer ao retomar/reconectar (evita loop de rebuffer)
  var MAX_RECONNECTS = 2;           // tentativas de reconectar a MESMA fonte se o sinal cair tocando
  var RECONNECT_DELAY_MS = 700;
  var STALL_MS_DEFAULT = 9000;      // relogio de playback parado por esse tempo -> reconecta
  var FIRST_GUESS_TIMEOUT_MS = 8000; // 1a fonte sem afinidade quando ha outras: falha rapido (failover)
  var BAND_SETTLE_MS = 2500;        // espera a base (raw/faixas) ficar estavel antes do heurismo de banda

  var root, stage, bg, titleEl, subEl, spinnerWrap, statusEl, errorEl, errTitleEl, errTextEl,
      btnRetry, btnBack, hintsEl, srcEl, toastEl, favEl, uiEl,
      srcPanelEl, srcChanEl, srcListEl,
      actSrcEl, actFavEl, actFavLabel, actSleepEl, actSleepLabel, actAudioEl, actSubEl, actInfoEl, btnSources,
      sleepEl, sleepListEl, audioEl, audioListEl, audioChanEl, subPickerEl, subListEl, subChanEl, diagEl, clockEl, prevEl, nextEl;

  var active = false;
  var playlist = [];
  var index = 0;
  var channel = null;
  var mode = 'tv';
  var contextLabel = '';
  var sources = [];
  var sourceIdx = 0;
  var session = 0;
  var attemptSeq = 0;
  var backend = null;
  var uiVisible = true;
  var loading = false;
  var errorOpen = false;
  var errorFocus = 0;
  var paused = false;
  var uiTimer = null;
  var spinnerTimer = null;
  var toastTimer = null;
  var clockTimer = null;
  var resolutionTimer = null;
  var reconnectTimer = null;
  var watchTimer = null;
  var callbacks = {};

  var reconnectLeft = 0;
  var pendingFallback = null;   // { list: [fontes resolvidas], current: indice tocando }
  var currentCandKey = '';
  var clockSeen = false;
  var lastClockAt = 0;
  var forceResolveOnce = false; // botao "Tentar novamente": forca nova resolucao do YouTube
  var srcPanelOpen = false;     // painel de fontes (acao "Fontes")
  var srcPanelFocus = 0;
  var actFocus = 0;             // id da acao em foco: 0 Fontes, 1 Favoritar, 2 Dormir, 3 Audio, 4 Legenda, 5 Info
  var audioActVisible = false;  // acao Audio so aparece quando o stream informa mais de uma faixa de audio
  var subActVisible = false;    // acao Legenda so aparece quando o stream informa faixas de texto
  var sleepOpen = false;        // seletor do timer de sono
  var sleepFocus = 0;
  var audioOpen = false;        // seletor de faixas de audio (AVPlay)
  var audioFocus = 0;
  var audioItems = [];
  var audioCurrentIndex = null;
  var subOpen = false;          // seletor de legendas (AVPlay)
  var subFocus = 0;
  var subItems = [];
  var subTracksCache = [];
  var subTracksCount = 0;
  var audioTracksCount = -1;    // total de faixas de audio lido de getTotalTrackInfo (-1 = nao informado)
  var subCurrentIndex = 'off';  // 'off' = legendas desligadas; senao, o indice (rawIndex) da faixa de texto atual
  var diagOpen = false;         // painel de diagnostico (Info)
  var diagTimer = null;
  var diagKey = '';             // estrutura atual do painel (para atualizar so os valores)
  var diagVals = [];
  var diagData = { tuneStartedAt: 0, playStartedAt: 0, fails: 0, reconnects: 0, rebufCount: 0, rebufMs: 0, lastReason: '', lastResolve: null };
  var rebufAt = 0;               // inicio do rebuffering em andamento (0 = nao esta rebufferando)
  var tuneFailedKeys = [];       // fontes diretas que falharam antes de tocar nesta sintonia (saude das fontes)
  var manualPick = false;        // proxima tentativa foi escolha manual no painel Fontes (nao encurtar timeout)
  var liveBaseChangeAt = 0;      // quando a resolucao base (raw/faixa dinamica) mudou pela ultima vez
  var liveInfo = null;          // info real do video em reproducao (AVPlay getCurrentStreamInfo / HTML5 video)
  // Rastreamento da transmissao real (v1.10.0): alem do getCurrentStreamInfo, usa a banda atual,
  // o bitrate do decodificador, o evento PLAYER_MSG_RESOLUTION_CHANGED (com eventData) e as
  // variantes de video de getTotalTrackInfo para acompanhar trocas de qualidade mesmo quando o
  // firmware demora/nao atualiza o extra_info do video.
  var liveVariants = [];        // variantes de video informadas pelo getTotalTrackInfo (index,width,height,bitrate,codec)
  var liveLastRaw = null;       // ultimo video visto em getCurrentStreamInfo (para detectar quando ele muda sozinho)
  var liveRawChangeAt = 0;      // quando o video de getCurrentStreamInfo mudou pela ultima vez
  var liveChangeSeq = 0;        // carimbo monotono de mudancas (compara raw x totalTrackInfo por recencia)
  var liveRawStamp = 0;         // ultimo carimbo de mudanca do getCurrentStreamInfo
  var liveTotStamp = 0;         // ultimo carimbo de mudanca da faixa atual do getTotalTrackInfo
  var liveTotalSig = '';        // assinatura da lista de videos do getTotalTrackInfo (detecta mudancas)
  var liveTotalCur = null;      // faixa atual detectada no getTotalTrackInfo (lista com 1 video ou entrada que mudou)
  var liveHint = null;          // { width, height, bitrate, at } extraido do eventData do AVPlay
  var liveHintAt = 0;
  var liveOverride = null;      // { width, height, bitrate, origin:'evento'|'banda', at } quando a base esta defasada
  var liveBandCandKey = '';     // candidato de variante mapeado pela banda/bitrate atual (para confirmar em 2 amostras)
  var liveBandCandCount = 0;
  var liveBandMissCount = 0;    // amostras seguidas sem candidato (limpa override 'banda' que ficou preso)
  var liveBandwidth = 0;        // ultima banda atual conhecida (bps): getStreamingProperty CURRENT_BANDWIDTH ou evento
  var liveBandwidthRaw = '';    // ultimo valor bruto lido de CURRENT_BANDWIDTH (diagnostico)
  var liveDecBitrateRaw = '';   // ultimo valor bruto lido de getVideoBitrate() (diagnostico)
  var liveAvailBitrateRaw = ''; // ultimo AVAILABLE_BITRATE lido (diagnostico, so com o painel aberto)
  var trackProbeLeft = 0;       // quantas reamostragens de disponibilidade de faixas ainda fazer (tick do watchdog)
  var lastTrackProbeAt = 0;

  /* ------------------------------------------------------------- helpers */

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function hasAvplay() {
    try {
      return !!(window.webapis && webapis.avplay && typeof webapis.avplay.open === 'function');
    } catch (e) { return false; }
  }

  function isBack(k) { return k === 10009 || k === 27 || k === 8; }

  function isYoutubeUrl(u) {
    return /(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(u);
  }

  function classify(url) {
    var u = String(url || '').toLowerCase();
    if (isYoutubeUrl(u)) return 'youtube';
    var path = u.split('#')[0].split('?')[0];
    if (/\.m3u8$/.test(path) || path.indexOf('.m3u8') !== -1 || /\.mpd$/.test(path)) return 'hls';
    if (/\.(m3u|pls)$/.test(path)) return 'unsupported';
    return 'progressive';
  }

  function youtubeId(url) {
    if (FL.yt && FL.yt.videoId) return FL.yt.videoId(url);
    return '';
  }

  function ytHelperBase() {
    try {
      var cfg = window.FL_CONFIG;
      return cfg && typeof cfg.ytEmbedHelper === 'string' ? cfg.ytEmbedHelper.trim() : '';
    } catch (e) { return ''; }
  }

  function ytResolveEnabled() {
    try { return !!(FL.yt && typeof FL.yt.resolve === 'function' && FL.yt.enabled && FL.yt.enabled()); } catch (e) { return false; }
  }

  function stallMs() {
    try {
      var v = window.FL_CONFIG && Number(window.FL_CONFIG.stallMs);
      if (v >= 800) return v;
    } catch (e) {}
    return STALL_MS_DEFAULT;
  }
  function tuneTimeoutMs() {
    try {
      var v = window.FL_CONFIG && Number(window.FL_CONFIG.tuneTimeoutMs);
      if (v >= 1000) return v;
    } catch (e) {}
    return TIMEOUT_PREPARE;
  }
  function bufferPlaySec() {
    try {
      var v = window.FL_CONFIG && Number(window.FL_CONFIG.bufferPlaySec);
      if (v > 0) return v;
    } catch (e) {}
    return BUFFER_FOR_PLAY_SEC;
  }
  function bufferResumeSec() {
    try {
      var v = window.FL_CONFIG && Number(window.FL_CONFIG.bufferResumeSec);
      if (v > 0) return v;
    } catch (e) {}
    return BUFFER_FOR_RESUME_SEC;
  }

  function buildSources(ch) {
    var out = [];
    var seen = {};
    function add(key, kind, url, videoId, q, rm) {
      if (!key || seen[key]) return;
      seen[key] = 1;
      out.push({ key: key, kind: kind, url: url || '', videoId: videoId || '', q: q || '', rm: rm || null });
    }
    function addYoutube(url) {
      if (mode !== 'tv') return;
      var id = youtubeId(url);
      if (!id) return;
      // 1) tenta obter o stream direto (HLS/MP4) por instancias publicas e tocar no AVPlay
      if (ytResolveEnabled()) add('ytres:' + id, 'yt-resolve', id, id);
      // 2) se houver helper publicado, vira fallback (iframe)
      if (ytHelperBase()) add('ythlp:' + id, 'yt-helper', FL.api.normalizeYoutube(url), id);
    }
    var streams = ch.streams || [];
    for (var i = 0; i < streams.length; i++) {
      var kind = classify(streams[i]);
      if (kind === 'youtube') { addYoutube(streams[i]); continue; }
      if (kind === 'unsupported') continue;
      // qualidade informada no catalogo (js/quality.js) para esta URL, ou pista no proprio URL
      var q = (mode === 'tv' && FL.api && FL.api.qualityLabel) ? FL.api.qualityLabel(ch, i, streams[i]) : '';
      var rm = null;
      if (mode === 'radio' && FL.api) {
        rm = (FL.api.radioMeta && FL.api.radioMeta(ch, i)) || (FL.api.radioUrlMeta ? FL.api.radioUrlMeta(streams[i]) : null);
      }
      add('u:' + streams[i], kind, streams[i], '', q, rm);
    }
    if (mode === 'tv') {
      var yts = ch.youtube || [];
      for (var j = 0; j < yts.length; j++) addYoutube(yts[j]);
    }
    // Preferir maior qualidade (opcional, TV): ordena as fontes de stream por qualidade informada
    // (estavel; desconhecidas no fim), mantendo YouTube depois. A afinidade abaixo ainda vence.
    try {
      var preferQ = mode === 'tv' && FL.settings && FL.settings.get && FL.settings.get('preferQuality');
      if (preferQ && out.length > 1) {
        var ranked = [], others = [];
        for (var r = 0; r < out.length; r++) {
          var c = out[r];
          if (c.kind === 'hls' || c.kind === 'progressive') {
            ranked.push({ c: c, i: r, rank: FL.api && FL.api.qRank ? FL.api.qRank(c.q) : 0 });
          } else {
            others.push(c);
          }
        }
        ranked.sort(function (a, b) { return (b.rank - a.rank) || (a.i - b.i); });
        var sorted = [];
        for (var s = 0; s < ranked.length; s++) sorted.push(ranked[s].c);
        out = sorted.concat(others);
      }
    } catch (e) {}
    // Fontes diretas que falharam antes de tocar (em uma sintonia anterior na qual outra fonte
    // funcionou) vao para o fim por ate 24 h. A ultima fonte boa continua tendo prioridade maxima.
    try {
      if (out.length > 1 && FL.store && FL.store.failedSources) {
        var badMap = FL.store.failedSources(mode, ch.id) || {};
        var goodOut = [], badOut = [], anyBad = false;
        for (var h = 0; h < out.length; h++) {
          var hc = out[h];
          if (hc && hc.key && hc.key.indexOf('u:') === 0 && badMap[hc.key]) { badOut.push(hc); anyBad = true; }
          else goodOut.push(hc);
        }
        if (anyBad) out = goodOut.concat(badOut);
      }
    } catch (eH) {}
    // Ultima fonte que funcionou neste canal vai para a frente (sintoniza mais rapido e evita URL morta).
    if (out.length > 1 && FL.store && FL.store.lastSource) {
      var lastKey = FL.store.lastSource(mode, ch.id);
      if (lastKey) {
        for (var k = 1; k < out.length; k++) {
          if (out[k].key === lastKey) {
            var chosen = out.splice(k, 1)[0];
            out.unshift(chosen);
            break;
          }
        }
      }
    }
    return out;
  }

  function current(att) { return active && att === attemptSeq; }

  function clearTimers() {
    clearTimeout(uiTimer); uiTimer = null;
    clearTimeout(spinnerTimer); spinnerTimer = null;
    clearTimeout(reconnectTimer); reconnectTimer = null;
    clearTimeout(resolutionTimer); resolutionTimer = null;
  }

  function armTimeout(att, ms) {
    clearTimeout(spinnerTimer);
    spinnerTimer = setTimeout(function () {
      if (!current(att)) return;
      failCurrent(att, 'Tempo esgotado');
    }, ms);
  }

  /* ------------------------------------------------------------- overlay */

  // Evita escrever no DOM quando o texto nao mudou (updateUi/updateSrc/relogio sao chamados com frequencia).
  function setText(el, txt) {
    if (!el) return;
    if (el.__flText === txt) return;
    el.__flText = txt;
    el.textContent = txt;
  }
  function updateClock() {
    if (!clockEl) return;
    var d = new Date();
    var h = d.getHours(), m = d.getMinutes();
    setText(clockEl, (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m);
  }
  function stopClock() {
    if (clockTimer) { clearTimeout(clockTimer); clockTimer = null; }
  }
  // Relogio HH:MM: acorda so uma vez por minuto e somente enquanto o overlay esta visivel.
  function syncClock() {
    if (!active || !root || root.classList.contains('hidden') || !(uiVisible || loading || errorOpen)) {
      stopClock();
      return;
    }
    updateClock();
    if (clockTimer) return;
    var delay = 60000 - (Date.now() % 60000) + 60;
    clockTimer = setTimeout(function () {
      clockTimer = null;
      if (!active) return;
      syncClock();
    }, delay);
  }
  // Mostra para onde o rocker de canal leva: - (ChannelDown) = anterior, + (ChannelUp) = proximo,
  // respeitando a ordem/circularidade do playlist atual (lista/filtro/favoritos/busca).
  function updateNext() {
    var len = playlist.length;
    if (len < 2) {
      setText(prevEl, ''); if (prevEl) prevEl.classList.add('hidden');
      setText(nextEl, ''); if (nextEl) nextEl.classList.add('hidden');
      return;
    }
    var nxt = playlist[(index + 1) % len];
    var prv = playlist[(index - 1 + len) % len];
    if (prevEl) {
      if (prv && prv.name) {
        setText(prevEl, 'Anterior (−): ' + prv.name);
        prevEl.classList.remove('hidden');
      } else {
        setText(prevEl, '');
        prevEl.classList.add('hidden');
      }
    }
    if (nextEl) {
      if (nxt && nxt.name) {
        setText(nextEl, (mode === 'radio' ? 'Próxima (+): ' : 'Próximo (+): ') + nxt.name);
        nextEl.classList.remove('hidden');
      } else {
        setText(nextEl, '');
        nextEl.classList.add('hidden');
      }
    }
  }

  function updateUi() {
    root.classList.toggle('ui-visible', !!(uiVisible || loading || errorOpen));
    root.classList.toggle('error-open', !!errorOpen);
    spinnerWrap.classList.toggle('hidden', !loading);
    errorEl.classList.toggle('hidden', !errorOpen);
    syncClock();
  }

  function setLoading(on, mainText, subText) {
    loading = !!on;
    if (on) {
      uiVisible = true;
      clearTimeout(uiTimer);
      statusEl.innerHTML = '<div class="pl-status-main">' + esc(mainText || 'Carregando…') + '</div>' +
        (subText ? '<div class="pl-status-sub">' + esc(subText) + '</div>' : '');
    }
    updateUi();
  }

  function scheduleHide() {
    clearTimeout(uiTimer);
    if (!active || mode !== 'tv' || errorOpen || loading || diagOpen) return;
    uiTimer = setTimeout(function () {
      if (!active || errorOpen || loading || diagOpen || mode !== 'tv') return;
      uiVisible = false;
      updateUi();
    }, UI_HIDE_MS);
  }

  function showToast(msg) {
    setText(toastEl, msg);
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.add('hidden');
    }, 2600);
  }

  function showUi() {
    uiVisible = true;
    sampleLiveInfo();
    updateUi();
    scheduleHide();
  }

  /* Barra de acoes do overlay (controle sem botoes coloridos: ◀ ▶ alterna, OK seleciona).
     Acoes fixas: 0 Fontes, 1 Favoritar, 2 Dormir, 5 Info.
     Opcionais (so aparecem quando o stream informa): 3 Audio (>1 faixa), 4 Legenda (>0 faixas de texto). */
  function visibleActs() {
    var list = [0, 1, 2];
    if (audioActVisible) list.push(3);
    if (subActVisible) list.push(4);
    list.push(5);
    return list;
  }
  // Mostra/esconde Audio e Legenda conforme o stream e mantem o foco numa acao visivel.
  function applyActVisibility() {
    if (actAudioEl) actAudioEl.classList.toggle('hidden', !audioActVisible);
    if (actSubEl) actSubEl.classList.toggle('hidden', !subActVisible);
    var vis = visibleActs();
    if (vis.indexOf(actFocus) < 0) {
      if (actFocus === 4) actFocus = audioActVisible ? 3 : 2;
      else if (actFocus === 3) actFocus = 2;
      else actFocus = 0;
      if (vis.indexOf(actFocus) < 0) actFocus = 0;
    }
    applyActFocus();
  }
  function applyActFocus() {
    if (actSrcEl) actSrcEl.classList.toggle('focused', actFocus === 0);
    if (actFavEl) actFavEl.classList.toggle('focused', actFocus === 1);
    if (actSleepEl) actSleepEl.classList.toggle('focused', actFocus === 2);
    if (actAudioEl) actAudioEl.classList.toggle('focused', actFocus === 3);
    if (actSubEl) actSubEl.classList.toggle('focused', actFocus === 4);
    if (actInfoEl) actInfoEl.classList.toggle('focused', actFocus === 5);
  }
  function updateActFav() {
    var fav = channel ? FL.store.isFavorite(mode, channel.id) : false;
    if (actFavEl) actFavEl.classList.toggle('on', fav);
    setText(actFavLabel, fav ? 'Favoritado' : 'Favoritar');
  }
  function updateActSleep() {
    var activeSleep = !!(FL.sleep && FL.sleep.isActive && FL.sleep.isActive());
    var mins = activeSleep && FL.sleep.remainingMin ? FL.sleep.remainingMin() : 0;
    if (actSleepEl) actSleepEl.classList.toggle('on', activeSleep);
    setText(actSleepLabel, activeSleep ? ('Dormir ' + mins + ' min') : 'Dormir');
  }
  function activateAct(idx) {
    if (idx === 0) { openSourcesPanel(); return; }
    if (idx === 1) { toggleFavorite(); showUi(); return; }
    if (idx === 2) { openSleepPicker(); return; }
    if (idx === 3) { openAudioPicker(); return; }
    if (idx === 4) { openSubPicker(); return; }
    toggleDiag();
  }
  function showOverlay() {
    uiVisible = true;
    sampleLiveInfo();
    applyActFocus();
    updateActSleep();
    updateUi();
    scheduleHide();
  }

  function applyErrorFocus() {
    btnRetry.classList.toggle('focused', errorFocus === 0);
    if (btnSources) btnSources.classList.toggle('focused', errorFocus === 1);
    btnBack.classList.toggle('focused', errorFocus === 2);
  }

  function showError(title, text) {
    if (diagOpen) closeDiag(false);
    if (sleepOpen) closeSleepPicker(true);
    if (audioOpen) closeAudioPicker(true);
    if (subOpen) closeSubPicker(true);
    errorOpen = true;
    loading = false;
    uiVisible = true;
    errTitleEl.textContent = title;
    errTextEl.textContent = text;
    errorFocus = 0;
    applyErrorFocus();
    renderHints();
    updateUi();
  }

  function hideError() {
    if (!errorOpen) return;
    errorOpen = false;
    renderHints();
    updateUi();
  }

  function onPlayingCommon() {
    // O canal ja comecou: cancela o timeout de sintonia (senao ele derrubaria a reproducao
    // ~15 s depois, mesmo com o video tocando normalmente).
    clearTimeout(spinnerTimer); spinnerTimer = null;
    paused = false;
    loading = false;
    if (backend) backend.started = true;
    // Watchdog so roda quando ha AVPlay de fato tocando (radio HTML5/YouTube nao precisam).
    if (backend && backend.type === 'avplay') startWatch(); else stopWatch();
    // Disponibilidade das acoes Audio/Legenda e variantes de video (getTotalTrackInfo) antes da 1a amostra.
    if (mode === 'tv' && backend && backend.type === 'avplay') {
      trackProbeLeft = 4;
      lastTrackProbeAt = Date.now();
      refreshTrackAvail();
    }
    sampleLiveInfo();
    if (!diagData.playStartedAt) diagData.playStartedAt = Date.now();
    if (currentCandKey && channel && FL.store && FL.store.setLastSource) {
      try { FL.store.setLastSource(mode, channel.id, currentCandKey); } catch (e) {}
    }
    // Saude das fontes (v1.12.0): como esta fonte tocou, as fontes diretas que falharam antes
    // nesta sintonia sao marcadas por 24 h e a fonte atual (se direta) tem a marca limpa.
    if (channel) {
      try {
        if (tuneFailedKeys.length && FL.store && FL.store.markSourceFail) {
          for (var tf = 0; tf < tuneFailedKeys.length; tf++) {
            if (tuneFailedKeys[tf] !== currentCandKey) FL.store.markSourceFail(mode, channel.id, tuneFailedKeys[tf]);
          }
        }
        if (currentCandKey && currentCandKey.indexOf('u:') === 0 && FL.store && FL.store.clearSourceFail) {
          FL.store.clearSourceFail(mode, channel.id, currentCandKey);
        }
      } catch (eSf) {}
      tuneFailedKeys = [];
    }
    uiVisible = true;
    if (diagOpen) renderDiag();
    updateUi();
    scheduleHide();
  }

  /* -------------------------------------------------------------- chrome */

  function setBackend(type) {
    var all = ['avplay', 'avaudio', 'audio', 'video', 'youtube'];
    for (var i = 0; i < all.length; i++) {
      root.classList.toggle('backend-' + all[i], all[i] === type);
    }
    document.documentElement.classList.toggle('avplay-mode', type === 'avplay');
  }

  function updateFavBadge() {
    var fav = channel ? FL.store.isFavorite(mode, channel.id) : false;
    favEl.classList.toggle('hidden', !fav);
    updateActFav();
  }

  function updateSub() {
    if (!channel) return;
    var parts = [];
    if (contextLabel) parts.push(contextLabel);
    var cn = FL.api.countryName(channel.country);
    if (cn) parts.push(cn);
    parts.push(mode === 'radio' ? 'Rádio ao vivo' : 'TV ao vivo');
    setText(subEl, parts.join(' • '));
  }

  function updateSrc() {
    if (!sources.length) { setText(srcEl, ''); return; }
    var i = Math.min(Math.max(sourceIdx, 0), sources.length - 1);
    var cand = sources[i] || {};
    var txt = 'Fonte ' + (i + 1) + ' de ' + sources.length;
    if (mode === 'tv') {
      // Prioriza a qualidade real do video em reproducao; o catalogo e so referencia.
      if (liveInfo && liveInfo.quality) txt += ' • ' + liveInfo.quality;
      else if (cand.q) txt += ' • ' + cand.q + ' (catálogo)';
      else if (cand.kind === 'yt-resolve' || cand.kind === 'yt-helper') txt += ' • YouTube';
    } else {
      if (cand.q) txt += ' • ' + cand.q;
      else if (cand.rm && FL.api && FL.api.radioMetaText) {
        var rtxt = FL.api.radioMetaText(cand.rm);
        if (rtxt) txt += ' • ' + rtxt;
      }
      if ((cand.kind === 'yt-resolve' || cand.kind === 'yt-helper') && !cand.q && !cand.rm) txt += ' • YouTube';
    }
    setText(srcEl, txt);
  }

  /* ------------------------------------------- informacoes reais da transmissao */

  // extra_info do AVPlay e um JSONString. A documentacao Samsung mostra exemplos com chaves
  // sem aspas ("{fourCC:\"H264\",...}"); alguns firmwares mandam JSON valido, string duplamente
  // codificada ou aspas simples. O parser aceita todos esses formatos.
  function parseExtraInfo(raw) {
    if (!raw) return null;
    if (raw instanceof String) raw = String(raw);
    else if (typeof raw === 'object') return raw;
    var s = String(raw).trim();
    for (var tries = 0; tries < 2; tries++) {
      try {
        var o = JSON.parse(s);
        if (o && typeof o === 'object') return o;
        if (typeof o === 'string' && o.trim() && o.trim() !== s) { s = o.trim(); continue; }
        break;
      } catch (e) { break; }
    }
    var out = {};
    var re = /["']?([A-Za-z_][A-Za-z0-9_ ]*)["']?\s*:\s*["']?([^"',}]+)["']?/g;
    var m;
    while ((m = re.exec(s))) out[m[1].trim()] = m[2].trim();
    return Object.keys(out).length ? out : null;
  }
  function pickCI(obj, names) {
    if (!obj) return '';
    var keys = Object.keys(obj);
    for (var n = 0; n < names.length; n++) {
      var want = names[n].toLowerCase();
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === want) return obj[keys[i]];
      }
    }
    return '';
  }
  // getCurrentStreamInfo()/getTotalTrackInfo() normalmente retornam um ARRAY de AVPlayStreamInfo
  // {index, type, extra_info}; por seguranca aceita tambem objetos array-like, item unico ou
  // formatos {stream:{video,audio,text}} / {video:{index,info:{...}}, audio:{...}}.
  function streamInfoEntries(list) {
    if (!list) return [];
    if (typeof list === 'string' || typeof list === 'function') return [];
    if (typeof list.length === 'number') {
      if (Array.isArray(list)) return list;
      var arrL = [], anyL = false;
      for (var li = 0; li < list.length; li++) { if (list[li] != null) anyL = true; arrL.push(list[li]); }
      if (anyL) return arrL;
    }
    if (typeof list !== 'object') return [];
    if (list.stream) return streamInfoEntries(list.stream);
    var v = list.video || list.VIDEO, a = list.audio || list.AUDIO, t = list.text || list.TEXT;
    if (v || a || t) {
      var arr = [];
      if (v) arr.push(v);
      if (a) arr.push(a);
      if (t) arr.push(t);
      return arr;
    }
    return [list];
  }
  function parseAvplayStreams(list) {
    list = streamInfoEntries(list);
    if (!list.length) return null;
    var video = null, videoTyped = false, audio = null;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      var rawInfo = it.extra_info != null ? it.extra_info : (it.extraInfo != null ? it.extraInfo : (it.info != null ? it.info : it));
      var info = parseExtraInfo(rawInfo);
      if (!info) continue;
      var type = String(it.type == null ? '' : it.type).toUpperCase();
      var w = parseInt(pickCI(info, ['width']), 10) || 0;
      var h = parseInt(pickCI(info, ['height']), 10) || 0;
      var isVidType = /VIDEO/.test(type);
      if (w > 0 && h > 0 && (!video || (isVidType && !videoTyped))) {
        videoTyped = isVidType;
        video = {
          width: w,
          height: h,
          bitrate: parseInt(pickCI(info, ['bit_rate', 'bitrate']), 10) || 0,
          codec: String(pickCI(info, ['fourcc', 'codec']) || '').toUpperCase()
        };
      } else if (!audio && (/AUDIO/.test(type) || (!/TEXT/.test(type) && pickCI(info, ['sample_rate', 'channels', 'language'])))) {
        audio = {
          codec: String(pickCI(info, ['fourcc', 'codec']) || '').toUpperCase(),
          bitrate: parseInt(pickCI(info, ['bit_rate', 'bitrate']), 10) || 0,
          channels: String(pickCI(info, ['channels']) || ''),
          sampleRate: String(pickCI(info, ['sample_rate', 'samplerate']) || ''),
          language: String(pickCI(info, ['language', 'track_lang']) || '')
        };
      }
    }
    return (video || audio) ? { video: video, audio: audio } : null;
  }
  function qualityFromHeight(h) {
    h = parseInt(h, 10) || 0;
    return h > 0 ? (h + 'p') : '';
  }
  // Converte valores de banda/bitrate (numero, "1500000", "1.5 Mbps", "800 kbps", JSON) para bps.
  function parseRateBps(raw) {
    if (raw == null) return 0;
    if (typeof raw === 'number') return isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    if (typeof raw === 'object') {
      var v = pickCI(raw, ['bandwidth', 'bitrate', 'bit_rate', 'current_bandwidth', 'value']);
      return v !== '' ? parseRateBps(v) : 0;
    }
    var s = String(raw).trim();
    if (!s) return 0;
    var m = /(\d+(?:[.,]\d+)?)\s*(gbps|mbps|kbps|bps|gb|mb|kb|g|m|k)?/i.exec(s.replace(/\s+/g, ' '));
    if (!m) return 0;
    var n = parseFloat(m[1].replace(',', '.'));
    if (!isFinite(n) || n <= 0) return 0;
    var u = (m[2] || '').toLowerCase();
    if (u === 'g' || u === 'gb' || u === 'gbps') n *= 1e9;
    else if (u === 'm' || u === 'mb' || u === 'mbps') n *= 1e6;
    else if (u === 'k' || u === 'kb' || u === 'kbps') n *= 1e3;
    return Math.round(n);
  }
  function formatRate(bps) {
    bps = Number(bps) || 0;
    if (bps <= 0) return '';
    if (bps >= 1000000) return (bps / 1000000).toFixed(1).replace('.', ',') + ' Mbps';
    return Math.round(bps / 1000) + ' kbps';
  }
  function rateShort(bps) {
    bps = Number(bps) || 0;
    if (bps <= 0) return '';
    if (bps >= 1000000) return (bps / 1000000).toFixed(1).replace('.', ',') + 'M';
    return Math.round(bps / 1000) + 'k';
  }
  function truncStr(s, n) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > n ? (s.slice(0, n) + '…') : s;
  }
  function widthForHeight(h) {
    var map = { 4320: 7680, 2160: 3840, 1440: 2560, 1080: 1920, 720: 1280, 576: 1024, 480: 854, 360: 640, 240: 426, 180: 320 };
    return map[h] || Math.round(h * 16 / 9);
  }
  function validDims(w, h) {
    w = parseInt(w, 10) || 0; h = parseInt(h, 10) || 0;
    if (w >= 160 && h >= 120 && w <= 7680 && h <= 4320) return { width: w, height: h };
    return null;
  }
  function hintFromObj(o) {
    if (!o || typeof o !== 'object') return null;
    var w = parseInt(pickCI(o, ['width', 'video_width', 'videowidth', 'frame_width', 'framewidth', 'w']), 10) || 0;
    var h = parseInt(pickCI(o, ['height', 'video_height', 'videoheight', 'frame_height', 'frameheight', 'h']), 10) || 0;
    var res = pickCI(o, ['resolution', 'video_size', 'videosize', 'size', 'res']);
    if ((!w || !h) && res) {
      var rs = String(res);
      var rm = /(\d{3,4})\s*[xX×*]\s*(\d{3,4})/.exec(rs);
      if (rm) { w = parseInt(rm[1], 10) || w; h = parseInt(rm[2], 10) || h; }
      else {
        var rpm = /\b(\d{3,4})\s*p(?:\d{2})?\b/i.exec(rs);
        if (rpm) { h = parseInt(rpm[1], 10) || h; if (h && !w) w = widthForHeight(h); }
      }
    }
    var br = parseRateBps(pickCI(o, ['bitrate', 'bit_rate', 'bandwidth', 'current_bandwidth', 'currentbandwidth', 'bw']));
    if ((w || h) && (!w || !h)) {
      if (h && !w) w = widthForHeight(h);
      else if (w && !h) h = Math.round(w * 9 / 16);
    }
    var d = validDims(w, h);
    if (d) return { width: d.width, height: d.height, bitrate: br || 0 };
    if (br) return { width: 0, height: 0, bitrate: br };
    return null;
  }
  // eventData de PLAYER_MSG_RESOLUTION_CHANGED/BITRATE_CHANGE pode vir vazio, como JSON,
  // "1280x720", "720p", "720p60", "720" (altura, so em evento de resolucao) ou objeto; aceita
  // todos sem quebrar quando desconhecido.
  function parseAvplayEventData(data, bareHeight) {
    if (data == null || data === '') return null;
    if (typeof data === 'object') return hintFromObj(data);
    if (typeof data === 'number') {
      if (bareHeight && data >= 120 && data <= 4320) {
        var bn = Math.round(data), bd = validDims(widthForHeight(bn), bn);
        if (bd) return { width: bd.width, height: bd.height, bitrate: 0 };
      }
      return null;
    }
    var s = String(data).trim();
    if (!s) return null;
    var parsed = parseExtraInfo(s);
    var h1 = hintFromObj(parsed);
    if (h1) return h1;
    var rm = /(\d{3,4})\s*[xX×*]\s*(\d{3,4})/.exec(s);
    if (rm) { var d = validDims(rm[1], rm[2]); if (d) return { width: d.width, height: d.height, bitrate: 0 }; }
    var pm = /\b(\d{3,4})\s*p(?:\d{2})?\b/i.exec(s);
    if (pm) { var hh = parseInt(pm[1], 10); var d2 = validDims(widthForHeight(hh), hh); if (d2) return { width: d2.width, height: d2.height, bitrate: 0 }; }
    if (bareHeight && /^\d{3,4}$/.test(s)) {
      var hn = parseInt(s, 10);
      if (hn >= 120 && hn <= 4320) {
        var d3 = validDims(widthForHeight(hn), hn);
        if (d3) return { width: d3.width, height: d3.height, bitrate: 0 };
      }
    }
    return null;
  }
  function parseEventRate(data) {
    if (data == null || data === '') return 0;
    if (typeof data === 'number') return parseRateBps(data);
    if (typeof data === 'object') return parseRateBps(data);
    var s = String(data).trim();
    if (/^[\d.,]+\s*(gbps|mbps|kbps|bps)?$/i.test(s)) return parseRateBps(s);
    var parsed = parseExtraInfo(s);
    if (parsed && typeof parsed === 'object') {
      var v = parseRateBps(parsed);
      if (v) return v;
    }
    var m = /(?:bitrate|bit_rate|bandwidth|current_bandwidth|bw)\s*["']?\s*[:=]\s*["']?([\d.,]+\s*(?:gbps|mbps|kbps|bps)?)/i.exec(s);
    if (m) return parseRateBps(m[1]);
    return 0;
  }
  function resetLiveTracking() {
    liveInfo = null;
    liveVariants = [];
    liveLastRaw = null;
    liveRawChangeAt = 0;
    liveBaseChangeAt = 0;
    liveChangeSeq = 0;
    liveRawStamp = 0;
    liveTotStamp = 0;
    liveTotalSig = '';
    liveTotalCur = null;
    liveHint = null;
    liveHintAt = 0;
    liveOverride = null;
    liveBandCandKey = '';
    liveBandCandCount = 0;
    liveBandMissCount = 0;
    liveBandwidth = 0;
    liveBandwidthRaw = '';
    liveDecBitrateRaw = '';
    liveAvailBitrateRaw = '';
    trackProbeLeft = 0;
    lastTrackProbeAt = 0;
  }
  function variantForDims(w, h) {
    if (!liveVariants || !liveVariants.length) return null;
    for (var i = 0; i < liveVariants.length; i++) {
      var v = liveVariants[i];
      if (v && v.width === w && v.height === h) return v;
    }
    return null;
  }
  // Mapeia a banda/bitrate atual para uma variante de getTotalTrackInfo (so quando ha alturas
  // diferentes na lista e o valor medido fica perto do bitrate da variante).
  function variantForRate(rate) {
    if (!(rate > 0) || !liveVariants || liveVariants.length < 2) return null;
    var best = null, bestDiff = Infinity, hs = {}, nHeights = 0, i;
    for (i = 0; i < liveVariants.length; i++) {
      var vv = liveVariants[i];
      if (vv && vv.width > 0 && vv.height > 0 && !hs[vv.height]) { hs[vv.height] = 1; nHeights++; }
    }
    if (nHeights < 2) return null;
    for (i = 0; i < liveVariants.length; i++) {
      var v = liveVariants[i];
      if (!v || !(v.width > 0) || !(v.height > 0) || !(v.bitrate > 0)) continue;
      var ratio = v.bitrate / rate;
      if (ratio < 0.65 || ratio > 1.55) continue;
      var diff = Math.abs(Math.log(ratio));
      if (diff < bestDiff) { bestDiff = diff; best = v; }
    }
    return best;
  }
  // Variante para um bitrate em bps ou, se o firmware devolver em kbps (valor pequeno que nao
  // casa direto com o bitrate da variante), tenta x1000.
  function variantForRateLoose(rate) {
    if (!(rate > 0)) return null;
    var v = variantForRate(rate);
    if (v) return v;
    if (rate >= 100 && rate < 100000) return variantForRate(rate * 1000);
    return null;
  }
  // Idem, mas so interessa a variante que difere da resolucao base atual.
  function variantDiffFromBase(rate, baseW, baseH) {
    var v = variantForRateLoose(rate);
    if (!v) return null;
    if (baseW && baseH && v.width === baseW && v.height === baseH) return null;
    return v;
  }
  // Lista as faixas de video de getTotalTrackInfo() (array/array-like) para reavaliar a escada de
  // variantes e detectar faixas com Width/Height/Bit_rate dinamicos (documentado pela Samsung:
  // "some of them are not constant value for adaptive streaming").
  function parseAvplayVideos(list) {
    var entries = streamInfoEntries(list);
    var out = [], seen = {};
    for (var i = 0; i < entries.length; i++) {
      var it = entries[i];
      if (!it) continue;
      var type = String(it.type == null ? '' : it.type).toUpperCase();
      var info = parseExtraInfo(it.extra_info != null ? it.extra_info : (it.extraInfo != null ? it.extraInfo : it.info));
      if (!info) continue;
      var w = parseInt(pickCI(info, ['width']), 10) || 0;
      var h = parseInt(pickCI(info, ['height']), 10) || 0;
      if (!(/VIDEO/.test(type) || (!/AUDIO|TEXT/.test(type) && w > 0 && h > 0))) continue;
      var d = validDims(w, h);
      if (!d) continue;
      var idx = (it.index != null) ? it.index : i;
      var rk = String(idx);
      if (seen[rk]) continue;
      seen[rk] = 1;
      out.push({
        index: idx, rawIndex: rk, width: d.width, height: d.height,
        bitrate: parseInt(pickCI(info, ['bit_rate', 'bitrate']), 10) || 0,
        codec: String(pickCI(info, ['fourcc', 'codec']) || '').toUpperCase()
      });
    }
    return out;
  }
  function videoSig(list) {
    var s = '';
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      s += (i ? '|' : '') + v.rawIndex + ':' + v.width + 'x' + v.height + '@' + (v.bitrate || 0);
    }
    return s;
  }
  // Atualiza a informacao real da transmissao. Barato: so le o estado atual do player (sem rede).
  // Chamado ao comecar a tocar, ao acordar o overlay, nos eventos do AVPlay, no tick de 1 s do
  // watchdog (enquanto o AVPlay toca) e no renderDiag.
  function sampleLiveInfo() {
    if (!active || mode !== 'tv' || !backend || !backend.started) return;
    var next = null;
    if (backend.type === 'avplay' && hasAvplay()) {
      var a = webapis.avplay;
      var now = Date.now();

      var parsed = null;
      try { if (typeof a.getCurrentStreamInfo === 'function') parsed = parseAvplayStreams(a.getCurrentStreamInfo()); } catch (e) { parsed = null; }
      var rawVid = parsed && parsed.video ? parsed.video : null;
      var rawAudio = parsed && parsed.audio ? parsed.audio : null;

      // 1) getTotalTrackInfo(): atualiza a escada de variantes e detecta faixa atual dinamica.
      // A documentacao da Samsung diz que Width/Height/Bit_rate das faixas de video NAO sao
      // constantes em HLS/DASH; por isso a lista e relida a cada amostra (barata, local).
      var totVids = [];
      try { if (typeof a.getTotalTrackInfo === 'function') totVids = parseAvplayVideos(a.getTotalTrackInfo()); } catch (eTot) { totVids = []; }
      if (totVids.length) liveVariants = totVids.slice();
      var totSig = videoSig(totVids);
      if (!liveTotalSig) {
        liveTotalSig = totSig;
        if (totVids.length === 1) liveTotalCur = { width: totVids[0].width, height: totVids[0].height, bitrate: totVids[0].bitrate, codec: totVids[0].codec };
      } else if (totSig !== liveTotalSig) {
        var prevMap = {}, prevParts = liveTotalSig.split('|');
        for (var pp = 0; pp < prevParts.length; pp++) {
          var pc = prevParts[pp].split(':');
          if (pc.length === 2) prevMap[pc[0]] = pc[1];
        }
        if (totVids.length === 1) {
          var tv0 = totVids[0];
          var prevCur = liveTotalCur;
          liveTotalCur = { width: tv0.width, height: tv0.height, bitrate: tv0.bitrate, codec: tv0.codec };
          // So troca a resolucao base quando Width/Height mudam (bitrate sozinho nao conta).
          if (!prevCur || prevCur.width !== tv0.width || prevCur.height !== tv0.height) {
            liveTotStamp = ++liveChangeSeq;
            liveBaseChangeAt = now;
            liveOverride = null;
            liveBandCandKey = ''; liveBandCandCount = 0; liveBandMissCount = 0;
          }
        } else {
          var changedVid = null, nChangedVid = 0;
          for (var tj = 0; tj < totVids.length; tj++) {
            var vv = totVids[tj];
            var prev = prevMap[vv.rawIndex];
            if (!prev) continue;
            var prevDims = prev.split('@')[0];
            // So conta como faixa atual quando uma entrada que ja existia mudou de Width/Height
            // (mudanca so de bitrate ou variante nova atualiza a escada, sem trocar a resolucao).
            if (prevDims !== vv.width + 'x' + vv.height) { changedVid = vv; nChangedVid++; }
          }
          if (nChangedVid === 1 && changedVid) {
            liveTotalCur = { width: changedVid.width, height: changedVid.height, bitrate: changedVid.bitrate, codec: changedVid.codec };
            liveTotStamp = ++liveChangeSeq;
            liveBaseChangeAt = now;
            liveOverride = null;
            liveBandCandKey = ''; liveBandCandCount = 0; liveBandMissCount = 0;
          }
        }
        liveTotalSig = totSig;
      }

      // 2) getCurrentStreamInfo(): sequencia de mudancas de resolucao do raw. Mudanca so de
      // bitrate atualiza o ultimo valor visto, mas nao troca a resolucao base nem derruba um
      // override/faixa dinamica valido.
      if (rawVid) {
        if (!liveLastRaw) {
          liveLastRaw = { width: rawVid.width, height: rawVid.height, bitrate: rawVid.bitrate || 0 };
        } else {
          var rawDimsChanged = rawVid.width !== liveLastRaw.width || rawVid.height !== liveLastRaw.height;
          var rawBrChanged = rawVid.bitrate && liveLastRaw.bitrate && rawVid.bitrate !== liveLastRaw.bitrate;
          if (rawDimsChanged || rawBrChanged) liveLastRaw = { width: rawVid.width, height: rawVid.height, bitrate: rawVid.bitrate || 0 };
          if (rawDimsChanged) {
            liveRawChangeAt = now;
            liveRawStamp = ++liveChangeSeq;
            liveBaseChangeAt = now;
            // A leitura nova do AVPlay e mais recente que qualquer pista/override anterior: vale ela.
            liveOverride = null;
            liveBandCandKey = ''; liveBandCandCount = 0; liveBandMissCount = 0;
          }
        }
      }

      // 3) Banda atual (CURRENT_BANDWIDTH; alguns firmwares usam o typo historico CURRENT_BANDWITH).
      var bw = 0, bwRaw = '';
      try {
        if (typeof a.getStreamingProperty === 'function') {
          var r1 = a.getStreamingProperty('CURRENT_BANDWIDTH');
          bwRaw = r1 == null ? '' : String(r1);
          bw = parseRateBps(r1);
        }
      } catch (eBw1) { bw = 0; bwRaw = ''; }
      if (!bw) {
        try {
          if (typeof a.getStreamingProperty === 'function') {
            var r2 = a.getStreamingProperty('CURRENT_BANDWITH');
            var r2s = r2 == null ? '' : String(r2);
            if (r2s) bwRaw = r2s;
            bw = parseRateBps(r2);
          }
        } catch (eBw2) { bw = 0; }
      }
      if (bwRaw) liveBandwidthRaw = bwRaw;
      if (bw > 0) liveBandwidth = bw;
      if (diagOpen) {
        try {
          if (typeof a.getStreamingProperty === 'function') {
            var avb = a.getStreamingProperty('AVAILABLE_BITRATE');
            if (avb != null && String(avb)) liveAvailBitrateRaw = String(avb);
          }
        } catch (eAvb) {}
      }

      // 4) Bitrate informado pelo decodificador (getVideoBitrate), quando existir.
      var decBr = 0;
      try {
        if (typeof a.getVideoBitrate === 'function') {
          var vb = a.getVideoBitrate();
          liveDecBitrateRaw = vb == null ? '' : String(vb);
          decBr = parseRateBps(vb);
          if (!decBr && Number(vb) > 0) decBr = Math.round(Number(vb));
        }
      } catch (eDec) { decBr = 0; }

      // 5) Base da resolucao atual: raw (getCurrentStreamInfo) x faixa atual do getTotalTrackInfo.
      // Vence quem mudou por ultimo (carimbo monotono); no empate inicial, o raw.
      var totalWins = !!(liveTotalCur && (!rawVid || liveTotStamp > liveRawStamp));
      var baseVid = totalWins ? liveTotalCur : rawVid;
      var baseOrigin = totalWins ? 'faixas' : 'avplay';
      var baseW = baseVid ? baseVid.width : 0, baseH = baseVid ? baseVid.height : 0;

      // 6) eventData explicito de resolucao vira override enquanto a base nao acompanhar.
      if (liveHint) {
        var hW = liveHint.width || 0, hH = liveHint.height || 0;
        if (hW > 0 && hH > 0) {
          if (baseVid && baseVid.width === hW && baseVid.height === hH) {
            liveHint = null;
            if (liveOverride && liveOverride.origin === 'evento') liveOverride = null;
          } else {
            var hv = variantForDims(hW, hH);
            liveOverride = {
              width: hW, height: hH,
              bitrate: liveHint.bitrate || (hv && hv.bitrate) || 0,
              origin: 'evento', at: liveHintAt || now
            };
            liveHint = null;
          }
        } else {
          liveHint = null;
        }
      }
      if (liveOverride && liveOverride.origin === 'evento' && baseVid &&
          baseVid.width === liveOverride.width && baseVid.height === liveOverride.height) {
        liveOverride = null;
      }

      // 7) Banda/bitrate do decodificador/raw -> variante de getTotalTrackInfo. So sobrepoe a base
      // quando a variante medida difere e se confirma em 2 amostras. Sem candidato por 2 amostras
      // seguidas, um override 'banda' antigo e limpo (nao fica preso numa leitura defasada).
      // Durante BAND_SETTLE_MS apos a base (raw/faixa dinamica) mudar, a heuristica fica desligada:
      // uma resolucao recem-atualizada pelo AVPlay nunca e sobrescrita por banda/bitrate defasados.
      if ((!liveOverride || liveOverride.origin === 'banda') && (now - liveBaseChangeAt >= BAND_SETTLE_MS)) {
        var mv = variantDiffFromBase(decBr, baseW, baseH) ||
                 variantDiffFromBase(liveBandwidth, baseW, baseH);
        var mvKey = mv ? (mv.width + 'x' + mv.height + ':' + mv.bitrate) : '';
        if (mvKey && mvKey === liveBandCandKey) liveBandCandCount++;
        else { liveBandCandKey = mvKey; liveBandCandCount = mvKey ? 1 : 0; }
        if (mv) {
          liveBandMissCount = 0;
          if (liveOverride && liveOverride.origin === 'banda') {
            if (liveBandCandCount >= 2) {
              liveOverride.width = mv.width; liveOverride.height = mv.height;
              liveOverride.bitrate = mv.bitrate; liveOverride.at = now;
            }
          } else if (!liveOverride && liveBandCandCount >= 2) {
            liveOverride = { width: mv.width, height: mv.height, bitrate: mv.bitrate, origin: 'banda', at: now };
          }
        } else if (liveOverride && liveOverride.origin === 'banda') {
          liveBandMissCount++;
          if (liveBandMissCount >= 2) liveOverride = null;
        } else {
          liveBandMissCount = 0;
        }
      } else {
        liveBandCandKey = ''; liveBandCandCount = 0;
        if (!liveOverride) liveBandMissCount = 0;
      }

      var vW = 0, vH = 0, vBr = 0, vOrigin = 'avplay', vCodec = baseVid ? baseVid.codec : '';
      if (liveOverride) {
        vW = liveOverride.width; vH = liveOverride.height; vBr = liveOverride.bitrate || 0; vOrigin = liveOverride.origin;
      } else if (baseVid) {
        vW = baseVid.width; vH = baseVid.height; vBr = baseVid.bitrate || 0; vOrigin = baseOrigin;
      }
      if (vW > 0 && vH > 0) {
        if (vOrigin === 'evento') {
          var evv = variantForDims(vW, vH);
          if (!vBr) vBr = (evv && evv.bitrate) || decBr || (rawVid && rawVid.bitrate) || liveBandwidth || 0;
        } else if (!vBr) {
          vBr = decBr || (rawVid && rawVid.bitrate) || 0;
        }
        next = {
          quality: qualityFromHeight(vH),
          width: vW,
          height: vH,
          bitrate: vBr || 0,
          codec: vCodec || '',
          audio: rawAudio || (liveInfo ? liveInfo.audio : null),
          source: 'avplay',
          origin: vOrigin,
          bandwidth: liveBandwidth || 0
        };
      }
    } else if (backend.type === 'video' && backend.video) {
      try {
        var v = backend.video;
        var w = v.videoWidth || 0, h = v.videoHeight || 0;
        if (w > 0 && h > 0) {
          next = { quality: qualityFromHeight(h), width: w, height: h, bitrate: 0, codec: '', audio: null, source: 'html5', origin: 'html5', bandwidth: 0 };
        }
      } catch (e) { next = null; }
    }
    if (!next) return;
    var p = liveInfo;
    var changed = !p || p.quality !== next.quality || p.width !== next.width || p.height !== next.height ||
      p.bitrate !== next.bitrate || p.codec !== next.codec || p.source !== next.source;
    liveInfo = next;
    if (changed) {
      updateSrc();
      if (srcPanelOpen) renderSourcesPanel();
    }
  }
  // Reamostra agora e de novo em ~350 ms (o AVPlay pode levar um instante para refletir eventos/troca
  // de faixa). Atualiza rodape, painel de fontes e diagnostico mesmo com o overlay oculto.
  function resampleLiveAndDiag() {
    if (!active || mode !== 'tv') return;
    sampleLiveInfo();
    if (diagOpen) renderDiag();
    clearTimeout(resolutionTimer);
    resolutionTimer = setTimeout(function () {
      resolutionTimer = null;
      if (!active || mode !== 'tv') return;
      sampleLiveInfo();
      if (diagOpen) renderDiag();
    }, 350);
  }
  // O AVPlay avisa mudanca de resolucao/bitrate via onevent (eventType, eventData). O eventData
  // pode trazer a nova resolucao/banda; aproveitamos como pista quando a leitura do AVPlay
  // continuar devolvendo o valor antigo, e sempre reamostramos na hora + em ~350 ms.
  var EVENT_NUM_MAP = {
    '0': 'PLAYER_MSG_NONE', '1': 'PLAYER_MSG_RESOLUTION_CHANGED', '2': 'PLAYER_MSG_BITRATE_CHANGE',
    '3': 'PLAYER_SPARSE_TRACK_DETECT', '4': 'PLAYER_STREAMING_EVENT', '5': 'PLAYER_MSG_HTTP_ERROR_CODE',
    '6': 'PLAYER_MSG_DRM_CHALLENGE_DATA', '7': 'PLAYER_MSG_CUE_TAG_INFO'
  };
  function onAvplayEvent(eventType, eventData) {
    if (!active || mode !== 'tv') return;
    var et = String(eventType == null ? '' : eventType).toUpperCase();
    if (/^\d+$/.test(et)) et = EVENT_NUM_MAP[et] || et;
    var isRes = et.indexOf('RESOLUTION') >= 0;
    var isRate = et.indexOf('BITRATE') >= 0 || et.indexOf('BANDWIDTH') >= 0;
    if (!isRes && !isRate) return;
    var now = Date.now();
    if (isRes) {
      var h = parseAvplayEventData(eventData, true);
      if (h && (h.width || h.height)) { liveHint = { width: h.width, height: h.height, bitrate: h.bitrate || 0 }; liveHintAt = now; }
    }
    if (isRate) {
      var br = parseEventRate(eventData);
      if (br > 0) liveBandwidth = br;
      var hr = parseAvplayEventData(eventData, false);
      if (hr && (hr.width || hr.height)) { liveHint = { width: hr.width, height: hr.height, bitrate: hr.bitrate || br || 0 }; liveHintAt = now; }
    }
    resampleLiveAndDiag();
  }

  function renderHints() {
    var list;
    if (errorOpen) {
      list = [['◀ ▶', 'Escolher'], ['OK', 'Confirmar'], ['Canal +/−', 'Trocar'], ['Voltar', 'Sair']];
    } else if (mode === 'tv') {
      list = [['◀ ▶', 'Ações'], ['OK', 'Selecionar'], ['Canal +/−', 'Trocar canal'], ['Play/Pause', 'Pausar'], ['Voltar', 'Fechar/Sair']];
    } else {
      list = [['◀ ▶', 'Ações'], ['OK', 'Selecionar'], ['Canal +/−', 'Trocar rádio'], ['Play/Pause', 'Pausar'], ['Voltar', 'Sair']];
    }
    var html = '';
    for (var i = 0; i < list.length; i++) {
      html += '<span class="pl-hint"><kbd>' + esc(list[i][0]) + '</kbd>' + esc(list[i][1]) + '</span>';
    }
    hintsEl.innerHTML = html;
  }

  function renderBgArt() {
    if (mode !== 'radio' || !channel) { bg.innerHTML = ''; return; }
    var words = String(channel.name || '?').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
    var ini = '?';
    if (words.length === 1) ini = words[0].slice(0, 2).toUpperCase();
    else if (words.length > 1) ini = (words[0][0] + words[1][0]).toUpperCase();
    var h = 2166136261;
    var key = String(channel.id || channel.name || '?');
    for (var i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
    var tg = 'tg' + ((h >>> 0) % 10);
    var logo = '';
    try {
      var eco = !!(FL.settings && FL.settings.get && FL.settings.get('eco'));
      if (!eco) {
        var rm = window.FL_LOGOS_RADIO || (window.FL_LOGOS && FL_LOGOS.radio);
        logo = (rm && rm[channel.id]) || '';
      }
    } catch (e) { logo = ''; }
    var tile;
    if (logo) {
      tile = '<div class="pl-tile pl-tile-logo ' + tg + '">' +
        '<img class="pl-art-img" src="' + esc(logo) + '" alt="" draggable="false">' +
        '<span class="pl-art-ini">' + esc(ini) + '</span>' +
        '</div>';
    } else {
      tile = '<div class="pl-tile ' + tg + '"><span class="pl-art-ini">' + esc(ini) + '</span></div>';
    }
    bg.innerHTML =
      '<div class="pl-art">' +
        '<div class="pl-art-glow"></div>' +
        tile +
        '<div class="pl-eq"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
        '<div class="pl-art-sub">RÁDIO AO VIVO</div>' +
      '</div>';
    if (logo) {
      var artImg = bg.querySelector('.pl-art-img');
      if (artImg) {
        var artTile = artImg.parentNode;
        var done = function (ok) { artTile.classList.add(ok ? 'logo-ok' : 'logo-fail'); };
        artImg.addEventListener('load', function () { done(true); });
        artImg.addEventListener('error', function () { done(false); });
        if (artImg.complete) done(artImg.naturalWidth > 0);
      }
    }
  }

  /* ------------------------------------------------------------- dispose */

  function disposeBackend() {
    markRebufferEnd();
    var b = backend;
    backend = null;
    stopWatch();
    clearTimeout(reconnectTimer); reconnectTimer = null;
    clearTimeout(spinnerTimer); spinnerTimer = null;
    clearTimeout(resolutionTimer); resolutionTimer = null;
    clockSeen = false;
    if (b) {
      if (b.type === 'avplay') {
        try {
          var st = (webapis.avplay.getState && webapis.avplay.getState()) || '';
          if (st && st !== 'NONE' && st !== 'IDLE') webapis.avplay.stop();
        } catch (e) {}
        try { webapis.avplay.close(); } catch (e) {}
      } else if (b.type === 'audio' && b.audio) {
        try { b.audio.pause(); b.audio.removeAttribute('src'); b.audio.load(); } catch (e) {}
      } else if (b.type === 'video' && b.video) {
        try { b.video.pause(); b.video.removeAttribute('src'); b.video.load(); } catch (e) {}
      }
      // youtube/helper: iframe removido junto com o stage abaixo
    }
    stage.innerHTML = '';
    setBackend(null);
  }

  /* ------------------------------------------------------------ backends */

  function startAvplay(cand, sid, att) {
    if (!hasAvplay()) { failCurrent(att, 'AVPlay indisponível'); return; }
    resetLiveTracking();
    resetTrackState();
    applyActVisibility();
    var radio = (mode === 'radio');
    setBackend(radio ? 'avaudio' : 'avplay');
    clockSeen = false;
    lastClockAt = 0;
    try {
      webapis.avplay.open(cand.url);
      var w = Math.max(2, window.innerWidth || 1920);
      var h = Math.max(2, window.innerHeight || 1080);
      if (radio) webapis.avplay.setDisplayRect(0, 0, 1, 1);
      else webapis.avplay.setDisplayRect(0, 0, w, h);
      // Buffer em segundos (API documentada do AVPlay). Em HLS de TV o padrao de ~4 s de resume
      // faz o stream entrar em loop de rebuffer quando um segmento atrasa; 10 s da folga.
      try { webapis.avplay.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', bufferPlaySec()); } catch (e) {}
      try { webapis.avplay.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', bufferResumeSec()); } catch (e) {}
      // Preferir maior qualidade (v1.10.1): em HLS/MPD adaptativo, pede ao AVPlay para iniciar na
      // variante de maior bitrate (o ABR continua ajustando conforme a rede). So no estado IDLE.
      try {
        var preferQ = mode === 'tv' && FL.settings && FL.settings.get && FL.settings.get('preferQuality');
        if (preferQ && cand.kind === 'hls' && typeof webapis.avplay.setStreamingProperty === 'function') {
          webapis.avplay.setStreamingProperty('ADAPTIVE_INFO', 'STARTBITRATE=HIGHEST');
        }
      } catch (eStart) {}
      webapis.avplay.setListener({
        onbufferingstart: function () {
          if (!current(att)) return;
          markRebufferStart();
          setLoading(true, 'Carregando…', channel ? channel.name : '');
        },
        onbufferingprogress: function (percent) {
          if (!current(att)) return;
          if (loading && typeof percent === 'number') {
            var sub = statusEl.querySelector('.pl-status-sub');
            if (sub) sub.textContent = (channel ? channel.name + ' • ' : '') + percent + '%';
          }
        },
        onbufferingcomplete: function () {
          if (!current(att)) return;
          markRebufferEnd();
          loading = false;
          sampleLiveInfo();
          updateUi();
          scheduleHide();
        },
        onstreamcompleted: function () {
          if (!current(att)) return;
          failCurrent(att, 'Transmissão encerrada');
        },
        onerror: function () {
          if (!current(att)) return;
          failCurrent(att, 'Erro de reprodução');
        },
        onevent: function (eventType, eventData) {
          if (!current(att)) return;
          onAvplayEvent(eventType, eventData);
        },
        oncurrentplaytime: function () {
          if (!current(att)) return;
          clockSeen = true;
          lastClockAt = Date.now();
        },
        ondrmevent: function () {},
        onsubtitlechange: function () {}
      });
      backend = { type: 'avplay', attempt: att, started: false };
      webapis.avplay.prepareAsync(function () {
        if (!current(att)) return;
        try {
          // Depois de preparado: letterbox (respeita o aspecto) e sem faixa de legenda fantasma.
          try { webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (e1) {}
          try { webapis.avplay.setSilentSubtitle(true); } catch (e2) {}
          webapis.avplay.play();
          onPlayingCommon();
        } catch (e) {
          failCurrent(att, 'Falha ao iniciar');
        }
      }, function () {
        if (!current(att)) return;
        failCurrent(att, 'Falha ao preparar o stream');
      });
    } catch (e) {
      failCurrent(att, 'Erro no AVPlay');
    }
  }

  function startAudio(cand, sid, att) {
    setBackend('audio');
    var a;
    try { a = new Audio(); } catch (e) { failCurrent(att, 'Áudio indisponível'); return; }
    a.preload = 'auto';
    var firstPlay = true;
    var bRef = { type: 'audio', audio: a, attempt: att, started: false };
    backend = bRef;

    function ok() {
      if (!current(att) || backend !== bRef) return;
      markRebufferEnd();
      if (firstPlay) { firstPlay = false; onPlayingCommon(); }
      else { loading = false; updateUi(); scheduleHide(); }
    }
    function bad() {
      if (!current(att) || backend !== bRef) return;
      failCurrent(att, 'Falha no áudio');
    }
    a.addEventListener('playing', ok);
    a.addEventListener('error', bad);
    a.addEventListener('ended', bad);
    a.addEventListener('waiting', function () {
      if (!current(att) || backend !== bRef) return;
      markRebufferStart();
      setLoading(true, 'Carregando…', channel ? channel.name : '');
    });
    a.src = cand.url;
    try {
      var p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) {
          if (!current(att) || backend !== bRef) return;
          if (err && err.name === 'AbortError') return;
          failCurrent(att, 'Reprodução bloqueada');
        });
      }
    } catch (e) {
      failCurrent(att, 'Falha ao iniciar o áudio');
    }
  }

  function startVideo(cand, sid, att) {
    setBackend('video');
    var v = document.createElement('video');
    v.className = 'pl-video';
    v.setAttribute('playsinline', '');
    v.playsInline = true;
    v.autoplay = true;
    v.preload = 'auto';
    stage.innerHTML = '';
    stage.appendChild(v);
    var bRef = { type: 'video', video: v, attempt: att, started: false };
    backend = bRef;
    function ok() {
      if (!current(att) || backend !== bRef) return;
      markRebufferEnd();
      onPlayingCommon();
    }
    function bad() {
      if (!current(att) || backend !== bRef) return;
      failCurrent(att, 'Falha no vídeo');
    }
    v.addEventListener('playing', ok);
    v.addEventListener('loadedmetadata', function () { if (backend === bRef) sampleLiveInfo(); });
    v.addEventListener('resize', function () { if (backend === bRef) sampleLiveInfo(); });
    v.addEventListener('error', bad);
    v.addEventListener('ended', bad);
    v.addEventListener('waiting', function () {
      if (!current(att) || backend !== bRef) return;
      markRebufferStart();
      setLoading(true, 'Carregando…', channel ? channel.name : '');
    });
    v.src = cand.url;
    try {
      var p = v.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) {
          if (!current(att) || backend !== bRef) return;
          if (err && err.name === 'AbortError') return;
          failCurrent(att, 'Reprodução bloqueada');
        });
      }
    } catch (e) {
      failCurrent(att, 'Falha ao iniciar o vídeo');
    }
  }

  /* --------------------------------------------------- YouTube (helper) */

  function startYoutubeHelper(cand, sid, att) {
    var helper = ytHelperBase();
    var id = cand.videoId || youtubeId(cand.url);
    if (!helper || !id) { failCurrent(att, 'Helper do YouTube não configurado'); return; }
    setBackend('youtube');
    var hsep = helper.indexOf('?') >= 0 ? '&' : '?';
    var url = helper + hsep + 'v=' + encodeURIComponent(id) + '&autoplay=1&hl=pt-BR';
    var f = document.createElement('iframe');
    f.className = 'pl-iframe';
    f.setAttribute('frameborder', '0');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
    f.setAttribute('allowfullscreen', '');
    f.src = url;
    stage.innerHTML = '';
    stage.appendChild(f);
    var bRef = { type: 'youtube', iframe: f, attempt: att, viaHelper: true, videoId: id, started: false };
    backend = bRef;
    f.addEventListener('load', function () {
      if (!current(att) || backend !== bRef) return;
      onPlayingCommon();
    });
  }

  function youtubeCommand(func) {
    try {
      if (backend && backend.type === 'youtube' && backend.iframe && backend.iframe.contentWindow) {
        // O helper repassa o comando para o iframe do YouTube que ele criou.
        backend.iframe.contentWindow.postMessage(JSON.stringify({ fl: 'yt', func: func }), '*');
      }
    } catch (e) {}
  }

  /* -------------------------------------------------- YouTube (resolver) */

  function startYoutubeResolve(cand, sid, att) {
    if (!ytResolveEnabled()) { failCurrent(att, 'YouTube desativado'); return; }
    var force = forceResolveOnce;
    forceResolveOnce = false;
    var promise;
    try { promise = FL.yt.resolve(cand.videoId, force ? { force: true } : undefined); } catch (e) { failCurrent(att, 'Falha no YouTube'); return; }
    function ytLast() {
      try { return (FL.yt && FL.yt.lastResolve && FL.yt.lastResolve()) || null; } catch (e) { return null; }
    }
    Promise.resolve(promise).then(function (res) {
      if (!current(att)) return;
      var lr = ytLast();
      if (res && res.sources && res.sources.length) {
        diagData.lastResolve = {
          ok: true,
          provider: res.provider || (lr && lr.provider) || '',
          instance: res.instance || (lr && lr.instance) || '',
          ms: (res.ms != null && res.ms > 0) ? res.ms : ((lr && lr.ms) || 0),
          cached: !!res.cached,
          hedged: !!res.hedged || !!(lr && lr.hedged),
          sources: res.sources.length
        };
      } else {
        diagData.lastResolve = { ok: false, ms: (lr && lr.ms) || 0, hostsTried: (lr && lr.hostsTried) || 0 };
      }
      if (diagOpen) renderDiag();
      if (!res || !res.sources || !res.sources.length) { failCurrent(att, 'Stream do YouTube não encontrado'); return; }
      pendingFallback = { list: res.sources, current: 0 };
      playResolved(att);
    }, function () {
      if (current(att)) {
        var lr2 = ytLast();
        diagData.lastResolve = { ok: false, ms: (lr2 && lr2.ms) || 0, hostsTried: (lr2 && lr2.hostsTried) || 0 };
        failCurrent(att, 'Falha ao resolver o YouTube');
      }
    });
  }

  // Toca a fonte resolvida indicada em pendingFallback.current. Na TV todo video passa pelo
  // AVPlay (HLS ou MP4 progressivo) para usar os decodificadores de hardware; HTML5 e fallback.
  function playResolved(att) {
    if (!current(att)) return;
    var pf = pendingFallback;
    if (!pf || !pf.list || pf.current >= pf.list.length) { failCurrent(att, 'Fonte do YouTube esgotada'); return; }
    var src = pf.list[pf.current];
    if (!src || !src.url) { failCurrent(att, 'Fonte do YouTube inválida'); return; }
    armTimeout(att, TIMEOUT_PREPARE);
    if (src.kind === 'hls') {
      if (hasAvplay()) startAvplay({ url: src.url, kind: 'hls' }, session, att);
      else startVideo({ url: src.url, kind: 'progressive' }, session, att);
    } else if (mode === 'radio') {
      startAudio({ url: src.url, kind: 'progressive' }, session, att);
    } else if (hasAvplay()) {
      startAvplay({ url: src.url, kind: 'progressive' }, session, att);
    } else {
      startVideo({ url: src.url, kind: 'progressive' }, session, att);
    }
  }

  /* --------------------------------------------------------------- fluxo */

  function resetDiag() {
    rebufAt = 0;
    tuneFailedKeys = [];
    manualPick = false;
    diagData = { tuneStartedAt: Date.now(), playStartedAt: 0, fails: 0, reconnects: 0, rebufCount: 0, rebufMs: 0, lastReason: '', lastResolve: null };
  }
  // Rebuffer no meio da reproducao (nao conta a carga inicial nem a reconexao, pois backend.started
  // ainda e false nesses casos): alimenta as linhas Abertura/Rebuffer do diagnostico.
  function markRebufferStart() {
    if (!active || paused || !backend || !backend.started) return;
    if (rebufAt) return;
    rebufAt = Date.now();
    diagData.rebufCount = (diagData.rebufCount || 0) + 1;
  }
  function markRebufferEnd() {
    if (!rebufAt) return;
    diagData.rebufMs = (diagData.rebufMs || 0) + Math.max(0, Date.now() - rebufAt);
    rebufAt = 0;
  }

  function startCurrent() {
    closeSourcesPanel(true);
    closeSleepPicker(true);
    closeAudioPicker(true);
    closeSubPicker(true);
    clearTimeout(reconnectTimer); reconnectTimer = null;
    // Invalida a sessao/tentativa ANTES de fechar o backend: se stop()/close() do AVPlay
    // disparar algum callback sincrono do stream antigo, ele ja nao passa em current(att).
    session++;
    var sid = session;
    attemptSeq++;
    disposeBackend();
    errorOpen = false;
    paused = false;
    pendingFallback = null;
    reconnectLeft = MAX_RECONNECTS;
    currentCandKey = '';
    forceResolveOnce = false;
    channel = playlist[index];
    if (!channel) { stop(); return; }
    resetLiveTracking();
    resetTrackState();
    resetDiag();
    sources = buildSources(channel);
    sourceIdx = 0;
    actFocus = 0;           // com o overlay aberto (inclusive carregando), OK abre "Fontes"
    applyActVisibility();
    applyActFocus();
    updateNext();
    updateActSleep();
    if (diagOpen) renderDiag();
    titleEl.textContent = channel.name;
    updateSub();
    updateFavBadge();
    renderHints();
    renderBgArt();
    bg.classList.toggle('hidden', mode !== 'radio');
    if (callbacks.onStarted) { try { callbacks.onStarted(channel, mode); } catch (e) {} }
    if (!sources.length) {
      showError('Nenhuma fonte disponível', 'Este canal não tem um stream compatível com o player da TV.');
      updateSrc();
      return;
    }
    trySource(0, sid, false);
  }

  function trySource(i, sid, reconnect) {
    if (sid !== session || !active) return;
    clearTimeout(reconnectTimer); reconnectTimer = null;
    var att = ++attemptSeq;   // invalida callbacks da tentativa anterior antes de fechar o backend
    disposeBackend();
    resetLiveTracking();
    if (audioOpen) closeAudioPicker(true);
    if (subOpen) closeSubPicker(true);
    resetTrackState();
    applyActVisibility();
    sourceIdx = i;
    pendingFallback = null;
    if (i >= sources.length) {
      var geo = channel && channel.geo;
      showError(
        'Não foi possível sintonizar',
        geo
          ? 'Este canal pode estar restrito à sua região (geo-bloqueado) ou fora do ar no momento. Tente novamente ou use Canal +/- para trocar de canal.'
          : 'Não foi possível sintonizar: todas as fontes falharam ou o canal está fora do ar. Tente novamente ou use Canal +/- para trocar de canal.'
      );
      updateSrc();
      return;
    }
    if (!reconnect) {
      reconnectLeft = MAX_RECONNECTS;
      currentCandKey = '';
    }
    hideError();
    updateSrc();
    var cand = sources[i];
    currentCandKey = cand.key || '';
    var isYtResolve = cand.kind === 'yt-resolve';
    var isYtHelper = cand.kind === 'yt-helper';
    var ytWord = (isYtResolve || isYtHelper) ? ' • YouTube' : '';
    if (reconnect) {
      setLoading(true, 'Reconectando…', 'Tentativa ' + (MAX_RECONNECTS - reconnectLeft) + ' de ' + MAX_RECONNECTS);
    } else {
      setLoading(true, 'Sintonizando ' + (channel ? channel.name : '') + '…', 'Fonte ' + (i + 1) + ' de ' + sources.length + ytWord);
    }
    var timeoutMs = isYtResolve ? TIMEOUT_YOUTUBE : (isYtHelper ? TIMEOUT_YOUTUBE : tuneTimeoutMs());
    // Failover mais rapido (v1.12.0): a primeira fonte de uma lista com varias opcoes, quando
    // nao e a ultima fonte boa conhecida, ganha um timeout menor; se pendurar, cai para a
    // proxima sem gastar o tempo cheio. Fontes seguintes, afinidade e escolha manual usam o tempo cheio.
    if (!reconnect && !manualPick && i === 0 && sources.length > 1 && (cand.kind === 'hls' || cand.kind === 'progressive')) {
      var affKey = '';
      try { if (FL.store && FL.store.lastSource && channel) affKey = FL.store.lastSource(mode, channel.id) || ''; } catch (eAff) {}
      if (affKey !== cand.key) timeoutMs = Math.min(timeoutMs, FIRST_GUESS_TIMEOUT_MS);
    }
    manualPick = false;
    armTimeout(att, timeoutMs);

    if (isYtResolve) {
      startYoutubeResolve(cand, sid, att);
    } else if (isYtHelper) {
      startYoutubeHelper(cand, sid, att);
    } else if (cand.kind === 'hls') {
      if (hasAvplay()) startAvplay(cand, sid, att);
      else startVideo(cand, sid, att);
    } else if (cand.kind === 'progressive') {
      if (mode === 'radio') startAudio(cand, sid, att);
      else if (hasAvplay()) startAvplay(cand, sid, att);   // MP4/arquivo direto tambem no AVPlay (hardware)
      else startVideo(cand, sid, att);
    } else {
      failCurrent(att, 'Fonte desconhecida');
    }
  }

  function failCurrent(att, reason) {
    if (!current(att)) return;
    diagData.fails++;
    diagData.lastReason = reason || '';
    if (diagOpen) renderDiag();
    try { if (window.console && console.warn) console.warn('[FamelackTV] fonte falhou:', reason, currentCandKey); } catch (e) {}
    var wasStarted = !!(backend && backend.started);
    if (!wasStarted && currentCandKey && currentCandKey.indexOf('u:') === 0 && tuneFailedKeys.indexOf(currentCandKey) < 0) {
      tuneFailedKeys.push(currentCandKey);
    }
    attemptSeq++;   // invalida callbacks da tentativa atual
    disposeBackend();

    // 1) Se o stream ja estava tocando, tenta reconectar a MESMA fonte antes de trocar/desistir.
    if (wasStarted && reconnectLeft > 0) {
      diagData.reconnects++;
      reconnectLeft--;
      var sid = session;
      setLoading(true, 'Reconectando…', 'Tentativa ' + (MAX_RECONNECTS - reconnectLeft) + ' de ' + MAX_RECONNECTS);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(function () {
        reconnectTimer = null;
        if (!active || session !== sid) return;
        var att2 = ++attemptSeq;
        if (pendingFallback && pendingFallback.list) {
          playResolved(att2);
        } else {
          trySource(sourceIdx, session, true);
        }
      }, RECONNECT_DELAY_MS);
      return;
    }

    // 2) Fontes resolvidas do YouTube: tenta a proxima antes de passar para o proximo candidato.
    var pf = pendingFallback;
    if (pf && pf.list && pf.current + 1 < pf.list.length) {
      pendingFallback = { list: pf.list, current: pf.current + 1 };
      playResolved(attemptSeq);
      return;
    }
    pendingFallback = null;

    // 3) Proximo candidato do canal.
    trySource(sourceIdx + 1, session, false);
  }

  function retry() {
    if (!active) return;
    clearTimeout(reconnectTimer); reconnectTimer = null;
    hideError();
    session++;
    var sid = session;
    attemptSeq++;
    disposeBackend();
    pendingFallback = null;
    reconnectLeft = MAX_RECONNECTS;
    currentCandKey = '';
    forceResolveOnce = true;
    actFocus = 0;
    applyActFocus();
    resetDiag();
    // recria a lista de fontes (a URL/ordem pode ter mudado)
    sources = buildSources(channel);
    sourceIdx = 0;
    if (!sources.length) {
      showError('Nenhuma fonte disponível', 'Este canal não tem um stream compatível com o player da TV.');
      updateSrc();
      return;
    }
    trySource(0, sid, false);
  }

  function zap(delta) {
    if (!active || playlist.length < 2) {
      if (active) showToast('Só há um canal nesta lista');
      return;
    }
    index = (index + delta + playlist.length) % playlist.length;
    startCurrent();
  }

  function toggleFavorite() {
    if (!channel) return;
    var added = FL.store.toggleFavorite(mode, channel);
    updateFavBadge();
    showToast(added ? '★ Adicionado aos favoritos' : 'Removido dos favoritos');
    if (callbacks.onFavorite) { try { callbacks.onFavorite(channel, added); } catch (e) {} }
  }

  function togglePause() {
    if (!backend || loading) return;
    if (backend.type === 'avplay') {
      if (mode === 'radio') { showToast('Pausa não disponível na rádio ao vivo'); return; }
      try {
        if (!paused) { webapis.avplay.pause(); paused = true; lastClockAt = Date.now(); showToast('Pausado'); }
        else { webapis.avplay.play(); paused = false; lastClockAt = Date.now(); showToast('Retomado'); }
        showUi();
      } catch (e) {
        showToast('Pausa não disponível ao vivo');
      }
    } else if (backend.type === 'audio' && backend.audio) {
      var a = backend.audio;
      if (a.paused) { a.play().catch(function () {}); paused = false; showToast('Reproduzindo'); }
      else { a.pause(); paused = true; showToast('Pausado'); }
      showUi();
    } else if (backend.type === 'video' && backend.video) {
      var v = backend.video;
      if (v.paused) { v.play().catch(function () {}); paused = false; showToast('Reproduzindo'); }
      else { v.pause(); paused = true; showToast('Pausado'); }
      showUi();
    } else if (backend.type === 'youtube') {
      paused = !paused;
      youtubeCommand(paused ? 'pauseVideo' : 'playVideo');
      showToast(paused ? 'Pausado' : 'Retomado');
      showUi();
    }
  }

  function toggleOverlay() {
    if (loading || errorOpen) return;
    if (!uiVisible) { showUi(); return; }
    if (mode === 'radio') { showUi(); return; } // radio mantem overlay
    uiVisible = false;
    clearTimeout(uiTimer);
    updateUi();
  }

  /* ------------------------------------------------------ painel de fontes */

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }
  function sourceItemInfo(cand, i) {
    if (!cand) return { label: 'Fonte ' + (i + 1), host: '', q: '', radio: false, bitrate: 0 };
    if (cand.kind === 'yt-resolve') return { label: 'YouTube', host: 'resolvedor público (HLS/MP4)', q: '', radio: false, bitrate: 0 };
    if (cand.kind === 'yt-helper') return { label: 'YouTube', host: 'helper (iframe)', q: '', radio: false, bitrate: 0 };
    if (cand.rm && FL.api && FL.api.radioMetaText) {
      return { label: 'Fonte ' + (i + 1), host: hostOf(cand.url), q: FL.api.radioMetaText(cand.rm), radio: true, bitrate: cand.rm.bitrate || 0 };
    }
    return { label: 'Fonte ' + (i + 1), host: hostOf(cand.url), q: cand.q || '', radio: false, bitrate: 0 };
  }
  function renderSourcesPanel() {
    if (!srcListEl) return;
    if (srcChanEl) srcChanEl.textContent = channel ? channel.name : '';
    var activeIdx = (!errorOpen && backend && backend.started) ? sourceIdx : -1;
    var html = '';
    for (var i = 0; i < sources.length; i++) {
      var info = sourceItemInfo(sources[i], i);
      var q = '';
      var qTxt = info.q, qn = FL.api.qRank(qTxt);
      // Na fonte que esta tocando, mostra a qualidade real do video (AVPlay/HTML5) quando conhecida;
      // as demais fontes exibem a qualidade informada no catalogo como referencia.
      if (i === activeIdx && mode === 'tv' && liveInfo && liveInfo.quality) { qTxt = liveInfo.quality; qn = FL.api.qRank(qTxt); }
      if (qTxt) {
        var qCls;
        if (info.radio) qCls = info.bitrate >= 128 ? 'q-hi' : (info.bitrate >= 64 ? 'q-mid' : 'q-low');
        else qCls = qn >= 1000 ? 'q-hi' : (qn >= 700 ? 'q-mid' : 'q-low');
        q = '<span class="q ' + qCls + '">' + esc(qTxt) + '</span>';
      }
      html += '<div class="pl-src-item' + (i === srcPanelFocus ? ' focused' : '') + '" data-si="' + i + '">' +
        '<span class="idx">' + esc(info.label) + '</span>' +
        '<span class="host">' + esc(info.host) + '</span>' +
        q +
        (i === activeIdx ? '<span class="now">Tocando agora</span>' : '') +
        '</div>';
    }
    srcListEl.innerHTML = html;
    var f = srcListEl.querySelector('.pl-src-item.focused');
    if (f && f.scrollIntoView) { try { f.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
  function openSourcesPanel() {
    if (!srcPanelEl || srcPanelOpen || !sources.length) return;
    srcPanelOpen = true;
    srcPanelFocus = errorOpen ? 0 : Math.min(Math.max(sourceIdx, 0), sources.length - 1);
    uiVisible = true;
    clearTimeout(uiTimer);
    renderSourcesPanel();
    srcPanelEl.classList.remove('hidden');
    updateUi();
  }
  function closeSourcesPanel(silent) {
    if (!srcPanelOpen) return;
    srcPanelOpen = false;
    if (srcPanelEl) srcPanelEl.classList.add('hidden');
    if (!silent && active && !errorOpen) scheduleHide();
  }
  function moveSourceFocus(delta) {
    if (!sources.length) return;
    srcPanelFocus = (srcPanelFocus + delta + sources.length) % sources.length;
    renderSourcesPanel();
  }
  // Troca para a fonte escolhida na hora, mesmo que a anterior esteja carregando ou em erro.
  function chooseSource(j) {
    if (j < 0 || j >= sources.length) return;
    closeSourcesPanel(true);
    clearTimeout(reconnectTimer); reconnectTimer = null;
    session++;
    var sid = session;
    attemptSeq++;
    disposeBackend();
    pendingFallback = null;
    reconnectLeft = MAX_RECONNECTS;
    forceResolveOnce = false;
    hideError();
    uiVisible = true;
    manualPick = true;
    trySource(j, sid, false);
  }

  /* ------------------------------------------------------ timer de sono (picker) */

  function sleepOpts() {
    try { return (FL.settings && FL.settings.SLEEP_OPTS) || [0, 15, 30, 45, 60, 90]; } catch (e) { return [0, 15, 30, 45, 60, 90]; }
  }
  function sleepLabel(m) { return m > 0 ? (m + ' min') : 'Desligado'; }
  function renderSleepPicker() {
    if (!sleepListEl) return;
    var opts = sleepOpts();
    if (sleepFocus < 0 || sleepFocus >= opts.length) sleepFocus = 0;
    var on = !!(FL.sleep && FL.sleep.isActive && FL.sleep.isActive());
    var activeMin = on ? FL.sleep.chosenMin() : 0;
    var remMin = on ? FL.sleep.remainingMin() : 0;
    var html = '';
    for (var i = 0; i < opts.length; i++) {
      var m = opts[i];
      var marker = '';
      if (on && m === activeMin) marker = '<span class="now">Ativo • faltam ' + remMin + ' min</span>';
      else if (!on && m === 0) marker = '<span class="now">Atual</span>';
      html += '<div class="pl-pick-item' + (i === sleepFocus ? ' focused' : '') + '" data-sl="' + i + '">' +
        '<span class="pick-label">' + esc(sleepLabel(m)) + '</span>' + marker + '</div>';
    }
    sleepListEl.innerHTML = html;
    var f = sleepListEl.querySelector('.pl-pick-item.focused');
    if (f && f.scrollIntoView) { try { f.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
  function openSleepPicker() {
    if (!sleepEl || sleepOpen || !FL.sleep) return;
    sleepOpen = true;
    var opts = sleepOpts();
    var cur = FL.sleep.isActive() ? FL.sleep.chosenMin() : 0;
    var idx = opts.indexOf(cur);
    sleepFocus = idx >= 0 ? idx : 0;
    uiVisible = true;
    clearTimeout(uiTimer);
    updateActSleep();
    renderSleepPicker();
    sleepEl.classList.remove('hidden');
    updateUi();
  }
  function closeSleepPicker(silent) {
    if (!sleepOpen) return;
    sleepOpen = false;
    if (sleepEl) sleepEl.classList.add('hidden');
    if (!silent && active && !errorOpen) scheduleHide();
  }
  function moveSleepFocus(delta) {
    var opts = sleepOpts();
    sleepFocus = (sleepFocus + delta + opts.length) % opts.length;
    renderSleepPicker();
  }
  function chooseSleep(min) {
    if (FL.sleep) {
      if (min > 0) FL.sleep.set(min); else FL.sleep.cancel();
    }
    closeSleepPicker(true);
    updateActSleep();
    showToast(min > 0 ? ('Timer: ' + min + ' min') : 'Timer cancelado');
    if (diagOpen) renderDiag();
    showUi();
  }

  /* ------------------------------------------------------ faixas AVPlay (audio, legenda) */

  var AUDIO_LANGS = {
    por: 'Português', pt: 'Português', eng: 'Inglês', en: 'Inglês', spa: 'Espanhol', es: 'Espanhol',
    fra: 'Francês', fre: 'Francês', fr: 'Francês', deu: 'Alemão', ger: 'Alemão', de: 'Alemão',
    ita: 'Italiano', it: 'Italiano', jpn: 'Japonês', ja: 'Japonês', kor: 'Coreano', ko: 'Coreano',
    ara: 'Árabe', ar: 'Árabe', rus: 'Russo', ru: 'Russo', zho: 'Chinês', chi: 'Chinês', zh: 'Chinês',
    hin: 'Hindi', hi: 'Hindi', tur: 'Turco', tr: 'Turco', nld: 'Holandês', dut: 'Holandês', nl: 'Holandês',
    pol: 'Polonês', pl: 'Polonês', swe: 'Sueco', sv: 'Sueco', nor: 'Norueguês', no: 'Norueguês',
    dan: 'Dinamarquês', da: 'Dinamarquês', fin: 'Finlandês', fi: 'Finlandês', ell: 'Grego', gre: 'Grego', el: 'Grego',
    heb: 'Hebraico', he: 'Hebraico', tha: 'Tailandês', th: 'Tailandês', vie: 'Vietnamita', vi: 'Vietnamita',
    ind: 'Indonésio', id: 'Indonésio', ukr: 'Ucraniano', uk: 'Ucraniano', ces: 'Tcheco', cze: 'Tcheco', cs: 'Tcheco',
    ron: 'Romeno', rum: 'Romeno', ro: 'Romeno', hun: 'Húngaro', hu: 'Húngaro', mul: 'Várias', und: 'Não informado'
  };
  function audioLangName(code) {
    var c = String(code || '').trim().toLowerCase();
    if (!c) return '';
    var base = c.split(/[-_]/)[0];
    if (base === 'und') return '';
    return AUDIO_LANGS[c] || AUDIO_LANGS[base] || c.toUpperCase();
  }
  function resetTrackState() {
    audioItems = [];
    audioCurrentIndex = null;
    subItems = [];
    subTracksCache = [];
    subTracksCount = 0;
    audioTracksCount = -1;
    subCurrentIndex = 'off';
    subFocus = 0;
    audioActVisible = false;
    subActVisible = false;
    if (actAudioEl) actAudioEl.classList.add('hidden');
    if (actSubEl) actSubEl.classList.add('hidden');
  }
  function setTrackAvail(hasAudio, hasSub) {
    var changed = (audioActVisible !== !!hasAudio) || (subActVisible !== !!hasSub);
    audioActVisible = !!hasAudio;
    subActVisible = !!hasSub;
    if (changed) {
      applyActVisibility();
      if (diagOpen && diagEl) renderDiag();
    }
  }
  // Le getTotalTrackInfo() uma vez por chamada e classifica as faixas em audio, legenda (TEXT) e
  // variantes de video. audioCurrentIndex vem de getCurrentStreamInfo() (ou da ultima escolha);
  // a legenda comeca desligada (setSilentSubtitle(true) no prepare) e so muda por chooseSub().
  function readAvplayTracks() {
    if (!hasAvplay() || typeof webapis.avplay.getTotalTrackInfo !== 'function') return null;
    var rawTotal;
    try { rawTotal = webapis.avplay.getTotalTrackInfo(); } catch (e) { return null; }
    var entries = streamInfoEntries(rawTotal);
    if (!entries.length) return null;
    var curAudio = null;
    try {
      if (typeof webapis.avplay.getCurrentStreamInfo === 'function') {
        var cur = streamInfoEntries(webapis.avplay.getCurrentStreamInfo());
        for (var c = 0; c < cur.length; c++) {
          var ce = cur[c];
          if (!ce) continue;
          var ct = String(ce.type == null ? '' : ce.type).toUpperCase();
          if (/VIDEO|TEXT/.test(ct)) continue;
          var cidx = (ce.index != null) ? String(ce.index) : null;
          var cinfo = parseExtraInfo(ce.extra_info != null ? ce.extra_info : (ce.extraInfo != null ? ce.extraInfo : ce.info));
          if (/AUDIO/.test(ct) || (cinfo && pickCI(cinfo, ['channels', 'sample_rate', 'language', 'track_lang', 'audio_type']))) {
            if (cidx !== null && Number(cidx) >= 0) curAudio = cidx;
          }
        }
      }
    } catch (e) {}
    if (audioCurrentIndex === null && curAudio !== null) audioCurrentIndex = curAudio;
    var audio = [], text = [], videos = [], seenA = {}, seenT = {}, seenV = {};
    for (var i = 0; i < entries.length; i++) {
      var it = entries[i];
      if (!it) continue;
      var type = String(it.type == null ? '' : it.type).toUpperCase();
      var info = parseExtraInfo(it.extra_info != null ? it.extra_info : (it.extraInfo != null ? it.extraInfo : (it.info != null ? it.info : it)));
      if (!info) continue;
      var idx = (it.index != null) ? it.index : i;
      var rk = String(idx);
      var w = parseInt(pickCI(info, ['width']), 10) || 0;
      var h = parseInt(pickCI(info, ['height']), 10) || 0;
      if (/VIDEO/.test(type) || (!/AUDIO|TEXT/.test(type) && w > 0 && h > 0)) {
        if (w > 0 && h > 0 && !seenV[rk]) {
          seenV[rk] = 1;
          videos.push({
            index: idx, width: w, height: h,
            bitrate: parseInt(pickCI(info, ['bit_rate', 'bitrate']), 10) || 0,
            codec: String(pickCI(info, ['fourcc', 'codec']) || '').toUpperCase()
          });
        }
        continue;
      }
      var hasAudioFields = !!pickCI(info, ['channels', 'sample_rate', 'samplerate', 'audio_type']);
      var hasSubFields = !!pickCI(info, ['subtitle_type', 'subtitle_mode', 'track_num', 'tracknum']);
      var isAudio = /AUDIO/.test(type) || (!/TEXT/.test(type) && !hasSubFields && (hasAudioFields || (!!pickCI(info, ['language', 'bit_rate']) && !pickCI(info, ['track_lang']))));
      if (isAudio) {
        if (seenA[rk]) continue;
        seenA[rk] = 1;
        var langA = String(pickCI(info, ['language', 'track_lang', 'lang']) || '').trim();
        audio.push({
          index: idx,
          rawIndex: rk,
          lang: langA,
          langLabel: audioLangName(langA),
          codec: String(pickCI(info, ['fourcc', 'codec']) || '').toUpperCase(),
          bitrate: parseInt(pickCI(info, ['bit_rate', 'bitrate']), 10) || 0,
          channels: String(pickCI(info, ['channels']) || ''),
          sampleRate: String(pickCI(info, ['sample_rate', 'samplerate']) || ''),
          current: audioCurrentIndex !== null && rk === String(audioCurrentIndex)
        });
        continue;
      }
      var isText = /TEXT/.test(type) || (!/AUDIO/.test(type) && (hasSubFields || (!!pickCI(info, ['track_lang']) && !hasAudioFields)));
      if (isText) {
        if (seenT[rk]) continue;
        seenT[rk] = 1;
        var langT = String(pickCI(info, ['track_lang', 'language', 'lang']) || '').trim();
        text.push({
          index: idx,
          rawIndex: rk,
          lang: langT,
          langLabel: audioLangName(langT),
          codec: String(pickCI(info, ['fourcc', 'codec']) || '').toUpperCase(),
          trackNum: String(pickCI(info, ['track_num', 'tracknum']) || '')
        });
      }
    }
    return { audio: audio, text: text, videos: videos, currentAudio: curAudio, total: entries.length };
  }
  // Sonda a disponibilidade das acoes opcionais e guarda as variantes de video para o mapeamento
  // de banda/bitrate -> resolucao. Chamada no inicio da reproducao e algumas vezes pelo watchdog.
  function refreshTrackAvail() {
    if (!active || mode !== 'tv' || !backend || backend.type !== 'avplay' || !backend.started) {
      audioTracksCount = -1;
      setTrackAvail(false, false);
      return null;
    }
    var tr = readAvplayTracks();
    if (!tr) { audioTracksCount = -1; setTrackAvail(false, false); return null; }
    liveVariants = tr.videos ? tr.videos.slice() : [];
    audioTracksCount = tr.audio ? tr.audio.length : 0;
    subTracksCache = tr.text ? tr.text.slice() : [];
    subTracksCount = subTracksCache.length;
    if (subCurrentIndex !== 'off' && subCurrentIndex !== null) {
      var found = false;
      for (var i = 0; i < subTracksCache.length; i++) {
        if (String(subTracksCache[i].rawIndex) === String(subCurrentIndex)) { found = true; break; }
      }
      if (!found) subCurrentIndex = 'off';
    }
    if (!subTracksCount) subCurrentIndex = 'off';
    setTrackAvail(tr.audio.length > 1, subTracksCount > 0);
    return tr;
  }
  // "canais" do extra_info e a quantidade de canais de som da faixa (mono/estereo/5.1/7.1),
  // nao a quantidade de faixas de audio disponiveis (essa aparece como "Faixas" no diagnostico).
  function audioChannelsLabel(ch) {
    var s = String(ch == null ? '' : ch).trim();
    if (!s) return '';
    var n = parseFloat(s.replace(',', '.'));
    if (n === 1) return 'mono (1 ch)';
    if (n === 2) return 'estéreo (2 ch)';
    if (n === 6) return '5.1 (6 ch)';
    if (n === 8) return '7.1 (8 ch)';
    return /^[0-9]+([.,][0-9]+)?$/.test(s) ? (s + ' ch') : s;
  }
  function audioTrackLabel(tr, i) {
    var det = [];
    if (tr.langLabel) det.push(tr.langLabel + (tr.lang && tr.lang.toLowerCase() !== tr.langLabel.toLowerCase() ? ' (' + tr.lang + ')' : ''));
    if (tr.codec) det.push(tr.codec);
    if (tr.bitrate) det.push(Math.round(tr.bitrate / 1000) + ' kbps');
    if (tr.channels) det.push(audioChannelsLabel(tr.channels));
    return 'Faixa ' + (i + 1) + (det.length ? ' — ' + det.join(' • ') : '');
  }
  function renderAudioPicker() {
    if (!audioListEl) return;
    if (audioChanEl) audioChanEl.textContent = channel ? channel.name : '';
    if (audioFocus < 0 || audioFocus >= audioItems.length) audioFocus = 0;
    var html = '';
    for (var i = 0; i < audioItems.length; i++) {
      var tr = audioItems[i];
      html += '<div class="pl-pick-item' + (i === audioFocus ? ' focused' : '') + '" data-ai="' + i + '">' +
        '<span class="pick-label">' + esc(audioTrackLabel(tr, i)) + '</span>' +
        (tr.current ? '<span class="now">Atual</span>' : '') +
        '</div>';
    }
    audioListEl.innerHTML = html;
    var f = audioListEl.querySelector('.pl-pick-item.focused');
    if (f && f.scrollIntoView) { try { f.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
  function openAudioPicker() {
    if (!audioEl || audioOpen) return;
    if (mode !== 'tv' || !backend || backend.type !== 'avplay' || !backend.started) {
      if (mode === 'radio') showToast('Seleção de áudio disponível apenas para canais de TV');
      else if (!backend || !backend.started || backend.type !== 'avplay') showToast('Este canal não permite trocar o áudio');
      else showToast('Aguarde o canal começar para trocar o áudio');
      return;
    }
    var tr = refreshTrackAvail();
    if (!tr) { showToast('Este canal não informa faixas de áudio'); return; }
    var tracks = tr.audio || [];
    if (tracks.length < 2) {
      if (tracks.length === 1) showToast('Este canal tem apenas uma faixa de áudio');
      else showToast('Este canal não informa faixas de áudio');
      setTrackAvail(false, subActVisible);
      return;
    }
    audioItems = tracks.map(function (t) {
      var copy = {};
      for (var k in t) { if (Object.prototype.hasOwnProperty.call(t, k)) copy[k] = t[k]; }
      copy.current = audioCurrentIndex !== null && String(t.rawIndex) === String(audioCurrentIndex);
      return copy;
    });
    var fi = 0;
    for (var i = 0; i < audioItems.length; i++) { if (audioItems[i].current) { fi = i; break; } }
    audioFocus = fi;
    audioOpen = true;
    uiVisible = true;
    clearTimeout(uiTimer);
    renderAudioPicker();
    audioEl.classList.remove('hidden');
    updateUi();
  }
  function closeAudioPicker(silent) {
    if (!audioOpen) return;
    audioOpen = false;
    if (audioEl) audioEl.classList.add('hidden');
    if (!silent && active && !errorOpen) scheduleHide();
  }
  function moveAudioFocus(delta) {
    if (!audioItems.length) return;
    audioFocus = (audioFocus + delta + audioItems.length) % audioItems.length;
    renderAudioPicker();
  }
  function chooseAudio(i) {
    if (i < 0 || i >= audioItems.length) return;
    var tr = audioItems[i];
    var ok = false;
    try {
      if (backend && backend.type === 'avplay' && hasAvplay() && typeof webapis.avplay.setSelectTrack === 'function') {
        webapis.avplay.setSelectTrack('AUDIO', tr.index);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) { showToast('Não foi possível trocar o áudio'); return; }
    audioCurrentIndex = tr.rawIndex;
    closeAudioPicker(true);
    showToast('Áudio: ' + audioTrackLabel(tr, i));
    resampleLiveAndDiag();
    showUi();
  }

  function subLangLabel(tr) {
    if (tr.langLabel) return tr.langLabel + (tr.lang && tr.lang.toLowerCase() !== tr.langLabel.toLowerCase() ? ' (' + tr.lang + ')' : '');
    if (tr.trackNum !== '' && !isNaN(Number(tr.trackNum))) return 'Faixa ' + (Number(tr.trackNum) + 1);
    return 'Sem idioma';
  }
  function subTrackLabel(tr, i) {
    var det = [subLangLabel(tr)];
    if (tr.codec) det.push(tr.codec);
    return 'Legenda ' + (i + 1) + ' — ' + det.join(' • ');
  }
  function subCurrentLabel() {
    if (subCurrentIndex === 'off' || subCurrentIndex === null) return 'Desligada';
    for (var i = 0; i < subTracksCache.length; i++) {
      if (String(subTracksCache[i].rawIndex) === String(subCurrentIndex)) return subTrackLabel(subTracksCache[i], i);
    }
    return 'Faixa ' + subCurrentIndex;
  }
  function renderSubPicker() {
    if (!subListEl) return;
    if (subChanEl) subChanEl.textContent = channel ? channel.name : '';
    if (subFocus < 0 || subFocus >= subItems.length) subFocus = 0;
    var html = '';
    for (var i = 0; i < subItems.length; i++) {
      var it = subItems[i];
      var isCur = it.off ? (subCurrentIndex === 'off' || subCurrentIndex === null) : (String(subCurrentIndex) === String(it.rawIndex));
      html += '<div class="pl-pick-item' + (i === subFocus ? ' focused' : '') + '" data-ti="' + i + '">' +
        '<span class="pick-label">' + esc(it.label) + '</span>' +
        (isCur ? '<span class="now">Atual</span>' : '') +
        '</div>';
    }
    subListEl.innerHTML = html;
    var f = subListEl.querySelector('.pl-pick-item.focused');
    if (f && f.scrollIntoView) { try { f.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
  function openSubPicker() {
    if (!subPickerEl || subOpen) return;
    if (mode !== 'tv' || !backend || backend.type !== 'avplay' || !backend.started) {
      if (mode === 'radio') showToast('Legendas disponíveis apenas para canais de TV');
      else if (!backend || !backend.started || backend.type !== 'avplay') showToast('Este canal não permite legendas');
      else showToast('Aguarde o canal começar para escolher a legenda');
      return;
    }
    var tr = refreshTrackAvail();
    if (!tr) { showToast('Este canal não informa legendas'); return; }
    var tracks = tr.text || [];
    if (!tracks.length) {
      setTrackAvail(audioActVisible, false);
      showToast('Este canal não oferece legendas');
      return;
    }
    subItems = [{ off: true, rawIndex: 'off', label: 'Desligada' }];
    for (var i = 0; i < tracks.length; i++) {
      subItems.push({
        off: false, index: tracks[i].index, rawIndex: tracks[i].rawIndex,
        lang: tracks[i].lang, label: subTrackLabel(tracks[i], i)
      });
    }
    var fi = 0;
    if (subCurrentIndex !== 'off' && subCurrentIndex !== null) {
      for (var j = 1; j < subItems.length; j++) {
        if (String(subItems[j].rawIndex) === String(subCurrentIndex)) { fi = j; break; }
      }
    }
    subFocus = fi;
    subOpen = true;
    uiVisible = true;
    clearTimeout(uiTimer);
    renderSubPicker();
    subPickerEl.classList.remove('hidden');
    updateUi();
  }
  function closeSubPicker(silent) {
    if (!subOpen) return;
    subOpen = false;
    if (subPickerEl) subPickerEl.classList.add('hidden');
    if (!silent && active && !errorOpen) scheduleHide();
  }
  function moveSubFocus(delta) {
    if (!subItems.length) return;
    subFocus = (subFocus + delta + subItems.length) % subItems.length;
    renderSubPicker();
  }
  function chooseSub(i) {
    if (i < 0 || i >= subItems.length) return;
    var it = subItems[i];
    var ok = false, msg = '';
    try {
      if (backend && backend.type === 'avplay' && hasAvplay()) {
        var a = webapis.avplay;
        if (it.off) {
          if (typeof a.setSilentSubtitle === 'function') a.setSilentSubtitle(true);
          ok = true; msg = 'Legendas desligadas';
        } else if (typeof a.setSelectTrack === 'function') {
          // Nativo: silencia antes de selecionar e reativa depois (algumas TVs so rearmam o
          // renderizador de legendas nativo nessa ordem, principalmente ao trocar/reativar).
          try { if (typeof a.setSilentSubtitle === 'function') a.setSilentSubtitle(true); } catch (ePre) {}
          a.setSelectTrack('TEXT', it.index);
          try { if (typeof a.setSilentSubtitle === 'function') a.setSilentSubtitle(false); } catch (eSil) {}
          ok = true; msg = 'Legenda: ' + it.label;
        }
      }
    } catch (e) { ok = false; }
    if (!ok) { showToast('Não foi possível trocar a legenda'); return; }
    subCurrentIndex = it.off ? 'off' : it.rawIndex;
    closeSubPicker(true);
    showToast(msg);
    resampleLiveAndDiag();
    showUi();
  }

  /* ------------------------------------------------------ diagnostico (Info) */

  function fmtDur(ms) {
    var s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    if (s < 60) return s + ' s';
    var m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return m + ' min ' + r + ' s';
    return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }
  function fmtMsShort(ms) {
    ms = Math.max(0, Math.round(Number(ms) || 0));
    if (ms < 1000) return ms + ' ms';
    return (ms / 1000).toFixed(1).replace('.', ',') + ' s';
  }
  var AVPLAY_PROBES = [
    ['streamInfo', 'getCurrentStreamInfo'], ['trackInfo', 'getTotalTrackInfo'], ['streamProp', 'getStreamingProperty'],
    ['videoBitrate', 'getVideoBitrate'], ['videoFps', 'getVideoFramerate'], ['videoSize', 'getVideoSize'],
    ['codecInfo', 'getCodecInfo'], ['bufferedRange', 'getBufferedTimeRange']
  ];
  function avplayDiag() {
    var out = {};
    if (!backend || backend.type !== 'avplay' || !hasAvplay()) return out;
    var a = webapis.avplay;
    // getCurrentStreamInfo/getTotalTrackInfo sao lidos em sampleLiveInfo; aqui ficam os getters
    // opcionais e a lista de getters existentes (telemetria para o diagnostico).
    var apis = [];
    for (var pi = 0; pi < AVPLAY_PROBES.length; pi++) {
      try { if (typeof a[AVPLAY_PROBES[pi][1]] === 'function') apis.push(AVPLAY_PROBES[pi][0]); } catch (eP) {}
    }
    out.apis = apis;
    try { if (typeof a.getVideoBitrate === 'function') { var vb = a.getVideoBitrate(); if (vb != null && vb !== '') out.videoBitrate = vb; } } catch (e) {}
    try { if (typeof a.getVideoFramerate === 'function') { var vf = a.getVideoFramerate(); if (vf) out.videoFramerate = vf; } } catch (e) {}
    try {
      if (typeof a.getVideoSize === 'function') {
        var vs = a.getVideoSize();
        var vd = vs ? validDims(vs.width, vs.height) : null;
        if (vd) out.videoSize = vd.width + '×' + vd.height;
      }
    } catch (eVs) {}
    try {
      if (typeof a.getBufferedTimeRange === 'function') {
        var br = a.getBufferedTimeRange();
        if (br && br.length) out.buffered = br[br.length - 1];
      }
    } catch (e) {}
    return out;
  }
  function diagSnapshot() {
    var now = Date.now();
    var cand = sources[sourceIdx] || {};
    var bk = backend ? backend.type : '';
    var st = errorOpen ? 'erro' : loading ? (reconnectTimer ? 'reconectando' : 'carregando') : paused ? 'pausado' : ((backend && backend.started) ? 'tocando' : 'inativo');
    return {
      open: diagOpen,
      active: active,
      mode: mode,
      channel: channel ? channel.name : '',
      backend: bk,
      state: st,
      sourceIdx: sourceIdx,
      sources: sources.length,
      sourceKind: cand.kind || '',
      host: cand.url ? hostOf(cand.url) : '',
      quality: cand.q || '',
      radioMeta: cand.rm || null,
      fails: diagData.fails,
      reconnects: diagData.reconnects,
      lastReason: diagData.lastReason,
      uptimeMs: diagData.tuneStartedAt ? (now - diagData.tuneStartedAt) : 0,
      playUptimeMs: diagData.playStartedAt ? (now - diagData.playStartedAt) : 0,
      openMs: diagData.playStartedAt ? Math.max(0, diagData.playStartedAt - diagData.tuneStartedAt) : -1,
      rebufCount: diagData.rebufCount || 0,
      rebufMs: (diagData.rebufMs || 0) + (rebufAt ? Math.max(0, now - rebufAt) : 0),
      online: !(typeof navigator !== 'undefined' && navigator.onLine === false),
      clockSeen: clockSeen,
      clockAgeMs: clockSeen ? (now - lastClockAt) : -1,
      watchdogMs: stallMs(),
      lastResolve: diagData.lastResolve ? JSON.parse(JSON.stringify(diagData.lastResolve)) : null,
      sleepMin: (FL.sleep && FL.sleep.isActive && FL.sleep.isActive()) ? FL.sleep.remainingMin() : 0,
      live: liveInfo ? JSON.parse(JSON.stringify(liveInfo)) : null,
      liveTelemetry: (backend && backend.type === 'avplay') ? {
        variants: liveVariants ? liveVariants.map(function (v) {
          return { index: v.index, rawIndex: v.rawIndex, width: v.width, height: v.height, bitrate: v.bitrate, codec: v.codec };
        }) : [],
        bandwidthRaw: liveBandwidthRaw || '',
        availBitrateRaw: liveAvailBitrateRaw || '',
        decBitrateRaw: liveDecBitrateRaw || ''
      } : null,
      audioTracksCount: audioTracksCount,
      avplay: avplayDiag(),
      settings: {
        preferQuality: !!(FL.settings && FL.settings.get && FL.settings.get('preferQuality')),
        tuneTimeoutMs: tuneTimeoutMs(),
        playSec: bufferPlaySec(),
        resumeSec: bufferResumeSec()
      }
    };
  }
  function diagRows(d) {
    var backendNames = { avplay: 'AVPlay (hardware)', avaudio: 'AVPlay (áudio)', audio: 'HTML5 áudio', video: 'HTML5 vídeo', youtube: 'Helper YouTube (iframe)' };
    var kindNames = { hls: 'HLS/MPD', progressive: 'MP4 progressivo', 'yt-resolve': 'YouTube (resolvedor)', 'yt-helper': 'YouTube (helper)' };
    var stateNames = { tocando: 'Tocando', carregando: 'Carregando…', reconectando: 'Reconectando…', pausado: 'Pausado', erro: 'Erro', inativo: 'Inativo' };
    var rows = [];
    rows.push(['Canal', (d.channel || '—') + ' • ' + (d.mode === 'radio' ? 'Rádio' : 'TV')]);
    rows.push(['Backend', (backendNames[d.backend] || '—') + ' • ' + (stateNames[d.state] || d.state)]);
    var src = 'Fonte ' + (Math.min(d.sourceIdx + 1, Math.max(1, d.sources))) + ' de ' + d.sources;
    if (d.sourceKind) src += ' • ' + (kindNames[d.sourceKind] || d.sourceKind);
    rows.push(['Fonte', src]);
    var host = d.host || '—';
    rows.push(['Host', host]);
    if (d.openMs >= 0) rows.push(['Abertura', fmtMsShort(d.openMs)]);
    var netTxt = d.online === false ? 'offline' : 'online';
    try {
      var nc = (typeof navigator !== 'undefined') && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
      if (nc) {
        if (nc.effectiveType) netTxt += ' • ' + nc.effectiveType;
        if (nc.downlink) netTxt += ' • ' + nc.downlink + ' Mbps';
        if (nc.rtt != null) netTxt += ' • ' + nc.rtt + ' ms';
      }
    } catch (eNet) {}
    rows.push(['Rede', netTxt]);
    // Informacoes da transmissao real (AVPlay getCurrentStreamInfo / HTML5 video); o catalogo
    // continua no rodape/painel de fontes, mas nao aparece mais como linha do diagnostico.
    // (Linhas Legenda/Catalogo/Timer de sono/Ajustes removidas do Info na v1.12.0.)
    // catalogo separado apenas como referencia.
    var live = d.live;
    var lt = d.liveTelemetry || {};
    if (live && live.quality) {
      var det = [];
      if (live.width && live.height) det.push(live.width + '×' + live.height);
      if (live.codec) det.push(live.codec);
      if (live.bitrate) det.push(Math.round(live.bitrate / 1000) + ' kbps');
      var liveTag = live.source === 'html5' ? 'HTML5' : (live.origin === 'evento' ? 'AVPlay • evento' : (live.origin === 'banda' ? 'AVPlay • banda' : (live.origin === 'faixas' ? 'AVPlay • faixas' : 'AVPlay')));
      rows.push(['Transmissão', live.quality + (det.length ? ' • ' + det.join(' • ') : '') + ' (' + liveTag + ')']);
      if (live.bandwidth || lt.bandwidthRaw) rows.push(['Banda', live.bandwidth ? formatRate(live.bandwidth) : '—']);
      if (lt.availBitrateRaw) rows.push(['Bitrates', truncStr(lt.availBitrateRaw, 54)]);
      if (lt.variants && lt.variants.length) {
        var vparts = [];
        for (var vi = 0; vi < lt.variants.length && vi < 5; vi++) {
          var vv = lt.variants[vi];
          vparts.push(vv.height + 'p' + (vv.bitrate ? ' ' + rateShort(vv.bitrate) : ''));
        }
        if (lt.variants.length > 5) vparts.push('+' + (lt.variants.length - 5));
        rows.push(['Faixas vídeo', lt.variants.length + ' • ' + vparts.join(' • ')]);
      }
      if (live.audio) {
        var au = [];
        if (live.audio.codec) au.push(live.audio.codec);
        if (live.audio.bitrate) au.push(Math.round(live.audio.bitrate / 1000) + ' kbps');
        if (live.audio.channels) au.push(audioChannelsLabel(live.audio.channels));
        if (live.audio.language) au.push(live.audio.language);
        if (au.length) rows.push(['Áudio', au.join(' • ')]);
      }
    } else {
      rows.push(['Transmissão', '—']);
    }
    // Contagem de faixas informada por getTotalTrackInfo: deixa claro que "estéreo (2 ch)" é a
    // faixa atual (2 canais de som), nao duas opcoes de audio para escolher.
    if (d.audioTracksCount >= 0) rows.push(['Faixas', d.audioTracksCount + ' de áudio • ' + subTracksCount + ' de legenda']);
    if (d.backend === 'avplay' && d.state === 'tocando') {
      var sig;
      if (!d.clockSeen) sig = 'sem relógio de playback';
      else {
        var age = Math.max(0, d.clockAgeMs);
        sig = 'ok há ' + Math.round(age / 1000) + ' s (watchdog ' + Math.round(d.watchdogMs / 1000) + ' s)';
      }
      rows.push(['Sinal', sig]);
    } else {
      rows.push(['Watchdog', Math.round(d.watchdogMs / 1000) + ' s']);
    }
    rows.push(['No canal', fmtDur(d.uptimeMs) + (d.playUptimeMs ? ' (tocando ' + fmtDur(d.playUptimeMs) + ')' : '')]);
    rows.push(['Reconexões', String(d.reconnects) + ' • falhas: ' + String(d.fails)]);
    if (d.state === 'tocando' || d.rebufCount > 0) {
      rows.push(['Rebuffer', String(d.rebufCount || 0) + (d.rebufMs ? ' • ' + fmtMsShort(d.rebufMs) : '')]);
    }
    if (d.lastReason) rows.push(['Último motivo', d.lastReason]);
    if (d.lastResolve) {
      var lr = d.lastResolve;
      if (lr.ok) {
        var yt = (lr.provider || 'youtube') + ' • ' + (lr.instance || '—');
        if (lr.ms) yt += ' • ' + lr.ms + ' ms';
        if (lr.cached) yt += ' • cache';
        if (lr.hedged) yt += ' • hedge';
        if (lr.sources) yt += ' • ' + lr.sources + ' fonte(s)';
        rows.push(['YouTube', yt]);
      } else {
        rows.push(['YouTube', 'falhou' + (lr.ms ? ' em ' + lr.ms + ' ms' : '')]);
      }
    }
    var av = d.avplay || {};
    if (av.apis && av.apis.length) rows.push(['Getters', av.apis.join(' ')]);
    if (av.videoBitrate !== undefined && av.videoBitrate !== null && av.videoBitrate !== '') {
      rows.push(['Bitrate vídeo', typeof av.videoBitrate === 'number' ? (String(av.videoBitrate) + ' bps') : String(av.videoBitrate)]);
    }
    if (av.videoSize) rows.push(['Tamanho', av.videoSize]);
    if (av.videoFramerate) rows.push(['Framerate', String(av.videoFramerate) + ' fps']);
    if (av.buffered) rows.push(['Buffer', String(av.buffered)]);
    rows.push(['App', 'Famelack TV 1.12.0']);
    return rows;
  }
  // Atualizacao barata: a estrutura (linhas) so e reconstruida quando muda (ex.: surge a linha
  // do YouTube ou um getter opcional do AVPlay); no tick de 1 s so os textos que mudaram sao trocados.
  function renderDiag() {
    if (!diagEl || !diagOpen) return;
    sampleLiveInfo();
    var rows = diagRows(diagSnapshot());
    var key = '';
    for (var k = 0; k < rows.length; k++) key += (k ? '|' : '') + rows[k][0];
    if (diagKey !== key) {
      var html = '<div class="diag-title">Diagnóstico <span>Info</span></div>';
      diagVals = [];
      for (var i = 0; i < rows.length; i++) {
        html += '<div class="diag-row"><span class="diag-k">' + esc(rows[i][0]) + '</span><span class="diag-v">' + esc(rows[i][1]) + '</span></div>';
        diagVals.push(rows[i][1]);
      }
      diagEl.innerHTML = html;
      diagKey = key;
    } else {
      var nodes = diagEl.querySelectorAll('.diag-v');
      for (var j = 0; j < rows.length && j < nodes.length; j++) {
        if (diagVals[j] !== rows[j][1]) {
          diagVals[j] = rows[j][1];
          nodes[j].textContent = rows[j][1];
        }
      }
    }
    updateActSleep();
  }
  function toggleDiag() {
    if (diagOpen) { closeDiag(true); return; }
    if (!diagEl) return;
    diagOpen = true;
    uiVisible = true;
    clearTimeout(uiTimer);
    renderDiag();
    diagEl.classList.remove('hidden');
    updateUi();
    if (!diagTimer) {
      diagTimer = setInterval(function () {
        if (active && diagOpen) renderDiag();
      }, 1000);
    }
  }
  function closeDiag(resumeHide) {
    if (!diagOpen) return;
    diagOpen = false;
    diagKey = '';
    diagVals = [];
    if (diagTimer) { clearInterval(diagTimer); diagTimer = null; }
    if (diagEl) diagEl.classList.add('hidden');
    if (resumeHide && active && !errorOpen) showUi();
  }

  /* --------------------------------------------------------------- teclas */

  function handleKey(k) {
    if (!active) return false;
    // Canal +/- funciona sempre no player, inclusive com painel de fontes, timer ou erro abertos.
    if (k === 427 || k === 428) {
      if (srcPanelOpen) closeSourcesPanel(true);
      if (sleepOpen) closeSleepPicker(true);
      if (audioOpen) closeAudioPicker(true);
      if (subOpen) closeSubPicker(true);
      zap(k === 427 ? 1 : -1);
      return true;
    }
    if (srcPanelOpen) {
      if (k === 38) { moveSourceFocus(-1); return true; }
      if (k === 40) { moveSourceFocus(1); return true; }
      if (k === 13) { chooseSource(srcPanelFocus); return true; }
      if (k === 404 || isBack(k)) { closeSourcesPanel(false); return true; }
      if (k === 403) { toggleFavorite(); return true; }
      return true;
    }
    if (sleepOpen) {
      if (k === 38) { moveSleepFocus(-1); return true; }
      if (k === 40) { moveSleepFocus(1); return true; }
      if (k === 13) { chooseSleep(sleepOpts()[sleepFocus]); return true; }
      if (k === 404 || isBack(k)) { closeSleepPicker(false); return true; }
      return true;
    }
    if (audioOpen) {
      if (k === 38) { moveAudioFocus(-1); return true; }
      if (k === 40) { moveAudioFocus(1); return true; }
      if (k === 13) { chooseAudio(audioFocus); return true; }
      if (k === 404 || isBack(k)) { closeAudioPicker(false); return true; }
      return true;
    }
    if (subOpen) {
      if (k === 38) { moveSubFocus(-1); return true; }
      if (k === 40) { moveSubFocus(1); return true; }
      if (k === 13) { chooseSub(subFocus); return true; }
      if (k === 404 || isBack(k)) { closeSubPicker(false); return true; }
      return true;
    }
    if (diagOpen && isBack(k)) { closeDiag(true); return true; }
    if (errorOpen) {
      if (k === 37) { errorFocus = (errorFocus + 2) % 3; applyErrorFocus(); return true; }
      if (k === 39) { errorFocus = (errorFocus + 1) % 3; applyErrorFocus(); return true; }
      if (k === 13) {
        if (errorFocus === 0) retry();
        else if (errorFocus === 1) openSourcesPanel();
        else stop();
        return true;
      }
      if (k === 404) { openSourcesPanel(); return true; }
      if (isBack(k)) { stop(); return true; }
      return true;
    }
    // Atalhos legados (controles com botoes coloridos): Vermelho favorita, Verde abre fontes.
    if (k === 404) { openSourcesPanel(); return true; }
    if (k === 403) { toggleFavorite(); showUi(); return true; }
    switch (k) {
      case 10009: case 27: case 8:
        // Voltar: se o overlay esta na tela (tocando, sem carregar) fecha o overlay primeiro;
        // no radio ou com o overlay oculto/carregando, sai do player.
        if (mode === 'tv' && !loading && root.classList.contains('ui-visible')) {
          uiVisible = false;
          clearTimeout(uiTimer);
          updateUi();
        } else {
          stop();
        }
        return true;
      case 37: case 39: {
        // ◀ ▶ alterna entre as acoes visiveis do overlay (Fontes/Favoritar/Dormir/[Audio]/[Legenda]/Info)
        // e acorda o overlay; com o overlay oculto, ◀ cai em Fontes e ▶ em Favoritar.
        var wasVisible = root.classList.contains('ui-visible');
        if (!loading) {
          var acts = visibleActs();
          if (!wasVisible) {
            actFocus = (k === 39 ? 1 : 0);
          } else {
            var ap = acts.indexOf(actFocus);
            if (ap < 0) ap = 0;
            actFocus = acts[(ap + (k === 39 ? 1 : -1) + acts.length) % acts.length];
          }
        }
        showOverlay();
        return true;
      }
      case 13:
        if (root.classList.contains('ui-visible')) activateAct(actFocus);
        else showOverlay();
        return true;
      case 457:
        toggleDiag();
        return true;
      case 38: case 40:
        showOverlay();
        return true;
      case 415: case 19: case 10252:
        togglePause();
        return true;
      case 413:
        stop();
        return true;
      default:
        return false;
    }
  }

  /* ------------------------------------------------------------- watchdog */

  // Se o relogio de playback (oncurrentplaytime) ficar parado por muito tempo com o stream
  // "tocando", reconecta a mesma fonte (failCurrent -> reconexao). So age depois do primeiro
  // oncurrentplaytime, para nunca derrubar um aparelho que nao emita esse callback.
  function watchdogTick() {
    if (!active) return;
    // Nos primeiros segundos do AVPlay, confere algumas vezes se o stream ja informa as faixas
    // (Audio com >1 faixa / Legendas TEXT) e guarda as variantes de video de getTotalTrackInfo.
    if (mode === 'tv' && backend && backend.type === 'avplay' && backend.started && trackProbeLeft > 0 && Date.now() - lastTrackProbeAt >= 1200) {
      lastTrackProbeAt = Date.now();
      trackProbeLeft--;
      refreshTrackAvail();
    }
    // Enquanto o AVPlay toca, mantem as informacoes reais atualizadas (em HLS adaptativo a
    // variante muda durante a transmissao). O evento PLAYER_MSG_RESOLUTION_CHANGED antecipa a
    // atualizacao na hora; este tick de 1 s e a rede de seguranca para firmwares sem o evento.
    if (mode === 'tv') sampleLiveInfo();
    if (errorOpen || paused) return;
    if (!backend || backend.type !== 'avplay' || !backend.started || !clockSeen) return;
    if (backend.attempt !== attemptSeq) return;
    if (Date.now() - lastClockAt > stallMs()) {
      failCurrent(backend.attempt, 'Sinal travado');
    }
  }
  // O intervalo do watchdog so existe enquanto o player esta aberto (nada acordando a CPU
  // a cada segundo durante a navegacao normal do app).
  function startWatch() {
    if (!watchTimer) watchTimer = setInterval(watchdogTick, 1000);
  }
  function stopWatch() {
    if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
  }

  /* ------------------------------------------------------------- ciclo */

  function stop() {
    if (!active) return;
    closeSourcesPanel(true);
    closeSleepPicker(true);
    closeAudioPicker(true);
    closeSubPicker(true);
    closeDiag(false);
    rebufAt = 0;
    tuneFailedKeys = [];
    manualPick = false;
    diagData = { tuneStartedAt: 0, playStartedAt: 0, fails: 0, reconnects: 0, rebufCount: 0, rebufMs: 0, lastReason: '', lastResolve: null };
    resetLiveTracking();
    resetTrackState();
    stopWatch();
    stopClock();
    active = false;
    session++;
    attemptSeq++;
    clearTimers();
    clearTimeout(toastTimer);
    toastEl.classList.add('hidden');
    pendingFallback = null;
    reconnectLeft = 0;
    currentCandKey = '';
    forceResolveOnce = false;
    disposeBackend();
    setBackend(null);
    root.classList.add('hidden');
    root.setAttribute('aria-hidden', 'true');
    root.classList.remove('ui-visible', 'mode-tv', 'mode-radio');
    document.documentElement.classList.remove('avplay-mode');
    document.body.classList.remove('player-open');
    playlist = [];
    channel = null;
    backend = null;
    if (callbacks.onExit) { try { callbacks.onExit(); } catch (e) {} }
  }

  function play(opts) {
    opts = opts || {};
    if (!opts.playlist || !opts.playlist[opts.index]) return;
    if (active) {
      // ja estava no player: so encerra o backend atual
      clearTimeout(reconnectTimer); reconnectTimer = null;
      session++;
      attemptSeq++;
      clearTimers();
      disposeBackend();
    }
    playlist = opts.playlist.slice();
    index = opts.index;
    mode = opts.mode === 'radio' ? 'radio' : 'tv';
    contextLabel = opts.context || '';
    active = true;
    document.body.classList.add('player-open');
    root.classList.remove('hidden');
    root.setAttribute('aria-hidden', 'false');
    root.classList.toggle('mode-radio', mode === 'radio');
    root.classList.toggle('mode-tv', mode === 'tv');
    uiVisible = true;
    updateUi();
    startCurrent();
  }

  function init(cbs) {
    callbacks = cbs || {};
    root = $('player-root');
    stage = $('pl-stage');
    bg = $('pl-bg');
    titleEl = $('pl-title');
    subEl = $('pl-sub');
    spinnerWrap = $('pl-spinner');
    statusEl = $('pl-status');
    errorEl = $('pl-error');
    errTitleEl = $('pl-err-title');
    errTextEl = $('pl-err-text');
    btnRetry = $('pl-btn-retry');
    btnSources = $('pl-btn-sources');
    btnBack = $('pl-btn-back');
    hintsEl = $('pl-hints');
    srcEl = $('pl-src');
    toastEl = $('pl-toast');
    favEl = $('pl-fav');
    uiEl = $('pl-ui');
    srcPanelEl = $('pl-sources');
    srcChanEl = $('pl-src-chan');
    srcListEl = $('pl-src-list');
    actSrcEl = $('pl-act-src');
    actFavEl = $('pl-act-fav');
    actFavLabel = $('pl-act-fav-label');
    actSleepEl = $('pl-act-sleep');
    actSleepLabel = $('pl-act-sleep-label');
    actAudioEl = $('pl-act-audio');
    actSubEl = $('pl-act-sub');
    actInfoEl = $('pl-act-info');
    sleepEl = $('pl-sleep');
    sleepListEl = $('pl-sleep-list');
    audioEl = $('pl-audio');
    audioListEl = $('pl-audio-list');
    audioChanEl = $('pl-audio-chan');
    subPickerEl = $('pl-subs');
    subListEl = $('pl-subs-list');
    subChanEl = $('pl-subs-chan');
    diagEl = $('pl-diag');
    clockEl = $('pl-clock');
    prevEl = $('pl-prev');
    nextEl = $('pl-next');
    applyActVisibility();
    applyActFocus();
    updateActFav();
    updateActSleep();
    if (btnRetry) btnRetry.addEventListener('click', function () { if (errorOpen && errorFocus === 0) retry(); });
    if (btnSources) btnSources.addEventListener('click', function () { if (errorOpen && errorFocus === 1) openSourcesPanel(); });
    if (btnBack) btnBack.addEventListener('click', function () { if (errorOpen) stop(); });
    if (actSrcEl) actSrcEl.addEventListener('click', function () { if (uiVisible) activateAct(0); });
    if (actFavEl) actFavEl.addEventListener('click', function () { if (uiVisible) activateAct(1); });
    if (actSleepEl) actSleepEl.addEventListener('click', function () { if (uiVisible) activateAct(2); });
    if (actAudioEl) actAudioEl.addEventListener('click', function () { if (uiVisible) activateAct(3); });
    if (actSubEl) actSubEl.addEventListener('click', function () { if (uiVisible) activateAct(4); });
    if (actInfoEl) actInfoEl.addEventListener('click', function () { if (uiVisible) activateAct(5); });
    bindNetEvents();
  }

  // Rede: toast quando cai; ao voltar, se o player estiver na tela de erro, tenta de novo sozinho
  // (util em Wi-Fi instavel). Tambem atualiza a linha Rede do diagnostico se estiver aberto.
  var netBound = false, netWasOffline = false;
  function bindNetEvents() {
    if (netBound) return;
    netBound = true;
    try {
      window.addEventListener('offline', function () {
        netWasOffline = true;
        if (diagOpen) renderDiag();
        if (active) showToast('Sem conexão à internet');
      });
      window.addEventListener('online', function () {
        var back = netWasOffline;
        netWasOffline = false;
        if (diagOpen) renderDiag();
        if (!back || !active) return;
        if (errorOpen) {
          showToast('Conexão restabelecida — tentando de novo');
          retry();
        } else if (!paused) {
          showToast('Conexão restabelecida');
        }
      });
    } catch (e) {}
  }

  FL.player = {
    init: init,
    play: play,
    stop: stop,
    isActive: function () { return active; },
    handleKey: handleKey,
    getDiagnostics: diagSnapshot,
    refreshArt: function () { if (active && mode === 'radio' && channel) renderBgArt(); }
  };
})();
