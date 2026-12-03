# Stremio Nuvio-Edition (Milestone 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Milestone 1 (Player Core & Smart Playback) in the `stremio-web` (`nuvio-edition`) fork with modular, unit-tested TypeScript enhancements running inside existing Stremio v5 Desktop via `--webui-url`.

**Architecture:** All new logic lives in isolated modules under `src/enhancements/` (each with one responsibility and Jest unit tests). Upstream `stremio-web` Player hooks (`usePlaybackSpeedHold.ts`, `useAudio.ts`, `useSubtitles.ts`, `IntroOutroPopup.tsx`, `Player.js`) receive minimal, clean integration calls so upstream rebases stay painless.

**Tech Stack:** TypeScript 5.9, React 18.3, Webpack 5, Less, Jest 29.7, pnpm 11, Stremio v5 Desktop (`stremio-shell-ng.exe`).

## Global Constraints

- Target repo: `C:\Users\Moham\Projects\stremio-web` on branch `nuvio-edition`.
- Package manager: `pnpm` (respect `pnpm-lock.yaml`; never mix with `npm install`).
- Keep `stremio-core` cloud library item schema (`state.video_id`, `state.timeOffset`, `state.bingeGroup`) untouched for 100% official Stremio Android sync compatibility.
- Every external API call (AniSkip, IntroDB, optional local `auto_sync` helper) must use a `3s–5s` timeout and fail silently without blocking playback or showing error modals.
- Every enhancement setting is persisted under `localStorage` key `stremio_nuvio_settings_v1` with safe JSON error guards.
- Skip Intro, Skip Recap, Skip Outro, and Skip to Post-Credits must each be individually toggleable in settings.

---

### Task 1: Central Settings Store (`src/enhancements/config.ts`)

**Files:**
- Create: `src/enhancements/config.ts`
- Test: `tests/enhancements/config.test.ts`

**Interfaces:**
- Produces:
  - `NuvioSettings` type
  - `DEFAULT_SETTINGS: NuvioSettings`
  - `getSettings(): NuvioSettings`
  - `getSetting<K extends keyof NuvioSettings>(key: K): NuvioSettings[K]`
  - `setSetting<K extends keyof NuvioSettings>(key: K, value: NuvioSettings[K]): void`
  - `subscribeSettings(listener: (s: NuvioSettings) => void): () => void`

- [ ] **Step 1: Install dependencies with pnpm (if `node_modules` missing)**

Run (outside sandbox on Windows per pnpm rule):
```powershell
Set-Location "C:\Users\Moham\Projects\stremio-web"
pnpm install
```
Expected: `node_modules` installed cleanly, `pnpm test` runs Jest.

- [ ] **Step 2: Write the failing test**

Create `tests/enhancements/config.test.ts`:
```ts
import { DEFAULT_SETTINGS, getSetting, getSettings, setSetting, subscribeSettings } from '../../src/enhancements/config';

describe('enhancements/config', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    test('returns defaults when localStorage is empty', () => {
        expect(getSettings()).toEqual(DEFAULT_SETTINGS);
        expect(getSetting('allowedSubtitleLanguages')).toEqual(['eng', 'en', 'ara', 'ar']);
        expect(getSetting('skipSegments')).toEqual({
            enabled: true,
            intro: true,
            recap: true,
            outro: true,
            postCredits: true,
        });
    });

    test('persists updates and notifies subscribers', () => {
        const listener = jest.fn();
        const unsub = subscribeSettings(listener);

        setSetting('autoSyncSubtitles', false);
        expect(getSetting('autoSyncSubtitles')).toBe(false);
        expect(listener).toHaveBeenCalledTimes(1);

        unsub();
        setSetting('autoSyncSubtitles', true);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    test('recovers safely from corrupted JSON in localStorage', () => {
        localStorage.setItem('stremio_nuvio_settings_v1', '{invalid json');
        expect(getSettings()).toEqual(DEFAULT_SETTINGS);
    });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm exec jest tests/enhancements/config.test.ts`
Expected: FAIL — cannot find module `../../src/enhancements/config`.

