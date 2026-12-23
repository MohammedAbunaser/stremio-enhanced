// Copyright (C) 2017-2026 Smart code 203358507

import { getSettings, type PosterRatingsProvider } from '../config.ts';

export type MultiSourceScores = {
    imdb?: number;
    tomatoes?: number;
    audience?: number;
    metacritic?: number;
    trakt?: number;
    tmdb?: number;
    letterboxd?: number;
    mal?: number;
    score?: number;
};

export type PosterRatingDisplay = {
    primary: string;
    secondary?: string;
    source: 'imdb' | 'tmdb' | 'mdblist';
};

const IMDB_ID_RE = /tt\d{5,12}/;
const STORAGE_KEY = 'stremio_enhanced_poster_ratings_v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 600;
const BATCH_DELAY_MS = 80;

type CachedEntry = {
    at: number;
    scores: MultiSourceScores;
};

const memoryCache = new Map<string, CachedEntry>();
const subscribers = new Map<string, Set<() => void>>();
const pendingByType: Record<'movie' | 'show', Set<string>> = {
    movie: new Set(),
    show: new Set(),
};
let flushTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
let storageLoaded = false;

const getLocalHelperBaseUrl = (): string | null => {
    const raw = getSettings().autoSyncHelperUrl || 'http://127.0.0.1:11471';
    const trimmed = raw.trim().replace(/\/+$/, '');
    return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(trimmed) ? trimmed : null;
};

const loadStorageCache = (): void => {
    if (storageLoaded) return;
    storageLoaded = true;
    try {
        if (typeof globalThis.localStorage === 'undefined') return;
        const raw = globalThis.localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        const now = Date.now();
        for (const [id, entry] of Object.entries(parsed)) {
            if (
                entry &&
                typeof entry === 'object' &&
                typeof (entry as CachedEntry).at === 'number' &&
                now - (entry as CachedEntry).at < CACHE_TTL_MS &&
                (entry as CachedEntry).scores &&
                typeof (entry as CachedEntry).scores === 'object'
            ) {
                memoryCache.set(id, entry as CachedEntry);
            }
        }
    } catch {
        // Ignore storage errors.
    }
};

let saveTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
const scheduleSaveCache = (): void => {
    if (saveTimer !== null) return;
    saveTimer = globalThis.setTimeout(() => {
        saveTimer = null;
        try {
            if (typeof globalThis.localStorage === 'undefined') return;
            const entries = Array.from(memoryCache.entries());
            if (entries.length > MAX_CACHE_ENTRIES) {
                entries.sort((a, b) => a[1].at - b[1].at);
                const trimCount = entries.length - MAX_CACHE_ENTRIES;
                for (let i = 0; i < trimCount; i++) {
                    memoryCache.delete(entries[i][0]);
                }
            }
            const out: Record<string, CachedEntry> = {};
            for (const [k, v] of memoryCache.entries()) {
                out[k] = v;
            }
            globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
        } catch {
            // Ignore quota errors.
        }
    }, 400);
};

export const extractImdbId = (input: {
    id?: unknown;
    _id?: unknown;
    href?: unknown;
    deepLinks?: unknown;
}): string | null => {
    const candidates: unknown[] = [input.id, input._id, input.href];
    if (input.deepLinks && typeof input.deepLinks === 'object') {
        const dl = input.deepLinks as Record<string, unknown>;
        candidates.push(dl.metaDetailsVideos, dl.metaDetailsStreams, dl.player);
    }
    for (const candidate of candidates) {
        if (typeof candidate !== 'string' || !candidate) continue;
        const match = IMDB_ID_RE.exec(candidate);
        if (match) return match[0];
    }
    return null;
};

export const extractInlineImdbRating = (input: {
    imdbRating?: unknown;
    links?: unknown;
}): string | null => {
    const parseScore = (raw: unknown): string | null => {
        if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= 10) {
            return raw.toFixed(1);
        }
        if (typeof raw === 'string') {
            const match = /\b(\d(?:\.\d)?|10(?:\.0)?)\b/.exec(raw.trim());
            if (match) {
                const num = Number.parseFloat(match[1]);
                if (Number.isFinite(num) && num > 0 && num <= 10) {
                    return num.toFixed(1);
                }
            }
        }
        return null;
    };

    const direct = parseScore(input.imdbRating);
    if (direct) return direct;

    if (Array.isArray(input.links)) {
        for (const link of input.links) {
            if (link && typeof link === 'object') {
                const category = String((link as Record<string, unknown>).category ?? '').toLowerCase();
                if (category === 'imdb') {
                    const fromLink = parseScore((link as Record<string, unknown>).name);
                    if (fromLink) return fromLink;
                }
            }
        }
    }

    return null;
};

export const buildExternalPosterUrl = (
    imdbId: string | null | undefined,
    provider: PosterRatingsProvider,
    rpdbApiKey: string,
    topPostersApiKey: string
): string | null => {
    if (!imdbId || !/^tt\d{5,12}$/.test(imdbId)) {
        return null;
    }
    if (provider === 'rpdb') {
        const key = typeof rpdbApiKey === 'string' ? rpdbApiKey.trim() : '';
        if (!key) return null;
        return `https://api.ratingposterdb.com/${encodeURIComponent(key)}/imdb/poster-default/${imdbId}.jpg?fallback=true`;
    }
    if (provider === 'top_posters') {
        const key = typeof topPostersApiKey === 'string' ? topPostersApiKey.trim() : '';
        if (!key) return null;
        return `https://api.top-streaming.stream/${encodeURIComponent(key)}/imdb/poster-default/${imdbId}.jpg`;
    }
    return null;
};

