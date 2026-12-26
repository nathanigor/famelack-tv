/* Famelack TV - navegacao espacial com o controle remoto (D-pad), otimizada para TV */
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};

  var scopeEl = null;   // null = #app
  var current = null;   // elemento focado
  var appEl = null;

  function getScope() {
    return scopeEl || appEl || document.body;
  }

  function usable(el) {
    if (!el || el.disabled) return false;
    if (el.closest && el.closest('.hidden')) return false;
    return true;
  }

  // Primeiro item focavel visivel: para na primeira leitura de geometria valida.
  function first(root) {
    var r = root || getScope();
    var els = r.querySelectorAll('[data-focusable]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!usable(el)) continue;
      var rect = el.getBoundingClientRect();
      if (rect.width >= 2 && rect.height >= 2) return el;
    }
    return null;
  }

  // Rolagem instantanea: com "smooth", teclas repetidas disputavam com a animacao e o foco
  // ficava visualmente atrasado na TV.
  function scrollTo(el) {
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    } catch (e) {
      try { el.scrollIntoView(false); } catch (e2) {}
    }
  }

  function focus(el, opts) {
    if (!el) return false;
    opts = opts || {};
    if (current && current !== el) current.classList.remove('focused');
    current = el;
    el.classList.add('focused');
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) {} }
    if (opts.scroll !== false) scrollTo(el);
    return true;
  }

  function clearFocus() {
    if (current) current.classList.remove('focused');
    current = null;
  }

  function focusFirst(root, opts) {
    var el = first(root);
    return el ? focus(el, opts) : false;
  }

  function findByFid(fid, root) {
    if (!fid) return null;
    var els = (root || document).querySelectorAll('[data-fid]');
    for (var i = 0; i < els.length; i++) {
      if (els[i].getAttribute('data-fid') === fid) return els[i];
    }
    return null;
  }

  function focusById(fid, opts) {
    var el = findByFid(fid, getScope());
    return el && usable(el) ? focus(el, opts) : false;
  }

  function currentEl() { return current; }
  function currentFid() {
    if (!current || !current.getAttribute) return null;
    return current.getAttribute('data-fid');
  }

  /* Move o foco na direcao informada usando geometria. Uma unica leitura de
     getBoundingClientRect por elemento candidato e por tecla (sem listas intermediarias). */
  function move(dir) {
    var scope = getScope();
    var els = scope.querySelectorAll('[data-focusable]');
    var cur = current;
    var curRect = null;
    if (cur) {
      if (cur.isConnected === false || cur.disabled || (cur.closest && cur.closest('.hidden'))) {
        cur = null;
      } else {
        curRect = cur.getBoundingClientRect();
        if (curRect.width < 2 || curRect.height < 2) cur = null;
      }
    }
    if (!cur) {
      for (var f = 0; f < els.length; f++) {
        if (!usable(els[f])) continue;
        var fr = els[f].getBoundingClientRect();
        if (fr.width >= 2 && fr.height >= 2) { focus(els[f]); return true; }
      }
      clearFocus();
      return false;
    }
    var ccx = curRect.left + curRect.width / 2;
    var ccy = curRect.top + curRect.height / 2;
    var best = null;
    var bestScore = Infinity;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el === cur || !usable(el)) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      var cx = r.left + r.width / 2;
      var cy = r.top + r.height / 2;
      var primary, gap, score;
      if (dir === 'right') {
        if (cx <= ccx + 4) continue;
        primary = Math.max(0, r.left - curRect.right);
        gap = Math.max(0, Math.max(curRect.top, r.top) - Math.min(curRect.bottom, r.bottom));
        score = primary + 3 * gap;
      } else if (dir === 'left') {
        if (cx >= ccx - 4) continue;
        primary = Math.max(0, curRect.left - r.right);
        gap = Math.max(0, Math.max(curRect.top, r.top) - Math.min(curRect.bottom, r.bottom));
        score = primary + 3 * gap;
      } else if (dir === 'down') {
        if (cy <= ccy + 4) continue;
        primary = Math.max(0, r.top - curRect.bottom);
        gap = Math.max(0, Math.max(curRect.left, r.left) - Math.min(curRect.right, r.right));
        score = primary + 3 * gap;
      } else if (dir === 'up') {
        if (cy >= ccy - 4) continue;
        primary = Math.max(0, curRect.top - r.bottom);
        gap = Math.max(0, Math.max(curRect.left, r.left) - Math.min(curRect.right, r.right));
        score = primary + 3 * gap;
      } else {
        continue;
      }
      if (score < bestScore - 0.01) {
        bestScore = score;
        best = el;
      }
    }
    // Em grades (.grid), se nao existe nada a direita na mesma linha, ▶ avanca para o
    // primeiro item da linha de baixo (leitura natural), em vez de nao fazer nada.
    if (!best && dir === 'right' && cur && cur.closest) {
      var grid = cur.closest('.grid');
      if (grid) {
        var rowGap = Infinity, rowLeft = Infinity;
        for (var g = 0; g < els.length; g++) {
          var ge = els[g];
          if (ge === cur || !usable(ge) || !grid.contains(ge)) continue;
          var gr = ge.getBoundingClientRect();
          if (gr.width < 2 || gr.height < 2) continue;
          var gcy = gr.top + gr.height / 2;
          if (gcy <= ccy + 4) continue; // mesma linha ou acima
          var gap = Math.max(0, gr.top - curRect.bottom);
          if (gap < rowGap - 0.01 || (Math.abs(gap - rowGap) <= 0.01 && gr.left < rowLeft - 0.01)) {
            rowGap = gap;
            rowLeft = gr.left;
            best = ge;
          }
        }
      }
    }
    if (best) { focus(best); return true; }
    return false;
  }

  function refresh() {
    var scope = getScope();
    if (current && current.isConnected !== false && usable(current)) {
      var rect = current.getBoundingClientRect();
      if (rect.width >= 2 && rect.height >= 2) {
        var all = scope.querySelectorAll('[data-focusable]');
        for (var i = 0; i < all.length; i++) {
          if (all[i] === current) return true;
        }
      }
    }
    var el = first(scope);
    if (el) return focus(el, { scroll: false });
    clearFocus();
    return false;
  }

  function setScope(el) {
    scopeEl = el || null;
    if (scopeEl) {
      // Ao trocar o escopo (ex.: teclado virtual), o foco vai para o primeiro item.
      if (!current || !scopeEl.contains(current)) {
        var firstInScope = first(scopeEl);
        if (firstInScope) focus(firstInScope, { scroll: false });
      }
    }
  }

  function init() {
    appEl = document.getElementById('app');
  }

  FL.nav = {
    init: init,
    setScope: setScope,
    scope: getScope,
    move: move,
    focus: focus,
    focusFirst: focusFirst,
    firstFocusable: first,
    focusById: focusById,
    findByFid: findByFid,
    current: currentEl,
    currentFid: currentFid,
    refresh: refresh,
    clearFocus: clearFocus
  };
})();