- [ ] **Step 4: Implement `src/enhancements/config.ts`**

```ts
export type SkipSegmentsSettings = {
    enabled: boolean;
    intro: boolean;
    recap: boolean;
    outro: boolean;
    postCredits: boolean;
};

export type SubtitleStyleSettings = {
    fontFamily: string;
    fontSize: number;
    textColor: string;
    shadowEnabled: boolean;
    outlineEnabled: boolean;
    outlineWidth: number;
    outlineColor: string;
    backgroundColor: string;
    bottomOffset: number;
};

export type NuvioSettings = {
    allowedSubtitleLanguages: string[];
    preferOriginalAudio: boolean;
    autoSyncSubtitles: boolean;
    autoSyncHelperUrl: string;
    suppressSubtitlesLoadedToast: boolean;
    skipSegments: SkipSegmentsSettings;
    enableNextEpisodePreload: boolean;
    subtitleStyle: SubtitleStyleSettings;
};

export const STORAGE_KEY = 'stremio_nuvio_settings_v1';

export const DEFAULT_SETTINGS: NuvioSettings = {
    allowedSubtitleLanguages: ['eng', 'en', 'ara', 'ar'],
    preferOriginalAudio: true,
    autoSyncSubtitles: true,
    autoSyncHelperUrl: 'http://127.0.0.1:11479',
    suppressSubtitlesLoadedToast: true,
    skipSegments: {
        enabled: true,
        intro: true,
        recap: true,
        outro: true,
        postCredits: true,
    },
    enableNextEpisodePreload: true,
    subtitleStyle: {
        fontFamily: 'Cairo, "Segoe UI", sans-serif',
        fontSize: 100,
        textColor: '#FFFFFF',
        shadowEnabled: true,
        outlineEnabled: false,
        outlineWidth: 2,
        outlineColor: '#000000',
        backgroundColor: 'rgba(0, 0, 0, 0)',
        bottomOffset: 0,
    },
};

type Listener = (settings: NuvioSettings) => void;
const listeners = new Set<Listener>();

export const getSettings = (): NuvioSettings => {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { ...DEFAULT_SETTINGS, skipSegments: { ...DEFAULT_SETTINGS.skipSegments }, subtitleStyle: { ...DEFAULT_SETTINGS.subtitleStyle } };
        const parsed = JSON.parse(raw) as Partial<NuvioSettings>;
        return {
            ...DEFAULT_SETTINGS,
            ...parsed,
            skipSegments: { ...DEFAULT_SETTINGS.skipSegments, ...(parsed.skipSegments ?? {}) },
            subtitleStyle: { ...DEFAULT_SETTINGS.subtitleStyle, ...(parsed.subtitleStyle ?? {}) },
        };
    } catch {
        return { ...DEFAULT_SETTINGS, skipSegments: { ...DEFAULT_SETTINGS.skipSegments }, subtitleStyle: { ...DEFAULT_SETTINGS.subtitleStyle } };
    }
};

export const getSetting = <K extends keyof NuvioSettings>(key: K): NuvioSettings[K] => {
    return getSettings()[key];
};

export const setSetting = <K extends keyof NuvioSettings>(key: K, value: NuvioSettings[K]): void => {
    const next: NuvioSettings = { ...getSettings(), [key]: value };
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Ignore storage quota errors
    }
    listeners.forEach((listener) => listener(next));
};

export const subscribeSettings = (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};
```

- [ ] **Step 5: Run test to verify it passes & commit**

Run: `pnpm exec jest tests/enhancements/config.test.ts`
Expected: PASS (3 tests).
```bash
git add src/enhancements/config.ts tests/enhancements/config.test.ts
git commit -m "feat(enhancements): add central Nuvio settings store"
```

---

### Task 2: Hold-Space Speed Pill (`src/enhancements/speedPill/`)

**Files:**
- Create: `src/enhancements/speedPill/SpeedPill.tsx`
- Create: `src/enhancements/speedPill/SpeedPill.less`
- Modify: `src/routes/Player/usePlaybackSpeedHold.ts:14-62`
- Modify: `src/routes/Player/Player.js` (render `<SpeedPill speed={playbackSpeedHold.holdingSpeed} />`)

