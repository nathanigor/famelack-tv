# Helper opcional do YouTube

O player incorporado do YouTube pode retornar **erro 153** quando o embed parte de uma página `file://` (origem sem `https`), que é como o app Tizen roda na TV. O helper é uma página estática (`index.html`) que cria o iframe do YouTube a partir de uma origem HTTPS válida e repassa comandos básicos do player.

Ele é **opcional**: por padrão o app tenta tocar canais somente-YouTube pelo resolvedor público (`js/yt.js`, Invidious/Piped). Configure o helper apenas se quiser um fallback por iframe.

## Como publicar

1. Crie um repositório público ou uma hospedagem estática HTTPS com o `index.html` deste diretório na raiz.
2. A URL final deve terminar no `index.html` (ou na raiz da hospedagem) e o host **não** pode enviar `X-Frame-Options`/`CSP frame-ancestors` bloqueando iframe, nem `Referrer-Policy: no-referrer`/`same-origin`.
3. Teste no navegador com `?v=ID_DO_VIDEO`; a página sozinha fica preta, é normal.
4. No app, preencha `ytEmbedHelper` em `js/config.js` com a URL pública (terminando em `/`) e gere o `.wgt` novamente com `node tools/build-wgt.mjs`.

Alternativas de hospedagem: GitHub Pages, Cloudflare Pages, Netlify, Vercel, Firebase Hosting, domínio próprio ou qualquer host estático HTTPS compatível.

## Segurança

O helper aceita apenas `v=` com ID de vídeo (`[A-Za-z0-9_-]{6,20}`), monta a URL do player sempre em `youtube-nocookie.com` e só repassa comandos `playVideo`/`pauseVideo`/`mute`/`unMute`/`stopVideo` vindos do app pai. Não coleta dados pessoais.
