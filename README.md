<div align="center">

<img src="/assets/images/stremio_symbol.png" width="90" alt="Stremio Enhanced">

# Stremio Enhanced Edition

**A fast, feature-rich fork of [Stremio Web](https://github.com/Stremio/stremio-web)** — featuring a refined glass player UI, dual subtitles, multi-provider skip segments, gamepad navigation & haptics, Trakt/TMDB/MDBList integrations, Arabic/RTL subtitle fixes, and RAM/disk caching.

[![License: GPL-2.0](https://img.shields.io/github/license/Stremio/stremio-web?color=7b5bf5)](/LICENSE.md)
[![Upstream](https://img.shields.io/badge/forked%20from-Stremio%2Fstremio--web-7b5bf5)](https://github.com/Stremio/stremio-web)
[![Linux Edition](https://img.shields.io/badge/Linux%20Native%20Edition-linux%20branch-4c4cff)](https://github.com/MohammedAbunaser/stremio-enhanced/tree/linux)

</div>

---

## Highlights

### Player & Playback
- **Glass Player UI:** Borderless control bar, smooth seek bar with chapter and intro/outro markers, progress pill, in-player source picker, and cinematic pause info overlay.
- **Gamepad & Keyboard Controls:** Full spatial gamepad navigation, right-stick page scrolling, gamepad haptics/sounds, hold-`Space` temporary speed boost, and YouTube-style HUD pills.
- **Audio & Video Controls:** Original audio language auto-selection, fine audio delay adjustment, Video GPU selector, and Anime4K video shader presets.
- **Binge & Continuity:** Automatic binge-group stream matching, seamless next-episode transitions, and Trakt bookmark continuity.

### Subtitles & RTL Support
- **Dual Subtitles:** Render two subtitle tracks simultaneously with independent styling and quick swap.
- **Automatic Subtitle Sync (`tools/subtitleSync.mjs`):** Optional FFmpeg/ffprobe-powered auto-sync with an **Auto-synced** badge.
- **Custom Styling & Fonts:** Live controls for font family, size, position, outline, shadow, and native MPV/ASS subtitle styling.
- **Arabic / RTL Polish:** Fixes pre-flipped leading punctuation, UTF-8 mojibake, and ASS/SSA glyph rendering (`tools/assNormalize.mjs`).

### Skip Segments, Ratings & Integrations (`Settings → Integrations`)
- **Multi-Provider Intro/Outro Skipping:** AniSkip (with MAL absolute-episode mapping), IntroDB, and Anime-Skip, plus optional local FFmpeg boundary refinement.
- **Trakt, TMDB & MDBList:** Scrobbling, library sync, interactive ratings, comments/reviews modal with spoiler veils, and multi-source ratings strip on Spotlight & Details.
- **Content Advisory & Anime Badges:** Color-coded Parents Guide severity overlay and anime Filler / Mixed Canon episode badges.
- **Optional Poster Ratings:** Supports RPDB and Top Posters API keys *(all keys stay strictly in local browser storage)*.

### Performance & Caching
- **Fast Cold Boot:** Code-split routes and player bundle.
- **Local RAM-Cached Server (`tools/serve-build.mjs`):** Serves precompressed `.br`/`.gz` assets from memory alongside local CORS/API proxy routes.
- **HTTP Disk Cache & MPV Buffer Controls:** Configurable LRU disk cache and MPV buffer presets under **Settings → Player / Device**.

---

## Quick Install

### Windows (1-Click Desktop App)
Runs natively inside the **Stremio 5 Desktop App** with MPV, hardware decoding, Video GPU picker, custom RAM/disk caching, and Desktop & Start Menu shortcuts.

1. Install official **[Stremio 5 Desktop](https://www.stremio.com/downloads)**.
2. Open PowerShell and run:
   ```powershell
   irm https://raw.githubusercontent.com/MohammedAbunaser/stremio-enhanced/enhanced-edition/install.ps1 | iex
   ```
   *(Or download `Stremio-Enhanced-Windows.zip` from [Releases](https://github.com/MohammedAbunaser/stremio-enhanced/releases/latest) and run `Install-Stremio-Enhanced.cmd`.)*

### Linux (Native Shell)
See the dedicated **[`linux` branch](https://github.com/MohammedAbunaser/stremio-enhanced/tree/linux)** for the native Rust + SDL3 + CEF OSR + embedded `libmpv` Linux desktop edition.

---

## Build From Source

### Prerequisites
- [Node.js](https://nodejs.org) 22+ and [pnpm](https://pnpm.io/installation) 10+
- [Stremio Desktop](https://www.stremio.com/downloads) or Stremio Service running locally
- *(Optional)* `ffmpeg` / `ffprobe` on `PATH` for automatic subtitle sync

### Run Locally
```bash
git clone -b enhanced-edition https://github.com/MohammedAbunaser/stremio-enhanced.git
cd stremio-enhanced
pnpm install
pnpm run build
node tools/serve-build.mjs
```
Then open **`http://localhost:8080`**.

| Command | Description |
|---|---|
| `pnpm start` | Development server with hot reload |
| `pnpm run build` | Production webpack build (`build/`) |
| `node tools/serve-build.mjs` | Serve production build on `:8080` + local proxy on `:11471` |
| `pnpm test` | Run Jest test suite |
| `pnpm run test:enhancements` | Run enhancement unit tests |
| `pnpm run lint` | Lint source files |

---

## License

Forked from [Stremio/stremio-web](https://github.com/Stremio/stremio-web).  
Copyright © 2017–2026 Smart Code OOD. Released under the **GPL-2.0** license — see [LICENSE.md](/LICENSE.md).