**Interfaces:**
- `usePlaybackSpeedHold` adds `holdingSpeed: number | null` to its return object.
- `SpeedPill({ speed }: { speed: number | null })` renders top-center rounded pill when `speed !== null`.

- [ ] **Step 1: Expose `holdingSpeed` in `src/routes/Player/usePlaybackSpeedHold.ts`**

Add `const [holdingSpeed, setHoldingSpeed] = useState<number | null>(null);`:
- Inside `start`'s `setTimeout` callback: call `setHoldingSpeed(2);` right next to `setPlaybackSpeed(2);`.
- Inside `finish`: call `setHoldingSpeed(null);` whenever `hold.active` was true (and in `cancel`).
- Return `{ start, finish, cancel, isActive, consumeClick, holdingSpeed }`.

- [ ] **Step 2: Create `src/enhancements/speedPill/SpeedPill.tsx` and `SpeedPill.less`**

```tsx
import React from 'react';
import styles from './SpeedPill.less';

type Props = {
    speed: number | null;
};

const SpeedPill = ({ speed }: Props) => {
    if (speed === null) return null;
    return (
        <div className={styles['speed-pill']} role="status" aria-live="polite">
            <span className={styles['value']}>{speed}x</span>
            <span className={styles['arrows']} aria-hidden="true">▸▸</span>
        </div>
    );
};

export default SpeedPill;
```

`SpeedPill.less`:
```less
.speed-pill {
    position: absolute;
    top: 2rem;
    left: 50%;
    transform: translateX(-50%);
    z-index: 40;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.45rem 1rem;
    border-radius: 999px;
    background: rgba(15, 15, 20, 0.78);
    backdrop-filter: blur(12px);
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #ffffff;
    font-size: 0.95rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    pointer-events: none;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    animation: speedPillIn 140ms ease-out;
}

.arrows {
    opacity: 0.85;
    font-size: 0.85rem;
}

@keyframes speedPillIn {
    from {
        opacity: 0;
        transform: translateX(-50%) scale(0.92);
    }
    to {
        opacity: 1;
        transform: translateX(-50%) scale(1);
    }
}
```

- [ ] **Step 3: Wire `<SpeedPill speed={playbackSpeedHold.holdingSpeed} />` into `src/routes/Player/Player.js`**

Import `const { default: SpeedPill } = require('stremio/enhancements/speedPill/SpeedPill');` and render `<SpeedPill speed={playbackSpeedHold.holdingSpeed} />` inside the main player container.

- [ ] **Step 4: Build check & commit**

Run: `pnpm exec tsc --noEmit` (or `pnpm build`)
```bash
git add src/enhancements/speedPill src/routes/Player/usePlaybackSpeedHold.ts src/routes/Player/Player.js
git commit -m "feat(player): add floating top SpeedPill during hold-space playback speed"
```

---

### Task 3: Subtitle Language Filter — English & Arabic Only (`src/enhancements/subtitleFilter/`)

**Files:**
- Create: `src/enhancements/subtitleFilter/filterSubtitles.ts`
- Modify: `src/routes/Player/useSubtitles.ts` (filter `video.state.subtitlesTracks` & `video.state.extraSubtitlesTracks` via `filterSubtitles`)
- Test: `tests/enhancements/subtitleFilter.test.ts`

**Interfaces:**
- Consumes: `getSetting('allowedSubtitleLanguages')` from `src/enhancements/config.ts`.
- Produces: `filterSubtitles<T extends { lang?: string | null; label?: string | null }>(tracks: T[], allowed?: string[]): T[]`.

- [ ] **Step 1: Write the failing test**

