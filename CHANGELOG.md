# Changelog

All notable changes to Famelack TV (Unofficial) are documented in this file.
This project follows [Semantic Versioning](https://semver.org/).

## [1.13.1] - 2026-12-26

### Fixed
- Countries screen now auto-fills the initial grid until it extends past the viewport, so all available countries stay reachable on full-screen TVs where the first 40 cards fit without a scrollbar; scrolling and restore-from-history also keep loading the remaining chunks.

### Tests
- Added a smoke test that simulates a tall 1080p viewport and verifies the countries grid loads beyond the first chunk on its own.

### Português
- A tela **Países** agora completa automaticamente o bloco inicial até ultrapassar a área visível, garantindo que todos os países disponíveis fiquem alcançáveis em TVs de tela cheia (onde os 40 primeiros cards cabem sem barra de rolagem); a rolagem e o retorno pelo histórico continuam carregando os lotes restantes.
- Teste de fumaça adicionado simulando uma viewport alta de 1080p para evitar regressão.

## [1.13.0] - 2026-12-26

### Added
- App interface localization in **English (default)**, **Portuguese (pt-BR)**, and **Spanish**.
- **App language** setting as the first option in Settings, with immediate switching and persistence in `localStorage`.
- Localized categories, country names, audio-track languages, player messages, dialogs, toasts, keyboard labels, and diagnostics.
- Locale-aware number/date formatting, sorting, and YouTube embed language (`hl`).
- Country codes in channel cards and flag fallbacks now use ISO 3166-1 alpha-3 (e.g. `BRA` instead of `BR`) to distinguish them from language codes.

### Changed
- English is now the default interface language.
- Restoring default settings and erasing all data also return the language to English.
- `config.xml` manifest description updated; version bumped to `1.13.0`.

### Tests
- Smoke test updated for the English default and extended with language checks: default English, switching English → Portuguese → Spanish → English, persistence in settings, localized categories/country names, invalid-language rejection, reset/wipe returning to English, and ISO alpha-3 country codes (`BRA`, `GBR`, etc.) in cards and flag fallbacks.

### Português
- Interface traduzida para **inglês (padrão)**, **português (pt-BR)** e **espanhol**.
- Nova opção **Idioma do app** como a primeira em Ajustes, com troca imediata e persistência no `localStorage`.
- Categorias, nomes de países, idiomas de faixa, mensagens do player, diálogos, toasts, teclado e diagnóstico traduzidos.
- Códigos de país nos cards e no fallback das bandeiras passam a usar 3 letras (ISO 3166-1 alpha-3, ex.: `BRA` em vez de `BR`).
- Restaurar ajustes padrão e apagar todos os dados voltam o idioma para inglês.
- Versão `1.13.0`; testes de fumaça atualizados e ampliados para cobrir os três idiomas.
