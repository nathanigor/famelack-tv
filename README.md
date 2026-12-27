# Famelack TV (Unofficial)

[Português](#português) · [English](#english)

---

## Português

App Tizen Web (`.wgt`) para assistir aos canais de TV ao vivo e rádios do [Famelack](https://famelack.com) em TVs Samsung, com interface pensada para o controle remoto.

> **Projeto não oficial — este não é o app oficial do Famelack.** O aplicativo oficial do Famelack é o **app Android disponível no [Google Play](https://play.google.com/store/apps/details?id=com.famelack.app)** (Famelack LLC). Este projeto não é afiliado, patrocinado nem endossado pelo Famelack ou pela Samsung. Ele não hospeda, grava, faz proxy ou redistribui streams: apenas lê o catálogo público do Famelack e tenta reproduzir as URLs informadas por ele. **A disponibilidade, a programação, a qualidade e a distribuição dos canais e rádios ficam a cargo do Famelack e dos servidores de origem.**

![Tela inicial](docs/screenshots/home.png)
![Player com diagnóstico aberto](docs/screenshots/player.png)
![Ajustes](docs/screenshots/settings.png)

### Visão geral

- **TV ao vivo:** canais do catálogo público do Famelack, organizados por categoria e país, com busca por nome.
- **Rádio:** estações do catálogo público do Famelack, com filtros por bitrate e ordenação.
- **Navegação para TV:** foco espacial próprio (D-pad), rolagem em blocos, retorno com histórico e foco restaurado.
- **Idiomas:** interface em **inglês (padrão)**, **português** e **espanhol**, com a opção **Idioma do app** como a primeira em Ajustes; a troca vale na hora, fica salva e também traduz categorias, nomes de países, idiomas de faixa, diagnóstico e mensagens do player. Os códigos de país aparecem com **3 letras** (ISO 3166-1 alpha-3, ex.: `BRA`) para não se confundirem com os códigos de idioma.
- **Player:** vídeo de TV no AVPlay (decodificação por hardware) com fallback HTML5; rádio em `<audio>` HTML5 ou AVPlay; troca de fonte, reconexão automática, watchdog e fallback entre fontes.
- **Fontes e qualidade:** painel de fontes para trocar de URL na hora, qualidade real da transmissão no rodapé e no diagnóstico, filtros `1080p+`/`720p+` e ordenação por qualidade ou A–Z.
- **Áudio e legendas:** seleção de faixas de áudio e legendas nativas do AVPlay quando o stream oferece; as ações só aparecem quando há mais de uma faixa de áudio ou faixas `TEXT`.
- **YouTube:** canais somente-YouTube são resolvidos por instâncias públicas do Invidious/Piped e tocados no AVPlay; há um helper opcional por iframe (veja `helper/`).
- **Conexão:** perfil de conexão (Equilibrado, Conexão rápida, Conexão instável), buffer, tempo de sintonia e watchdog ajustáveis; failover rápido na primeira fonte desconhecida; memória de fontes problemáticas por 24 h; retomada automática ao voltar a conexão.
- **Outros:** favoritos, continuar assistindo, última fonte boa por canal, timer de sono, modo econômico (sem logos/animações), diagnóstico técnico (`Info`) e ajustes persistidos no `localStorage`.

### Como funciona a captação dos canais

O app **não possui lista de canais nem streams embutidos** no `.wgt`. O fluxo é:

1. **Catálogo do Famelack:** ao abrir o app, as telas buscam os JSONs públicos de `https://data.famelack.com/` (por exemplo, `tv/categories/all.json`, arquivos de categoria/país e equivalentes em `radio/`). Não há login nem chave de API.
2. **Montagem da lista:** cada canal/estação é normalizado a partir de `sources.streams[]` (URLs diretas, normalmente HLS `.m3u8` ou MP4/MP3/AAC) e, nos canais de TV, `sources.youtube[]` (IDs/URLs do YouTube). O app também aceita campos alternativos presentes nos dados públicos, como `stream_urls`, `iptv_urls` e `youtube_urls`.
3. **Escolha da fonte:** ao sintonizar, o app ordena as fontes (última fonte boa do canal primeiro; opcionalmente qualidade do catálogo; fontes que falharam antes vão para o fim) e tenta tocá-las em sequência. A URL é entregue ao player nativo da TV: AVPlay para vídeo/HLS/MP4 e `<audio>` HTML5 para rádio direta; `<video>` HTML5 só é usado se o AVPlay não existir.
4. **YouTube:** canais somente-YouTube não têm stream direto no catálogo. O app consulta instâncias públicas do Invidious e do Piped para descobrir uma URL de mídia (HLS/MP4) e a reproduz no AVPlay. O helper opcional em `helper/` serve apenas como fallback por iframe quando publicado em uma origem HTTPS própria.
5. **Dados auxiliares locais:** `js/quality.js`, `js/logos.js`, `js/logos-radio.js` e `js/radio-meta.js` são mapas gerados por `tools/build-logos.mjs` cruzando as URLs do catálogo Famelack com dados públicos do [iptv-org](https://github.com/iptv-org) e do [Radio Browser](https://www.radio-browser.info/). Eles guardam apenas metadados (resolução informada, URL de logo/favicon, bitrate/codec) e são carregados sob demanda — não são listas de canais nem imagens hospedadas pelo app.
6. **Reprodução:** o AVPlay negocia a variante HLS/DASH conforme a rede. O app tenta manter a informação da transmissão atualizada lendo `getCurrentStreamInfo()`, `getTotalTrackInfo()`, eventos do AVPlay, banda atual e bitrate do decodificador, quando o firmware os expõe.
7. **Responsabilidade pelos streams:** o app apenas tenta as URLs que o Famelack fornece. Se um canal sair do ar, mudar de URL, ficar geo-bloqueado ou só oferecer baixa resolução, isso depende do Famelack e do servidor de origem — o app não cria conteúdo, não contorna bloqueios e não garante disponibilidade ou qualidade.

### Cache dos catálogos e atualização

- **Cache em memória (6 h):** cada JSON baixado de `data.famelack.com` fica em memória por **6 horas** (`CACHE_TTL`), com até 24 respostas guardadas (a mais antiga é descartada). A validade é conferida apenas quando uma tela pede aquele arquivo de novo; **não há timer nem atualização em segundo plano**. Passadas 6 h, a próxima abertura daquela lista baixa o JSON de novo. Fechar e reabrir o app zera a memória, então as telas visitadas voltam a buscar dados atuais.
- **Cache persistente (fallback):** respostas pequenas/médias (até ~1,3 MB de JSON cada) são gravadas no `localStorage` (`flcache:v1:<caminho>`) como cópia de segurança. No uso normal o app tenta a rede primeiro; essa cópia só é usada se a requisição falhar ou estourar o tempo limite (20 s; 45 s para `all.json`). Nesse fallback a cópia não tem prazo de validade: pode mostrar um catálogo antigo se o Famelack estiver inacessível.
- **Arquivos grandes:** `categories/all.json` (usado na busca global; ~7,4 MB no rádio) não é gravado no `localStorage`; é baixado uma vez por sessão, normalizado em memória e mantido só para a busca daquela sessão.
- **Requisições simultâneas:** pedidos ao mesmo arquivo são unidos em uma única requisição (`inflight`).
- **Limpar cache (Ajustes → Dados):** remove todas as chaves `flcache:v1:*`, a memória, as listas normalizadas e os caches/preferências do resolvedor do YouTube. A próxima abertura de cada tela baixa tudo de novo.
- **YouTube:** cache separado em `js/yt.js`: lista de instâncias por 6 h, resolução por vídeo até 30 min (limitada pelo `expire` da URL), falha negativa por 2,5 s e cooldown de 90 s por host.
- **Mapas estáticos:** `quality.js`, `logos.js`, `logos-radio.js` e `radio-meta.js` são arquivos versionados; não expiram em tempo de execução e só mudam quando o app é atualizado ou quando `tools/build-logos.mjs` é rodado e o WGT é recompilado.
- **Na prática:** uma alteração no catálogo do Famelack aparece ao reabrir o app ou, na mesma sessão, depois de 6 h (quando aquela lista for aberta de novo); se a rede falhar, o app tenta mostrar a última cópia persistida.

### Instalação na TV (Apps2Samsung)

Requisitos: TV Samsung com Tizen 6.5 ou superior (mínimo declarado no manifesto) e o [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) no celular ou computador na mesma rede da TV. **O app foi testado apenas em uma TV Q70D com Tizen 9**; pode funcionar ou não em outros modelos de TV e versões de firmware.

1. Na TV, ative o **Modo Desenvolvedor**: abra **Apps**, digite `12345` no controle, ligue o Modo Desenvolvedor e informe o IP do aparelho que vai rodar o Apps2Samsung; reinicie a TV.
2. Gere o pacote (`node tools/build-wgt.mjs`) ou baixe o `FamelackTV.wgt` de uma release.
3. No Apps2Samsung, selecione a TV e use a opção de instalar um arquivo/`Your own package`, escolhendo `FamelackTV.wgt`.
4. O Apps2Samsung assina o pacote com o certificado Samsung do próprio usuário e instala; o `.wgt` do repositório é distribuído **sem assinatura**. Não há certificados, chaves ou senhas neste repositório.
5. Alternativamente, quando houver uma release pública, o repositório pode ser adicionado como fonte própria no Apps2Samsung em **Settings → Installing → Your sources**.

### Gerar o pacote e testar

Requer Node.js 18 ou superior.

```bash
node tools/build-wgt.mjs      # gera dist/FamelackTV.wgt
node tools/smoke-test.mjs     # testes em Chrome/Edge headless (requer navegador instalado)
```

Utilitários opcionais:

```bash
node tools/build-logos.mjs    # regenera quality.js, logos.js, logos-radio.js e radio-meta.js
node tools/make-icon.mjs      # refaz icon.png
```

O smoke test abre o app em 1920×1080 com mocks de `tizen`, `webapis.avplay` e `Audio` e cobre navegação D-pad, carregamento sob demanda, player, fontes, áudio/legendas, diagnóstico, conexão e persistência.

**Releases:** ao enviar uma tag `vX.Y.Z` que corresponda à versão do `config.xml`, o workflow em `.github/workflows/release.yml` gera o WGT e cria a GitHub Release com um único asset, `FamelackTV.wgt` (sem assinatura), além de SHA-256, MD5 e a seção correspondente do [CHANGELOG.md](CHANGELOG.md) nas notas.

### Estrutura

```text
config.xml              manifesto Tizen (versão, privilégios, perfil tv-samsung)
index.html              shell da interface (sidebar, topbar, player, diálogos)
css/app.css             estilos da interface
js/config.js            configuração de fábrica (resolvedor YouTube/helper)
js/i18n.js              textos e formatos em inglês (padrão), português e espanhol
js/settings.js          preferências, perfis de conexão, idioma e timer de sono
js/api.js               leitura/normalização dos catálogos públicos do Famelack
js/store.js             favoritos, histórico, última fonte e saúde das fontes
js/nav.js               navegação espacial por controle remoto
js/yt.js                resolvedor público do YouTube (Invidious/Piped)
js/player.js            AVPlay/HTML5, fontes, diagnóstico, áudio/legendas, reconexão
js/app.js               telas, listas, busca, ajustes e carregamento sob demanda
js/logos.js             mapa de logos dos canais de TV (lazy)
js/logos-radio.js       mapa de favicons das rádios (lazy)
js/quality.js           qualidade informada dos streams de TV (lazy)
js/radio-meta.js        bitrate/codec das rádios (lazy)
helper/index.html       helper opcional de iframe para YouTube
helper/README.md        como publicar o helper opcional
tools/                  scripts de build, mapas, ícone e smoke test
docs/screenshots/       capturas de tela usadas no README
CHANGELOG.md            histórico de versões (também usado nas notas da release)
```

### Controles

| Contexto | Tecla | Ação |
|---|---|---|
| Geral | Setas + OK | Navegar e confirmar |
| Geral | Voltar | Voltar tela / fechar painel / sair |
| Player | OK (overlay oculto) | Mostrar overlay com **Fontes** em foco |
| Player | ◀ ▶ | Percorrer ações: Fontes · Favoritar · Dormir · [Áudio] · [Legenda] · Info |
| Player | OK | Confirmar ação em foco |
| Player | Canal +/− | Trocar de canal/rádio na lista atual |
| Player | Play/Pause | Pausar/retomar (quando suportado) |
| Player | Vermelho / Verde | Atalhos legados: favoritar / abrir painel de fontes |
| Player | Info | Abrir/fechar diagnóstico técnico |
| Seletor de áudio/legenda | ▲▼ + OK | Escolher faixa; Voltar fecha sem alterar |
| Timer de sono | ▲▼ + OK | Desligado · 15 · 30 · 45 · 60 · 90 min |
| Teclado virtual | Setas + OK | Digitar na busca |

### Privacidade e dados

- Sem contas, login, anúncios, analytics ou rastreamento.
- Tudo o que é salvo fica no `localStorage` da TV: favoritos, recentes, última fonte boa, saúde das fontes, ajustes, cache dos catálogos e cache/preferências do resolvedor do YouTube.
- Requisições de rede: catálogo em `data.famelack.com`; imagens de bandeiras em `flagcdn.com`; logos/favicons nos hosts originais listados nos mapas; instâncias públicas do Invidious/Piped para canais YouTube; e o helper HTTPS, se configurado.
- O app não envia dados pessoais para nenhum servidor próprio.

### Limitações e responsabilidade

- **Canais, rádios, qualidade e disponibilidade:** são fornecidos pelo Famelack e por terceiros. O app não controla, não corrige e não garante a disponibilidade nem a qualidade dos streams; canais podem sair do ar ou mudar de URL sem aviso.
- **YouTube:** o resolvedor depende de instâncias públicas do Invidious/Piped, sem SLA; a reprodução pode falhar conforme a instância ou o vídeo.
- **Compatibilidade:** apesar de o manifesto declarar Tizen 6.5+, o app foi testado apenas em uma TV Q70D com Tizen 9. Outros modelos, tamanhos de tela e versões de firmware (incluindo Tizen 6.5–8) não foram validados e podem apresentar diferenças nas APIs do AVPlay, no foco do controle ou no desempenho.
- **Firmware:** a qualidade real, as faixas de áudio/legenda e as informações de transmissão dependem das APIs que o AVPlay do firmware expõe; alguns aparelhos podem não informar tudo.
- **Sem EPG:** o app não tem guia de programação.
- **Imagem:** o app usa o player nativo e o upscaling da própria TV; não altera modo de imagem, nitidez ou IA Upscaling.
- **Uso pessoal e conteúdo:** verifique os termos do Famelack e a legislação aplicável antes de usar ou redistribuir o app; o projeto não é afiliado ao Famelack nem à Samsung.

### Créditos

- Catálogo e streams: [Famelack](https://famelack.com). O app oficial do Famelack é o aplicativo Android no [Google Play](https://play.google.com/store/apps/details?id=com.famelack.app).
- Dataset público do Famelack: [famelack/famelack-data](https://github.com/famelack/famelack-data) (licença MIT, Copyright (c) 2026 Famelack LLC) — dados usados nos mapas auxiliares; atribuição: **“Data sourced from Famelack (famelack.com)”**. Veja [NOTICE](NOTICE).
- Metadados de qualidade/logos de TV: [iptv-org](https://github.com/iptv-org).
- Metadados de rádio/favicons: [Radio Browser](https://www.radio-browser.info/).
- Resolvedor YouTube: instâncias públicas de [Invidious](https://invidious.io/) e [Piped](https://piped.video/).
- Bandeiras: [flagcdn.com](https://flagcdn.com/).

Projeto não oficial, sem vínculo com Famelack ou Samsung.

### Licença

O código deste repositório é distribuído sob a **GNU General Public License v3.0 (GPL-3.0-only)** — veja o arquivo [LICENSE](LICENSE). Em resumo: você pode usar, estudar, modificar e redistribuir o código, mas versões derivadas distribuídas devem continuar sob GPL-3.0 e disponibilizar o código-fonte correspondente.

Os mapas auxiliares `js/quality.js`, `js/logos.js`, `js/logos-radio.js` e `js/radio-meta.js` contêm dados derivados do dataset público do Famelack (licença MIT, Copyright (c) 2026 Famelack LLC; atribuição “Data sourced from Famelack (famelack.com)”) e de dados públicos do iptv-org (Unlicense/domínio público) e do Radio Browser (domínio público). Marcas, catálogos, dados e serviços de terceiros (Famelack, iptv-org, Radio Browser, Invidious/Piped, flagcdn, YouTube) pertencem aos seus respectivos donos e seguem seus próprios termos e licenças. Os avisos completos de terceiros estão em [NOTICE](NOTICE).

---

## English

Tizen Web app (`.wgt`) for watching live TV channels and radio stations from [Famelack](https://famelack.com) on Samsung TVs, with a remote-control-first interface.

> **Unofficial project — this is not the official Famelack app.** The official Famelack app is the **Android app available on [Google Play](https://play.google.com/store/apps/details?id=com.famelack.app)** (Famelack LLC). This project is not affiliated with, sponsored by, or endorsed by Famelack or Samsung. It does not host, record, proxy, or redistribute streams: it only reads Famelack's public catalog and tries to play the URLs it provides. **The availability, schedule, quality, and distribution of channels and radio stations are the responsibility of Famelack and the originating servers.**

![Home screen](docs/screenshots/en-home.png)
![Player with diagnostics panel open](docs/screenshots/en-player.png)
![Settings](docs/screenshots/en-settings.png)

### Overview

- **Live TV:** channels from Famelack's public catalog, organized by category and country, with name search.
- **Radio:** stations from Famelack's public catalog, with bitrate filters and sorting.
- **TV-friendly navigation:** custom spatial focus (D-pad), chunked scrolling, back history, and restored focus.
- **Languages:** interface in **English (default)**, **Portuguese**, and **Spanish**, with the **App language** option as the first row in Settings; switching applies immediately, is saved, and also localizes categories, country names, audio-track languages, diagnostics, and player messages. Country codes are shown with **3 letters** (ISO 3166-1 alpha-3, e.g. `BRA`) so they are not confused with language codes.
- **Player:** TV video through AVPlay (hardware decoding) with HTML5 fallback; radio through HTML5 `<audio>` or AVPlay; source switching, automatic reconnection, watchdog, and source fallback.
- **Sources and quality:** source panel for switching URLs on the fly, real stream quality in the footer and diagnostics, `1080p+`/`720p+` filters, and sorting by quality or A–Z.
- **Audio and subtitles:** native AVPlay audio-track and subtitle selection when the stream provides them; actions only appear when there is more than one audio track or at least one `TEXT` track.
- **YouTube:** YouTube-only channels are resolved through public Invidious/Piped instances and played in AVPlay; an optional iframe helper is available (see `helper/`).
- **Connection:** connection profile (Balanced, Fast connection, Unstable connection), adjustable buffer, tuning timeout, and watchdog; fast failover on the first unknown source; 24 h memory of failing sources; automatic retry when the network returns.
- **Other:** favorites, continue watching, last good source per channel, sleep timer, eco mode (no logos/animations), technical diagnostics (`Info`), and settings persisted in `localStorage`.

### How channel sourcing works

The app **ships with no built-in channel list or streams** inside the `.wgt`. The flow is:

1. **Famelack catalog:** when the app opens, screens fetch public JSON files from `https://data.famelack.com/` (for example `tv/categories/all.json`, category/country files, and the equivalent files under `radio/`). There is no login or API key.
2. **Building lists:** each channel/station is normalized from `sources.streams[]` (direct URLs, usually HLS `.m3u8` or MP4/MP3/AAC) and, for TV channels, `sources.youtube[]` (YouTube IDs/URLs). The app also accepts alternate fields found in the public data, such as `stream_urls`, `iptv_urls`, and `youtube_urls`.
3. **Choosing a source:** when tuning, the app orders sources (last good source for the channel first; optionally catalog quality; sources that failed before are moved to the end) and tries them in sequence. The URL goes to the TV's native player: AVPlay for video/HLS/MP4 and HTML5 `<audio>` for direct radio; HTML5 `<video>` is only used if AVPlay is unavailable.
4. **YouTube:** YouTube-only channels have no direct stream in the catalog. The app queries public Invidious and Piped instances to obtain a media URL (HLS/MP4) and plays it through AVPlay. The optional helper under `helper/` is only an iframe fallback when published on its own HTTPS origin.
5. **Local auxiliary data:** `js/quality.js`, `js/logos.js`, `js/logos-radio.js`, and `js/radio-meta.js` are maps generated by `tools/build-logos.mjs` by matching Famelack catalog URLs against public data from [iptv-org](https://github.com/iptv-org) and [Radio Browser](https://www.radio-browser.info/). They store metadata only (reported resolution, logo/favicon URL, bitrate/codec) and load on demand — they are not channel lists or images hosted by the app.
6. **Playback:** AVPlay negotiates the HLS/DASH variant according to the network. The app tries to keep stream info updated by reading `getCurrentStreamInfo()`, `getTotalTrackInfo()`, AVPlay events, current bandwidth, and decoder bitrate, when the firmware exposes them.
7. **Responsibility for streams:** the app only tries the URLs Famelack provides. If a channel goes offline, changes URL, is geo-blocked, or only offers low resolution, that depends on Famelack and the originating server — the app does not create content, bypass blocks, or guarantee availability or quality.

### Catalog cache and refresh

- **In-memory cache (6 h):** each JSON downloaded from `data.famelack.com` stays in memory for **6 hours** (`CACHE_TTL`), keeping up to 24 responses (the oldest is discarded). Freshness is checked only when a screen asks for that file again; there is **no timer and no background refresh**. After 6 h, the next time that list is opened it downloads the JSON again. Closing and reopening the app clears memory, so visited screens fetch current data again.
- **Persistent cache (fallback):** small/medium responses (up to ~1.3 MB of JSON each) are stored in `localStorage` (`flcache:v1:<path>`) as a safety copy. During normal use the app tries the network first; this copy is only used if the request fails or times out (20 s; 45 s for `all.json`). In that fallback path the copy does not expire: it may show an older catalog when Famelack is unreachable.
- **Large files:** `categories/all.json` (used by global search; ~7.4 MB for radio) is not stored in `localStorage`; it is downloaded once per session, normalized in memory, and kept only for that session's search.
- **Concurrent requests:** requests for the same file are merged into a single request (`inflight`).
- **Clear cache (Settings → Data):** removes all `flcache:v1:*` keys, memory, normalized lists, and YouTube resolver caches/preferences. The next time each screen opens, it downloads everything again.
- **YouTube:** separate cache in `js/yt.js`: instance list for 6 h, per-video resolution up to 30 min (capped by the URL's `expire`), negative result for 2.5 s, and a 90 s per-host cooldown.
- **Static maps:** `quality.js`, `logos.js`, `logos-radio.js`, and `radio-meta.js` are versioned files; they do not expire at runtime and only change when the app is updated or when `tools/build-logos.mjs` is run and the WGT is rebuilt.
- **In practice:** a change in Famelack's catalog shows up when the app is reopened or, within the same session, after 6 h (the next time that list is opened); if the network fails, the app tries to show the last persisted copy.

### Installing on the TV (Apps2Samsung)

Requirements: a Samsung TV running Tizen 6.5 or newer (minimum declared in the manifest) and [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) on a phone or computer on the same network as the TV. **The app has been tested only on a Q70D TV running Tizen 9**; it may or may not work on other TV models and firmware versions.

1. On the TV, enable **Developer Mode**: open **Apps**, enter `12345` on the remote, turn Developer Mode on, enter the IP address of the device running Apps2Samsung, and restart the TV.
2. Build the package (`node tools/build-wgt.mjs`) or download `FamelackTV.wgt` from a release.
3. In Apps2Samsung, select the TV and use the install-file/`Your own package` option, choosing `FamelackTV.wgt`.
4. Apps2Samsung signs the package with the user's own Samsung certificate and installs it; the repository's `.wgt` is distributed **unsigned**. No certificates, keys, or passwords live in this repository.
5. Alternatively, once a public release exists, the repository can be added as a custom source in Apps2Samsung under **Settings → Installing → Your sources**.

### Building and testing

Requires Node.js 18 or newer.

```bash
node tools/build-wgt.mjs      # builds dist/FamelackTV.wgt
node tools/smoke-test.mjs     # headless Chrome/Edge tests (requires a browser installed)
```

Optional utilities:

```bash
node tools/build-logos.mjs    # regenerates quality.js, logos.js, logos-radio.js, and radio-meta.js
node tools/make-icon.mjs      # rebuilds icon.png
```

The smoke test opens the app at 1920×1080 with mocks for `tizen`, `webapis.avplay`, and `Audio`, covering D-pad navigation, on-demand loading, the player, sources, audio/subtitles, diagnostics, connection handling, and persistence.

**Releases:** pushing a tag `vX.Y.Z` that matches the `config.xml` version runs `.github/workflows/release.yml`, builds the WGT, and creates a GitHub Release with a single asset, `FamelackTV.wgt` (unsigned), plus SHA-256, MD5, and the matching [CHANGELOG.md](CHANGELOG.md) section in the release notes.

### Project structure

```text
config.xml              Tizen manifest (version, privileges, tv-samsung profile)
index.html              UI shell (sidebar, top bar, player, dialogs)
css/app.css             UI styles
js/config.js            factory configuration (YouTube resolver/helper)
js/i18n.js              English (default), Portuguese, and Spanish strings/formats
js/settings.js          preferences, connection profiles, language, and sleep timer
js/api.js               Famelack public catalog fetching/normalization
js/store.js             favorites, history, last source, source health
js/nav.js               spatial remote-control navigation
js/yt.js                public YouTube resolver (Invidious/Piped)
js/player.js            AVPlay/HTML5, sources, diagnostics, audio/subtitles, reconnect
js/app.js               screens, lists, search, settings, on-demand loading
js/logos.js             TV channel logo map (lazy)
js/logos-radio.js       radio favicon map (lazy)
js/quality.js           reported TV stream quality (lazy)
js/radio-meta.js        radio bitrate/codec (lazy)
helper/index.html       optional YouTube iframe helper
helper/README.md        how to publish the optional helper
tools/                  build, maps, icon, and smoke-test scripts
docs/screenshots/       screenshots used in this README
CHANGELOG.md            release history (also used in release notes)
```

### Controls

| Context | Key | Action |
|---|---|---|
| Global | D-pad + OK | Navigate and confirm |
| Global | Back | Go back / close panel / exit |
| Player | OK (overlay hidden) | Show overlay with **Sources** focused |
| Player | ◀ ▶ | Cycle actions: Sources · Favorite · Sleep · [Audio] · [Subtitles] · Info |
| Player | OK | Confirm focused action |
| Player | Channel +/− | Switch channel/radio in the current list |
| Player | Play/Pause | Pause/resume (when supported) |
| Player | Red / Green | Legacy shortcuts: favorite / open sources panel |
| Player | Info | Open/close technical diagnostics |
| Audio/subtitle picker | ▲▼ + OK | Choose track; Back closes without changing |
| Sleep timer | ▲▼ + OK | Off · 15 · 30 · 45 · 60 · 90 min |
| On-screen keyboard | D-pad + OK | Type in search |

### Privacy and data

- No accounts, login, ads, analytics, or tracking.
- Everything stored stays in the TV's `localStorage`: favorites, recent items, last good source, source health, settings, catalog cache, and YouTube resolver cache/preferences.
- Network requests: catalog at `data.famelack.com`; flag images at `flagcdn.com`; logos/favicons on the original hosts listed in the maps; public Invidious/Piped instances for YouTube channels; and the HTTPS helper, if configured.
- The app does not send personal data to any server of its own.

### Limitations and responsibility

- **Channels, radio, quality, and availability:** provided by Famelack and third parties. The app does not control, fix, or guarantee stream availability or quality; channels may go offline or change URLs without notice.
- **YouTube:** the resolver relies on public Invidious/Piped instances with no SLA; playback may fail depending on the instance or video.
- **Compatibility:** although the manifest declares Tizen 6.5+, the app has been tested only on a Q70D TV running Tizen 9. Other models, screen sizes, and firmware versions (including Tizen 6.5–8) have not been validated and may show differences in AVPlay APIs, remote focus, or performance.
- **Firmware:** actual quality, audio/subtitle tracks, and stream information depend on the APIs the firmware's AVPlay exposes; some devices may not report everything.
- **No EPG:** the app has no program guide.
- **Picture:** the app uses the native player and the TV's own upscaling; it does not change picture mode, sharpness, or AI Upscaling.
- **Personal use and content:** check Famelack's terms and applicable law before using or redistributing the app; this project is not affiliated with Famelack or Samsung.

### Credits

- Catalog and streams: [Famelack](https://famelack.com). The official Famelack app is the Android app on [Google Play](https://play.google.com/store/apps/details?id=com.famelack.app).
- Famelack public dataset: [famelack/famelack-data](https://github.com/famelack/famelack-data) (MIT License, Copyright (c) 2026 Famelack LLC) — data used in the auxiliary maps; attribution: **“Data sourced from Famelack (famelack.com)”**. See [NOTICE](NOTICE).
- TV quality/logo metadata: [iptv-org](https://github.com/iptv-org).
- Radio metadata/favicons: [Radio Browser](https://www.radio-browser.info/).
- YouTube resolver: public [Invidious](https://invidious.io/) and [Piped](https://piped.video/) instances.
- Flags: [flagcdn.com](https://flagcdn.com/).

Unofficial project, not affiliated with Famelack or Samsung.

### License

The code in this repository is released under the **GNU General Public License v3.0 (GPL-3.0-only)** — see the [LICENSE](LICENSE) file. In short: you may use, study, modify, and redistribute the code, but distributed derivative works must remain under GPL-3.0 and make the corresponding source code available.

The auxiliary maps `js/quality.js`, `js/logos.js`, `js/logos-radio.js`, and `js/radio-meta.js` contain data derived from Famelack's public dataset (MIT License, Copyright (c) 2026 Famelack LLC; attribution “Data sourced from Famelack (famelack.com)”) and from public data provided by iptv-org (Unlicense/public domain) and Radio Browser (public domain). Third-party trademarks, catalogs, data, and services (Famelack, iptv-org, Radio Browser, Invidious/Piped, flagcdn, YouTube) belong to their respective owners and remain under their own terms and licenses. Full third-party notices are in [NOTICE](NOTICE).