Create `tests/enhancements/subtitleFilter.test.ts`:
```ts
import { filterSubtitles } from '../../src/enhancements/subtitleFilter/filterSubtitles';

describe('enhancements/subtitleFilter', () => {
    const sampleTracks = [
        { id: '1', lang: 'eng', label: 'English' },
        { id: '2', lang: 'ara', label: 'Arabic' },
        { id: '3', lang: 'fre', label: 'French' },
        { id: '4', lang: 'spa', label: 'Spanish' },
        { id: '5', lang: 'ar', label: 'العربية' },
        { id: '6', lang: 'en-US', label: 'English (SDH)' },
        { id: '7', lang: 'jpn', label: 'Japanese' },
    ];

    test('keeps only English and Arabic tracks by default', () => {
        const result = filterSubtitles(sampleTracks);
        expect(result.map((t) => t.id)).toEqual(['1', '2', '5', '6']);
    });

    test('returns all tracks when allowed list is empty', () => {
        expect(filterSubtitles(sampleTracks, []).length).toBe(sampleTracks.length);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec jest tests/enhancements/subtitleFilter.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/enhancements/subtitleFilter/filterSubtitles.ts`**

```ts
import { getSetting } from '../config';

const LANGUAGE_ALIASES: Record<string, string> = {
    en: 'eng',
    eng: 'eng',
    english: 'eng',
    ar: 'ara',
    ara: 'ara',
    arb: 'ara',
    arabic: 'ara',
    'عربي': 'ara',
    'العربية': 'ara',
};

const canonicalize = (raw?: string | null): string => {
    if (!raw) return '';
    const cleaned = raw.trim().toLowerCase().split(/[-_]/)[0];
    return LANGUAGE_ALIASES[cleaned] ?? cleaned;
};

export const filterSubtitles = <T extends { lang?: string | null; label?: string | null }>(
    tracks: T[],
    allowed?: string[],
): T[] => {
    const allowList = allowed ?? getSetting('allowedSubtitleLanguages');
    if (!allowList || allowList.length === 0) return tracks;

    const allowedSet = new Set(allowList.map((code) => canonicalize(code)));
    return tracks.filter((track) => {
        const fromLang = canonicalize(track.lang);
        if (fromLang && allowedSet.has(fromLang)) return true;
        const fromLabel = canonicalize(track.label);
        return Boolean(fromLabel && allowedSet.has(fromLabel));
    });
};
```

- [ ] **Step 4: Wire `filterSubtitles` into `src/routes/Player/useSubtitles.ts`**

Create memoized `filteredSubtitlesTracks` and `filteredExtraSubtitlesTracks` in `useSubtitles.ts` and pass them into `allTracks`, `resolveBestCandidate`, and `menuProps`.

- [ ] **Step 5: Run tests & commit**

Run: `pnpm exec jest tests/enhancements/subtitleFilter.test.ts`
Expected: PASS.
```bash
git add src/enhancements/subtitleFilter src/routes/Player/useSubtitles.ts tests/enhancements/subtitleFilter.test.ts
git commit -m "feat(subtitles): filter subtitle tracks to English and Arabic only"
```

---

### Task 4: Metadata-Driven Original Audio Selection (`src/enhancements/originalAudio/`)

**Files:**
- Create: `src/enhancements/originalAudio/resolveOriginalLanguage.ts`
- Modify: `src/routes/Player/useAudio.ts:29-118`
- Modify: `src/routes/Player/Player.js` (pass `metaItemContent` to `useAudio`)
- Test: `tests/enhancements/originalAudio.test.ts`

**Interfaces:**
- Produces:
  - `resolveOriginalLanguage(meta: { id?: string; country?: string; language?: string; genres?: string[] } | null): string | null`
  - `getSeriesAudioOverride(seriesId?: string | null): string | null`
  - `setSeriesAudioOverride(seriesId: string, langCode: string): void`

- [ ] **Step 1: Write the failing test**

