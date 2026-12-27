// Teste de fumaca do Famelack TV em Chrome headless (1920x1080) com mocks de Tizen/AVPlay/Audio.
// Uso: node tools/smoke-test.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(HERE, 'shots');
const APP_URL = 'file:///' + join(HERE, '..', 'index.html').replace(/\\/g, '/');
const CHROME = existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MOCK = `
(() => {
  const log = window.__mockLog = [];
  window.FL_CONFIG = { ytResolver: true, ytEmbedHelper: '' };
  window.tizen = {
    tvinputdevice: {
      registerKey(k){ log.push('registerKey:' + k); },
      getSupportedKeys(){
        return [
          { name: 'ChannelUp', code: 427 },
          { name: 'ChannelDown', code: 1428 },
          { name: 'Info', code: 457 },
          { name: 'ColorF0Red', code: 403 }, { name: 'ColorF1Green', code: 404 },
          { name: 'ColorF2Yellow', code: 405 }, { name: 'ColorF3Blue', code: 406 },
          { name: 'MediaPlay', code: 415 }, { name: 'MediaPause', code: 19 },
          { name: 'MediaStop', code: 413 }, { name: 'MediaPlayPause', code: 10252 },
          { name: 'MediaFastForward', code: 417 }, { name: 'MediaRewind', code: 412 }
        ];
      }
    },
    application: { getCurrentApplication(){ return { exit(){ log.push('exit'); } }; } }
  };
  const dropOnce = {};
  const av = {
    _state: 'NONE', _url: '', _listener: null, _clockTimer: null, _dropTimer: null, _stallTimer: null,
    open(u){ this._clearTimers(); this._url = u; this._state = 'IDLE'; log.push('avplay.open ' + u); },
    _clearTimers(){
      if (this._clockTimer) { clearInterval(this._clockTimer); this._clockTimer = null; }
      if (this._dropTimer) { clearTimeout(this._dropTimer); this._dropTimer = null; }
      if (this._stallTimer) { clearTimeout(this._stallTimer); this._stallTimer = null; }
    },
    setDisplayRect(...a){ log.push('avplay.rect ' + a.join(',')); },
    setDisplayMethod(m){ log.push('avplay.method ' + m); },
    setBufferingParam(option, unit, amount){ log.push('avplay.buffer ' + option + '=' + amount); },
    setStreamingProperty(prop, val){ log.push('avplay.stream ' + prop + '=' + val); },
    setSilentSubtitle(on){ this._silent = !!on; log.push('avplay.silentSubtitle ' + (on ? 'true' : 'false')); },
    setListener(l){ this._listener = l; },
    prepareAsync(ok, err){
      const self = this, url = this._url;
      log.push('avplay.prepare ' + url);
      if (url.indexOf('/hang/') >= 0) { log.push('avplay.prepare.hang ' + url); return; }
      setTimeout(() => {
        if (/fail|dead|offline|invalid/i.test(url)) {
          log.push('avplay.prepare.err ' + url);
          try { if (err) err('mock prepare error'); } catch (e) {}
        } else {
          self._state = 'READY'; log.push('avplay.prepared');
          try { if (ok) ok(); } catch (e) {}
        }
      }, 120);
    },
    play(){
      this._state = 'PLAYING'; log.push('avplay.play');
      const self = this, url = this._url;
      this._clearTimers();
      // Relogio de playback (oncurrentplaytime) a cada 400 ms, como no AVPlay real.
      // URLs com 'stall' emitem so uma vez e param -> o watchdog deve reconectar.
      if (/stall/i.test(url)) {
        this._stallTimer = setTimeout(() => {
          if (self._listener && self._listener.oncurrentplaytime && self._state === 'PLAYING') self._listener.oncurrentplaytime(1000);
        }, 200);
      } else {
        this._clockTimer = setInterval(() => {
          if (self._listener && self._listener.oncurrentplaytime && self._state === 'PLAYING') self._listener.oncurrentplaytime(Date.now());
        }, 400);
      }
      // URLs com 'drop1' derrubam a reproducao UMA vez, ~260 ms depois de comecar a tocar.
      if (/drop1/i.test(url) && !dropOnce[url]) {
        dropOnce[url] = 1;
        this._dropTimer = setTimeout(() => {
          if (self._state !== 'PLAYING') return;
          log.push('avplay.drop ' + url);
          try { if (self._listener && self._listener.onerror) self._listener.onerror(); } catch (e) {}
        }, 260);
      }
    },
    pause(){ this._state = 'PAUSED'; log.push('avplay.pause'); },
    stop(){ this._state = 'IDLE'; this._clearTimers(); log.push('avplay.stop'); },
    close(){
      this._state = 'NONE'; this._clearTimers(); log.push('avplay.close');
      // Simula callback sincrono do stream antigo durante o close (teste de invalidacao).
      if (window.__fireOnClose && this._listener && this._listener.onerror) {
        window.__fireOnClose = false;
        try { this._listener.onerror(); } catch (e) {}
      }
    },
    getState(){ return this._state; }
  };
  window.webapis = { avplay: av };
  class MockAudio extends EventTarget {
    constructor(){ super(); this._src = ''; this.paused = true; this.preload = ''; this._timer = null; }
    set src(v){ this._src = v; }
    get src(){ return this._src; }
    play(){
      this.paused = false;
      const self = this;
      log.push('audio.play ' + String(this._src).slice(0, 60));
      clearTimeout(this._timer);
      this._timer = setTimeout(() => { if (!self.paused) self.dispatchEvent(new Event('playing')); }, 120);
      return Promise.resolve();
    }
    pause(){ this.paused = true; clearTimeout(this._timer); log.push('audio.pause'); }
    removeAttribute(n){ if (n === 'src') this._src = ''; }
    load(){}
  }
  window.Audio = MockAudio;
})();
`;

const MOCK_MAIN_CONFIG = "window.FL_CONFIG = { ytResolver: true, ytEmbedHelper: '' };";
const MOCK_HELPER = MOCK.replace(MOCK_MAIN_CONFIG, "window.FL_CONFIG = { ytResolver: false, ytEmbedHelper: 'http://localhost:8791/yt-embed.html' };");
const MOCK_NO_YT = MOCK.replace(MOCK_MAIN_CONFIG, "window.FL_CONFIG = { ytResolver: false, ytEmbedHelper: '' };");

const KEYMAP = {
  left: [37, 'ArrowLeft', 'ArrowLeft'],
  up: [38, 'ArrowUp', 'ArrowUp'],
  right: [39, 'ArrowRight', 'ArrowRight'],
  down: [40, 'ArrowDown', 'ArrowDown'],
  enter: [13, 'Enter', 'Enter'],
  back: [10009, 'BrowserBack', 'BrowserBack'],
  esc: [27, 'Escape', 'Escape'],
  red: [403, 'F1', 'F1'],
  green: [404, 'F2', 'F2'],
  play: [415, 'MediaPlay', 'MediaPlay'],
  chup: [427, 'ChannelUp', 'ChannelUp'],
  chdown: [428, 'ChannelDown', 'ChannelDown'],
  info: [457, 'Info', 'Info']
};

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(JSON.stringify(m.error)));
        else p.resolve(m.result);
      } else if (m.method) {
        for (const h of this.handlers.slice()) h(m);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(fn) { this.handlers.push(fn); }
  waitEvent(method, timeout = 20000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout esperando evento ' + method)), timeout);
      const h = (m) => {
        if (m.method === method) {
          clearTimeout(t);
          const i = this.handlers.indexOf(h);
          if (i >= 0) this.handlers.splice(i, 1);
          resolve(m.params);
        }
      };
      this.handlers.push(h);
    });
  }
}

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  -> ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
}

const profile = join(tmpdir(), 'fl-chrome-' + Date.now());
mkdirSync(profile, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

// Servidor local que publica o helper/index.html (simula o GitHub Pages no teste).
// O helper precisa de uma origem http(s) real para o YouTube aceitar o embed (sem erro 153).
const HELPER_PORT = 8791;
const helperHtml = readFileSync(join(HERE, '..', 'helper', 'index.html'));
const helperHits = [];
const helperServer = createServer((req, res) => {
  if (req.url && req.url.indexOf('/yt-embed.html') === 0) {
    helperHits.push(req.url);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(helperHtml);
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
});
await new Promise((resolve) => helperServer.listen(HELPER_PORT, '127.0.0.1', resolve));

const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile,
  '--window-size=1920,1080', '--force-device-scale-factor=1', '--hide-scrollbars',
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--autoplay-policy=no-user-gesture-required', '--mute-audio',
  '--allow-file-access-from-files', 'about:blank'
], { stdio: 'ignore' });

async function cleanup() {
  try { chrome.kill(); } catch (e) {}
  await sleep(400);
  try { helperServer.close(); } catch (e) {}
  try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
}

