/* Famelack TV - configuracao */
(function () {
  'use strict';

  /*
   * ytResolver (padrao: true): toca canais do YouTube sem hospedagem propria.
   * O resolvedor (js/yt.js) consulta instancias publicas do Invidious e do Piped em corrida
   * hedge (ate 3 em paralelo, 4 hosts, 12 s), pega a URL HLS/MP4 do video e entrega para o
   * AVPlay/HTML5 do app. O botao "Tentar novamente" forca uma nova resolucao na hora. Se nao
   * houver stream, o canal mostra o erro amigavel (ou usa o helper abaixo, se configurado).
   * Defina false para ocultar os canais somente-YouTube do catalogo (sem tentativas). Este valor
   * e o padrao de fabrica: o toggle em Ajustes pode sobrescrever em runtime (fl:v1:settings).
   *
   * ytEmbedHelper: URL publica (https) opcional do helper/index.html (veja helper/README.md).
   * E um fallback por iframe para quando o app roda fora de file:// ou para quem prefere hospedar
   * a pagina. Vazio = sem fallback por iframe.
   */
  window.FL_CONFIG = window.FL_CONFIG || {
    ytResolver: true,
    ytEmbedHelper: ''
  };
  window.FL_VERSION = '1.13.0';
})();