Create `tests/enhancements/originalAudio.test.ts`:
```ts
import { resolveOriginalLanguage, getSeriesAudioOverride, setSeriesAudioOverride } from '../../src/enhancements/originalAudio/resolveOriginalLanguage';

describe('enhancements/originalAudio', () => {
    beforeEach(() => localStorage.clear());

    test('resolves Japanese for anime / Japan country', () => {
        expect(resolveOriginalLanguage({ id: 'tt0988824', country: 'Japan' })).toBe('jpn');
        expect(resolveOriginalLanguage({ id: 'tt123', language: 'Japanese, English' })).toBe('jpn');
    });

    test('resolves French, Finnish, Spanish, Korean from country or language', () => {
        expect(resolveOriginalLanguage({ id: 'tt1', country: 'France' })).toBe('fre');
        expect(resolveOriginalLanguage({ id: 'tt2', country: 'Finland' })).toBe('fin');
        expect(resolveOriginalLanguage({ id: 'tt3', country: 'Spain' })).toBe('spa');
        expect(resolveOriginalLanguage({ id: 'tt4', country: 'South Korea' })).toBe('kor');
    });

    test('remembers manual per-series audio override', () => {
        setSeriesAudioOverride('tt0988824', 'eng');
        expect(getSeriesAudioOverride('tt0988824')).toBe('eng');
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec jest tests/enhancements/originalAudio.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/enhancements/originalAudio/resolveOriginalLanguage.ts`**

Map common `meta.language` primary entry (first listed language) and `meta.country` values (`Japan` → `jpn`, `France` → `fre`, `Finland` → `fin`, `Spain`/`Mexico`/`Argentina` → `spa`, `South Korea` → `kor`, `Germany` → `ger`, `Italy` → `ita`, `Sweden` → `swe`, `Norway` → `nor`, `Denmark` → `dan`, `Turkey` → `tur`, `Brazil`/`Portugal` → `por`, `China`/`Taiwan`/`Hong Kong` → `chi`, `United States`/`United Kingdom`/`Canada`/`Australia` → `eng`), with `localStorage` caching under `stremio_nuvio_orig_lang_cache_v1` and manual series override under `stremio_nuvio_series_audio_v1`.

- [ ] **Step 4: Wire into `src/routes/Player/useAudio.ts`**

In `findPreferredTrack`, when `getSetting('preferOriginalAudio')` is true, check:
1. Per-series manual override (`getSeriesAudioOverride(seriesId)`)
2. `savedTrack` (if explicitly chosen)
3. `originalLanguage` (resolved from `metaItem`, ignoring MKV `default`)
4. `settings.audioLanguage` fallback.
In `selectTrack(id)`, also save `setSeriesAudioOverride(seriesId, language)` so manual choices stick across episodes.

- [ ] **Step 5: Run tests & commit**

Run: `pnpm exec jest tests/enhancements/originalAudio.test.ts`
Expected: PASS.
```bash
git add src/enhancements/originalAudio src/routes/Player/useAudio.ts src/routes/Player/Player.js tests/enhancements/originalAudio.test.ts
git commit -m "feat(audio): auto-select original language audio from title metadata"
```

---

### Task 5: Smooth Subtitle Loading UX (`src/enhancements/subtitleUX/`)

**Files:**
- Modify: `src/routes/Player/useSubtitles.ts:492-536` (suppress `"PLAYER_SUBTITLES_LOADED"` toast when `suppressSubtitlesLoadedToast` is true; track `loadingTrackId` state)
- Modify: `src/routes/Player/SubtitlesMenu/` (show subtle inline loading indicator on the active track row while loading)

- [ ] **Step 1: Suppress intrusive toast & track `loadingTrackId` in `useSubtitles.ts`**

- Add `const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);`.
- In `selectEmbeddedTrack` / `selectExtraTrack`: call `setLoadingTrackId(track.id)`.
- In `onSubtitlesTrackLoaded` / `onExtraSubtitlesTrackLoaded`: call `setLoadingTrackId(null)` and skip `toast.show(...)` when `getSetting('suppressSubtitlesLoadedToast')` is `true`.
- Pass `loadingTrackId` in `menuProps`.

- [ ] **Step 2: Render inline subtle spinner on the loading track in `SubtitlesMenu`**

Show a minimal CSS spinner next to the label when `track.id === loadingTrackId`.

- [ ] **Step 3: Build check & commit**

Run: `pnpm exec tsc --noEmit`
```bash
git add src/routes/Player/useSubtitles.ts src/routes/Player/SubtitlesMenu
git commit -m "feat(subtitles): replace jarring subtitles-loaded toast with smooth inline indicator"
```

---