try {
  // espera o endpoint de debug
  let target = null;
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch (e) {}
    await sleep(150);
  }
  if (!target) throw new Error('Chrome headless nao subiu');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const cdp = new CDP(ws);

  const exceptions = [];
  const consoleErrors = [];
  cdp.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      exceptions.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
    }
  });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  let mockScript = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  const loaded = cdp.waitEvent('Page.loadEventFired', 30000);
  await cdp.send('Page.navigate', { url: APP_URL });
  await loaded;
  await sleep(1000);

  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error('eval falhou: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text) + ' :: ' + expr);
    }
    return r.result.value;
  }
  async function waitFor(expr, timeout = 15000, label = expr) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await ev('!!(' + expr + ')')) return true;
      await sleep(120);
    }
    throw new Error('waitFor timeout: ' + label);
  }
  async function shot(name) {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('  [shot] ' + name);
  }
  async function press(name) {
    const [vk, key, code] = KEYMAP[name];
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, key, code });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, key, code });
    await sleep(170);
  }
  // Fecha o player como no controle real: Voltar com o overlay visivel oculta o overlay;
  // o Voltar seguinte sai do player. Em erro/radio o primeiro Voltar ja sai.
  async function exitPlayer() {
    for (let i = 0; i < 4; i++) {
      if (!(await ev('FL.player.isActive()'))) return;
      await press('back');
      await sleep(200);
    }
  }
  async function focusSel(sel) {
    const ok = await ev("(function(){ var el=document.querySelector(" + JSON.stringify(sel) + "); if(!el) return false; FL.nav.focus(el,{scroll:false}); return FL.nav.currentFid(); })()");
    await sleep(80);
    return ok;
  }
  async function typeChar(ch) {
    const upper = ch.toUpperCase();
    const vk = upper.charCodeAt(0);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, key: ch, code: 'Key' + upper, text: ch });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, key: ch, code: 'Key' + upper });
    await sleep(140);
  }
  async function reloadWith(scriptSource, label) {
    // isolamento: preferencias salvas em testes anteriores nao devem vazar para o reload
    try { await ev("try{localStorage.removeItem('fl:v1:settings')}catch(e){}; true"); } catch (e) {}
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: mockScript.identifier });
    mockScript = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: scriptSource });
    const loaded2 = cdp.waitEvent('Page.loadEventFired', 30000);
    await cdp.send('Page.navigate', { url: APP_URL });
    await loaded2;
    await sleep(900);
    await waitFor("window.__famelack && __famelack.state.booted && document.querySelector('#content').children.length > 0", 20000, label);
  }
  const fid = () => ev('FL.nav.currentFid()');
  const st = () => ev('({mode: __famelack.state.mode, view: __famelack.state.view, listTitle: __famelack.state.list && __famelack.state.list.title, n: __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length, dialog: __famelack.state.dialog})');

  /* ---------------------------------------------------- 1. home / TV */
  await waitFor("document.querySelector('#content .hero')", 15000, 'home hero');
  check('home renderiza hero', true);
  check('foco inicial na sidebar (nav-home)', (await fid()) === 'nav-home', await fid());
  const ukQuick = await ev("({uk: !!document.querySelector('[data-fid=\"home-country-uk\"]'), gb: !!document.querySelector('[data-fid=\"home-country-gb\"]'), flag: document.querySelector('[data-fid=\"home-country-uk\"] img.flag') ? document.querySelector('[data-fid=\"home-country-uk\"] img.flag').getAttribute('src') : ''})");
  check('atalho Reino Unido usa codigo uk e bandeira gb.png', ukQuick.uk && !ukQuick.gb && ukQuick.flag.indexOf('/gb.png') >= 0, ukQuick);
  const ukCount = await ev("FL.api.getChannelsByCountry('tv','uk').then(function(l){ return l.length; })");
  check('Reino Unido (uk) carrega canais (codigo gb dava 404)', ukCount > 100, ukCount);
  await shot('01-home');

  await press('right');
  check('direita vai para o conteudo (cta categorias)', (await fid()) === 'home-cta-categories', await fid());
  await sleep(220);
  const ctaShadow = await ev("getComputedStyle(document.querySelector('[data-fid=\"home-cta-categories\"]')).boxShadow");
  check('cta primario mostra anel de foco branco', ctaShadow.indexOf('rgb(255, 255, 255)') >= 0, ctaShadow.slice(0, 90));
  await shot('02-home-focus');

  await press('enter');
  await waitFor("document.querySelector('#content .cat-grid')", 8000, 'categorias');
  check('abre categorias focando o primeiro item', (await fid()) === 'cat-all', await fid());
  await shot('03-categories');

  await press('right');
  check('direita em categorias -> cat-news', (await fid()) === 'cat-news', await fid());
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 0 && document.querySelector('#ch-grid .ch-card')", 20000, 'lista noticias');
  await sleep(500);
  let s = await st();
  check('lista de noticias carregada', s.view === 'list' && s.listTitle === 'News' && s.n > 100, s);
  check('foco no primeiro canal (ch-0)', (await fid()) === 'ch-0', await fid());
  await waitFor("document.querySelectorAll('#content .tile.logo-ok').length >= 1", 8000).catch(() => {});
  const tvLogos = await ev("({mapTv: Object.keys(FL_LOGOS.tv).length, mapQ: Object.keys(FL_QUALITY.tv).length, qBadges: document.querySelectorAll('#content .card-meta .q').length, radioLazy: typeof FL_LOGOS_RADIO === 'undefined', okTiles: document.querySelectorAll('#content .tile.logo-ok').length, withLogo: document.querySelectorAll('#content .tile-has-logo').length})");
  check('logos e qualidade dos canais nos cards (TV; radio lazy ainda nao carregado)', tvLogos.mapTv > 5500 && tvLogos.mapQ > 5500 && tvLogos.qBadges >= 1 && tvLogos.radioLazy && tvLogos.withLogo >= 1 && tvLogos.okTiles >= 1, tvLogos);
  const code3 = await ev("({br: FL.api.countryCode3('br'), uk: FL.api.countryCode3('uk'), gb: FL.api.countryCode3('gb'), empty: FL.api.countryCode3(''), unknown: FL.api.countryCode3('zz'), badges: Array.from(document.querySelectorAll('#ch-grid .card-meta .code')).slice(0,30).map(function(e){return e.textContent;})})");
  check('codigo do pais aparece com 3 letras (ISO alpha-3) nos cards, sem confundir com idioma', code3.br === 'BRA' && code3.uk === 'GBR' && code3.gb === 'GBR' && code3.empty === '' && code3.unknown === 'ZZ' && code3.badges.length >= 1 && code3.badges.every(function(c){ return /^[A-Z]{3}$/.test(c); }), code3);
  await shot('04-list-news');

  // renderizacao em blocos: 30 cards iniciais; rolar perto do fim anexa mais 30
  const listChunk1 = await ev("({cards: document.querySelectorAll('#ch-grid .ch-card').length, rendered: __famelack.state.list.rendered})");
  check('lista renderiza em blocos (30 cards iniciais)', listChunk1.cards === 30 && listChunk1.rendered === 30, listChunk1);
  await ev("document.getElementById('content').scrollTop = 1e6; true");
  await waitFor("__famelack.state.list.rendered >= 60 && document.querySelectorAll('#ch-grid .ch-card').length >= 60", 4000, 'anexar bloco na lista').catch(() => {});
  const listChunk2 = await ev("({cards: document.querySelectorAll('#ch-grid .ch-card').length, rendered: __famelack.state.list.rendered})");
  check('rolar a lista anexa mais um bloco', listChunk2.cards >= 60 && listChunk2.rendered >= 60, listChunk2);

  // grade: desce uma linha e volta
  const before = await fid();
  await press('down');
  const afterDown = await fid();
  check('seta para baixo muda de linha na grade', afterDown !== before && /^ch-\d+$/.test(afterDown), afterDown);
  await press('up');
  check('seta para cima volta para ch-0', (await fid()) === 'ch-0', await fid());

  // Na ultima coluna da grade (canal/radio), ▶ avanca para o primeiro card da linha de baixo
  const rowEnd = await ev("(function(){ var cards=Array.from(document.querySelectorAll('#ch-grid .ch-card')); var r0=cards[0].getBoundingClientRect(); var cols=cards.filter(function(c){ return Math.abs(c.getBoundingClientRect().top - r0.top) < 4; }); var last=cols[cols.length-1]; var next=cards[cols.length]; return { cols: cols.length, lastFid: last.getAttribute('data-fid'), nextFid: next ? next.getAttribute('data-fid') : '', below: !!(next && next.getBoundingClientRect().top > r0.top + 4) }; })()");
  await focusSel('[data-fid="' + rowEnd.lastFid + '"]');
  await press('right');
  const afterRowEnd = await fid();
  check('direita no ultimo card da linha da grade avanca para o primeiro card de baixo', rowEnd.cols >= 2 && rowEnd.below && afterRowEnd === rowEnd.nextFid, { rowEnd, afterRowEnd });
  await focusSel('[data-fid="ch-0"]');

  /* ---------------------------------------------------- 2. player TV */
  await press('enter');
  await waitFor("FL.player.isActive() && window.__mockLog.some(l => l === 'avplay.play')", 10000, 'avplay.play');
  await sleep(700);
  let pl = await ev("({cls: document.getElementById('player-root').className, title: document.getElementById('pl-title').textContent, htmlCls: document.documentElement.className, bodyCls: document.body.className, ui: document.getElementById('player-root').classList.contains('ui-visible'), log: window.__mockLog.filter(l=>l.startsWith('avplay.open'))})");
  check('player AVPlay abre com overlay visivel', pl.cls.indexOf('backend-avplay') >= 0 && pl.ui && pl.htmlCls.indexOf('avplay-mode') >= 0, pl.cls);
  check('titulo do canal no overlay', pl.title && pl.title.length > 1, pl.title);
  check('body com player-open', pl.bodyCls.indexOf('player-open') >= 0, pl.bodyCls);
  const bufLog = await ev("window.__mockLog.filter(l => l.indexOf('avplay.buffer') === 0)");
  check('AVPlay recebe buffer ajustado (play 4s / resume 10s)', bufLog.indexOf('avplay.buffer PLAYER_BUFFER_FOR_PLAY=4') >= 0 && bufLog.indexOf('avplay.buffer PLAYER_BUFFER_FOR_RESUME=10') >= 0, bufLog);
  await shot('05-player-tv');

  await sleep(5600);
  const hidden = await ev("!document.getElementById('player-root').classList.contains('ui-visible')");
  check('overlay some sozinho apos ~5s', hidden);

  // Regressao: o timeout de sintonia (15 s) precisa ser cancelado quando o canal comeca a tocar.
  await sleep(10500); // total > 15 s desde o inicio da sintonia
  const still = await ev("({active: FL.player.isActive(), title: document.getElementById('pl-title').textContent, opens: window.__mockLog.filter(l=>l.startsWith('avplay.open')).length, ui: document.getElementById('player-root').classList.contains('ui-visible'), cls: document.getElementById('player-root').className})");
  check('TV segue tocando depois de 15s (timeout de sintonia nao derruba o canal)', still.active && still.opens === 1 && still.cls.indexOf('backend-avplay') >= 0 && still.ui === false, still);

  // Acoes no overlay (controle sem botoes coloridos): OK acorda o overlay com "Fontes" em foco;
  // OK de novo abre o painel de fontes; ◀ ▶ alterna Fontes/Favoritar.
  const opensBeforeSrc = await ev("window.__mockLog.filter(function(l){return l.indexOf('avplay.open ') === 0;}).length");
  await press('enter');
  await sleep(250);
  const act1 = await ev("({ui: document.getElementById('player-root').classList.contains('ui-visible'), panelOpen: !document.getElementById('pl-sources').classList.contains('hidden'), srcFocused: document.getElementById('pl-act-src').classList.contains('focused'), favFocused: document.getElementById('pl-act-fav').classList.contains('focused'), hints: document.getElementById('pl-hints').textContent})");
  check('OK com overlay oculto acorda o overlay com a acao Fontes em foco', act1.ui && !act1.panelOpen && act1.srcFocused && !act1.favFocused && act1.hints.indexOf('Actions') >= 0, act1);
  await press('enter');
  await sleep(300);
  const sp1 = await ev("({open: !document.getElementById('pl-sources').classList.contains('hidden'), items: document.querySelectorAll('#pl-src-list .pl-src-item').length, focused: document.querySelector('#pl-src-list .pl-src-item.focused') ? document.querySelector('#pl-src-list .pl-src-item.focused').getAttribute('data-si') : '', now: document.querySelectorAll('#pl-src-list .now').length})");
  check('OK em Fontes abre o painel com as opcoes do canal', sp1.open && sp1.items === 2 && sp1.focused === '0' && sp1.now === 1, sp1);
  await shot('22-player-fontes');
  await press('down');
  await sleep(200);
  const focSrc = await ev("document.querySelector('#pl-src-list .pl-src-item.focused').getAttribute('data-si')");
  check('seta para baixo navega no painel de fontes', focSrc === '1', focSrc);
  await press('enter');
  await waitFor("document.getElementById('pl-sources').classList.contains('hidden') && window.__mockLog.filter(function(l){return l.indexOf('avplay.open ') === 0;}).length > " + opensBeforeSrc + " && document.getElementById('pl-spinner').classList.contains('hidden')", 6000, 'trocar de fonte');
  await sleep(200);
  const sp2 = await ev("({active: FL.player.isActive(), title: document.getElementById('pl-title').textContent, src: document.getElementById('pl-src').textContent, opens: window.__mockLog.filter(function(l){return l.indexOf('avplay.open ') === 0;}).length})");
  check('OK no painel troca para a fonte escolhida sem sair do canal', sp2.active && sp2.title === '3Cat Exclusiu 1' && sp2.src.indexOf('Source 2 of 2') === 0 && sp2.opens === opensBeforeSrc + 1, sp2);

  // ◀ ▶ alterna para a acao Favoritar; OK confirma
  await press('right');
  await sleep(200);
  const favFocus = await ev("({fav: document.getElementById('pl-act-fav').classList.contains('focused'), src: document.getElementById('pl-act-src').classList.contains('focused')})");
  check('◀ ▶ no overlay move o foco para a acao Favoritar', favFocus.fav && !favFocus.src, favFocus);
  await press('enter');
  await sleep(300);
  const favInfo = await ev("({favs: FL.store.favorites('tv').map(c=>c.name), toast: document.getElementById('pl-toast').textContent, toastVisible: !document.getElementById('pl-toast').classList.contains('hidden'), favBadge: !document.getElementById('pl-fav').classList.contains('hidden'), ui: document.getElementById('player-root').classList.contains('ui-visible'), label: document.getElementById('pl-act-fav-label').textContent})");
  check('OK em Favoritar favorita o canal (e o rotulo vira Favoritado)', favInfo.favs.length === 1 && favInfo.favBadge && favInfo.toastVisible && favInfo.label === 'Favorited', favInfo);
  await shot('06-player-fav');

  const titleBefore = await ev("document.getElementById('pl-title').textContent");
  await press('chup');
  await sleep(700);
  const zap = await ev("({title: document.getElementById('pl-title').textContent, opens: window.__mockLog.filter(l=>l.startsWith('avplay.open')).length, ui: document.getElementById('player-root').classList.contains('ui-visible'), srcFocused: document.getElementById('pl-act-src').classList.contains('focused')})");
  check('Canal + troca de canal (zapping) e reabre overlay com Fontes em foco', zap.opens >= 2 && zap.title !== titleBefore && zap.ui && zap.srcFocused, zap);
  await shot('07-player-zap');

  // Voltar com o overlay visivel fecha o overlay primeiro; o Voltar seguinte sai do player
  await press('back');
  await sleep(300);
  const backHide = await ev("({active: FL.player.isActive(), ui: document.getElementById('player-root').classList.contains('ui-visible')})");
  check('Voltar com overlay visivel oculta o overlay sem sair do player', backHide.active && !backHide.ui, backHide);
  await press('back');
  await sleep(600);
  const afterExit = await ev("({active: FL.player.isActive(), htmlCls: document.documentElement.className, bodyCls: document.body.className, rootCls: document.getElementById('player-root').className, view: __famelack.state.view})");
  check('voltar (overlay oculto) fecha o player e limpa classes', !afterExit.active && afterExit.htmlCls.indexOf('avplay-mode') < 0 && afterExit.bodyCls.indexOf('player-open') < 0, afterExit);
  check('volta para a lista mantendo o foco', afterExit.view === 'list' && (await fid()) === 'ch-0', await fid());
  await shot('08-list-back');

  await press('back');
  await sleep(450);
  s = await st();
  check('voltar da lista -> categorias (foco restaurado)', s.view === 'categories' && (await fid()) === 'cat-news', { s, f: await fid() });

  await press('back');
  await sleep(500);
  s = await st();
  const homeHtml = await ev("document.getElementById('content').innerHTML");
  check('voltar -> home', s.view === 'home' && s.listTitle === null, s);
  check('home agora mostra prateleiras de recentes/favoritos', homeHtml.indexOf('Continue watching') >= 0 && homeHtml.indexOf('Favorites') >= 0);
  await shot('09-home-recent');

  /* ---------------------------------------------------- 2b. paises em blocos */
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"nav-countries\"]'), {scroll:false}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'countries' && document.querySelector('#country-grid .country-card')", 12000, 'view paises');
  await sleep(250);
  const ctry1 = await ev("({cards: document.querySelectorAll('#country-grid .country-card').length, rendered: __famelack.state.countries && __famelack.state.countries.rendered, total: __famelack.state.countries && __famelack.state.countries.list.length, flagLazy: document.querySelector('#country-grid img.flag').getAttribute('loading') === 'lazy', flagAsync: document.querySelector('#country-grid img.flag').getAttribute('decoding') === 'async', fallbacks: Array.from(document.querySelectorAll('#country-grid .flag-fallback')).slice(0,10).map(function(e){return e.textContent;})})");
  check('paises preenchem a tela (80+ cards no 1080p) com bandeiras lazy e fallback de 3 letras', ctry1.cards === ctry1.rendered && ctry1.rendered >= 80 && ctry1.rendered < ctry1.total && ctry1.total > 150 && ctry1.flagLazy && ctry1.flagAsync && ctry1.fallbacks.length >= 1 && ctry1.fallbacks.every(function(c){ return /^[A-Z]{3}$/.test(c); }), ctry1);
  await ev("document.getElementById('content').scrollTop = 1e6; true");
  const ctryNext = ctry1.rendered + 40;
  await waitFor("__famelack.state.countries.rendered >= " + ctryNext + " && document.querySelectorAll('#country-grid .country-card').length >= " + ctryNext, 4000, 'anexar bloco paises').catch(() => {});
  const ctry2 = await ev("({cards: document.querySelectorAll('#country-grid .country-card').length, rendered: __famelack.state.countries.rendered})");
  check('rolar paises anexa mais um bloco', ctry2.cards === ctry2.rendered && ctry2.rendered >= ctryNext, ctry2);

  // Em tela cheia alta (TV 1080p real), 40 cards cabem sem rolagem: a tela deve completar
  // sozinha o primeiro bloco para o D-pad alcancar os proximos lotes.
  await press('back');
  await waitFor("__famelack.state.view === 'home'", 5000, 'home antes do teste de tela alta');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1300, deviceScaleFactor: 1, mobile: false });
  await sleep(250);
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"nav-countries\"]'), {scroll:false}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'countries' && document.querySelector('#country-grid .country-card')", 8000, 'view paises tela alta');
  await sleep(300);
  const ctryTall = await ev("({cards: document.querySelectorAll('#country-grid .country-card').length, rendered: __famelack.state.countries.rendered, total: __famelack.state.countries.list.length, clientHeight: document.getElementById('content').clientHeight, scrollHeight: document.getElementById('content').scrollHeight})");
  check('tela alta: paises completam o primeiro bloco sozinhos para nao ficar sem rolagem', ctryTall.rendered > 40 && ctryTall.cards === ctryTall.rendered && ctryTall.rendered <= ctryTall.total && ctryTall.scrollHeight > ctryTall.clientHeight, ctryTall);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await sleep(250);
  await press('back');
  await waitFor("__famelack.state.view === 'home'", 5000, 'voltar de paises para home');
  await sleep(300);

  /* ---------------------------------------------------- 3. radio */
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"nav-home\"]'), {scroll:false}); true");
  await press('up');
  check('cima a partir de Início -> botao Radio', (await fid()) === 'mode-radio', await fid());
  await press('enter');
  await sleep(600);
  s = await st();
  check('troca para modo radio na home', s.mode === 'radio' && s.view === 'home' && (await fid()) === 'mode-radio', { s, f: await fid() });
  await shot('10-home-radio');

  await press('down'); // nav-home
  await press('down'); // nav-categories
  check('desce na sidebar ate Categorias', (await fid()) === 'nav-categories', await fid());
  await press('enter');
  await waitFor("document.querySelector('#content .cat-grid')", 8000, 'categorias radio');
  await sleep(250);
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-rock\"]'), {scroll:true}); true");
  await sleep(250);
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 0 && document.querySelector('#ch-grid .ch-card')", 25000, 'lista rock');
  await sleep(500);
  s = await st();
  check('lista de radios Rock carregada', s.view === 'list' && s.listTitle === 'Rock' && s.n > 500, s);
  await waitFor("document.querySelectorAll('#content .tile.logo-ok').length >= 3", 10000).catch(() => {});
  const rdLogos = await ev("({radioMap: window.FL_LOGOS_RADIO ? Object.keys(FL_LOGOS_RADIO).length : 0, okTiles: document.querySelectorAll('#content .tile.logo-ok').length, withLogo: document.querySelectorAll('#content .tile-has-logo').length})");
  check('logos/favicons das radios carregando nos cards (mapa lazy carregado)', rdLogos.radioMap > 8000 && rdLogos.withLogo >= 3 && rdLogos.okTiles >= 3, rdLogos);
  await shot('11-radio-rock-list');

  await press('enter');
  await waitFor("FL.player.isActive() && window.__mockLog.some(l => l.startsWith('audio.play'))", 10000, 'audio.play');
  await sleep(700);
  pl = await ev("({cls: document.getElementById('player-root').className, title: document.getElementById('pl-title').textContent, ui: document.getElementById('player-root').classList.contains('ui-visible'), bg: document.getElementById('pl-bg').innerHTML.length, audioPaused: null})");
  check('player de radio abre com fundo animado e overlay', pl.cls.indexOf('mode-radio') >= 0 && pl.cls.indexOf('backend-audio') >= 0 && pl.ui && pl.bg > 50, pl.cls);
  await shot('12-radio-player');

  const rTitle = pl.title;
  await press('chup');
  await sleep(650);
  const r2 = await ev("({title: document.getElementById('pl-title').textContent, plays: window.__mockLog.filter(l=>l.startsWith('audio.play')).length})");
  check('Canal + troca de radio', r2.plays >= 2 && r2.title !== rTitle, r2);
  await press('right'); // acao Favoritar
  await sleep(200);
  const rFocus = await ev("document.getElementById('pl-act-fav').classList.contains('focused') && !document.getElementById('pl-act-src').classList.contains('focused')");
  check('◀ ▶ no player de radio alterna para a acao Favoritar', rFocus);
  await press('enter');
  await sleep(250);
  await shot('13-radio-next');

  await press('back');
  await sleep(500);
  s = await st();
  check('voltar do player de radio -> lista', !(await ev('FL.player.isActive()')) && s.view === 'list', s);

  /* ---------------------------------------------------- 4. busca */
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"nav-search\"]'), {scroll:false}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'search' && document.querySelector('#content .search-bar')", 8000, 'view busca');
  await sleep(300);
  check('view busca com foco na barra', (await fid()) === 'search-bar', await fid());
  await shot('14-search-empty');

  await press('enter');
  await waitFor("document.querySelector('#kb-layer') !== null", 5000, 'teclado virtual');
  await sleep(250);
  check('teclado virtual abre com foco em kb-A', (await fid()) === 'kb-A', await fid());

  for (const ch of 'rock') await typeChar(ch);
  await waitFor("__famelack.state.search.loading === false && __famelack.state.search.results.length > 0", 30000, 'resultados busca');
  const q = await ev("({q: __famelack.state.search.query, n: __famelack.state.search.results.length, kbOpen: __famelack.state.search.keyboardOpen, f: FL.nav.currentFid()})");
  check('digitar no teclado fisico atualiza a busca', q.q === 'ROCK' && q.n > 0 && q.kbOpen && q.f === 'kb-A', q);
  await shot('15-search-keyboard');

  // navega no teclado virtual ate "Concluir": 4 baixos + 5 direitas
  for (let i = 0; i < 4; i++) await press('down');
  for (let i = 0; i < 5; i++) await press('right');
  check('navegacao no teclado virtual chega em Concluir', (await fid()) === 'kb-done', await fid());
  await press('enter');
  await sleep(450);
  const afterKb = await ev("({kbOpen: __famelack.state.search.keyboardOpen, layer: !!document.querySelector('#kb-layer'), f: FL.nav.currentFid(), results: document.querySelectorAll('#search-results .ch-card').length})");
  check('Concluir fecha o teclado e foca o primeiro resultado', !afterKb.kbOpen && !afterKb.layer && /^res-/.test(afterKb.f || '') && afterKb.results > 0, afterKb);
  await shot('16-search-results');

  // busca tambem renderiza em blocos (30 de 200); rolar anexa mais 30
  const srchChunk = await ev("({cards: document.querySelectorAll('#search-results .ch-card').length, rendered: __famelack.state.search.rendered, results: __famelack.state.search.results.length})");
  check('busca renderiza em blocos (30 cards iniciais de 200)', srchChunk.results === 200 && srchChunk.cards === 30 && srchChunk.rendered === 30, srchChunk);
  await ev("document.getElementById('content').scrollTop = 1e6; true");
  await waitFor("__famelack.state.search.rendered >= 60 && document.querySelectorAll('#search-results .ch-card').length >= 60", 4000, 'anexar bloco na busca').catch(() => {});
  const srchChunk2 = await ev("({cards: document.querySelectorAll('#search-results .ch-card').length, rendered: __famelack.state.search.rendered})");
  check('rolar a busca anexa mais um bloco', srchChunk2.cards >= 60 && srchChunk2.rendered >= 60, srchChunk2);

  await press('enter');
  await waitFor("FL.player.isActive() && window.__mockLog.some(l => l.startsWith('audio.play'))", 10000, 'audio busca');
  await sleep(500);
  await press('back');
  await sleep(450);
  const backSearch = await ev("({view: __famelack.state.view, f: FL.nav.currentFid(), active: FL.player.isActive()})");
  check('voltar do player mantem a busca e o foco', backSearch.view === 'search' && /^res-/.test(backSearch.f || '') && !backSearch.active, backSearch);

  /* ---------------------------------------------------- 5. erro / retry */
  await ev("FL.player.play({playlist:[{id:'errtest', name:'Canal de Teste (offline)', country:'br', languages:[], streams:['https://example.invalid/fail1.m3u8','https://example.invalid/fail2.m3u8'], youtube:[], geo:true}], index:0, mode:'tv', context:'Teste de erro'}); true");
  await waitFor("!document.getElementById('pl-error').classList.contains('hidden')", 10000, 'overlay de erro');
  await sleep(300);
  const errInfo = await ev("({title: document.getElementById('pl-err-title').textContent, text: document.getElementById('pl-err-text').textContent, retryFocused: document.getElementById('pl-btn-retry').classList.contains('focused'), closes: window.__mockLog.filter(l=>l==='avplay.close').length, src: document.getElementById('pl-src').textContent, hints: document.getElementById('pl-hints').textContent})");
  check('erro nas duas fontes mostra overlay amigavel', errInfo.title.length > 3 && errInfo.text.indexOf('region') >= 0 && errInfo.retryFocused && errInfo.closes >= 2, errInfo);
  check('rodape do erro mostra fonte valida e dicas de erro', errInfo.src === 'Source 2 of 2' && errInfo.hints.indexOf('Choose') >= 0, { src: errInfo.src, hints: errInfo.hints });
  await shot('17-player-error');
  // ao voltar a conexao com o player em erro, tenta de novo sozinho
  const opensBeforeNet = await ev("window.__mockLog.filter(function(l){return l.indexOf('avplay.open ') === 0;}).length");
  await ev("window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')); true");
  await waitFor("window.__mockLog.filter(function(l){return l.indexOf('avplay.open ') === 0;}).length > " + opensBeforeNet, 5000, 'auto retry ao voltar online');
  await sleep(700);
  const netRetry = await ev("({opens: window.__mockLog.filter(function(l){return l.indexOf('avplay.open ') === 0;}).length, errVisible: !document.getElementById('pl-error').classList.contains('hidden'), retryFocused: document.getElementById('pl-btn-retry').classList.contains('focused'), failed: Object.keys(FL.store.failedSources('tv', 'errtest')).length})");
  check('ao voltar a conexao com o player em erro, o app tenta de novo sozinho', netRetry.opens > opensBeforeNet && netRetry.errVisible && netRetry.retryFocused && netRetry.failed === 0, netRetry);
  await press('right');
  const sourcesFocused = await ev("document.getElementById('pl-btn-sources').classList.contains('focused')");
  check('direita no erro foca "Fontes"', sourcesFocused);
  await press('enter');
  await sleep(250);
  const errSrcPanel = await ev("({open: !document.getElementById('pl-sources').classList.contains('hidden'), items: document.querySelectorAll('#pl-src-list .pl-src-item').length, errVisible: !document.getElementById('pl-error').classList.contains('hidden')})");
  check('OK em Fontes no erro abre o painel de fontes (para trocar mesmo em erro)', errSrcPanel.open && errSrcPanel.items === 2 && errSrcPanel.errVisible, errSrcPanel);
  await press('back');
  await sleep(200);
  const errAfterClose = await ev("({panelHidden: document.getElementById('pl-sources').classList.contains('hidden'), errVisible: !document.getElementById('pl-error').classList.contains('hidden'), sourcesFocused: document.getElementById('pl-btn-sources').classList.contains('focused')})");
  check('Voltar fecha o painel e mantem a tela de erro com o foco em Fontes', errAfterClose.panelHidden && errAfterClose.errVisible && errAfterClose.sourcesFocused, errAfterClose);
  await press('right');
  const backFocused = await ev("document.getElementById('pl-btn-back').classList.contains('focused')");
  check('direita no erro foca "Voltar"', backFocused);
  await press('enter');
  await sleep(400);
  check('enter em Voltar fecha o player', !(await ev('FL.player.isActive()')) && await ev("__famelack.state.view === 'search'"));

  /* ---------- v1.12.0: saude das fontes + failover mais rapido ---------- */
  // Quando a 1a fonte direta falha antes de tocar e outra toca, a ruim fica marcada e vai para o fim.
  await ev("FL.player.play({playlist:[{id:'health-test', name:'Canal Saude', country:'br', languages:[], streams:['https://example.invalid/dead-health.m3u8','https://cdn.example/health-good.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden') && document.getElementById('pl-title').textContent === 'Canal Saude'", 8000, 'player saude das fontes');
  await sleep(250);
  const heal1 = await ev("({failed: FL.store.failedSources('tv', 'health-test'), last: FL.store.lastSource('tv', 'health-test'), src: document.getElementById('pl-src').textContent})");
  check('fonte direta que falhou antes de tocar fica marcada quando outra fonte funciona', heal1.failed['u:https://example.invalid/dead-health.m3u8'] > 0 && heal1.last === 'u:https://cdn.example/health-good.m3u8' && heal1.src.indexOf('Source 2 of 2') === 0, heal1);
  await exitPlayer();
  await sleep(200);
  await ev("localStorage.removeItem('fl:v1:lastsource'); window.__healthMark = window.__mockLog.length; FL.player.play({playlist:[{id:'health-test', name:'Canal Saude', country:'br', languages:[], streams:['https://example.invalid/dead-health.m3u8','https://cdn.example/health-good.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden') && window.__mockLog.slice(window.__healthMark).some(function(l){return l === 'avplay.open https://cdn.example/health-good.m3u8';})", 8000, 'fonte boa primeiro apos remover lastSource');
  await sleep(200);
  const heal2 = await ev("(function(){ var s = window.__mockLog.slice(window.__healthMark).filter(function(l){return l.indexOf('avplay.open ') === 0;}); return { opens: s }; })()");
  check('fonte marcada como ruim vai para o fim e a boa e tentada primeiro mesmo sem lastSource', heal2.opens.length >= 1 && heal2.opens[0] === 'avplay.open https://cdn.example/health-good.m3u8' && heal2.opens.indexOf('avplay.open https://example.invalid/dead-health.m3u8') < 0, heal2);
  await exitPlayer();
  await sleep(200);

  // Failover rapido: 1a fonte sem afinidade que "pendura" cai em ~8 s (nao nos 15 s do tuneSec)
  await ev("FL.settings.set('tuneSec', 15); window.__ffMark = window.__mockLog.length; window.__ffT0 = Date.now(); FL.player.play({playlist:[{id:'fastfail-test', name:'Canal Failover', country:'br', languages:[], streams:['https://cdn.example/hang/one.m3u8','https://cdn.example/recovery-good.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && FL.player.getDiagnostics().state === 'tocando' && document.getElementById('pl-spinner').classList.contains('hidden') && document.getElementById('pl-title').textContent === 'Canal Failover' && window.__mockLog.slice(window.__ffMark).some(function(l){return l === 'avplay.open https://cdn.example/recovery-good.m3u8';})", 12500, 'failover rapido em ~8s');
  const ff1 = await ev("({ms: Date.now() - window.__ffT0, src: document.getElementById('pl-src').textContent, state: FL.player.getDiagnostics().state, failed: FL.store.failedSources('tv', 'fastfail-test')})");
  check('primeira fonte sem afinidade que pendura cai para a proxima em ~8s (failover rapido) e toca', ff1.state === 'tocando' && ff1.src.indexOf('Source 2 of 2') === 0 && ff1.ms < 12000 && ff1.failed['u:https://cdn.example/hang/one.m3u8'] > 0, ff1);
  await exitPlayer();
  await sleep(200);
  await ev("localStorage.removeItem('fl:v1:srcfail'); localStorage.removeItem('fl:v1:lastsource'); delete window.__healthMark; delete window.__ffMark; delete window.__ffT0; true");

  /* ---------------------------------------------------- 5b. YouTube: resolvedor publico (sem hospedagem) */
  await ev("window.__ytOrigResolve = FL.yt.resolve; FL.yt.resolve = function(id){ window.__mockLog.push('yt.resolve ' + id); return Promise.resolve({ videoId: id, instance: 'mock', live: true, sources: [{ kind: 'hls', url: 'https://yt.mock/live/' + id + '/master.m3u8' }] }); }; true");
  await ev("FL.player.play({playlist:[{id:'yt-resolve-test', name:'Canal YouTube Resolvido', country:'br', languages:['por'], streams:[], youtube:['https://www.youtube-nocookie.com/embed/OBe-ehVPKKk'], geo:false}], index:0, mode:'tv', context:'Teste YouTube'}); true");
  await waitFor("window.__mockLog.indexOf('avplay.open https://yt.mock/live/OBe-ehVPKKk/master.m3u8') >= 0 && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'resolver YouTube -> AVPlay');
  const ytRes = await ev("({title: document.getElementById('pl-title').textContent, cls: document.getElementById('player-root').className, calls: window.__mockLog.filter(function(l){return l.indexOf('yt.resolve ') === 0;}), lastSrc: FL.store.lastSource('tv','yt-resolve-test'), iframes: document.querySelectorAll('#pl-stage iframe').length, src: document.getElementById('pl-src').textContent})");
  check('YouTube sem hospedagem: resolvedor publico vira HLS no AVPlay', ytRes.calls.indexOf('yt.resolve OBe-ehVPKKk') >= 0 && ytRes.cls.indexOf('backend-avplay') >= 0 && ytRes.title === 'Canal YouTube Resolvido' && ytRes.lastSrc === 'ytres:OBe-ehVPKKk' && ytRes.iframes === 0, ytRes);
  await press('back');
  await sleep(200);
  const ytBackHide = await ev("({active: FL.player.isActive(), ui: document.getElementById('player-root').classList.contains('ui-visible')})");
  check('YouTube resolvido: Voltar com overlay visivel so oculta o overlay', ytBackHide.active && !ytBackHide.ui, ytBackHide);
  await press('back');
  await sleep(400);
  check('voltar fecha o player do YouTube resolvido', !(await ev('FL.player.isActive()')) && await ev("__famelack.state.view === 'search'"));

  // resolvedor sem resposta -> erro amigavel (sem iframe / sem erro 153)
  await ev("FL.yt.resolve = function(id){ window.__mockLog.push('yt.resolve-fail ' + id); return Promise.resolve(null); }; true");
  await ev("FL.player.play({playlist:[{id:'yt-fail-test', name:'YouTube Indisponivel', country:'br', languages:[], streams:[], youtube:['https://www.youtube-nocookie.com/embed/AAAAAAAAAAA'], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("!document.getElementById('pl-error').classList.contains('hidden')", 8000, 'erro resolvedor YouTube');
  await sleep(250);
  const ytFail = await ev("({title: document.getElementById('pl-err-title').textContent, calls: window.__mockLog.filter(function(l){return l.indexOf('yt.resolve-fail ') === 0;}), iframe: !!document.querySelector('#pl-stage iframe')})");
  check('YouTube: resolvedor sem resposta cai no erro amigavel (sem iframe)', ytFail.title === 'Could not tune in' && ytFail.calls.indexOf('yt.resolve-fail AAAAAAAAAAA') >= 0 && !ytFail.iframe, ytFail);
  await press('back');
  await sleep(350);

  /* ---------------------------------------------------- 5c. resiliencia do streaming */
  // queda no meio da reproducao -> reconecta a mesma fonte (sem trocar de canal nem erro)
  const dropUrl = 'https://cdn.example/drop1/live.m3u8';
  await ev("FL.player.play({playlist:[{id:'drop1-test', name:'Canal com queda', country:'br', languages:[], streams:['" + dropUrl + "'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("window.__mockLog.filter(function(l){return l === 'avplay.open " + dropUrl + "';}).length >= 2 && document.getElementById('pl-spinner').classList.contains('hidden')", 9000, 'reconectar mesma fonte');
  await sleep(700);
  const rec = await ev("({active: FL.player.isActive(), errHidden: document.getElementById('pl-error').classList.contains('hidden'), opens: window.__mockLog.filter(function(l){return l === 'avplay.open " + dropUrl + "';}).length, drops: window.__mockLog.filter(function(l){return l === 'avplay.drop " + dropUrl + "';}).length, title: document.getElementById('pl-title').textContent})");
  check('queda no meio da reproducao: reconecta a mesma fonte sem erro', rec.active && rec.errHidden && rec.opens === 2 && rec.drops === 1, rec);
  await exitPlayer();
  await sleep(150);

  // watchdog: relogio de playback travado -> reconecta (limite de tempo reduzido no teste)
  const stallUrl = 'https://cdn.example/stall/live.m3u8';
  await ev("FL_CONFIG.stallMs = 1300; true");
  await ev("FL.player.play({playlist:[{id:'stall-test', name:'Canal travado', country:'br', languages:[], streams:['" + stallUrl + "'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("window.__mockLog.filter(function(l){return l === 'avplay.open " + stallUrl + "';}).length >= 2 && document.getElementById('pl-spinner').classList.contains('hidden')", 12000, 'watchdog reconecta');
  const stallInfo = await ev("({active: FL.player.isActive(), errHidden: document.getElementById('pl-error').classList.contains('hidden'), opens: window.__mockLog.filter(function(l){return l === 'avplay.open " + stallUrl + "';}).length})");
  check('watchdog: relogio de playback travado reconecta a fonte', stallInfo.active && stallInfo.errHidden && stallInfo.opens === 2, stallInfo);
  await exitPlayer();
  await sleep(150);
  await ev("FL_CONFIG.stallMs = 9000; true");

  // afinidade de fonte: ultima fonte boa e lembrada e reaberta direto (sem tentar a URL morta de novo)
  const badSrc = 'https://example.invalid/fail-a.m3u8';
  const goodSrc = 'https://cdn.example/good-b.m3u8';
  await ev("FL.player.play({playlist:[{id:'affinity-test', name:'Canal afinidade', country:'br', languages:[], streams:['" + badSrc + "','" + goodSrc + "'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("window.__mockLog.indexOf('avplay.open " + goodSrc + "') >= 0 && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'fonte boa toca');
  await sleep(300);
  const af1 = await ev("({last: FL.store.lastSource('tv','affinity-test'), opensBad: window.__mockLog.filter(function(l){return l === 'avplay.open " + badSrc + "';}).length, opensGood: window.__mockLog.filter(function(l){return l === 'avplay.open " + goodSrc + "';}).length})");
  await exitPlayer();
  await sleep(150);
  await ev("FL.player.play({playlist:[{id:'affinity-test', name:'Canal afinidade', country:'br', languages:[], streams:['" + badSrc + "','" + goodSrc + "'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("window.__mockLog.filter(function(l){return l === 'avplay.open " + goodSrc + "';}).length >= " + (af1.opensGood + 1) + " && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'reabre direto na fonte boa');
  await sleep(300);
  const af2 = await ev("({opensBad: window.__mockLog.filter(function(l){return l === 'avplay.open " + badSrc + "';}).length, opensGood: window.__mockLog.filter(function(l){return l === 'avplay.open " + goodSrc + "';}).length})");
  check('lembra a ultima fonte boa: reabre direto nela (sem tentar a URL morta)', af1.last === 'u:' + goodSrc && af1.opensBad === 1 && af2.opensBad === af1.opensBad && af2.opensGood === af1.opensGood + 1, { af1, af2 });
  await exitPlayer();
  await sleep(150);

  /* ---------------------------------------------------- 5d. historico leve (lista sem canais em RAM) */
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"nav-categories\"]'), {scroll:false}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'categories' && document.querySelector('#content .cat-card')", 6000, 'categorias para teste de historico');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-all\"]'), {scroll:false}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.id === 'all' && __famelack.state.list.channels && __famelack.state.list.channels.length > 7000 && document.querySelector('#ch-grid .ch-card')", 15000, 'lista Todos os canais');
  check('lista Todas as rádios (modo radio) carregada para o teste de historico', (await st()).listTitle === 'All stations');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"nav-home\"]'), {scroll:false}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'home'", 5000, 'home apos lista');
  const histSnap = await ev("(function(){ var h = __famelack.state.history; var s = h[h.length-1]; return { view: s.view, hasList: !!s.list, channelsInSnap: !!(s.list && s.list.channels) }; })()");
  check('snapshot do historico guarda a lista sem o array de canais (RAM)', histSnap.view === 'list' && histSnap.hasList && histSnap.channelsInSnap === false, histSnap);
  await press('back');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 7000 && document.querySelector('#ch-grid .ch-card')", 15000, 'voltar para lista recarregada');
  const backList = await ev("({title: __famelack.state.list.title, cards: document.querySelectorAll('#ch-grid .ch-card').length, fid: FL.nav.currentFid()})");
  check('voltar restaura a lista do historico (recarregada do cache) com foco', backList.title === 'All stations' && backList.cards === 30 && backList.fid === 'ch-0', backList);
  await press('back');
  await sleep(350);

  /* ---------------------------------------------------- 6. dialogo sair */
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"nav-home\"]'), {scroll:false}); true");
  await press('enter');
  await sleep(400);
  let tries = 0;
  while (!(await ev("__famelack.state.dialog === 'exit'")) && tries < 25) {
    await press('back');
    await sleep(260);
    tries++;
  }
  check('voltar ate a home abre dialogo de saida', (await ev("__famelack.state.dialog === 'exit'")) && tries < 25, 'tentativas=' + tries);
  await shot('18-exit-dialog');
  const dlgF = await fid();
  check('foco inicial do dialogo em Cancelar', dlgF === 'dlg-cancel', dlgF);
  await press('right');
  check('direita -> Sair', (await fid()) === 'dlg-exit', await fid());
  await press('enter');
  await sleep(350);
  check('Sair chama tizen exit', await ev("window.__mockLog.indexOf('exit') >= 0"));

  /* ---------------------------------------------------- 7. reload: helper (fallback por iframe) */
  await reloadWith(MOCK_HELPER, 'recarregar modo helper');
  check('modo helper: resolvedor desligado e helper configurado', await ev("FL.api.youtubeEnabled() === true && FL.yt.enabled() === false && FL_CONFIG.ytEmbedHelper.indexOf('http://localhost:8791/yt-embed.html') === 0"));
  await ev("FL.player.play({playlist:[{id:'yt-real', name:'Bluey Brasil', country:'br', languages:['por'], streams:[], youtube:['https://www.youtube-nocookie.com/embed/OBe-ehVPKKk'], geo:false}], index:0, mode:'tv', context:'Teste YouTube'}); true");
  await waitFor("FL.player.isActive() && document.querySelector('#pl-stage iframe.pl-iframe') && document.querySelector('#pl-stage iframe.pl-iframe').src.indexOf('http://localhost:8791/yt-embed.html') === 0", 8000, 'iframe do helper');
  await sleep(900);
  const ytSrc = await ev("document.querySelector('#pl-stage iframe.pl-iframe').src");
  check('helper: canal somente-YouTube carrega o helper publicado com o ID do video', ytSrc.indexOf('v=OBe-ehVPKKk') >= 0 && ytSrc.indexOf('autoplay=1') >= 0, ytSrc);
  await shot('19-player-youtube-overlay');
  for (let i = 0; i < 20 && !helperHits.some((u) => u.indexOf('/yt-embed.html?v=OBe-ehVPKKk') === 0); i++) await sleep(150);
  check('helper: app busca o helper publicado (nao o embed direto)', helperHits.some((u) => u.indexOf('/yt-embed.html?v=OBe-ehVPKKk') === 0), helperHits.slice());
  await sleep(6000);
  const ytState = await ev("({ui: document.getElementById('player-root').classList.contains('ui-visible'), cls: document.getElementById('player-root').className, title: document.getElementById('pl-title').textContent})");
  check('helper: overlay some apos 5s e player segue ativo', ytState.ui === false && ytState.cls.indexOf('backend-youtube') >= 0 && await ev('FL.player.isActive()'), ytState);
  await shot('20-player-youtube-playing');
  await press('enter');
  await sleep(300);
  check('helper: OK reabre o overlay', await ev("document.getElementById('player-root').classList.contains('ui-visible')"));
  await press('play');
  await sleep(250);
  await press('back');
  await sleep(250);
  const ytHelpHide = await ev("({active: FL.player.isActive(), ui: document.getElementById('player-root').classList.contains('ui-visible')})");
  check('helper: Voltar com overlay visivel oculta o overlay', ytHelpHide.active && !ytHelpHide.ui, ytHelpHide);
  await press('back');
  await sleep(450);
  check('helper: voltar (overlay oculto) fecha o player do YouTube', !(await ev('FL.player.isActive()')));

  /* ---------------------------------------------------- 8. reload: YouTube desativado (ytResolver false, sem helper) */
  await reloadWith(MOCK_NO_YT, 'recarregar YouTube desativado');
  check('YouTube desativado: ytResolver false e sem helper', await ev('FL.api.youtubeEnabled() === false && FL_CONFIG.ytResolver === false && FL_CONFIG.ytEmbedHelper === ""'));
  const brList = await ev("FL.api.getChannelsByCountry('tv','br').then(function(l){ return { n: l.length, ytOnly: l.filter(function(c){return !c.streams.length && c.youtube.length;}).length, allHaveStreams: l.every(function(c){return c.streams.length > 0;}) }; })");
  check('YouTube desativado: lista do Brasil exclui canais somente-YouTube (137)', brList.allHaveStreams && brList.ytOnly === 0 && brList.n > 100 && brList.n < 156, brList);
  const srch = await ev("FL.api.search('tv','bluey').then(function(l){ return { n: l.length, anyYtOnly: l.some(function(c){return !c.streams.length;}) }; })");
  check('YouTube desativado: busca nao retorna canais somente-YouTube', srch.anyYtOnly === false && srch.n === 0, srch);
  const recs = await ev("({ names: FL.store.recent('tv').map(function(c){return c.name;}), homeHasBluey: document.getElementById('content').innerHTML.indexOf('Bluey Brasil') >= 0 })");
  check('YouTube desativado: recentes/favoritos filtram canais somente-YouTube', recs.names.indexOf('Bluey Brasil') < 0 && recs.names.length > 0 && !recs.homeHasBluey, recs);

  await ev("FL.player.play({playlist:[{id:'yt-only-test', name:'Canal so YouTube', country:'br', languages:[], streams:[], youtube:['https://www.youtube-nocookie.com/embed/OBe-ehVPKKk'], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("!document.getElementById('pl-error').classList.contains('hidden')", 8000, 'erro canal so-YouTube desativado');
  await sleep(250);
  const ytOff = await ev("({title: document.getElementById('pl-err-title').textContent, iframe: !!document.querySelector('#pl-stage iframe')})");
  check('YouTube desativado: canal so-YouTube nao tenta embed (mostra erro amigavel)', ytOff.title === 'No source available' && !ytOff.iframe, ytOff);
  await shot('21-youtube-desativado');
  await press('back');
  await sleep(400);

  await ev("FL.player.play({playlist:[{id:'mixed-test', name:'Canal misto', country:'br', languages:[], streams:['https://example.invalid/fail1.m3u8'], youtube:['https://www.youtube-nocookie.com/embed/OBe-ehVPKKk'], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("!document.getElementById('pl-error').classList.contains('hidden')", 8000, 'erro canal misto desativado');
  await sleep(250);
  const mixed = await ev("({title: document.getElementById('pl-err-title').textContent, iframe: !!document.querySelector('#pl-stage iframe')})");
  check('YouTube desativado: canal misto nao cai para o YouTube quando o HLS falha', mixed.title === 'Could not tune in' && !mixed.iframe, mixed);
  await press('back');
  await sleep(350);

  /* ==================================================== 9. v1.7/v1.8: ajustes, player, qualidade TV */
  const lazy0 = await ev("({logos: typeof window.FL_LOGOS_RADIO, meta: typeof window.FL_RADIO_META})");
  check('radio lazy: logos e bitrate/codec nao carregam no boot em modo TV', lazy0.logos === 'undefined' && lazy0.meta === 'undefined', lazy0);

  await focusSel('[data-fid="nav-settings"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'settings' && document.querySelector('#content .set-row')", 5000, 'view ajustes');
  await sleep(250);
  const set1 = await ev("({title: document.getElementById('view-title').textContent, fid: FL.nav.currentFid(), rows: document.querySelectorAll('#content .set-row').length, sections: document.querySelectorAll('#content .set-section').length, side: document.querySelector('[data-fid=\"nav-settings\"]').classList.contains('active')})");
  check('Ajustes abre pela sidebar com 14 linhas e foco em Idioma do app', set1.title === 'Settings' && set1.fid === 'set-language' && set1.rows === 14 && set1.side, set1);

  // Idioma: primeira opcao em Ajustes, ingles como padrao, troca ao vivo e persistencia
  const lang0 = await ev("({lang: FL.i18n.get(), htmlLang: document.documentElement.lang, fid: FL.nav.currentFid(), first: document.querySelector('#content .set-row').getAttribute('data-fid'), val: document.getElementById('set-val-language').textContent, label: document.querySelector('[data-fid=\"set-language\"] .set-label').textContent, sideHome: document.querySelector('[data-fid=\"nav-home\"] span').textContent, stored: JSON.parse(localStorage.getItem('fl:v1:settings') || '{}').language || ''})");
  check('ingles e o idioma padrao e Idioma do app e a primeira opcao em Ajustes', lang0.lang === 'en' && lang0.htmlLang === 'en' && lang0.fid === 'set-language' && lang0.first === 'set-language' && lang0.val.indexOf('English') >= 0 && lang0.label === 'App language' && lang0.sideHome === 'Home' && (lang0.stored === '' || lang0.stored === 'en'), lang0);
  await press('right');
  await sleep(300);
  const lang1 = await ev("({lang: FL.i18n.get(), htmlLang: document.documentElement.lang, fid: FL.nav.currentFid(), title: document.getElementById('view-title').textContent, sub: document.getElementById('view-sub').textContent, val: document.getElementById('set-val-language').textContent, label: document.querySelector('[data-fid=\"set-language\"] .set-label').textContent, sideHome: document.querySelector('[data-fid=\"nav-home\"] span').textContent, stored: JSON.parse(localStorage.getItem('fl:v1:settings') || '{}').language || '', toast: document.getElementById('app-toast').textContent, rows: document.querySelectorAll('#content .set-row').length, catNews: FL.api.getCategories('tv')[1].label, countryBr: FL.api.countryName('br')})");
  check('trocar para Portugues atualiza Ajustes, textos fixos e persiste o idioma', lang1.lang === 'pt' && lang1.htmlLang === 'pt-BR' && lang1.fid === 'set-language' && lang1.title === 'Ajustes' && lang1.sub === 'Preferências do app' && lang1.val.indexOf('Português') >= 0 && lang1.label === 'Idioma do app' && lang1.sideHome === 'Início' && lang1.stored === 'pt' && lang1.toast.indexOf('Idioma: Português') >= 0 && lang1.rows === 14 && lang1.catNews === 'Notícias' && lang1.countryBr === 'Brasil', lang1);
  await press('right');
  await sleep(300);
  const lang2 = await ev("({lang: FL.i18n.get(), htmlLang: document.documentElement.lang, fid: FL.nav.currentFid(), title: document.getElementById('view-title').textContent, val: document.getElementById('set-val-language').textContent, label: document.querySelector('[data-fid=\"set-language\"] .set-label').textContent, sideHome: document.querySelector('[data-fid=\"nav-home\"] span').textContent, stored: JSON.parse(localStorage.getItem('fl:v1:settings') || '{}').language || '', toast: document.getElementById('app-toast').textContent, catNews: FL.api.getCategories('tv')[1].label, countryBr: FL.api.countryName('br')})");
  check('trocar para Espanhol atualiza a interface e persiste o idioma', lang2.lang === 'es' && lang2.htmlLang === 'es' && lang2.fid === 'set-language' && lang2.title === 'Ajustes' && lang2.val.indexOf('Español') >= 0 && lang2.label === 'Idioma de la app' && lang2.sideHome === 'Inicio' && lang2.stored === 'es' && lang2.toast.indexOf('Idioma: Español') >= 0 && lang2.catNews === 'Noticias' && lang2.countryBr === 'Brasil', lang2);
  await press('right');
  await sleep(300);
  const lang3 = await ev("({lang: FL.i18n.get(), htmlLang: document.documentElement.lang, fid: FL.nav.currentFid(), title: document.getElementById('view-title').textContent, val: document.getElementById('set-val-language').textContent, label: document.querySelector('[data-fid=\"set-language\"] .set-label').textContent, sideHome: document.querySelector('[data-fid=\"nav-home\"] span').textContent, stored: JSON.parse(localStorage.getItem('fl:v1:settings') || '{}').language || '', toast: document.getElementById('app-toast').textContent, catNews: FL.api.getCategories('tv')[1].label, countryBr: FL.api.countryName('br')})");
  check('voltar para Ingles restaura a interface e o locale', lang3.lang === 'en' && lang3.htmlLang === 'en' && lang3.fid === 'set-language' && lang3.title === 'Settings' && lang3.val.indexOf('English') >= 0 && lang3.label === 'App language' && lang3.sideHome === 'Home' && lang3.stored === 'en' && lang3.toast.indexOf('Language: English') >= 0 && lang3.catNews === 'News' && lang3.countryBr === 'Brazil', lang3);
  const langBad = await ev("(function(){ var before = FL.i18n.get(); FL.settings.set('language', 'fr'); return { before: before, after: FL.i18n.get(), valid: FL.i18n.isValid('fr') }; })()");
  check('idioma nao suportado e rejeitado', langBad.valid === false && langBad.after === langBad.before && langBad.after === 'en', langBad);
  await shot('23-settings');

  // perfil de conexao: aplica buffer + sintonia + watchdog de uma vez e volta ao preset
  await focusSel('[data-fid="set-connProfile"]');
  await press('right');
  await sleep(200);
  const cp1 = await ev("({val: document.getElementById('set-val-connProfile').textContent, prof: FL.settings.get('connProfile'), buf: FL.settings.get('bufferPreset'), tune: FL.settings.get('tuneSec'), watch: FL.settings.get('watchdogSec'), play: FL_CONFIG.bufferPlaySec, resume: FL_CONFIG.bufferResumeSec, tuneMs: FL_CONFIG.tuneTimeoutMs, stall: FL_CONFIG.stallMs, bufVal: document.getElementById('set-val-bufferPreset').textContent, fid: FL.nav.currentFid(), toast: document.getElementById('app-toast').textContent})");
  check('Perfil de conexao Conexao rapida aplica buffer 2s/6s, sintonia 8s e watchdog 6s de uma vez', cp1.fid === 'set-connProfile' && cp1.prof === 'rapido' && cp1.buf === 'rapido' && cp1.tune === 8 && cp1.watch === 6 && cp1.play === 2 && cp1.resume === 6 && cp1.tuneMs === 8000 && cp1.stall === 6000 && cp1.val.indexOf('Fast connection') >= 0 && cp1.bufVal.indexOf('Fast') >= 0 && cp1.toast.indexOf('Fast connection') >= 0, cp1);
  await press('right');
  await sleep(150);
  const cp2 = await ev("({val: document.getElementById('set-val-connProfile').textContent, prof: FL.settings.get('connProfile'), buf: FL.settings.get('bufferPreset'), tune: FL.settings.get('tuneSec'), watch: FL.settings.get('watchdogSec'), play: FL_CONFIG.bufferPlaySec, resume: FL_CONFIG.bufferResumeSec, stall: FL_CONFIG.stallMs})");
  check('Perfil de conexao Conexao instavel aplica buffer 6s/15s, sintonia 15s e watchdog 6s', cp2.prof === 'estavel' && cp2.buf === 'folgado' && cp2.tune === 15 && cp2.watch === 6 && cp2.play === 6 && cp2.resume === 15 && cp2.stall === 6000 && cp2.val.indexOf('Unstable connection') >= 0, cp2);
  await press('right');
  await sleep(150);
  const cp3 = await ev("({prof: FL.settings.get('connProfile'), buf: FL.settings.get('bufferPreset'), tune: FL.settings.get('tuneSec'), watch: FL.settings.get('watchdogSec'), play: FL_CONFIG.bufferPlaySec, resume: FL_CONFIG.bufferResumeSec, stall: FL_CONFIG.stallMs, tuneMs: FL_CONFIG.tuneTimeoutMs})");
  check('Perfil de conexao volta ao Equilibrado (4s/10s, 15s, 9s)', cp3.prof === 'equilibrado' && cp3.buf === 'padrao' && cp3.tune === 15 && cp3.watch === 9 && cp3.play === 4 && cp3.resume === 10 && cp3.stall === 9000 && cp3.tuneMs === 15000, cp3);

  // buffer: escolha altera com ◀ ▶ sem mover o foco
  await focusSel('[data-fid="set-bufferPreset"]');
  await press('right');
  await sleep(200);
  const b1 = await ev("({val: document.getElementById('set-val-bufferPreset').textContent, preset: FL.settings.get('bufferPreset'), play: FL_CONFIG.bufferPlaySec, resume: FL_CONFIG.bufferResumeSec, fid: FL.nav.currentFid(), prof: FL.settings.get('connProfile'), profVal: document.getElementById('set-val-connProfile').textContent})");
  check('◀ ▶ em escolha altera o buffer sem mover o foco (Folgado 6s/15s) e o perfil vira Personalizado', b1.preset === 'folgado' && b1.play === 6 && b1.resume === 15 && b1.fid === 'set-bufferPreset' && b1.val.indexOf('Relaxed') >= 0 && b1.prof === 'personalizado' && b1.profVal.indexOf('Custom') >= 0, b1);
  await press('left');
  await sleep(150);
  const b2 = await ev("({preset: FL.settings.get('bufferPreset'), play: FL_CONFIG.bufferPlaySec, resume: FL_CONFIG.bufferResumeSec, prof: FL.settings.get('connProfile')})");
  check('◀ volta o buffer para Padrão (4s/10s) e o perfil volta a Equilibrado', b2.preset === 'padrao' && b2.play === 4 && b2.resume === 10 && b2.prof === 'equilibrado', b2);

  // watchdog
  await focusSel('[data-fid="set-watchdogSec"]');
  await press('right');
  await sleep(150);
  const w1 = await ev("({sec: FL.settings.get('watchdogSec'), stall: FL_CONFIG.stallMs})");
  check('escolha de watchdog atualiza FL_CONFIG.stallMs', w1.sec === 15 && w1.stall === 15000, w1);
  await press('left');
  await sleep(150);

  // animacoes
  await focusSel('[data-fid="set-animations"]');
  await press('enter');
  await sleep(200);
  const a1 = await ev("(function(){ var r=document.getElementById('player-root'); r.classList.add('ui-visible'); var live=getComputedStyle(document.querySelector('.pl-live i')).animationName; var trans=getComputedStyle(document.getElementById('pl-top')).transitionDuration; r.classList.remove('ui-visible'); return {noAnim: document.documentElement.classList.contains('no-anim'), val: document.getElementById('set-val-animations').textContent, anim: FL.settings.get('animations'), liveAnim: live, trans: trans}; })()");
  check('desligar animacoes aplica no-anim e zera animacao/transicao decorativa', a1.noAnim && a1.anim === false && a1.val.indexOf('Off') >= 0 && a1.liveAnim === 'none' && a1.trans === '0s', a1);
  await press('enter');
  await sleep(200);
  const a2 = await ev("(function(){ var r=document.getElementById('player-root'); r.classList.add('ui-visible'); var live=getComputedStyle(document.querySelector('.pl-live i')).animationName; r.classList.remove('ui-visible'); return {noAnim: document.documentElement.classList.contains('no-anim'), anim: FL.settings.get('animations'), liveAnim: live}; })()");
  check('religar animacoes remove no-anim e volta a animacao', !a2.noAnim && a2.anim === true && a2.liveAnim !== 'none', a2);

  // modo economico
  await focusSel('[data-fid="set-eco"]');
  await press('enter');
  await sleep(250);
  const e1 = await ev("({eco: document.documentElement.classList.contains('eco'), ecoVal: FL.settings.get('eco'), anim: FL.settings.get('animations'), animVal: document.getElementById('set-val-animations').textContent, toast: document.getElementById('app-toast').textContent, toastVisible: !document.getElementById('app-toast').classList.contains('hidden')})");
  check('Modo economico liga classe eco, desliga animacoes e mostra toast', e1.eco && e1.ecoVal === true && e1.anim === false && e1.animVal.indexOf('Off') >= 0 && e1.toastVisible && e1.toast.indexOf('Eco mode enabled') >= 0, e1);
  await focusSel('[data-fid="nav-home"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'home' && document.querySelector('#content .tile')", 8000, 'home eco');
  await sleep(300);
  const e2 = await ev("({tiles: document.querySelectorAll('#content .tile').length, imgs: document.querySelectorAll('#content img.tile-img').length})");
  check('modo economico: cards usam iniciais e nao criam imagens de logo', e2.tiles >= 1 && e2.imgs === 0, e2);
  await focusSel('[data-fid="nav-settings"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'settings'", 5000, 'voltar ajustes eco');
  await sleep(200);
  await focusSel('[data-fid="set-eco"]');
  await press('enter');
  await sleep(250);
  const e3 = await ev("({eco: document.documentElement.classList.contains('eco'), ecoVal: FL.settings.get('eco'), toast: document.getElementById('app-toast').textContent})");
  check('desligar modo economico volta ao normal', !e3.eco && e3.ecoVal === false && e3.toast.indexOf('Eco mode disabled') >= 0, e3);
  await focusSel('[data-fid="set-animations"]');
  await press('enter');
  await sleep(150);
  const e4 = await ev("({anim: FL.settings.get('animations'), noAnim: document.documentElement.classList.contains('no-anim')})");
  check('animacoes podem ser religadas depois do modo economico', e4.anim === true && !e4.noAnim, e4);

  // toggle do resolvedor do YouTube
  await focusSel('[data-fid="set-ytResolver"]');
  const y0 = await ev("({enabled: FL.api.youtubeEnabled(), val: document.getElementById('set-val-ytResolver').textContent})");
  check('Ajustes mostram resolvedor do YouTube desligado no modo sem helper', y0.enabled === false && y0.val.indexOf('Off') >= 0, y0);
  await press('enter');
  await sleep(250);
  const y1 = await ev("({cfg: FL_CONFIG.ytResolver, enabled: FL.api.youtubeEnabled(), val: document.getElementById('set-val-ytResolver').textContent, saved: JSON.parse(localStorage.getItem('fl:v1:settings') || '{}').ytResolver})");
  check('toggle do resolvedor liga YouTube em runtime e salva override', y1.cfg === true && y1.enabled === true && y1.val.indexOf('On') >= 0 && y1.saved === true, y1);
  await press('enter');
  await sleep(250);
  const y2 = await ev("({cfg: FL_CONFIG.ytResolver, enabled: FL.api.youtubeEnabled(), val: document.getElementById('set-val-ytResolver').textContent})");
  check('toggle do resolvedor desliga YouTube em runtime', y2.cfg === false && y2.enabled === false && y2.val.indexOf('Off') >= 0, y2);
  await ev("FL.settings.reset(); true");
  await sleep(150);

  /* ---------- filtros e ordens da lista de TV ---------- */
  await focusSel('[data-fid="nav-categories"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'categories' && document.querySelector('#content .cat-card')", 8000, 'categorias filtros');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-news\"]'), {scroll:true}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 0 && document.querySelectorAll('#ch-grid .ch-card').length", 25000, 'lista news filtros');
  await sleep(300);
  const tf0 = await ev("({tools: !!document.getElementById('list-tools'), chips: document.querySelectorAll('#list-tools .tool-chip').length, fids: Array.from(document.querySelectorAll('#list-tools .tool-chip')).map(function(b){return b.getAttribute('data-fid');}), fid: FL.nav.currentFid(), q: __famelack.state.list.q, sort: __famelack.state.list.sort, view: __famelack.state.list.view.length, total: __famelack.state.list.channels.length})");
  check('lista TV mostra barra de filtros de qualidade e ordem e foca o primeiro card', tf0.tools && tf0.chips === 6 && tf0.fids.indexOf('lf-1080') >= 0 && tf0.fids.indexOf('ls-quality') >= 0 && tf0.fid === 'ch-0' && tf0.q === 'all' && tf0.sort === 'default' && tf0.view === tf0.total, tf0);
  await focusSel('[data-fid="lf-1080"]');
  await press('enter');
  await waitFor("__famelack.state.list.q === '1080' && document.querySelectorAll('#ch-grid .ch-card').length", 5000, 'filtro 1080p');
  await sleep(250);
  const tf1 = await ev("(function(){ var L=__famelack.state.list; var cards=Array.from(document.querySelectorAll('#ch-grid .ch-card .card-meta .q')).slice(0,30).map(function(e){return e.textContent;}); return {q:L.q, sort:L.sort, view:L.view.length, total:L.channels.length, all1080:L.view.every(function(c){return FL.api.qualityRank(c)>=1000;}), nBadges: cards.length, sub: document.getElementById('view-sub').textContent, fid: FL.nav.currentFid(), active: document.querySelector('[data-fid=\"lf-1080\"]').classList.contains('active')}; })()");
  check('filtro 1080p+ reduz a lista, subtitulo mostra X de Y e foco fica no chip', tf1.q === '1080' && tf1.view < tf1.total && tf1.view > 0 && tf1.all1080 && tf1.sub.indexOf(' of ') >= 0 && tf1.fid === 'lf-1080' && tf1.active && tf1.nBadges === 30, tf1);
  await shot('24-list-filtros');

  // zapping dentro da lista filtrada
  const nextFilteredName = await ev("__famelack.state.list.view[1].name");
  await focusSel('[data-fid="ch-0"]');
  await press('enter');
  await waitFor("FL.player.isActive() && window.__mockLog.some(l => l === 'avplay.play') && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'tocar card filtrado');
  await sleep(450);
  await press('chup');
  await sleep(700);
  const zapF = await ev("({title: document.getElementById('pl-title').textContent, active: FL.player.isActive()})");
  check('zapping com Canal + dentro da lista filtrada vai para o proximo do filtro', zapF.active && zapF.title === nextFilteredName, { zapF, nextFilteredName });
  await exitPlayer();
  await sleep(250);

  await focusSel('[data-fid="ls-quality"]');
  await press('enter');
  await sleep(300);
  const tf2 = await ev("(function(){ var L=__famelack.state.list; var r=L.view.map(function(c){return FL.api.qualityRank(c);}); return {sort:L.sort, ok: r.length>1 && r[0]>=r[r.length-1] && r[0]>=r[1], first:r[0], last:r[r.length-1], fid:FL.nav.currentFid()}; })()");
  check('ordem Qualidade deixa as maiores qualidades primeiro (estavel)', tf2.sort === 'quality' && tf2.ok && tf2.fid === 'ls-quality', tf2);
  await focusSel('[data-fid="lf-720"]');
  await press('enter');
  await sleep(300);
  const tf3 = await ev("({q:__famelack.state.list.q, v720:__famelack.state.list.view.length, all:__famelack.state.list.view.every(function(c){return FL.api.qualityRank(c)>=700;})})");
  check('filtro 720p+ inclui mais canais que 1080p+', tf3.q === '720' && tf3.v720 >= tf1.view && tf3.all, tf3);
  await focusSel('[data-fid="ls-az"]');
  await press('enter');
  await sleep(300);
  const tf4 = await ev("(function(){ var v=__famelack.state.list.view; return {sort:__famelack.state.list.sort, ok: v.length>2 && v[0].name.localeCompare(v[1].name,'en-US')<=0 && v[1].name.localeCompare(v[2].name,'en-US')<=0}; })()");
  check('ordem A–Z ordena a lista em en-US', tf4.sort === 'az' && tf4.ok, tf4);
  await focusSel('[data-fid="lf-all"]');
  await press('enter');
  await sleep(200);
  await focusSel('[data-fid="ls-default"]');
  await press('enter');
  await sleep(300);
  const tf5 = await ev("({q:__famelack.state.list.q, sort:__famelack.state.list.sort, same: __famelack.state.list.view.length === __famelack.state.list.channels.length, sub: document.getElementById('view-sub').textContent, fid: FL.nav.currentFid()})");
  check('Todos + Padrão restauram a lista completa', tf5.q === 'all' && tf5.sort === 'default' && tf5.same && tf5.fid === 'ls-default' && tf5.sub.indexOf(' of ') < 0, tf5);

  /* ---------- preferir maior qualidade (fonte) ---------- */
  await waitFor("window.FL_QUALITY && window.FL_QUALITY.tv", 8000, 'qualidade TV carregada');
  const qUrl1 = 'https://cdn.example/q720/live.m3u8';
  const qUrl2 = 'https://cdn.example/q1080/live.m3u8';
  await ev("FL.settings.set('preferQuality', true); FL_QUALITY.tv['q-test'] = ['720p','1080p']; true");
  await ev("FL.player.play({playlist:[{id:'q-test', name:'Canal Qualidade', country:'br', languages:[], streams:['" + qUrl1 + "','" + qUrl2 + "'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("window.__mockLog.indexOf('avplay.open " + qUrl2 + "') >= 0 && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'preferQuality 1080p primeiro');
  const pq1 = await ev("({src: document.getElementById('pl-src').textContent, pref: FL.player.getDiagnostics().settings.preferQuality})");
  check('preferir maior qualidade tenta a fonte 1080p antes da 720p', pq1.src.indexOf('Source 1 of 2') === 0 && pq1.src.indexOf('1080p') >= 0 && pq1.pref === true, pq1);
  const pqStream = await ev("(function(){ var s = window.__mockLog; var io = s.findIndex(function(l){ return l === 'avplay.open " + qUrl2 + "'; }); var ip = s.indexOf('avplay.prepare " + qUrl2 + "', io); var is = s.indexOf('avplay.stream ADAPTIVE_INFO=STARTBITRATE=HIGHEST', io); return { io: io, ip: ip, is: is }; })()");
  check('preferir maior qualidade pede ao AVPlay STARTBITRATE=HIGHEST em HLS/MPD (depois do open, antes do prepare)', pqStream.is > pqStream.io && pqStream.ip > pqStream.is, pqStream);
  await exitPlayer();
  await sleep(250);

  await ev("FL.store.setLastSource('tv','q-test','u:" + qUrl1 + "'); true");
  const beforeAff = await ev("window.__mockLog.filter(function(l){return l === 'avplay.open " + qUrl1 + "';}).length");
  await ev("FL.player.play({playlist:[{id:'q-test', name:'Canal Qualidade', country:'br', languages:[], streams:['" + qUrl1 + "','" + qUrl2 + "'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("window.__mockLog.filter(function(l){return l === 'avplay.open " + qUrl1 + "';}).length > " + beforeAff + " && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'afinidade vence preferQuality');
  const pq2 = await ev("document.getElementById('pl-src').textContent");
  check('afinidade da ultima fonte boa continua vencendo o preferir qualidade', pq2.indexOf('Source 1 of 2') === 0 && pq2.indexOf('720p') >= 0, pq2);
  await exitPlayer();
  await sleep(250);

  await ev("FL.settings.set('preferQuality', false); FL.store.clearUserData(); true");
  const beforeOff = await ev("window.__mockLog.filter(function(l){return l === 'avplay.open " + qUrl1 + "';}).length");
  const streamsBeforeOff = await ev("window.__mockLog.filter(function(l){return l.indexOf('avplay.stream ') === 0;}).length");
  await ev("FL.player.play({playlist:[{id:'q-test', name:'Canal Qualidade', country:'br', languages:[], streams:['" + qUrl1 + "','" + qUrl2 + "'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("window.__mockLog.filter(function(l){return l === 'avplay.open " + qUrl1 + "';}).length > " + beforeOff + " && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'ordem padrao');
  const pq3 = await ev("document.getElementById('pl-src').textContent");
  check('com preferir qualidade desligado a ordem do catalogo permanece (720p primeiro)', pq3.indexOf('Source 1 of 2') === 0 && pq3.indexOf('720p') >= 0, pq3);
  const streamsOff = await ev("window.__mockLog.filter(function(l){return l.indexOf('avplay.stream ') === 0;}).length");
  check('com preferir qualidade desligado o AVPlay nao recebe STARTBITRATE=HIGHEST', streamsOff === streamsBeforeOff, { before: streamsBeforeOff, after: streamsOff });
  await exitPlayer();
  await sleep(250);
  await ev("delete FL_QUALITY.tv['q-test']; true");

  /* ---------- timer de sono + diagnostico (no player) ---------- */
  await ev("FL.player.play({playlist:[{id:'ui-test', name:'Canal UI', country:'br', languages:[], streams:['https://cdn.example/ui/live.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player UI');
  await sleep(250);
  await press('right');
  await sleep(120);
  await press('right');
  await sleep(150);
  const t0 = await ev("({sleepFocused: document.getElementById('pl-act-sleep').classList.contains('focused'), infoFocused: document.getElementById('pl-act-info').classList.contains('focused'), label: document.getElementById('pl-act-sleep-label').textContent})");
  check('◀ ▶ percorre as acoes do overlay ate Dormir', t0.sleepFocused && !t0.infoFocused && t0.label === 'Sleep', t0);
  await press('enter');
  await sleep(200);
  const t1 = await ev("({open: !document.getElementById('pl-sleep').classList.contains('hidden'), items: document.querySelectorAll('#pl-sleep-list .pl-pick-item').length, focused: document.querySelector('#pl-sleep-list .pl-pick-item.focused') ? document.querySelector('#pl-sleep-list .pl-pick-item.focused').getAttribute('data-sl') : ''})");
  check('OK em Dormir abre o seletor com 6 opcoes (Desligado ativo)', t1.open && t1.items === 6 && t1.focused === '0', t1);
  await shot('25-player-dormir');
  await press('down');
  await sleep(150);
  await press('enter');
  await waitFor("document.getElementById('pl-sleep').classList.contains('hidden')", 3000, 'aplicar timer');
  await sleep(250);
  const t2 = await ev("({active: FL.sleep.isActive(), min: FL.sleep.remainingMin(), label: document.getElementById('pl-act-sleep-label').textContent, on: document.getElementById('pl-act-sleep').classList.contains('on'), toast: document.getElementById('pl-toast').textContent, chosen: FL.sleep.chosenMin()})");
  check('escolher 15 min ativa o timer, rotulo vira Dormir 15 min e mostra toast', t2.active && t2.chosen === 15 && t2.min === 15 && t2.label === 'Sleep 15 min' && t2.on && t2.toast.indexOf('Timer: 15 min') >= 0, t2);
  await press('enter');
  await sleep(200);
  const t3 = await ev("({open: !document.getElementById('pl-sleep').classList.contains('hidden'), focused: document.querySelector('#pl-sleep-list .pl-pick-item.focused').getAttribute('data-sl')})");
  check('reabrir seletor foca a opcao ativa (15 min)', t3.open && t3.focused === '1', t3);
  await press('up');
  await sleep(120);
  await press('enter');
  await sleep(250);
  const t4 = await ev("({active: FL.sleep.isActive(), label: document.getElementById('pl-act-sleep-label').textContent, on: document.getElementById('pl-act-sleep').classList.contains('on'), toast: document.getElementById('pl-toast').textContent})");
  check('Desligado cancela o timer e o rotulo volta a Dormir', !t4.active && t4.label === 'Sleep' && !t4.on && t4.toast.indexOf('Timer cancelled') >= 0, t4);

  await ev("window.webapis.avplay.getVideoBitrate = function(){ return 5120000; }; true");
  await press('info');
  await sleep(250);
  const d1 = await ev("({diag: FL.player.getDiagnostics(), hidden: document.getElementById('pl-diag').classList.contains('hidden'), text: document.getElementById('pl-diag').textContent, ui: document.getElementById('player-root').classList.contains('ui-visible')})");
  check('Info abre o diagnostico com backend, host, fonte, bitrate e ajustes', !d1.hidden && d1.diag.open && d1.text.indexOf('Diagnostics') >= 0 && d1.text.indexOf('AVPlay (hardware)') >= 0 && d1.text.indexOf('cdn.example') >= 0 && d1.text.indexOf('Source 1 of 1') >= 0 && d1.text.indexOf('5120000 bps') >= 0 && d1.text.indexOf('stream ?') < 0 && d1.diag.live === null && d1.diag.backend === 'avplay' && d1.diag.host === 'cdn.example' && d1.diag.state === 'tocando' && d1.diag.watchdogMs === 9000, { open: d1.diag.open, backend: d1.diag.backend, host: d1.diag.host, state: d1.diag.state, watchdogMs: d1.diag.watchdogMs, live: d1.diag.live, text: d1.text.slice(0, 260) });
  await shot('26-player-diagnostico');
  await ev("window.__diagNode = document.querySelector('#pl-diag .diag-v'); true");
  await sleep(5600);
  const d2 = await ev("({ui: document.getElementById('player-root').classList.contains('ui-visible'), diagOpen: FL.player.getDiagnostics().open, active: FL.player.isActive(), sameNode: !!window.__diagNode && window.__diagNode === document.querySelector('#pl-diag .diag-v') && window.__diagNode.isConnected})");
  check('com diagnostico aberto o overlay nao some e o painel atualiza sem reconstruir os nos', d2.ui && d2.diagOpen && d2.active && d2.sameNode, d2);
  await ev("delete window.__diagNode; true");
  await press('back');
  await sleep(250);
  const d3 = await ev("({diagOpen: FL.player.getDiagnostics().open, hidden: document.getElementById('pl-diag').classList.contains('hidden'), ui: document.getElementById('player-root').classList.contains('ui-visible'), active: FL.player.isActive()})");
  check('Voltar com diagnostico aberto fecha so o diagnostico', !d3.diagOpen && d3.hidden && d3.ui && d3.active, d3);
  await press('right');
  await sleep(150);
  const audioHiddenUi = await ev("({audioHidden: document.getElementById('pl-act-audio').classList.contains('hidden'), subHidden: document.getElementById('pl-act-sub').classList.contains('hidden'), infoFocused: document.getElementById('pl-act-info').classList.contains('focused')})");
  check('▶ depois de Dormir pula Audio/Legenda quando o stream nao informa faixas e foca Info', audioHiddenUi.audioHidden && audioHiddenUi.subHidden && audioHiddenUi.infoFocused, audioHiddenUi);
  await press('enter');
  await sleep(250);
  const d4 = await ev("({open: FL.player.getDiagnostics().open, ui: document.getElementById('player-root').classList.contains('ui-visible')})");
  check('acao Info no overlay tambem abre o diagnostico', audioHiddenUi.infoFocused && d4.open && d4.ui, d4);
  await press('enter');
  await sleep(200);
  const d5 = await ev("FL.player.getDiagnostics().open");
  check('OK de novo na acao Info fecha o diagnostico', !d5, d5);

  const exitsBefore = await ev("window.__mockLog.filter(function(l){return l==='exit';}).length");
  await ev("FL.sleep.set(1); FL.sleep._expireNow(); true");
  await sleep(350);
  const exp1 = await ev("({active: FL.player.isActive(), sleepActive: FL.sleep.isActive(), exits: window.__mockLog.filter(function(l){return l==='exit';}).length})");
  check('timer de sono ao vencer para o player e sai do app', !exp1.active && !exp1.sleepActive && exp1.exits === exitsBefore + 1, { exp1, exitsBefore });
  await ev("delete window.webapis.avplay.getVideoBitrate; true");

  /* ---------- canais: botao de alternar canal, alias de keyCode e painel aberto ---------- */
  const aliasMap = await ev("({down: FL.keyAlias && FL.keyAlias[1428], up: FL.keyAlias && FL.keyAlias[427], codes: FL.keyAlias})");
  check('registerKeys traduz keyCode alternativo de ChannelDown (1428 -> 428) via getSupportedKeys', aliasMap.down === 428 && !aliasMap.up, aliasMap);
  await ev("FL.player.play({playlist:[{id:'ch-a',name:'Canal A',country:'br',languages:[],streams:['https://cdn.example/ch-a/live.m3u8'],youtube:[],geo:false},{id:'ch-b',name:'Canal B',country:'br',languages:[],streams:['https://cdn.example/ch-b/live.m3u8'],youtube:[],geo:false},{id:'ch-c',name:'Canal C',country:'br',languages:[],streams:['https://cdn.example/ch-c/live.m3u8'],youtube:[],geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player canais');
  await sleep(250);
  const uiInfo = await ev("({clock: document.getElementById('pl-clock').textContent, next: document.getElementById('pl-next').textContent, prev: document.getElementById('pl-prev').textContent, prevHidden: document.getElementById('pl-prev').classList.contains('hidden'), nextHidden: document.getElementById('pl-next').classList.contains('hidden'), btnBg: getComputedStyle(document.getElementById('pl-act-info')).backgroundColor, now: (function(){ var d=new Date(); var h=d.getHours(), m=d.getMinutes(); return (h<10?'0':'')+h+':'+(m<10?'0':'')+m; })()})");
  const bgAlpha = parseFloat(((uiInfo.btnBg.match(/rgba?\(([^)]+)\)/) || ['', ''])[1].split(',')[3] || '1'));
  check('overlay mostra relogio HH:MM e os canais que + e - vao abrir (proximo B, anterior C circular)', /^\d{2}:\d{2}$/.test(uiInfo.clock) && uiInfo.clock === uiInfo.now && !uiInfo.nextHidden && !uiInfo.prevHidden && uiInfo.next === 'Next (+): Canal B' && uiInfo.prev === 'Previous (−): Canal C', uiInfo);
  check('botoes de acao do overlay ficam menos transparentes (alpha >= 0.85)', bgAlpha >= 0.85 && uiInfo.btnBg.indexOf('9, 15, 33') >= 0, { bg: uiInfo.btnBg, alpha: bgAlpha });
  await press('enter');
  await waitFor("!document.getElementById('pl-sources').classList.contains('hidden')", 3000, 'painel fontes canais');
  await ev("window.__seqMark = window.__mockLog.length; window.__fireOnClose = true; true");
  await ev("(function(){ var e=new KeyboardEvent('keydown',{bubbles:true,cancelable:true}); Object.defineProperty(e,'keyCode',{get:function(){return 1428;}}); document.dispatchEvent(e); return true; })()");
  await waitFor("document.getElementById('pl-sources').classList.contains('hidden') && document.getElementById('pl-title').textContent === 'Canal C' && document.getElementById('pl-spinner').classList.contains('hidden')", 6000, 'chdown alias troca canal');
  await sleep(200);
  const order = await ev("(function(){ var s = window.__mockLog.slice(window.__seqMark); var iOpen = s.findIndex(function(l){return l === 'avplay.open https://cdn.example/ch-c/live.m3u8';}); var iClose = s.findIndex(function(l){return l === 'avplay.close';}); var iStop = s.findIndex(function(l){return l === 'avplay.stop';}); return {seq:s, iOpen:iOpen, iClose:iClose, iStop:iStop, fireLeft:!!window.__fireOnClose, title:document.getElementById('pl-title').textContent, active:FL.player.isActive(), errHidden:document.getElementById('pl-error').classList.contains('hidden')}; })()");
  check('ao alternar canal o streaming anterior e parado/fechado antes de abrir o novo (callback sincrono antigo ignorado)', order.iOpen >= 0 && order.iClose >= 0 && order.iStop >= 0 && order.iStop < order.iOpen && order.iClose < order.iOpen && order.fireLeft === false && order.title === 'Canal C' && order.active && order.errHidden, order);
  const ch1 = await ev("({title: document.getElementById('pl-title').textContent, active: FL.player.isActive(), panel: !document.getElementById('pl-sources').classList.contains('hidden'), prev: document.getElementById('pl-prev').textContent, next: document.getElementById('pl-next').textContent})");
  check('ChannelDown (codigo alternativo do controle) troca de canal mesmo com painel de fontes aberto', ch1.active && ch1.title === 'Canal C' && !ch1.panel, ch1);
  check('rotulos de anterior/proximo acompanham a troca para o Canal C (volta circular)', ch1.prev === 'Previous (−): Canal B' && ch1.next === 'Next (+): Canal A', ch1);
  await press('chup');
  await sleep(700);
  const ch2 = await ev("({title: document.getElementById('pl-title').textContent, active: FL.player.isActive(), prev: document.getElementById('pl-prev').textContent, next: document.getElementById('pl-next').textContent})");
  check('ChannelUp padrao (427) alterna para o proximo canal (volta ao Canal A)', ch2.active && ch2.title === 'Canal A' && ch2.prev === 'Previous (−): Canal C' && ch2.next === 'Next (+): Canal B', ch2);
  await exitPlayer();
  await sleep(200);

  /* ---------- informacoes reais da transmissao (AVPlay getCurrentStreamInfo) ---------- */
  await waitFor("window.FL_QUALITY && window.FL_QUALITY.tv", 8000, 'qualidade TV antes do teste live');
  // extra_info no formato informal documentado pela Samsung (chaves sem aspas) para testar o fallback
  await ev("FL_QUALITY.tv['live-test'] = ['548p']; window.__liveHeight = 1080; window.__liveRawLock = null; window.__audioTrack = 1; window.__audioLog = []; window.webapis.avplay.getTotalTrackInfo = function(){ return [ { index: 0, type: 'VIDEO', extra_info: '{fourCC:\"H264\",Width:\"1920\",Height:\"1080\",Bit_rate:\" 477000\"}' }, { index: 10, type: 'VIDEO', extra_info: '{fourCC:\"H264\",Width:\"1280\",Height:\"720\",Bit_rate:\"1600000\"}' }, { index: 11, type: 'VIDEO', extra_info: '{fourCC:\"H264\",Width:\"854\",Height:\"480\",Bit_rate:\"600000\"}' }, { index: 1, type: 'AUDIO', extra_info: JSON.stringify({ fourCC: 'AACL', language: 'pt', channels: '2', sample_rate: '44100', bit_rate: '96000' }) }, { index: 2, type: 'AUDIO', extra_info: JSON.stringify({ fourCC: 'AC3', language: 'eng', channels: '6', sample_rate: '48000', bit_rate: '384000' }) }, { index: 3, type: 'TEXT', extra_info: JSON.stringify({ track_num: '0', track_lang: 'por', subtitle_type: '0', fourCC: 'TTML' }) }, { index: 4, type: 'TEXT', extra_info: JSON.stringify({ track_num: '1', track_lang: 'eng', subtitle_type: '0', fourCC: 'TTML' }) } ]; }; window.webapis.avplay.setSelectTrack = function(type, idx){ window.__audioLog.push(type + ':' + idx); if (type === 'AUDIO') window.__audioTrack = idx; if (type === 'TEXT') window.__subTrack = idx; }; window.webapis.avplay.getCurrentStreamInfo = function(){ if (window.__liveRawLock) return window.__liveRawLock; var h = window.__liveHeight; var w = h === 1080 ? 1920 : (h === 720 ? 1280 : 854); var a = window.__audioTrack === 2 ? { index: 2, type: 'AUDIO', extra_info: JSON.stringify({ fourCC: 'AC3', language: 'eng', channels: '6', sample_rate: '48000', bit_rate: '384000' }) } : { index: 1, type: 'AUDIO', extra_info: JSON.stringify({ fourCC: 'AACL', language: 'pt', channels: '2', sample_rate: '44100', bit_rate: '96000' }) }; return [ { index: 0, type: 'VIDEO', extra_info: '{fourCC:\"H264\",Width:\"' + w + '\",Height:\"' + h + '\",Bit_rate:\" 477000\"}' }, a ]; }; FL.player.play({playlist:[{id:'live-test', name:'Canal Live', country:'br', languages:[], streams:['https://cdn.example/live-test.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player live info');
  await sleep(300);
  const live1 = await ev("({src: document.getElementById('pl-src').textContent, live: FL.player.getDiagnostics().live})");
  check('rodape mostra a qualidade real do video (1080p) em vez do catalogo (548p)', live1.src === 'Source 1 of 1 • 1080p' && live1.live && live1.live.quality === '1080p' && live1.live.width === 1920 && live1.live.height === 1080 && live1.live.codec === 'H264' && live1.live.bitrate === 477000 && live1.live.audio && live1.live.audio.codec === 'AACL' && live1.live.audio.bitrate === 96000 && live1.live.source === 'avplay', live1);
  const liveNext = await ev("({hidden: document.getElementById('pl-next').classList.contains('hidden'), text: document.getElementById('pl-next').textContent, prevHidden: document.getElementById('pl-prev').classList.contains('hidden'), prevText: document.getElementById('pl-prev').textContent, clock: document.getElementById('pl-clock').textContent})");
  check('playlist com um unico item esconde anterior/proximo e mantem o relogio', liveNext.hidden && liveNext.text === '' && liveNext.prevHidden && liveNext.prevText === '' && /^\d{2}:\d{2}$/.test(liveNext.clock), liveNext);
  await press('enter');
  await sleep(250);
  const livePanel = await ev("({open: !document.getElementById('pl-sources').classList.contains('hidden'), badge: document.querySelector('#pl-src-list .pl-src-item .q') ? document.querySelector('#pl-src-list .pl-src-item .q').textContent : '', hint: document.querySelector('#pl-sources .pl-src-hint').textContent})");
  check('painel de fontes mostra a qualidade real na fonte tocando e avisa que o selo e catalogo', livePanel.open && livePanel.badge === '1080p' && livePanel.hint.indexOf('catalog') >= 0, livePanel);
  await press('back');
  await sleep(200);
  await press('info');
  await sleep(300);
  const live2 = await ev("({text: document.getElementById('pl-diag').textContent, live: FL.player.getDiagnostics().live})");
  check('diagnostico mostra Transmissao real (1080p, 1920×1080, H264, 477 kbps, audio AACL) sem Catalogo/Timer/Ajustes', live2.text.indexOf('Stream') >= 0 && live2.text.indexOf('1080p • 1920×1080 • H264 • 477 kbps (AVPlay)') >= 0 && live2.text.indexOf('Audio') >= 0 && live2.text.indexOf('AACL • 96 kbps • stereo (2 ch) • pt') >= 0 && live2.text.indexOf('Catalog') < 0 && live2.text.indexOf('Sleep timer') < 0 && live2.text.indexOf('Settings') < 0 && live2.text.indexOf('stream ?') < 0, { hasLive: live2.text.indexOf('1080p • 1920×1080') >= 0, noCat: live2.text.indexOf('Catalog') < 0, noSleep: live2.text.indexOf('Sleep timer') < 0, noSet: live2.text.indexOf('Settings') < 0, snippet: live2.text.slice(0, 420) });
  check('diagnostico separa a contagem de faixas (2 de audio, 2 de legenda) dos canais de som da faixa (estereo 2 ch)', live2.text.indexOf('Tracks2 audio • 2 subtitle') >= 0 && live2.text.indexOf('AACL • 96 kbps • stereo (2 ch) • pt') >= 0, { hasFaixas: live2.text.indexOf('2 audio') >= 0, hasEstereo: live2.text.indexOf('stereo (2 ch)') >= 0 });
  check('diagnostico mostra Faixas video e Getters sem as linhas Eventos/Legenda', live2.text.indexOf('Video tracks3 • 1080p 477k • 720p 1.6M • 480p 600k') >= 0 && live2.text.indexOf('GettersstreamInfo trackInfo') >= 0 && live2.text.indexOf('Events') < 0 && live2.text.indexOf('Subtitles') < 0, { hasVars: live2.text.indexOf('Video tracks') >= 0, hasGet: live2.text.indexOf('GettersstreamInfo trackInfo') >= 0, noEv: live2.text.indexOf('Events') < 0, noLeg: live2.text.indexOf('Subtitles') < 0 });
  await shot('28-player-transmissao-real');
  await ev("window.__liveHeight = 720; window.webapis.avplay._listener.onevent('PLAYER_MSG_RESOLUTION_CHANGED', ''); true");
  await sleep(120);
  const live3 = await ev("({src: document.getElementById('pl-src').textContent, live: FL.player.getDiagnostics().live, diag: document.getElementById('pl-diag').textContent})");
  check('evento PLAYER_MSG_RESOLUTION_CHANGED atualiza na hora a informacao real (1080p -> 720p) no rodape e no diagnostico', live3.live && live3.live.quality === '720p' && live3.live.width === 1280 && live3.live.height === 720 && live3.src === 'Source 1 of 1 • 720p' && live3.diag.indexOf('720p • 1280×720') >= 0, { src: live3.src, live: live3.live, has720: live3.diag.indexOf('720p • 1280×720') >= 0 });

  // rebuffering no meio da reproducao: conta no diagnostico e mede o tempo
  await ev("window.webapis.avplay._listener.onbufferingstart(); true");
  await sleep(180);
  await ev("window.webapis.avplay._listener.onbufferingcomplete(); true");
  await sleep(120);
  const reb1 = await ev("({d: FL.player.getDiagnostics(), text: document.getElementById('pl-diag').textContent})");
  check('diagnostico mostra Abertura, Rede e mede Rebuffering no meio da reproducao (1 rebuffer, tempo > 0)', reb1.d.openMs >= 0 && reb1.d.rebufCount === 1 && reb1.d.rebufMs >= 100 && reb1.text.indexOf('Open time') >= 0 && reb1.text.indexOf('Network') >= 0 && reb1.text.indexOf('Rebuffer') >= 0, { openMs: reb1.d.openMs, rebufCount: reb1.d.rebufCount, rebufMs: reb1.d.rebufMs, hasRows: reb1.text.indexOf('Open time') >= 0 && reb1.text.indexOf('Network') >= 0 && reb1.text.indexOf('Rebuffer') >= 0 });

  // seletor de audio (faixas informadas pelo AVPlay)
  await press('info'); // fecha diagnostico
  await sleep(200);
  await press('right'); // Fontes -> Favoritar
  await sleep(120);
  await press('right'); // Favoritar -> Dormir
  await sleep(120);
  await press('right'); // Dormir -> Audio
  await sleep(150);
  const audFocus = await ev("document.getElementById('pl-act-audio').classList.contains('focused')");
  await press('enter');
  await sleep(250);
  const audPanel = await ev("({open: !document.getElementById('pl-audio').classList.contains('hidden'), items: document.querySelectorAll('#pl-audio-list .pl-pick-item').length, focused: document.querySelector('#pl-audio-list .pl-pick-item.focused') ? document.querySelector('#pl-audio-list .pl-pick-item.focused').getAttribute('data-ai') : '', labels: Array.from(document.querySelectorAll('#pl-audio-list .pick-label')).map(function(e){return e.textContent;}), current: document.querySelectorAll('#pl-audio-list .now').length, title: document.getElementById('pl-audio-chan').textContent})");
  check('acao Audio abre seletor com as 2 faixas (Portugues/AACL atual e Ingles/AC3)', audFocus && audPanel.open && audPanel.items === 2 && audPanel.focused === '0' && audPanel.current === 1 && audPanel.labels[0].indexOf('Portuguese') >= 0 && audPanel.labels[0].indexOf('AACL') >= 0 && audPanel.labels[1].indexOf('English') >= 0 && audPanel.labels[1].indexOf('AC3') >= 0 && audPanel.title === 'Canal Live', audPanel);
  await shot('29-player-audio');
  await press('down');
  await sleep(150);
  const audNav = await ev("document.querySelector('#pl-audio-list .pl-pick-item.focused').getAttribute('data-ai')");
  check('seta para baixo navega entre as faixas de audio', audNav === '1', audNav);
  await press('enter');
  await waitFor("document.getElementById('pl-audio').classList.contains('hidden')", 3000, 'aplicar audio');
  await sleep(450);
  const audApply = await ev("({log: window.__audioLog, live: FL.player.getDiagnostics().live, toast: document.getElementById('pl-toast').textContent, ui: document.getElementById('player-root').classList.contains('ui-visible')})");
  check('OK aplica a faixa via setSelectTrack(AUDIO, 2) e atualiza a informacao real (AC3/Ingles/384 kbps/6 canais)', audApply.log.indexOf('AUDIO:2') >= 0 && audApply.live && audApply.live.audio && audApply.live.audio.codec === 'AC3' && audApply.live.audio.language === 'eng' && audApply.live.audio.bitrate === 384000 && audApply.live.audio.channels === '6' && audApply.toast.indexOf('Audio:') >= 0 && audApply.toast.indexOf('English') >= 0 && audApply.ui, audApply);
  await press('info');
  await sleep(220);
  const audDiagText = await ev("document.getElementById('pl-diag').textContent");
  check('diagnostico passa a mostrar o audio selecionado (AC3 384 kbps 5.1 6 ch eng)', audDiagText.indexOf('AC3 • 384 kbps • 5.1 (6 ch) • eng') >= 0, { has: audDiagText.indexOf('AC3 • 384 kbps') >= 0 });
  await press('back'); // fecha diagnostico
  await sleep(200);
  await press('enter'); // reabre seletor de audio (foco continua na acao Audio)
  await sleep(250);
  const audReopen = await ev("({open: !document.getElementById('pl-audio').classList.contains('hidden'), focused: document.querySelector('#pl-audio-list .pl-pick-item.focused') ? document.querySelector('#pl-audio-list .pl-pick-item.focused').getAttribute('data-ai') : '', currentLabel: document.querySelector('#pl-audio-list .pl-pick-item .now') ? document.querySelector('#pl-audio-list .pl-pick-item .now').parentNode.querySelector('.pick-label').textContent : ''})");
  check('ao reabrir, o seletor foca a faixa atual (Ingles/AC3)', audReopen.open && audReopen.focused === '1' && audReopen.currentLabel.indexOf('English') >= 0, audReopen);
  await press('back');
  await sleep(200);
  // legendas (faixas TEXT informadas pelo AVPlay)
  await press('right'); // Audio -> Legenda
  await sleep(150);
  const subFocus = await ev("({focused: document.getElementById('pl-act-sub').classList.contains('focused'), hidden: document.getElementById('pl-act-sub').classList.contains('hidden')})");
  await press('enter');
  await sleep(250);
  const subPanel = await ev("({open: !document.getElementById('pl-subs').classList.contains('hidden'), items: document.querySelectorAll('#pl-subs-list .pl-pick-item').length, focused: document.querySelector('#pl-subs-list .pl-pick-item.focused') ? document.querySelector('#pl-subs-list .pl-pick-item.focused').getAttribute('data-ti') : '', labels: Array.from(document.querySelectorAll('#pl-subs-list .pick-label')).map(function(e){return e.textContent;}), current: document.querySelectorAll('#pl-subs-list .now').length, currentLabel: document.querySelector('#pl-subs-list .pl-pick-item .now') ? document.querySelector('#pl-subs-list .pl-pick-item .now').parentNode.querySelector('.pick-label').textContent : '', title: document.getElementById('pl-subs-chan').textContent})");
  check('acao Legenda abre seletor com Desligada (atual) + 2 faixas (Portugues/Ingles)', subFocus.focused && !subFocus.hidden && subPanel.open && subPanel.items === 3 && subPanel.focused === '0' && subPanel.current === 1 && subPanel.currentLabel === 'Off' && subPanel.labels[1].indexOf('Portuguese') >= 0 && subPanel.labels[1].indexOf('TTML') >= 0 && subPanel.labels[2].indexOf('English') >= 0 && subPanel.title === 'Canal Live', { subFocus, subPanel });
  await shot('30-player-legenda');
  await press('down');
  await sleep(120);
  await press('down');
  await sleep(120);
  const subNav = await ev("document.querySelector('#pl-subs-list .pl-pick-item.focused').getAttribute('data-ti')");
  check('setas navegam entre as faixas de legenda', subNav === '2', subNav);
  await press('enter');
  await waitFor("document.getElementById('pl-subs').classList.contains('hidden')", 3000, 'aplicar legenda');
  await sleep(450);
  const subApply = await ev("({log: window.__audioLog, silent: window.webapis.avplay._silent, toast: document.getElementById('pl-toast').textContent, ui: document.getElementById('player-root').classList.contains('ui-visible')})");
  check('OK em uma legenda chama setSelectTrack(TEXT, 4) e setSilentSubtitle(false), mostra toast', subApply.log.indexOf('TEXT:4') >= 0 && subApply.silent === false && subApply.toast.indexOf('Subtitle:') >= 0 && subApply.toast.indexOf('English') >= 0 && subApply.ui, subApply);
  await press('info');
  await sleep(220);
  const subDiagText = await ev("document.getElementById('pl-diag').textContent");
  check('diagnostico nao mostra mais a linha Legenda apos escolher a legenda', subDiagText.indexOf('Subtitle 2') < 0 && subDiagText.indexOf('Subtitles') < 0, { has: subDiagText.indexOf('Subtitles') >= 0 });
  await press('back');
  await sleep(200);
  await press('enter'); // reabre seletor de legenda (foco continua em Legenda)
  await sleep(250);
  const subReopen = await ev("({open: !document.getElementById('pl-subs').classList.contains('hidden'), focused: document.querySelector('#pl-subs-list .pl-pick-item.focused') ? document.querySelector('#pl-subs-list .pl-pick-item.focused').getAttribute('data-ti') : ''})");
  check('ao reabrir, o seletor de legenda foca a faixa atual (Ingles)', subReopen.open && subReopen.focused === '2', subReopen);
  await press('up');
  await sleep(100);
  await press('up');
  await sleep(100);
  await ev("window.__subOffFocus = document.querySelector('#pl-subs-list .pl-pick-item.focused').getAttribute('data-ti'); true");
  await press('enter');
  await waitFor("document.getElementById('pl-subs').classList.contains('hidden')", 3000, 'desligar legenda');
  await sleep(300);
  const subOff = await ev("({focused: window.__subOffFocus, log: window.__audioLog, silent: window.webapis.avplay._silent, toast: document.getElementById('pl-toast').textContent})");
  check('Desligada chama setSilentSubtitle(true) e mostra toast', subOff.focused === '0' && subOff.silent === true && subOff.log.indexOf('TEXT:-1') < 0 && subOff.toast.indexOf('Subtitles off') >= 0, subOff);
  await press('enter'); // reabre: foco deve estar em Desligada
  await sleep(220);
  const subOffReopen = await ev("({open: !document.getElementById('pl-subs').classList.contains('hidden'), focused: document.querySelector('#pl-subs-list .pl-pick-item.focused') ? document.querySelector('#pl-subs-list .pl-pick-item.focused').getAttribute('data-ti') : '', currentLabel: document.querySelector('#pl-subs-list .pl-pick-item .now') ? document.querySelector('#pl-subs-list .pl-pick-item .now').parentNode.querySelector('.pick-label').textContent : ''})");
  check('ao reabrir apos desligar, o foco e o selo Atual ficam em Desligada', subOffReopen.open && subOffReopen.focused === '0' && subOffReopen.currentLabel === 'Off', subOffReopen);
  await press('down');
  await sleep(100);
  await press('enter');
  await waitFor("document.getElementById('pl-subs').classList.contains('hidden')", 3000, 'religar legenda');
  await sleep(220);
  const subRearm = await ev("({log: window.__mockLog.slice(-2), textLog: window.__audioLog, silent: window.webapis.avplay._silent, toast: document.getElementById('pl-toast').textContent})");
  check('religar legenda rearma o renderizador nativo (silent true -> setSelectTrack TEXT:3 -> silent false)', subRearm.log.length === 2 && subRearm.log[0] === 'avplay.silentSubtitle true' && subRearm.log[1] === 'avplay.silentSubtitle false' && subRearm.textLog.indexOf('TEXT:3') >= 0 && subRearm.silent === false && subRearm.toast.indexOf('Subtitle:') >= 0, subRearm);
  await press('back');
  await sleep(200);

  // transmissao real: eventData com a nova resolucao cobre getCurrentStreamInfo defasado
  await ev("window.webapis.avplay._listener.onevent('PLAYER_MSG_RESOLUTION_CHANGED', '854x480'); true");
  await sleep(120);
  const stale1 = await ev("({live: FL.player.getDiagnostics().live, src: document.getElementById('pl-src').textContent})");
  check('eventData de resolucao (854x480) atualiza a transmissao mesmo com getCurrentStreamInfo ainda em 720p', stale1.live && stale1.live.quality === '480p' && stale1.live.width === 854 && stale1.live.height === 480 && stale1.live.origin === 'evento' && stale1.src === 'Source 1 of 1 • 480p', stale1);
  await press('info');
  await sleep(220);
  const staleDiag = await ev("document.getElementById('pl-diag').textContent");
  check('diagnostico indica a resolucao vinda do evento (AVPlay • evento) sem a linha Eventos', staleDiag.indexOf('480p • 854×480') >= 0 && staleDiag.indexOf('AVPlay • event') >= 0 && staleDiag.indexOf('Events') < 0, { has480: staleDiag.indexOf('480p • 854×480') >= 0, hasTag: staleDiag.indexOf('AVPlay • event') >= 0, noEv: staleDiag.indexOf('Events') < 0 });
  await press('back');
  await sleep(200);
  await ev("window.webapis.avplay._listener.onevent('PLAYER_MSG_RESOLUTION_CHANGED', '1280x720'); true");
  await sleep(150);
  const stale2 = await ev("FL.player.getDiagnostics().live");
  check('quando o evento confirma a resolucao que o getCurrentStreamInfo ja informa, o override some e volta a origem AVPlay', stale2 && stale2.quality === '720p' && stale2.origin === 'avplay', stale2);

  // transmissao real: banda atual mapeada para as variantes de video quando o raw fica preso
  await ev("window.__liveRawLock = [ { index: 0, type: 'VIDEO', extra_info: '{fourCC:\"H264\",Width:\"1920\",Height:\"1080\",Bit_rate:\" 477000\"}' }, { index: 1, type: 'AUDIO', extra_info: JSON.stringify({ fourCC: 'AACL', language: 'pt', channels: '2', sample_rate: '44100', bit_rate: '96000' }) } ]; window.webapis.avplay.getStreamingProperty = function(prop){ return prop === 'CURRENT_BANDWIDTH' ? '1600000' : ''; }; window.webapis.avplay._listener.onevent('PLAYER_MSG_BITRATE_CHANGE', ''); true");
  await waitFor("FL.player.getDiagnostics().live && FL.player.getDiagnostics().live.origin === 'banda' && FL.player.getDiagnostics().live.quality === '720p'", 6000, 'override banda apos estabilizar a base');
  const band1 = await ev("({live: FL.player.getDiagnostics().live, src: document.getElementById('pl-src').textContent})");
  check('banda atual (1,6 Mbps) mapeia para a variante 720p/1600 kbps mesmo com getCurrentStreamInfo preso em 1080p', band1.live && band1.live.quality === '720p' && band1.live.width === 1280 && band1.live.height === 720 && band1.live.bitrate === 1600000 && band1.live.origin === 'banda' && band1.live.bandwidth === 1600000 && band1.src === 'Source 1 of 1 • 720p', band1);
  await press('info');
  await sleep(220);
  const bandDiag = await ev("document.getElementById('pl-diag').textContent");
  check('diagnostico mostra a banda atual (sem bruto) e a origem AVPlay • banda', bandDiag.indexOf('Bandwidth1.6 Mbps') >= 0 && bandDiag.indexOf('720p • 1280×720') >= 0 && bandDiag.indexOf('AVPlay • bandwidth') >= 0 && bandDiag.indexOf('raw') < 0, { hasBand: bandDiag.indexOf('1.6 Mbps') >= 0, hasTag: bandDiag.indexOf('AVPlay • bandwidth') >= 0, noRaw: bandDiag.indexOf('raw') < 0 });
  await press('back');
  await sleep(180);
  // banda muda para um valor que nao casa com nenhuma variante: o override 'banda' nao pode ficar preso
  await ev("window.webapis.avplay.getStreamingProperty = function(prop){ return prop === 'CURRENT_BANDWIDTH' ? '99999999' : ''; }; window.webapis.avplay._listener.onevent('PLAYER_MSG_BITRATE_CHANGE', ''); true");
  await sleep(1000);
  const bandClear = await ev("FL.player.getDiagnostics().live");
  check('quando a banda deixa de mapear para variante, o override banda e limpo em 2 amostras e volta ao raw (1080p)', bandClear && bandClear.quality === '1080p' && bandClear.height === 1080 && bandClear.origin === 'avplay' && bandClear.bandwidth === 99999999, bandClear);

  await exitPlayer();
  await sleep(200);
  await ev("delete window.webapis.avplay.getCurrentStreamInfo; delete window.webapis.avplay.getTotalTrackInfo; delete window.webapis.avplay.setSelectTrack; delete window.webapis.avplay.getStreamingProperty; delete window.__liveHeight; delete window.__liveRawLock; delete window.__audioTrack; delete window.__audioLog; delete window.__subTrack; delete window.__subOffFocus; try{delete FL_QUALITY.tv['live-test'];}catch(e){} true");

  // getTotalTrackInfo com 1 faixa de video cujos Width/Height mudam (documentado pela Samsung para
  // streaming adaptativo): a transmissao acompanha mesmo com getCurrentStreamInfo preso no inicial.
  await ev("window.__totHeight = 1080; window.webapis.avplay.getTotalTrackInfo = function(){ var h = window.__totHeight; var w = h === 1080 ? 1920 : (h === 720 ? 1280 : 854); return [ { index: 0, type: 'VIDEO', extra_info: JSON.stringify({ fourCC: 'H264', Width: String(w), Height: String(h), Bit_rate: h === 1080 ? '5000000' : (h === 720 ? '2500000' : '900000') }) } ]; }; window.webapis.avplay.getCurrentStreamInfo = function(){ return [ { index: 0, type: 'VIDEO', extra_info: JSON.stringify({ fourCC: 'H264', Width: '1920', Height: '1080', Bit_rate: '5000000' }) } ]; }; FL.player.play({playlist:[{id:'tot-test', name:'Canal Total Dinamico', country:'br', languages:[], streams:['https://cdn.example/tot/live.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player total track dinamico');
  await sleep(300);
  const tot0 = await ev("({live: FL.player.getDiagnostics().live, src: document.getElementById('pl-src').textContent})");
  await ev("window.__totHeight = 480; window.webapis.avplay._listener.onevent('PLAYER_MSG_RESOLUTION_CHANGED', ''); true");
  await sleep(450);
  const tot1 = await ev("({live: FL.player.getDiagnostics().live, src: document.getElementById('pl-src').textContent, tele: FL.player.getDiagnostics().liveTelemetry})");
  check('getTotalTrackInfo com 1 faixa de video dinamica atualiza a transmissao mesmo com getCurrentStreamInfo preso (origem faixas)', tot0.live && tot0.live.quality === '1080p' && tot0.live.origin === 'avplay' && tot1.live && tot1.live.quality === '480p' && tot1.live.width === 854 && tot1.live.height === 480 && tot1.live.origin === 'faixas' && tot1.src === 'Source 1 of 1 • 480p' && tot1.tele && tot1.tele.variants.length === 1 && tot1.tele.variants[0].height === 480, { before: tot0.live, after: tot1.live, src: tot1.src, variants: tot1.tele && tot1.tele.variants });
  await exitPlayer();
  await sleep(200);
  await ev("delete window.webapis.avplay.getCurrentStreamInfo; delete window.webapis.avplay.getTotalTrackInfo; delete window.__totHeight; true");

  // getVideoBitrate devolvendo kbps (2500 = 2,5 Mbps): converte e mapeia para a variante 720p/2,5 Mbps
  await ev("window.webapis.avplay.getTotalTrackInfo = function(){ return [ { index: 0, type: 'VIDEO', extra_info: JSON.stringify({ fourCC: 'H264', Width: '1920', Height: '1080', Bit_rate: '5000000' }) }, { index: 1, type: 'VIDEO', extra_info: JSON.stringify({ fourCC: 'H264', Width: '1280', Height: '720', Bit_rate: '2500000' }) }, { index: 2, type: 'VIDEO', extra_info: JSON.stringify({ fourCC: 'H264', Width: '854', Height: '480', Bit_rate: '900000' }) } ]; }; window.webapis.avplay.getCurrentStreamInfo = function(){ return [ { index: 0, type: 'VIDEO', extra_info: JSON.stringify({ fourCC: 'H264', Width: '1920', Height: '1080', Bit_rate: '5000000' }) } ]; }; window.webapis.avplay.getVideoBitrate = function(){ return 2500; }; FL.player.play({playlist:[{id:'kbps-test', name:'Canal Bitrate Kbps', country:'br', languages:[], streams:['https://cdn.example/kbps/live.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player bitrate kbps');
  await ev("window.webapis.avplay._listener.onevent('PLAYER_MSG_BITRATE_CHANGE', ''); true");
  await sleep(1300);
  const kb1 = await ev("({live: FL.player.getDiagnostics().live, src: document.getElementById('pl-src').textContent})");
  check('getVideoBitrate em kbps (2500) e convertido e mapeado para a variante 720p/2,5 Mbps (origem banda)', kb1.live && kb1.live.quality === '720p' && kb1.live.width === 1280 && kb1.live.height === 720 && kb1.live.bitrate === 2500000 && kb1.live.origin === 'banda' && kb1.src === 'Source 1 of 1 • 720p', { live: kb1.live, src: kb1.src });
  await exitPlayer();
  await sleep(200);
  await ev("delete window.webapis.avplay.getVideoBitrate; delete window.webapis.avplay.getTotalTrackInfo; delete window.webapis.avplay.getCurrentStreamInfo; true");

  // stream com uma unica faixa de audio e uma legenda: Audio some, Legenda aparece (acoes independentes)
  await ev("window.webapis.avplay.getTotalTrackInfo = function(){ return [ { index: 0, type: 'VIDEO', extra_info: '{fourCC:\"H264\",Width:\"1280\",Height:\"720\",Bit_rate:\"1500000\"}' }, { index: 1, type: 'AUDIO', extra_info: JSON.stringify({ fourCC: 'AACL', language: 'pt', channels: '2', sample_rate: '48000', bit_rate: '128000' }) }, { index: 2, type: 'TEXT', extra_info: JSON.stringify({ track_num: '0', track_lang: 'spa', subtitle_type: '0', fourCC: 'TTML' }) } ]; }; window.webapis.avplay.getCurrentStreamInfo = function(){ return [ { index: 0, type: 'VIDEO', extra_info: '{fourCC:\"H264\",Width:\"1280\",Height:\"720\",Bit_rate:\"1500000\"}' }, { index: 1, type: 'AUDIO', extra_info: JSON.stringify({ fourCC: 'AACL', language: 'pt', channels: '2', sample_rate: '48000', bit_rate: '128000' }) } ]; }; FL.player.play({playlist:[{id:'one-audio-test', name:'Canal Uma Faixa', country:'br', languages:[], streams:['https://cdn.example/one-audio/live.m3u8'], youtube:[], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player uma faixa');
  await sleep(300);
  const avail1 = await ev("({audioHidden: document.getElementById('pl-act-audio').classList.contains('hidden'), subHidden: document.getElementById('pl-act-sub').classList.contains('hidden')})");
  check('stream com 1 faixa de audio esconde Audio e mantem Legenda visivel', avail1.audioHidden && !avail1.subHidden, avail1);
  await press('info');
  await sleep(220);
  const oneDiag = await ev("({text: document.getElementById('pl-diag').textContent, tracks: FL.player.getDiagnostics().audioTracksCount, hidden: document.getElementById('pl-diag').classList.contains('hidden')})");
  check('canal com 1 faixa estereo mostra Faixas 1 de audio / 1 de legenda e Audio estereo (2 ch) no diagnostico', !oneDiag.hidden && oneDiag.tracks === 1 && oneDiag.text.indexOf('Tracks1 audio • 1 subtitle') >= 0 && oneDiag.text.indexOf('AACL • 128 kbps • stereo (2 ch) • pt') >= 0, { tracks: oneDiag.tracks, hasFaixas: oneDiag.text.indexOf('1 audio') >= 0, hasEstereo: oneDiag.text.indexOf('stereo (2 ch)') >= 0 });
  await press('back');
  await sleep(180);
  await press('right'); // Favoritar
  await sleep(100);
  await press('right'); // Dormir
  await sleep(100);
  await press('right'); // pula Audio -> Legenda
  await sleep(150);
  const nav1 = await ev("({sub: document.getElementById('pl-act-sub').classList.contains('focused'), audio: document.getElementById('pl-act-audio').classList.contains('focused'), info: document.getElementById('pl-act-info').classList.contains('focused')})");
  await press('right'); // Legenda -> Info
  await sleep(150);
  const nav2 = await ev("({info: document.getElementById('pl-act-info').classList.contains('focused'), sub: document.getElementById('pl-act-sub').classList.contains('focused')})");
  check('◀ ▶ com Audio oculto vai de Dormir para Legenda e depois Info', nav1.sub && !nav1.audio && !nav1.info && nav2.info && !nav2.sub, { nav1, nav2 });
  await exitPlayer();
  await sleep(200);
  await ev("delete window.webapis.avplay.getCurrentStreamInfo; delete window.webapis.avplay.getTotalTrackInfo; true");

  /* ---------- radio: assets lazy em lista/player, economico sem downloads, bitrate/codec ---------- */
  // eco ligado antes de entrar no modo Radio: nem logos-radio.js nem radio-meta.js sao baixados
  await ev("FL.settings.set('eco', true); true");
  await focusSel('[data-fid="mode-radio"]');
  await press('enter');
  await waitFor("__famelack.state.mode === 'radio' && __famelack.state.view === 'home'", 6000, 'modo radio eco');
  await sleep(500);
  const rm0 = await ev("({logos: typeof window.FL_LOGOS_RADIO, meta: typeof window.FL_RADIO_META})");
  check('radio em modo economico nao baixa logos-radio.js nem radio-meta.js', rm0.logos === 'undefined' && rm0.meta === 'undefined', rm0);

  await focusSel('[data-fid="nav-categories"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'categories' && document.querySelector('#content .cat-card')", 8000, 'categorias radio eco');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-rock\"]'), {scroll:true}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 500 && document.querySelectorAll('#ch-grid .ch-card').length", 25000, 'lista rock eco');
  await sleep(400);
  const rm1 = await ev("(function(){ var L=__famelack.state.list; return {logos: typeof window.FL_LOGOS_RADIO, meta: typeof window.FL_RADIO_META, tiles: document.querySelectorAll('#ch-grid .tile').length, imgs: document.querySelectorAll('#ch-grid img.tile-img').length, badges: document.querySelectorAll('#ch-grid .card-meta .q').length, fids: Array.from(document.querySelectorAll('#list-tools .tool-chip')).map(function(b){return b.getAttribute('data-fid');}), q: L.q, sort: L.sort, view: L.view.length, total: L.channels.length}; })()");
  check('modo economico no radio: lista sem logos, sem mapa de bitrate e sem chips de bitrate', rm1.logos === 'undefined' && rm1.meta === 'undefined' && rm1.tiles >= 3 && rm1.imgs === 0 && rm1.badges === 0 && rm1.fids.indexOf('lf-128') < 0 && rm1.fids.indexOf('ls-bitrate') < 0 && rm1.fids.indexOf('ls-az') >= 0 && rm1.q === 'all' && rm1.sort === 'default' && rm1.view === rm1.total, rm1);

  // desligar eco em Ajustes (modo radio): nada baixa ali; ao abrir a lista de novo os dois mapas carregam
  await focusSel('[data-fid="nav-settings"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'settings'", 5000, 'ajustes no radio');
  await sleep(200);
  await focusSel('[data-fid="set-eco"]');
  await press('enter');
  await sleep(250);
  const rm2a = await ev("({eco: FL.settings.get('eco'), anim: FL.settings.get('animations'), logos: typeof window.FL_LOGOS_RADIO, meta: typeof window.FL_RADIO_META})");
  check('desligar o economico em Ajustes nao baixa nada sozinho; so a proxima tela com cartoes carrega', rm2a.eco === false && rm2a.anim === false && rm2a.logos === 'undefined' && rm2a.meta === 'undefined', rm2a);
  await ev("FL.settings.set('animations', true); true");

  await focusSel('[data-fid="nav-categories"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'categories' && document.querySelector('#content .cat-card')", 8000, 'categorias radio pos-eco');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-rock\"]'), {scroll:true}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 500 && document.querySelectorAll('#ch-grid .ch-card').length", 25000, 'lista rock normal');
  await waitFor("typeof window.FL_LOGOS_RADIO === 'object' && typeof window.FL_RADIO_META === 'object' && window.FL_RADIO_META && window.FL_RADIO_META.radio", 12000, 'assets radio pos-eco');
  await waitFor("document.querySelectorAll('#ch-grid .tile-has-logo').length >= 1 && document.querySelectorAll('#ch-grid .card-meta .q').length >= 1", 8000).catch(() => {});
  await sleep(300);
  const rm2 = await ev("({eco: FL.settings.get('eco'), logosKeys: Object.keys(window.FL_LOGOS_RADIO || {}).length, metaKeys: Object.keys((window.FL_RADIO_META && window.FL_RADIO_META.radio) || {}).length, hasLogo: document.querySelectorAll('#ch-grid .tile-has-logo').length, badges: document.querySelectorAll('#ch-grid .card-meta .q').length, fids: Array.from(document.querySelectorAll('#list-tools .tool-chip')).map(function(b){return b.getAttribute('data-fid');})})");
  check('ao abrir a lista com o economico desligado: logos-radio.js e radio-meta.js carregam e os cards ganham logos/bitrate', rm2.eco === false && rm2.logosKeys > 8000 && rm2.metaKeys > 5000 && rm2.hasLogo >= 1 && rm2.badges >= 1 && rm2.fids.indexOf('lf-128') >= 0 && rm2.fids.indexOf('ls-bitrate') >= 0, rm2);

  // filtro 128k+ e ordem por bitrate
  await focusSel('[data-fid="lf-128"]');
  await press('enter');
  await waitFor("__famelack.state.list.q === '128' && document.querySelectorAll('#ch-grid .ch-card').length", 5000, 'filtro radio 128k');
  await sleep(250);
  const rf1 = await ev("(function(){ var L=__famelack.state.list; return {q:L.q, view:L.view.length, total:L.channels.length, all128:L.view.every(function(c){return FL.api.radioBitrate(c)>=128;}), badges: document.querySelectorAll('#ch-grid .card-meta .q').length, sub: document.getElementById('view-sub').textContent, fid: FL.nav.currentFid(), active: document.querySelector('[data-fid=\"lf-128\"]').classList.contains('active')}; })()");
  check('filtro 128k+ reduz a lista de radio, todos com bitrate >= 128 e foco no chip', rf1.q === '128' && rf1.view < rf1.total && rf1.view > 0 && rf1.all128 && rf1.badges >= 1 && rf1.sub.indexOf(' of ') >= 0 && rf1.fid === 'lf-128' && rf1.active, rf1);
  await focusSel('[data-fid="ls-bitrate"]');
  await press('enter');
  await sleep(300);
  const rf2 = await ev("(function(){ var L=__famelack.state.list; var b=L.view.map(function(c){return FL.api.radioBitrate(c);}); return {sort:L.sort, first:b[0], last:b[b.length-1], ok: b.length>1 && b[0]>=b[b.length-1] && b[0]>=b[1], fid:FL.nav.currentFid()}; })()");
  check('ordem Bitrate deixa as radios de maior bitrate primeiro', rf2.sort === 'bitrate' && rf2.ok && rf2.first >= 128 && rf2.fid === 'ls-bitrate', rf2);
  await focusSel('[data-fid="lf-all"]');
  await press('enter');
  await sleep(200);
  await focusSel('[data-fid="ls-default"]');
  await press('enter');
  await sleep(300);
  const rf3 = await ev("({q:__famelack.state.list.q, sort:__famelack.state.list.sort, same: __famelack.state.list.view.length === __famelack.state.list.channels.length})");
  check('radio: Todos + Padrão restauram a lista completa', rf3.q === 'all' && rf3.sort === 'default' && rf3.same, rf3);

  // painel de fontes no player de radio mostra codec/bitrate por fonte
  const rMetaCh = await ev("(function(){ var L=__famelack.state.list; var cands=L.channels.filter(function(c){ return c.streams.length && FL.api.radioMetaOf(c); }); for (var i=0;i<cands.length;i++){ var c=cands[i]; var st=c.streams[0]; if (!/fail|dead|offline|invalid/i.test(st)) { var m=FL.api.radioMetaOf(c); var ch={id:c.id, name:'Rádio Meta', country:'br', languages:[], streams:[st], youtube:[]}; window.__radioMetaTest = { text: FL.api.radioMetaText(m), stream: st }; FL.player.play({playlist:[ch], index:0, mode:'radio', context:'Teste'}); return { id:c.id, text: FL.api.radioMetaText(m), stream: st, meta: m }; } } return null; })()");
  check('existe radio de teste com metadado de bitrate/codec', !!rMetaCh && rMetaCh.text.length > 0, rMetaCh);
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player radio meta');
  await sleep(300);
  await press('enter');
  await waitFor("!document.getElementById('pl-sources').classList.contains('hidden')", 4000, 'painel fontes radio');
  await sleep(200);
  const rp1 = await ev("({badge: document.querySelector('#pl-src-list .pl-src-item .q') ? document.querySelector('#pl-src-list .pl-src-item .q').textContent : '', footer: document.getElementById('pl-src').textContent, items: document.querySelectorAll('#pl-src-list .pl-src-item').length})");
  check('painel de fontes e rodape da radio mostram bitrate/codec da fonte', rp1.items === 1 && rp1.badge === rMetaCh.text && rp1.footer.indexOf(rMetaCh.text) >= 0, { rp1, expected: rMetaCh.text });
  await exitPlayer();
  await sleep(200);

  // radio HTML5: audio anterior e pausado/limpo antes do play do proximo
  await ev("window.__audMark = window.__mockLog.length; FL.player.play({playlist:[{id:'ra-test', name:'Rádio A', country:'br', languages:[], streams:['https://cdn.example/radio-a.mp3'], youtube:[], geo:false},{id:'rb-test', name:'Rádio B', country:'br', languages:[], streams:['https://cdn.example/radio-b.mp3'], youtube:[], geo:false}], index:0, mode:'radio', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && window.__mockLog.slice(window.__audMark).some(function(l){return l.indexOf('audio.play https://cdn.example/radio-a.mp3') === 0;})", 6000, 'audio radio A');
  await sleep(200);
  await press('chup');
  await waitFor("document.getElementById('pl-title').textContent === 'Rádio B' && window.__mockLog.slice(window.__audMark).some(function(l){return l.indexOf('audio.play https://cdn.example/radio-b.mp3') === 0;})", 8000, 'audio radio B');
  await sleep(200);
  const audSeq = await ev("(function(){ var s = window.__mockLog.slice(window.__audMark); var pause = s.indexOf('audio.pause'); var playA = s.findIndex(function(l){return l.indexOf('audio.play https://cdn.example/radio-a.mp3') === 0;}); var playB = s.findIndex(function(l){return l.indexOf('audio.play https://cdn.example/radio-b.mp3') === 0;}); return {pause:pause, playA:playA, playB:playB, seq:s, active:FL.player.isActive(), title:document.getElementById('pl-title').textContent}; })()");
  check('radio HTML5: ao alternar, o audio anterior e pausado/limpo antes do novo play', audSeq.playA >= 0 && audSeq.pause > audSeq.playA && audSeq.playB > audSeq.pause && audSeq.active && audSeq.title === 'Rádio B', { pause: audSeq.pause, playA: audSeq.playA, playB: audSeq.playB, seq: audSeq.seq.slice(0, 8) });
  await exitPlayer();
  await sleep(200);

  /* ---------- YouTube: hedge, Piped, cache/negativo/force, clearCache ---------- */
  await ev("window.__nativeFetch = window.fetch; window.__jsonRes = window.__jsonRes || function(obj){ return Promise.resolve({ ok:true, status:200, json:function(){ return Promise.resolve(obj); } }); }; window.__rej = window.__rej || function(m){ return Promise.reject(new Error(m || 'net')); }; true");
  const ytSeed = async (withPiped = true) => {
    await ev("(function(){ FL.yt.clearCache(); FL_CONFIG.ytResolver = true; window.__fetchImpl = function(){ return window.__rej('unexpected'); }; window.fetch = function(url, opts){ window.__fetchCalls.push(String(url)); return window.__fetchImpl(String(url), opts); }; localStorage.setItem('flyt:v1:instances', JSON.stringify({ t: Date.now(), entries: [{ provider: 'invidious', host: 'inv-a.test' }, { provider: 'invidious', host: 'inv-b.test' }] })); window.__fetchCalls = []; return true; })()");
    if (withPiped) await ev("localStorage.setItem('flyt:v1:piped', JSON.stringify({ t: Date.now(), entries: [{ provider: 'piped', host: 'pipe-c.test' }] })); true");
    else await ev("localStorage.removeItem('flyt:v1:piped'); true");
    await sleep(60);
  };
  await ytSeed(false);
  await ev("window.__fetchImpl = function(url){ return window.__jsonRes({ title:'Video Teste', hlsUrl:'/hls/live.m3u8', liveNow:true }); }; true");
  const yt1 = await ev("FL.yt.resolve('vid00000001').then(function(r){ return { r: r ? { instance:r.instance, provider:r.provider, sources:r.sources.length, cached:r.cached, hedged:r.hedged, ms:r.ms } : null, calls: window.__fetchCalls.slice() }; })");
  check('YouTube: resolve usa Invidious, devolve metadados e fixa a instancia preferida', yt1.r && yt1.r.instance === 'inv-a.test' && yt1.r.provider === 'invidious' && yt1.r.sources === 1 && yt1.r.cached === false && yt1.r.hedged === false && yt1.r.ms >= 0 && yt1.calls.length === 1 && yt1.calls[0].indexOf('inv-a.test/api/v1/videos/vid00000001') >= 0, yt1);
  check('YouTube: quando o Invidious resolve, a lista do Piped nao e buscada', yt1.calls.every(function(u){ return u.indexOf('pipe-c.test') < 0 && u.indexOf('piped-instances') < 0; }), yt1.calls);
  const ytc1 = await ev("FL.yt.resolve('vid00000001').then(function(r){ return { cached: r.cached, calls: window.__fetchCalls.length, instance: r.instance }; })");
  check('YouTube: segunda resolucao do mesmo video vem do cache sem rede', ytc1.cached === true && ytc1.calls === yt1.calls.length && ytc1.instance === 'inv-a.test', ytc1);
  const yt2 = await ev("(function(){ window.__fetchCalls = []; return FL.yt.resolve('vid00000002').then(function(r){ return { instance:r.instance, first: window.__fetchCalls[0] || '', n: window.__fetchCalls.length }; }); })()");
  check('YouTube: instancia preferida e tentada primeiro no proximo video', yt2.instance === 'inv-a.test' && yt2.first.indexOf('inv-a.test') >= 0, yt2);
  const state1 = await ev("FL.yt._state()");
  check('YouTube: preferencia persistida como provedor|host', state1.preferred === 'invidious|inv-a.test' && state1.provider === 'invidious', { preferred: state1.preferred, provider: state1.provider });

  // falha de transporte -> proxima instancia + cooldown
  await ytSeed();
  await ev("window.__fetchImpl = function(url){ if (url.indexOf('inv-a.test') >= 0) return window.__rej('net'); return window.__jsonRes({ title:'B', hlsUrl:'/hls/b.m3u8', liveNow:true }); }; true");
  const yt2a = await ev("FL.yt.resolve('vid00000003').then(function(r){ return { instance:r.instance, provider:r.provider, cooldown: FL.yt._state().cooldown['invidious|inv-a.test'] || 0, now: Date.now() }; })");
  check('YouTube: falha de transporte cai para a proxima instancia e poe a primeira em cooldown', yt2a.instance === 'inv-b.test' && yt2a.provider === 'invidious' && yt2a.cooldown > yt2a.now, yt2a);
  const yt2b = await ev("(function(){ window.__fetchCalls = []; return FL.yt.resolve('vid00000004').then(function(r){ return { instance:r.instance, calls:window.__fetchCalls.slice(), preferred: FL.yt._state().preferred }; }); })()");
  check('YouTube: instancia em cooldown nao e tentada de novo e a boa vira preferida', yt2b.instance === 'inv-b.test' && yt2b.calls.every(function(u){return u.indexOf('inv-a.test') < 0;}) && yt2b.calls[0].indexOf('inv-b.test') >= 0, yt2b);

  // hedge: primeira lenta, segunda responde antes
  await ytSeed();
  await ev("window.__abortedA = false; window.__fetchImpl = function(url, opts){ if (url.indexOf('inv-a.test') >= 0) { return new Promise(function(resolve, reject){ var t = setTimeout(function(){ resolve({ ok:true, status:200, json:function(){ return Promise.resolve({ title:'A', hlsUrl:'/hls/a.m3u8', liveNow:true }); } }); }, 5000); if (opts && opts.signal) opts.signal.addEventListener('abort', function(){ clearTimeout(t); window.__abortedA = true; reject(new Error('aborted')); }); }); } if (url.indexOf('inv-b.test') >= 0) { return new Promise(function(resolve){ setTimeout(function(){ resolve({ ok:true, status:200, json:function(){ return Promise.resolve({ title:'B', hlsUrl:'/hls/b.m3u8', liveNow:true }); } }); }, 80); }); } return window.__rej('net'); }; true");
  const hedge = await ev("(function(){ var t0 = Date.now(); return FL.yt.resolve('vid00000005').then(function(r){ return { instance: r && r.instance, hedged: !!(r && r.hedged), ms: Date.now() - t0, abortedA: window.__abortedA, ncalls: window.__fetchCalls.length }; }); })()");
  check('YouTube hedge: instancia lenta nao bloqueia; a segunda em paralelo vence e a lenta e abortada', hedge.instance === 'inv-b.test' && hedge.hedged === true && hedge.ms < 3500 && hedge.abortedA === true, hedge);

  // Piped como provedor secundario: lista publica do Piped so e buscada agora (fase 2)
  await ytSeed(false);
  await ev("window.__fetchImpl = function(url){ if (url.indexOf('inv-a.test') >= 0 || url.indexOf('inv-b.test') >= 0) return window.__rej('net'); if (url.indexOf('piped-instances') >= 0) return window.__jsonRes([{ api_url:'https://pipe-c.test', name:'pipe-c' }]); if (url.indexOf('pipe-c.test') >= 0) return window.__jsonRes({ title:'Piped Video', livestream:true, videoStreams:[{ url:'https://cdn.piped.test/v720.mp4', mimeType:'video/mp4', height:720, bitrate:1200000, videoOnly:false },{ url:'https://cdn.piped.test/only.mp4', mimeType:'video/mp4', height:1080, videoOnly:true }] }); return window.__rej('unexpected'); }; true");
  const ytP = await ev("FL.yt.resolve('vid00000006').then(function(r){ return r ? { provider:r.provider, instance:r.instance, sources:r.sources, title:r.title, calls: window.__fetchCalls.slice() } : null; })");
  check('YouTube Piped: quando Invidious falha, busca a lista Piped, instancia responde e vira fonte MP4', ytP && ytP.provider === 'piped' && ytP.instance === 'pipe-c.test' && ytP.sources.length === 1 && ytP.sources[0].kind === 'progressive' && ytP.sources[0].url.indexOf('v720.mp4') >= 0 && ytP.calls.some(function(u){ return u.indexOf('piped-instances') >= 0; }), ytP);

  // extracao vazia -> cache negativo curto; force ignora; clearCache limpa tudo
  await ytSeed();
  await ev("window.__fetchImpl = function(url){ return window.__jsonRes({ title:'Sem stream' }); }; true");
  const ytNeg = await ev("FL.yt.resolve('vid00000007').then(function(r){ return { r: r, calls: window.__fetchCalls.length }; })");
  const afterNeg = await ev("(function(){ var n = window.__fetchCalls.length; return FL.yt.resolve('vid00000007').then(function(r){ return { r: r, cachedCalls: window.__fetchCalls.length - n }; }); })()");
  check('YouTube: falha total guarda cache negativo curto e evita nova rede', ytNeg.r === null && ytNeg.calls >= 1 && afterNeg.r === null && afterNeg.cachedCalls === 0, { neg: ytNeg, after: afterNeg });
  await ev("window.__fetchImpl = function(url){ return window.__jsonRes({ title:'Ok', hlsUrl:'/hls/x.m3u8', liveNow:true }); }; true");
  const ytForce = await ev("FL.yt.resolve('vid00000007', {force:true}).then(function(r){ return r ? { instance:r.instance, sources:r.sources.length } : null; })");
  check('YouTube: force (Tentar novamente) ignora o cache negativo e resolve de novo', ytForce && ytForce.instance === 'inv-a.test' && ytForce.sources === 1, ytForce);
  const ytClear = await ev("FL.yt.clearCache(); ({ pref: FL.yt._state().preferred, lsPref: localStorage.getItem('flyt:v1:preferred'), lsInst: localStorage.getItem('flyt:v1:instances') })");
  check('YouTube: clearCache limpa preferencia, listas e caches salvos', ytClear.pref === '' && ytClear.lsPref === null && ytClear.lsInst === null, ytClear);
  await ev("if (window.__nativeFetch) { window.fetch = window.__nativeFetch; delete window.__nativeFetch; } true");

  // diagnostico com resolvedor do YouTube (stub) mostra provedor/instancia/tempo/hedge
  await ev("FL_CONFIG.ytResolver = true; window.__ytRealResolve = FL.yt.resolve; FL.yt.resolve = function(id){ return Promise.resolve({ videoId:id, provider:'invidious', instance:'inv-x', ms:321, hedged:true, cached:false, live:true, sources:[{kind:'hls', url:'https://yt.mock/live/' + id + '/master.m3u8'}] }); }; true");
  await ev("FL.player.play({playlist:[{id:'yt-diag-test', name:'YT Diag', country:'br', languages:[], streams:[], youtube:['https://www.youtube-nocookie.com/embed/DIAGTEST123'], geo:false}], index:0, mode:'tv', context:'Teste'}); true");
  await waitFor("FL.player.isActive() && document.getElementById('pl-spinner').classList.contains('hidden')", 8000, 'player yt diag');
  await press('info');
  await sleep(250);
  const ytd = await ev("({text: document.getElementById('pl-diag').textContent, lr: FL.player.getDiagnostics().lastResolve})");
  check('diagnostico mostra provedor, instancia, tempo e hedge da resolucao do YouTube', ytd.lr && ytd.lr.ok && ytd.lr.provider === 'invidious' && ytd.lr.instance === 'inv-x' && ytd.lr.ms === 321 && ytd.lr.hedged === true && ytd.text.indexOf('inv-x') >= 0 && ytd.text.indexOf('321 ms') >= 0, { lr: ytd.lr, hasInv: ytd.text.indexOf('inv-x') >= 0 });
  await exitPlayer();
  await sleep(250);
  await ev("FL.yt.resolve = window.__ytRealResolve; delete window.__ytRealResolve; FL_CONFIG.ytResolver = false; true");

  /* ---------- limpar dados (favoritos/historico, cache, restaurar padroes, apagar tudo) ---------- */
  await focusSel('[data-fid="nav-settings"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'settings'", 5000, 'ajustes para limpar');
  await sleep(250);
  await ev("(function(){ var ch={id:'clear-test', name:'Canal Limpar', country:'br', languages:[], streams:['https://cdn.example/clear.m3u8'], youtube:[], geo:false}; FL.store.toggleFavorite('tv', ch); FL.store.pushRecent('tv', ch); FL.store.setLastSource('tv','clear-test','u:https://cdn.example/clear.m3u8'); return true; })()");
  await focusSel('[data-fid="set-clearFav"]');
  await press('enter');
  await sleep(250);
  const c1 = await ev("({dialog: __famelack.state.dialog, title: document.querySelector('#dialog-root h2').textContent, fid: FL.nav.currentFid()})");
  check('Limpar favoritos pede confirmacao com foco em Cancelar', c1.dialog === 'confirm' && c1.title.indexOf('Clear favorites') >= 0 && c1.fid === 'dlg-cancel', c1);
  await press('back');
  await sleep(250);
  const c2 = await ev("({dialog: __famelack.state.dialog, favs: FL.store.favorites('tv').length, fid: FL.nav.currentFid()})");
  check('Cancelar no dialogo mantem favoritos e devolve o foco', !c2.dialog && c2.favs === 1 && c2.fid === 'set-clearFav', c2);
  await press('enter');
  await sleep(200);
  await press('right');
  await sleep(150);
  await press('enter');
  await sleep(300);
  const c3 = await ev("({dialog: __famelack.state.dialog, favs: FL.store.favorites('tv').length, recents: FL.store.recent('tv').length, last: localStorage.getItem('fl:v1:lastsource'), toast: document.getElementById('app-toast').textContent, fid: FL.nav.currentFid()})");
  check('confirmar limpa favoritos, recentes e ultima fonte e mostra toast', !c3.dialog && c3.favs === 0 && c3.recents === 0 && c3.last === null && c3.toast.indexOf('Favorites and history cleared') >= 0 && c3.fid === 'set-clearFav', c3);

  // limpar cache
  await ev("localStorage.setItem('flcache:v1:fake-test', '{\"t\":1,\"d\":{}}'); localStorage.setItem('flyt:v1:preferred', '{\"host\":\"x\"}'); true");
  await focusSel('[data-fid="set-clearCache"]');
  await press('enter');
  await sleep(200);
  await press('right');
  await press('enter');
  await sleep(300);
  const c4 = await ev("({dialog: __famelack.state.dialog, fake: localStorage.getItem('flcache:v1:fake-test'), ytPref: localStorage.getItem('flyt:v1:preferred'), ytStatePref: FL.yt._state().preferred, toast: document.getElementById('app-toast').textContent, fid: FL.nav.currentFid()})");
  check('limpar cache apaga flcache/flyt e mostra toast sem sair de Ajustes', !c4.dialog && c4.fake === null && c4.ytPref === null && c4.ytStatePref === '' && c4.toast.indexOf('Cache cleared') >= 0 && c4.fid === 'set-clearCache', c4);

  // restaurar padroes
  await ev("FL.settings.set('language', 'pt'); FL.settings.set('bufferPreset', 'rapido'); FL.settings.set('animations', false); true");
  await sleep(150);
  await focusSel('[data-fid="set-resetSettings"]');
  await press('enter');
  await sleep(200);
  await press('right');
  await press('enter');
  await sleep(300);
  const c5 = await ev("({preset: FL.settings.get('bufferPreset'), play: FL_CONFIG.bufferPlaySec, resume: FL_CONFIG.bufferResumeSec, anim: FL.settings.get('animations'), noAnim: document.documentElement.classList.contains('no-anim'), saved: localStorage.getItem('fl:v1:settings'), toast: document.getElementById('app-toast').textContent, fid: FL.nav.currentFid(), lang: FL.i18n.get(), htmlLang: document.documentElement.lang, title: document.getElementById('view-title').textContent, sideHome: document.querySelector('[data-fid=\"nav-home\"] span').textContent})");
  check('Restaurar ajustes padrao volta buffer/animacoes/idioma (ingles)/FL_CONFIG e remove o storage', c5.preset === 'padrao' && c5.play === 4 && c5.resume === 10 && c5.anim === true && !c5.noAnim && c5.saved === null && c5.lang === 'en' && c5.htmlLang === 'en' && c5.title === 'Settings' && c5.sideHome === 'Home' && c5.toast.indexOf('Settings restored') >= 0 && c5.fid === 'set-resetSettings', c5);

  // apagar tudo
  await ev("(function(){ var ch={id:'wipe-test', name:'Canal Wipe', country:'br', languages:[], streams:['https://cdn.example/wipe.m3u8'], youtube:[], geo:false}; FL.store.toggleFavorite('tv', ch); localStorage.setItem('flcache:v1:fake-wipe', '{}'); localStorage.setItem('flyt:v1:instances', '{}'); FL.settings.set('language', 'es'); FL.settings.set('bufferPreset', 'folgado'); return true; })()");
  await sleep(150);
  await focusSel('[data-fid="set-wipeAll"]');
  await press('enter');
  await sleep(200);
  await press('right');
  await press('enter');
  await sleep(320);
  const c6 = await ev("({dialog: __famelack.state.dialog, favs: FL.store.favorites('tv').length, fake: localStorage.getItem('flcache:v1:fake-wipe'), ytInst: localStorage.getItem('flyt:v1:instances'), saved: localStorage.getItem('fl:v1:settings'), preset: FL.settings.get('bufferPreset'), toast: document.getElementById('app-toast').textContent, fid: FL.nav.currentFid(), lang: FL.i18n.get(), htmlLang: document.documentElement.lang, sideHome: document.querySelector('[data-fid=\"nav-home\"] span').textContent})");
  check('Apagar todos os dados remove favoritos, cache, caches do YouTube e ajustes e volta ao ingles', !c6.dialog && c6.favs === 0 && c6.fake === null && c6.ytInst === null && c6.saved === null && c6.preset === 'padrao' && c6.lang === 'en' && c6.htmlLang === 'en' && c6.sideHome === 'Home' && c6.toast.indexOf('All data erased') >= 0 && c6.fid === 'set-wipeAll', c6);
  await shot('27-settings-dados');

  /* ---------- boot limpo: carregamento lazy de logos/qualidade (TV) e radio ---------- */
  await reloadWith(MOCK_NO_YT, 'reload boot limpo (lazy)');
  const bootLazy = await ev("({l: typeof window.FL_LOGOS, q: typeof window.FL_QUALITY, rl: typeof window.FL_LOGOS_RADIO, rm: typeof window.FL_RADIO_META, statics: Array.from(document.scripts).map(function(s){return s.getAttribute('src') || '';}).filter(function(s){return /logos|quality|radio-meta/.test(s);})})");
  check('boot TV limpo: nenhum mapa pesado e carregado antes de precisar (sem scripts estaticos)', bootLazy.l === 'undefined' && bootLazy.q === 'undefined' && bootLazy.rl === 'undefined' && bootLazy.rm === 'undefined' && bootLazy.statics.length === 0, bootLazy);

  // liga o modo economico em Ajustes e abre Noticias (TV): quality carrega (badges), logos.js nao
  await focusSel('[data-fid="nav-settings"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'settings'", 5000, 'ajustes boot limpo');
  await sleep(200);
  await focusSel('[data-fid="set-eco"]');
  await press('enter');
  await sleep(250);
  await focusSel('[data-fid="nav-categories"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'categories' && document.querySelector('#content .cat-card')", 8000, 'categorias boot limpo');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-news\"]'), {scroll:true}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 0 && document.querySelectorAll('#ch-grid .ch-card').length", 25000, 'lista news boot limpo');
  await waitFor("typeof window.FL_QUALITY === 'object' && document.querySelectorAll('#ch-grid .card-meta .q').length > 0", 8000, 'quality lazy em eco');
  await sleep(300);
  const ecoTv = await ev("({quality: typeof window.FL_QUALITY, logos: typeof window.FL_LOGOS, tiles: document.querySelectorAll('#ch-grid .tile').length, imgs: document.querySelectorAll('#ch-grid img.tile-img').length, badges: document.querySelectorAll('#ch-grid .card-meta .q').length, eco: document.documentElement.classList.contains('eco'), tools: document.querySelectorAll('#list-tools .tool-chip').length})");
  check('TV em modo economico: quality.js carrega sob demanda, logos.js nao e baixado e badges aparecem sem imagens', ecoTv.quality === 'object' && ecoTv.logos === 'undefined' && ecoTv.tiles >= 3 && ecoTv.imgs === 0 && ecoTv.badges >= 1 && ecoTv.eco && ecoTv.tools === 6, ecoTv);

  // desliga o economico e reabre Noticias: logos.js carrega sob demanda e os cards ganham logos
  await focusSel('[data-fid="nav-settings"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'settings'", 5000, 'ajustes boot limpo 2');
  await sleep(200);
  await focusSel('[data-fid="set-eco"]');
  await press('enter');
  await sleep(250);
  await focusSel('[data-fid="nav-categories"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'categories' && document.querySelector('#content .cat-card')", 8000, 'categorias boot limpo 2');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-news\"]'), {scroll:true}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 0 && document.querySelectorAll('#ch-grid .ch-card').length", 25000, 'lista news boot limpo 2');
  await waitFor("typeof window.FL_LOGOS === 'object' && typeof window.FL_QUALITY === 'object' && window.FL_LOGOS", 10000, 'logos lazy TV');
  await waitFor("document.querySelectorAll('#ch-grid .tile-has-logo').length >= 1 && document.querySelectorAll('#content .tile.logo-ok').length >= 1", 8000).catch(() => {});
  await sleep(300);
  const ecoTv2 = await ev("({logos: typeof window.FL_LOGOS, mapLogos: window.FL_LOGOS && window.FL_LOGOS.tv ? Object.keys(window.FL_LOGOS.tv).length : 0, quality: typeof window.FL_QUALITY, hasLogo: document.querySelectorAll('#ch-grid .tile-has-logo').length, ok: document.querySelectorAll('#content .tile.logo-ok').length, eco: document.documentElement.classList.contains('eco'), radioLogos: typeof window.FL_LOGOS_RADIO, radioMeta: typeof window.FL_RADIO_META})");
  check('TV ao desligar o economico: logos.js carrega sob demanda e os cards voltam a ter logos', ecoTv2.logos === 'object' && ecoTv2.mapLogos > 5500 && ecoTv2.quality === 'object' && ecoTv2.hasLogo >= 1 && ecoTv2.ok >= 1 && !ecoTv2.eco && ecoTv2.radioLogos === 'undefined' && ecoTv2.radioMeta === 'undefined', ecoTv2);

  // Radio: entrar no modo sem cartoes nao baixa nada; ao abrir uma lista carrega logos + meta
  await focusSel('[data-fid="mode-radio"]');
  await press('enter');
  await waitFor("__famelack.state.mode === 'radio' && __famelack.state.view === 'home'", 6000, 'radio home boot limpo');
  await sleep(500);
  const rHomeLazy = await ev("({rl: typeof window.FL_LOGOS_RADIO, rm: typeof window.FL_RADIO_META, tiles: document.querySelectorAll('#content .tile').length})");
  check('entrar no modo Radio sem cartoes nao baixa logos-radio.js nem radio-meta.js', rHomeLazy.rl === 'undefined' && rHomeLazy.rm === 'undefined', rHomeLazy);
  await focusSel('[data-fid="nav-categories"]');
  await press('enter');
  await waitFor("__famelack.state.view === 'categories' && document.querySelector('#content .cat-card')", 8000, 'categorias radio boot limpo');
  await ev("FL.nav.focus(document.querySelector('[data-fid=\"cat-rock\"]'), {scroll:true}); true");
  await press('enter');
  await waitFor("__famelack.state.view === 'list' && __famelack.state.list && __famelack.state.list.channels && __famelack.state.list.channels.length > 500 && document.querySelectorAll('#ch-grid .ch-card').length", 25000, 'lista rock boot limpo');
  await waitFor("typeof window.FL_LOGOS_RADIO === 'object' && typeof window.FL_RADIO_META === 'object' && window.FL_RADIO_META && window.FL_RADIO_META.radio", 12000, 'assets radio na lista');
  await sleep(300);
  const rListLazy = await ev("({logos: Object.keys(window.FL_LOGOS_RADIO || {}).length, meta: Object.keys((window.FL_RADIO_META && window.FL_RADIO_META.radio) || {}).length, badges: document.querySelectorAll('#ch-grid .card-meta .q').length})");
  check('assets de radio carregam so ao abrir a lista de radio', rListLazy.logos > 8000 && rListLazy.meta > 5000 && rListLazy.badges >= 1, rListLazy);

  /* ---------------------------------------------------- resumo */
  const mockLog = await ev('window.__mockLog');
  const keysReg = mockLog.filter((l) => l.startsWith('registerKey:')).length;
  check('registra teclas de midia/controle no Tizen', keysReg >= 8, keysReg + ' teclas');
  const cfgXml = readFileSync(join(HERE, '..', 'config.xml'), 'utf8');
  check('ChannelUp/ChannelDown registrados e privilegio tv.inputdevice declarado no config.xml', mockLog.indexOf('registerKey:ChannelUp') >= 0 && mockLog.indexOf('registerKey:ChannelDown') >= 0 && cfgXml.indexOf('privilege/tv.inputdevice') >= 0, { chUp: mockLog.indexOf('registerKey:ChannelUp') >= 0, chDown: mockLog.indexOf('registerKey:ChannelDown') >= 0, priv: cfgXml.indexOf('privilege/tv.inputdevice') >= 0 });
  check('sem excecoes JS', exceptions.length === 0, exceptions.slice(0, 5));
  check('sem erros no console', consoleErrors.length === 0, consoleErrors.slice(0, 5));

  const failed = results.filter((r) => !r.ok);
  console.log('\n==== ' + (results.length - failed.length) + '/' + results.length + ' verificacoes OK ====');
  if (failed.length) {
    console.log('FALHAS:');
    for (const f of failed) console.log(' - ' + f.name + (f.extra !== undefined ? ' :: ' + JSON.stringify(f.extra) : ''));
  }
  ws.close();
  await cleanup();
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error('ERRO NO TESTE:', err);
  await cleanup();
  process.exit(2);
}