export const parseMdblistScores = (raw: unknown): MultiSourceScores => {
    const scores: MultiSourceScores = {};
    if (!raw || typeof raw !== 'object') return scores;
    const obj = raw as Record<string, unknown>;

    if (typeof obj.score === 'number' && Number.isFinite(obj.score) && obj.score > 0) {
        scores.score = Math.round(obj.score);
    }

    const ratings = Array.isArray(obj.ratings) ? obj.ratings : [];
    for (const item of ratings) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const source = String(entry.source ?? '').toLowerCase().trim();
        const val = typeof entry.value === 'number' && Number.isFinite(entry.value) && entry.value > 0
            ? entry.value
            : (typeof entry.score === 'number' && Number.isFinite(entry.score) && entry.score > 0 ? entry.score : null);
        if (val === null) continue;

        if (source === 'imdb') scores.imdb = Number(val.toFixed(1));
        else if (source === 'tomatoes') scores.tomatoes = Math.round(val);
        else if (source === 'tomatoesaudience' || source === 'popcorn') scores.audience = Math.round(val);
        else if (source === 'metacritic') scores.metacritic = Math.round(val);
        else if (source === 'trakt') scores.trakt = Math.round(val);
        else if (source === 'tmdb') scores.tmdb = val > 10 ? Number((val / 10).toFixed(1)) : Number(val.toFixed(1));
        else if (source === 'letterboxd') scores.letterboxd = Number(val.toFixed(1));
        else if (source === 'myanimelist' || source === 'mal') scores.mal = Number(val.toFixed(1));
    }

    return scores;
};

export const formatPosterRatingDisplay = (
    scores: MultiSourceScores | null | undefined,
    inlineImdb: string | null | undefined
): PosterRatingDisplay | null => {
    const imdbVal = typeof scores?.imdb === 'number' && scores.imdb > 0
        ? scores.imdb.toFixed(1)
        : (inlineImdb || null);
    const secondary = typeof scores?.tomatoes === 'number' && scores.tomatoes > 0
        ? `${scores.tomatoes}%`
        : (typeof scores?.mal === 'number' && scores.mal > 0 ? `MAL ${scores.mal.toFixed(1)}` : undefined);

    if (imdbVal) {
        return { primary: imdbVal, secondary, source: 'imdb' };
    }
    if (typeof scores?.tmdb === 'number' && scores.tmdb > 0) {
        return { primary: scores.tmdb.toFixed(1), secondary, source: 'tmdb' };
    }
    if (typeof scores?.score === 'number' && scores.score > 0) {
        return { primary: `${scores.score}%`, source: 'mdblist' };
    }
    return null;
};

const notifyId = (imdbId: string): void => {
    const set = subscribers.get(imdbId);
    if (!set) return;
    for (const cb of Array.from(set)) {
        cb();
    }
};

const flushBatchQueue = async (): Promise<void> => {
    flushTimer = null;
    const settings = getSettings();
    const apiKey = settings.integrations.mdblistApiKey.trim();
    const helperUrl = getLocalHelperBaseUrl();
    if (!apiKey || !helperUrl || typeof globalThis.fetch !== 'function') {
        pendingByType.movie.clear();
        pendingByType.show.clear();
        return;
    }

    for (const kind of ['movie', 'show'] as const) {
        const ids = Array.from(pendingByType[kind]);
        pendingByType[kind].clear();
        if (ids.length === 0) continue;

        try {
            const res = await globalThis.fetch(`${helperUrl}/mdblist/ratings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ apiKey, mode: 'batch', mediaType: kind, imdbIds: ids }),
            });
            if (!res.ok) continue;
            const payload = await res.json().catch(() => null);
            const items = payload?.items && typeof payload.items === 'object' ? payload.items : {};
            const now = Date.now();
            for (const id of ids) {
                const raw = items[id];
                const scores = raw ? parseMdblistScores(raw) : {};
                memoryCache.set(id, { at: now, scores });
                notifyId(id);
            }
            scheduleSaveCache();
        } catch {
            // Ignore transient network failures.
        }
    }
};

export const getCachedPosterScores = (imdbId: string): MultiSourceScores | null => {
    loadStorageCache();
    const hit = memoryCache.get(imdbId);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_TTL_MS) {
        memoryCache.delete(imdbId);
        return null;
    }
    return hit.scores;
};

export const setCachedPosterScores = (imdbId: string, scores: MultiSourceScores): void => {
    loadStorageCache();
    memoryCache.set(imdbId, { at: Date.now(), scores });
    scheduleSaveCache();
    notifyId(imdbId);
};

export const requestPosterScores = (imdbId: string, mediaType: string | undefined): void => {
    loadStorageCache();
    if (memoryCache.has(imdbId)) return;
    const settings = getSettings();
    if (!settings.integrations.mdblistApiKey.trim()) return;

    const kind: 'movie' | 'show' = mediaType === 'movie' ? 'movie' : 'show';
    pendingByType[kind].add(imdbId);
    if (flushTimer === null) {
        flushTimer = globalThis.setTimeout(() => {
            void flushBatchQueue();
        }, BATCH_DELAY_MS);
    }
};

export const subscribePosterScores = (imdbId: string, listener: () => void): (() => void) => {
    let set = subscribers.get(imdbId);
    if (!set) {
        set = new Set();
        subscribers.set(imdbId, set);
    }
    set.add(listener);
    return () => {
        const current = subscribers.get(imdbId);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
            subscribers.delete(imdbId);
        }
    };
};