### Task 6: Dual-Mode `auto_sync` (`src/enhancements/subtitleSync/` & `tools/subsync-helper/`)

**Files:**
- Create: `src/enhancements/subtitleSync/cueAlign.ts`
- Create: `src/enhancements/subtitleSync/useAutoSync.ts`
- Create: `tools/subsync-helper/server.mjs`
- Modify: `src/routes/Player/useSubtitles.ts` (trigger `auto_sync` when external track selected and `autoSyncSubtitles` is enabled)
- Test: `tests/enhancements/cueAlign.test.ts`

**Interfaces:**
- Produces:
  - `parseSubtitleCues(text: string): Array<{ startMs: number; endMs: number }>`
  - `alignCues(reference: Cue[], target: Cue[]): { offsetMs: number; scale: number; confidence: number }`
  - `useAutoSync(...)` returning `{ autoSyncEnabled, setAutoSyncEnabled, autoSyncStatus }`

- [ ] **Step 1: Write the failing test**

Create `tests/enhancements/cueAlign.test.ts`:
```ts
import { alignCues, parseSubtitleCues } from '../../src/enhancements/subtitleSync/cueAlign';

describe('enhancements/subtitleSync/cueAlign', () => {
    const ref = Array.from({ length: 40 }, (_, i) => ({
        startMs: 5000 + i * 3500,
        endMs: 7000 + i * 3500,
    }));

    test('parses SRT and WebVTT timestamps', () => {
        const srt = `1\n00:00:01,500 --> 00:00:03,250\nHello\n\n2\n00:01:02,000 --> 00:01:04,000\nWorld`;
        expect(parseSubtitleCues(srt)).toEqual([
            { startMs: 1500, endMs: 3250 },
            { startMs: 62000, endMs: 64000 },
        ]);
    });

    test('detects constant positive and negative offset accurately', () => {
        const shifted = ref.map((c) => ({ startMs: c.startMs + 1800, endMs: c.endMs + 1800 }));
        const res = alignCues(ref, shifted);
        expect(Math.abs(res.offsetMs - (-1800))).toBeLessThan(120);
        expect(res.confidence).toBeGreaterThan(0.7);
    });

    test('detects 23.976 vs 25.0 FPS drift', () => {
        const ratio = 25 / 23.976;
        const drifted = ref.map((c) => ({
            startMs: Math.round(c.startMs * ratio) + 500,
            endMs: Math.round(c.endMs * ratio) + 500,
        }));
        const res = alignCues(ref, drifted);
        expect(Math.abs(res.scale - (23.976 / 25))).toBeLessThan(0.01);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec jest tests/enhancements/cueAlign.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `cueAlign.ts`, `useAutoSync.ts`, and `tools/subsync-helper/server.mjs`**

- `cueAlign.ts`: Parses SRT/VTT cue timestamps, evaluates candidate scale factors (`1.0`, `23.976/25`, `25/23.976`, `23.976/24`, `24/23.976`) with histogram/median pairwise delta voting on cue start times, returning `{ offsetMs, scale, confidence }`.
- `useAutoSync.ts`: When an external track is selected and `autoSyncSubtitles` is enabled:
  1. If an embedded/reference cue list is available, aligns in-browser in `<1s` and dispatches `changeDelay(Math.round(offsetMs))`.
  2. Otherwise, checks `getSetting('autoSyncHelperUrl') + '/health'` (2s timeout) and posts to `/sync` if available; fails silently if absent.
  3. Exposes `autoSyncStatus` (e.g., `'Syncing...'`, `'Auto-synced -1.8s'`, or `null`).
- `tools/subsync-helper/server.mjs`: Tiny Node HTTP server on `127.0.0.1:11479` with `/health` and `/sync` endpoints calling local `alass-cli` or `ffsubsync` if installed.

- [ ] **Step 4: Run tests & commit**

Run: `pnpm exec jest tests/enhancements/cueAlign.test.ts`
Expected: PASS.
```bash
git add src/enhancements/subtitleSync tools/subsync-helper src/routes/Player/useSubtitles.ts tests/enhancements/cueAlign.test.ts
git commit -m "feat(subtitles): add dual-mode auto_sync cue aligner and optional local helper"
```

---

### Task 7: Custom Subtitle Styling (`src/enhancements/subtitleStyle/`)

**Files:**
- Create: `src/enhancements/subtitleStyle/applyCustomSubtitleStyle.ts`
- Modify: `src/routes/Player/useSubtitles.ts:211-221` (call `applyCustomSubtitleStyle` inside `applySubtitleStyle`)

- [ ] **Step 1: Implement `src/enhancements/subtitleStyle/applyCustomSubtitleStyle.ts`**

Reads `getSetting('subtitleStyle')`, sets CSS custom properties (`--nuvio-sub-font`, `--nuvio-sub-shadow`, `--nuvio-sub-outline`) on `document.documentElement`, and forwards `fontSize`, `bottomOffset`, `textColor`, `backgroundColor`, `outlineColor` to Stremio's `video` subtitle setters so both HTML5 and `libmpv` inherit the styling cleanly.

- [ ] **Step 2: Wire into `useSubtitles.ts` & commit**

Run: `pnpm exec tsc --noEmit`
```bash
git add src/enhancements/subtitleStyle src/routes/Player/useSubtitles.ts
git commit -m "feat(subtitles): add Nuvio-style custom subtitle font, shadow, and offset support"
```

---

### Task 8: Skip Intro / Recap / Outro / Post-Credits (`src/enhancements/skipSegments/`)

**Files:**
- Create: `src/enhancements/skipSegments/segmentMatcher.ts`
- Create: `src/enhancements/skipSegments/useSkipSegments.ts`
- Modify: `src/routes/Player/IntroOutroPopup/IntroOutroPopup.tsx` (extend `type` to `'intro' | 'recap' | 'outro' | 'postCredits'`)
- Modify: `src/routes/Player/Player.js` (wire `useSkipSegments` + `S` keyboard shortcut)
- Test: `tests/enhancements/skipSegments.test.ts`

**Interfaces:**
- Produces:
  - `SkipSegmentType = 'intro' | 'recap' | 'outro' | 'postCredits'`
  - `getActiveSkipAction(currentTimeSec, segments, subtitleCues, config): { type: SkipSegmentType; label: string; targetSec: number } | null`

- [ ] **Step 1: Write the failing test**

Create `tests/enhancements/skipSegments.test.ts`:
```ts
import { getActiveSkipAction } from '../../src/enhancements/skipSegments/segmentMatcher';
import { DEFAULT_SETTINGS } from '../../src/enhancements/config';

