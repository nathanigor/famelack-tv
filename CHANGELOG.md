# Changelog

All notable changes to Famelack TV (Unofficial) are documented in this file.
This project follows [Semantic Versioning](https://semver.org/).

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
