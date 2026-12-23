<div align="center">

<img src="stremio_enhanced.png" width="96" alt="Stremio Enhanced">

# Stremio Enhanced (Linux)

**A native, high-framerate Linux desktop edition of Stremio Enhanced** — powered by a custom **Rust + SDL3 + CEF OSR + embedded `libmpv`** shell, paired with an upgraded Stremio Web interface.

[![License: GPL-2.0](https://img.shields.io/badge/License-GPL--2.0-7b5bf5.svg)](LICENSE.md)
[![Platform: Linux](https://img.shields.io/badge/Platform-Linux%20(Wayland%20%2F%20X11)-7b5bf5.svg)](#quick-start)
[![Windows Edition](https://img.shields.io/badge/Windows%20Edition-enhanced--edition-4c4cff.svg)](https://github.com/MohammedAbunaser/stremio-enhanced/tree/enhanced-edition)

</div>

---

## Highlights

### Native Linux Shell (`native/`)
- **Zero-Copy Compositing:** Hardware-accelerated CEF Off-Screen Rendering (DMA-BUF) composited directly over `libmpv` at up to your display's native refresh rate (144/180 Hz) with sub-millisecond frame compositing.
- **Hybrid GPU & Battery Friendly:** In-app **Video GPU** selector (`Settings → Playback`) supports Intel VA-API (`iHD`) and NVIDIA (`nvdec`), keeping discrete GPUs asleep in D3cold when Intel is selected.
- **Native Desktop Integration:** MPRIS media controls, Discord Rich Presence, Anime4K GLSL video shaders, native ASS subtitle rendering, and SDL3 gamepad navigation with hardware rumble.
- **Live Playback Insights (`Ctrl + Shift + I`):** Real-time `libmpv` resolution, VO/decoder frame drops, codec & hwdec status, FPS, cache buffer, and one-click `libmpv` audio presets (**Normal**, **Dialogue**, **Night**).

### Player & Media Experience (`web/`)
- **Refined Glass Player UI:** Borderless control bar, chapter & intro/outro seekbar markers, in-player source picker, pause info overlay, and progress pill.
- **Dual Subtitles & RTL Polish:** Display two subtitle tracks simultaneously, FFmpeg-powered auto-sync (`tools/subtitleSync.mjs`), custom font/appearance styling, and Arabic/RTL punctuation & encoding fixes (`tools/assNormalize.mjs`).
- **Multi-Provider Skip Segments:** AniSkip, IntroDB, and Anime-Skip support with optional local FFmpeg refinement.
- **Integrations (`Settings → Integrations`):** Trakt (scrobbling, library sync, ratings, comments), TMDB, MDBList, optional RPDB/Top Posters ratings, anime filler badges, and color-coded content advisories.
- **Performance & Caching:** Code-split frontend, in-memory precompressed local server (`tools/serve-build.mjs`), HTTP LRU disk cache, and configurable `libmpv` buffer controls.

---

## Quick Start

### Prerequisites
- **Linux** (Wayland or X11) with `libmpv`, `sdl3`, `ffmpeg`, `ffprobe`, and **Node.js 22+**
- **Rust toolchain** (for building `native/`) and **pnpm 10+** (for building `web/`)

### Build & Run
```bash
git clone -b linux https://github.com/MohammedAbunaser/stremio-enhanced.git
cd stremio-enhanced

# 1. Build the native Rust + CEF + libmpv shell
cd native
cargo build --release --locked
cd ..

# 2. Build the web UI and sync to build-native/
cd web
pnpm install
./rebuild
mkdir -p ../build-native && cp -a build/. ../build-native/
cd ..

# 3. Launch Stremio Enhanced
./launch
```

> **Desktop Entry:** Copy `stremio-enhanced.desktop` to `~/.local/share/applications/` and update the `Exec=` and `Icon=` paths to your clone directory.

---

## Shortcuts & Controls

| Input | Action |
|---|---|
| `Space` (tap) | Play / Pause |
| `Space` (hold 400 ms) | Temporary speed boost (configurable in Settings) |
| `Ctrl + Shift + I` | Toggle live `libmpv` Playback Insights & Audio Presets |
| Gamepad Right Stick | Smooth page scrolling |
| `Super + Q` / `Super + W` | Close window |

---

## Repository Layout

| Path | Description |
|---|---|
| `native/` | Rust + SDL3 + CEF OSR + embedded `libmpv` desktop shell and Anime4K shaders |
| `web/` | Stremio Web frontend with UI, subtitle, gamepad, and integration enhancements |
| `tools/` | Local RAM-cached server, CORS/API proxy, HTTP disk cache, and FFmpeg subtitle/skip helpers |
| `launch` | Smart launcher with single-instance focus and saved GPU profile handling |

---

## License

Forked from [Stremio/stremio-web](https://github.com/Stremio/stremio-web).  
Copyright © 2017–2026 Smart Code OOD. Released under the **GPL-2.0** license — see [LICENSE.md](LICENSE.md).
