<div align="center">

<img src="/assets/images/stremio_symbol.png" width="90" alt="Stremio logo">

# Stremio Enhanced Edition

**A heavily enhanced, performance-optimized fork of [Stremio Web](https://github.com/Stremio/stremio-web)** — featuring Obsidian Glass player UI, multi-provider Intro/Outro skipping, Trakt/TMDB/MDBList integrations, automatic subtitle sync & RTL fixes, color-coded content advisories, anime filler badges, disk/buffer caching, and dramatically faster boot times.

[![License](https://img.shields.io/github/license/Stremio/stremio-web?color=7b5bf5)](/LICENSE.md)
[![Upstream](https://img.shields.io/badge/forked%20from-Stremio%2Fstremio--web-7b5bf5)](https://github.com/Stremio/stremio-web)

</div>

---

## ✨ What's New in This Fork

### 🎬 Player & Playback Experience
- **Obsidian Glass Player UI** — redesigned borderless control bar, smooth seek bar with chapter/opening markers, glassy Next Video popup, and refined SideDrawer menus.
- **In-Player Source Picker** — switch streams/sources directly inside the player without backing out to the details page.
- **Pause Info Overlay** — cinematic pause overlay displaying show/movie title, episode details, and overview when playback is paused.
- **Color-Coded Content Advisory Overlay** — top-left animated overlay showing age rating + stacked severity bars (**Red** = Severe, **Amber** = Moderate, **Slate** = Mild) sourced from IMDb Parents Guide, official TV/MPAA sub-ratings, Common Sense Media, and TMDB.
- **Binge-Watching & Seamless Next Episode** — automatic binge-group stream matching, smooth next-episode transitions, and Trakt bookmark continuity.
- **HUD Feedback & Controls** — YouTube-style Mute, Captions, Volume %, and Playback Speed HUD pills with full keyboard shortcuts.
- **Original Audio Language Auto-Selection** — automatically picks the original audio track with readable native + English audio labels.

### ⏭️ Multi-Provider Skip Segments (Intro / Outro / Recap)
- **Supported Providers:** **AniSkip** (with MAL absolute-episode mapping for long-running anime), **IntroDB**, and **Anime-Skip** — each toggleable under **Settings → Integrations**.
- **Seekbar Markers & Rewind Persistence** — visual markers on the seekbar and skip prompts that remain available if you rewind.
- **Optional Local FFmpeg Refinement** (`tools/skipRefine.mjs`) — refines segment boundaries against local audio/frame cues.

### 💬 Subtitles & Arabic / RTL Polish
- **Automatic Subtitle Sync** (`tools/subtitleSync.mjs`) — FFmpeg/ffprobe-powered auto-sync with an **Auto-synced** badge on synced tracks.
- **Custom Subtitle Styling & Font Picker** — live sliders for size, vertical position, outline, opacity, and custom font selection (including native desktop/MPV subtitle styling).
- **Arabic / RTL Punctuation & Encoding Fixes** — fixes pre-flipped leading punctuation (e.g. `.sentence` → `sentence.`), UTF-8 mojibake, and ASS/SSA tofu glyphs & sizing (`tools/assNormalize.mjs`).
- **Smart Episode Subtitle Filtering** — filters noisy/mismatched subtitle entries and formats track names cleanly.

### 🔗 Ratings, Reviews & Account Integrations (`Settings → Integrations`)
- **Trakt** — scrobbling, library sync, 1–10 interactive rating picker, and community comments/reviews modal (with spoiler veils & posting).
- **MDBList & TMDB** — borderless multi-source ratings strip (IMDb, TMDB, Rotten Tomatoes, Metacritic, Trakt) displayed cleanly on the Home Spotlight Hero and Details Hero, plus TMDB reviews and metadata enrichment.
- **Poster Ratings (Optional)** — support for **RPDB** and **Top Posters** API keys (plus optional native glass poster badges, off by default).
- **Anime-Skip & IntroDB** — configurable Client ID / API Key fields.
- *(All API keys are stored locally in your browser's `localStorage` — never bundled in the repository.)*

### 🎌 Anime & Details Enhancements
- **Anime Filler Badges** — clean **Filler** and **Mixed Canon** pills on anime episode lists via `animefillerlist.com` (with absolute episode mapping) and Jikan fallback.
- **Episode Search** — quick search/filter bar inside series episode lists.
- **Home & Continue Watching Polish** — smoother card interactions, resume feedback, and customizable accent color.

### ⚡ Performance & Caching
- **Fast Cold Boot & Code Splitting** — lazy-loaded routes and player chunk (`main.js` reduced from ~9.5 MB to ~1.38 MB / ~399 KiB Brotli).
- **RAM-Cached Local Server (`tools/serve-build.mjs`)** — serves precompressed `.br`/`.gz` assets from memory alongside local CORS/API proxy routes.
- **HTTP Disk Cache & MPV Buffer Controls** (`tools/diskCacheLru.mjs`, `tools/httpDiskCache.mjs`, `src/enhancements/bufferCache/`) — LRU disk cache utilities, MPV buffer configuration, and Video GPU / MPV Config selectors under **Settings → Device**.

---

## 🚀 Getting Started

### ⚡ 1-Click Windows Desktop App Install (Recommended)
Runs natively inside the **Stremio 5 Desktop App** (MPV, hardware decoding, custom RAM cache, Video GPU picker, HTTP disk cache, custom icon & Start Menu/Desktop shortcuts).

1. Make sure official **[Stremio 5 Desktop](https://www.stremio.com/downloads)** is installed.
2. Open PowerShell and run:
   ```powershell
   irm https://raw.githubusercontent.com/MohammedAbunaser/stremio-enhanced/enhanced-edition/install.ps1 | iex
   ```
   *(Or download **`Stremio-Enhanced-Windows.zip`** from the [Releases](https://github.com/MohammedAbunaser/stremio-enhanced/releases/latest) page, extract it, and double-click **`Install-Stremio-Enhanced.cmd`**.)*

That's it! **Stremio Enhanced** will be installed with its own Desktop & Start Menu shortcuts and launch automatically. To configure Trakt, TMDB, MDBList, Anime-Skip, IntroDB, or poster ratings, open **Settings → Integrations** inside the app.

---

### 🛠️ Build From Source (Windows / macOS / Linux)

#### Prerequisites
- [Node.js](https://nodejs.org) 22+
- [pnpm](https://pnpm.io/installation) 10+ (or `npm`)
- [Stremio Desktop](https://www.stremio.com/downloads) or [Stremio Service](https://www.stremio.com/downloads) running locally for torrent/stream playback
- *(Optional)* `ffmpeg` / `ffprobe` on your `PATH` for automatic subtitle syncing & skip-segment refinement

#### Install & Run
```bash
git clone -b enhanced-edition https://github.com/MohammedAbunaser/stremio-enhanced.git
cd stremio-enhanced
pnpm install
pnpm run build
node tools/serve-build.mjs
```

Open **`http://localhost:8080`** in your browser.

### Useful Commands
| Command | Description |
|---|---|
| `pnpm start` | Development server with hot reload |
| `pnpm run build` | Production webpack build (outputs to `build/`) |
| `node tools/serve-build.mjs` | Serve production build on `:8080` + local proxy on `:11471` |
| `pnpm test` | Run Jest test suite |
| `node --test tests/enhancements/*.test.ts tests/enhancements/*.test.cjs` | Run enhancement unit tests |
| `pnpm run lint` | Lint the source |

---

## 🛠️ Architecture

Like upstream Stremio Web, the UI is a React/TypeScript app powered by [stremio-core](https://github.com/Stremio/stremio-core) (Rust → WebAssembly in a Web Worker) and [stremio-video](https://github.com/Stremio/stremio-video). When served via `tools/serve-build.mjs`, local helper routes provide CORS-free access to Trakt, TMDB, MDBList, Anime-Skip, IntroDB, AnimeFillerList, Content Advisory lookups, and optional FFmpeg subtitle/skip helpers.

---

## 📄 License & Credits

Forked from [Stremio/stremio-web](https://github.com/Stremio/stremio-web).  
Copyright © 2017-2026 Smart Code OOD. Released under the **GPL-2.0** license — see [LICENSE.md](/LICENSE.md).