describe('enhancements/skipSegments', () => {
    const segments = [
        { type: 'recap' as const, start: 0, end: 45 },
        { type: 'intro' as const, start: 60, end: 150 },
        { type: 'outro' as const, start: 1320, end: 1410 },
    ];

    test('returns Skip Recap and Skip Intro inside their windows', () => {
        expect(getActiveSkipAction(20, segments, [], DEFAULT_SETTINGS.skipSegments)?.type).toBe('recap');
        expect(getActiveSkipAction(90, segments, [], DEFAULT_SETTINGS.skipSegments)?.targetSec).toBe(150);
    });

    test('returns Skip to Post-Credits during outro only when dialogue exists past outro.end', () => {
        const cuesWithPostCredit = [{ startMs: 1425000, endMs: 1430000 }];
        const action = getActiveSkipAction(1350, segments, cuesWithPostCredit, DEFAULT_SETTINGS.skipSegments);
        expect(action?.type).toBe('postCredits');
        expect(action?.targetSec).toBe(1424);
    });

    test('returns Skip Outro when no post-credit dialogue exists', () => {
        const action = getActiveSkipAction(1350, segments, [], DEFAULT_SETTINGS.skipSegments);
        expect(action?.type).toBe('outro');
    });

    test('respects individual settings toggles', () => {
        const cfg = { ...DEFAULT_SETTINGS.skipSegments, intro: false };
        expect(getActiveSkipAction(90, segments, [], cfg)).toBeNull();
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec jest tests/enhancements/skipSegments.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `segmentMatcher.ts`, `useSkipSegments.ts`, and update `IntroOutroPopup.tsx` + `Player.js`**

- `segmentMatcher.ts`: Pure matching + AniSkip / IntroDB fetchers with 4s AbortController timeout and `localStorage` cache. Post-credit detection checks explicit `postCredits` segment OR any subtitle cue starting `>= outro.end + 2s` and before `duration - 3s`.
- `IntroOutroPopup.tsx`: Maps `'intro' → 'Skip Intro'`, `'recap' → 'Skip Recap'`, `'outro' → 'Skip Outro'`, `'postCredits' → 'Skip to Post-Credits'`.

- [ ] **Step 4: Run tests & commit**

Run: `pnpm exec jest tests/enhancements/skipSegments.test.ts`
Expected: PASS.
```bash
git add src/enhancements/skipSegments src/routes/Player/IntroOutroPopup src/routes/Player/Player.js tests/enhancements/skipSegments.test.ts
git commit -m "feat(player): add toggleable skip intro, recap, outro, and post-credits"
```

---

### Task 9: Binge-Watch Android Sync & Next-Episode Preload (`src/enhancements/bingeSync/`, `src/enhancements/nextEpisode/`)

**Files:**
- Create: `src/enhancements/bingeSync/matchBingeStream.ts`
- Create: `src/enhancements/nextEpisode/useNextEpisodePreload.ts`
- Modify: `src/routes/Player/Player.js` (wire next-episode preloading + binge-group direct launch)
- Test: `tests/enhancements/bingeSync.test.ts`

**Interfaces:**
- Produces: `matchBingeStream(streams: Stream[], targetBingeGroup?: string | null): Stream | null`

- [ ] **Step 1: Write the failing test**

Create `tests/enhancements/bingeSync.test.ts`:
```ts
import { matchBingeStream } from '../../src/enhancements/bingeSync/matchBingeStream';

describe('enhancements/bingeSync', () => {
    const streams = [
        { url: 'https://a', behaviorHints: { bingeGroup: 'torrentio-1080p' } },
        { url: 'https://b', behaviorHints: { bingeGroup: 'torrentio-4k' } },
    ];

    test('matches exact bingeGroup stream', () => {
        expect(matchBingeStream(streams, 'torrentio-4k')?.url).toBe('https://b');
    });

    test('returns null when bingeGroup does not match', () => {
        expect(matchBingeStream(streams, 'unknown-group')).toBeNull();
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec jest tests/enhancements/bingeSync.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `matchBingeStream.ts`, `useNextEpisodePreload.ts`, and wire into `Player.js`**

- Keeps `stremio-core`'s library item `bingeGroup` and `timeOffset` intact for seamless Android sync.
- Pre-queries next-episode streams when `remainingTime <= 90s` or Outro starts (when `enableNextEpisodePreload` is true) and hands the pre-matched stream straight to `nextVideo()` on Play Now / countdown completion.

- [ ] **Step 4: Run full Jest suite + live Stremio v5 verification**

Run:
```powershell
Set-Location "C:\Users\Moham\Projects\stremio-web"
pnpm exec jest tests/enhancements/
pnpm build
```
Then launch live inside Stremio v5 Desktop:
```powershell
& "C:\Users\Moham\AppData\Local\Programs\Stremio\stremio-shell-ng.exe" --webui-url="http://localhost:8080"
```
Verify:
1. Hold-space displays top rounded `2x ▸▸` pill.
2. Subtitles menu shows only English & Arabic (no other languages) and no jarring "Subtitles loaded" toast.
3. Anime / foreign episode auto-selects original language audio instead of English dub.
4. External subtitle triggers `auto_sync` cleanly.
5. Skip Intro / Recap / Outro / Post-Credits pill appears on matching segments and respects settings toggles.
6. Continue Watching progress + `bingeGroup` syncs to official Stremio Android.

- [ ] **Step 5: Final commit**

```bash
git add src/enhancements/bingeSync src/enhancements/nextEpisode src/routes/Player/Player.js tests/enhancements/bingeSync.test.ts
git commit -m "feat(player): add binge-group stream matching and next-episode preloading"
```
