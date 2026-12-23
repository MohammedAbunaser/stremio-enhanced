// Copyright (C) 2017-2026 Smart code 203358507

import { resolveMalId } from '../skipSegments/segmentMatcher.ts';
import { createSharedRequest } from '../sharedRequest.ts';

export const FILLER_CACHE_STORAGE_KEY = 'stremio_enhanced_filler_cache_v2';
const FILLER_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FILLER_CACHE_ENTRIES = 500;
const FETCH_TIMEOUT_MS = 10000;
const RETRY_DELAY_MS = 600;
const MAX_JIKAN_PAGES = 15;

type FillerCacheEntry = {
    timestamp: number;
    episodes: number[];
};

type FillerCacheMap = Record<string, FillerCacheEntry>;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const getStorage = (): Storage | null => {
    try {
        return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
    } catch {
        return null;
    }
};

const sanitizeEpisodes = (raw: unknown): number[] => {
    if (!Array.isArray(raw)) {
        return [];
    }

    const unique = new Set<number>();
    for (const item of raw) {
        if (typeof item === 'number' && Number.isFinite(item) && item > 0) {
            unique.add(Math.trunc(item));
        }
    }

    return Array.from(unique).sort((a, b) => a - b);
};

const readFillerCache = (): FillerCacheMap => {
    const storage = getStorage();
    if (!storage) {
        return {};
    }

    try {
        const raw = storage.getItem(FILLER_CACHE_STORAGE_KEY);
        if (!raw) {
            return {};
        }

        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
            return {};
        }

        const now = Date.now();
        const valid: FillerCacheMap = {};
        for (const [key, entry] of Object.entries(parsed)) {
            if (
                isPlainObject(entry) &&
                typeof entry.timestamp === 'number' &&
                Number.isFinite(entry.timestamp) &&
                now - entry.timestamp < FILLER_CACHE_TTL_MS &&
                Array.isArray(entry.episodes)
            ) {
                valid[key] = {
                    timestamp: entry.timestamp,
                    episodes: sanitizeEpisodes(entry.episodes),
                };
            }
        }
        return valid;
    } catch {
        return {};
    }
};

const writeFillerCacheEntry = (cacheKey: string, episodes: number[]): void => {
    const storage = getStorage();
    if (!storage) {
        return;
    }

    try {
        const cache = readFillerCache();
        cache[cacheKey] = {
            timestamp: Date.now(),
            episodes: sanitizeEpisodes(episodes),
        };

        const keys = Object.keys(cache);
        if (keys.length > MAX_FILLER_CACHE_ENTRIES) {
            keys.sort((a, b) => cache[a].timestamp - cache[b].timestamp);
            for (let i = 0; i < keys.length - MAX_FILLER_CACHE_ENTRIES; i++) {
                delete cache[keys[i]];
            }
        }

        storage.setItem(FILLER_CACHE_STORAGE_KEY, JSON.stringify(cache));
    } catch {
        // Ignore storage quota or security errors.
    }
};

const fetchJsonWithTimeout = async (
    url: string,
    timeoutMs: number,
    outerSignal?: AbortSignal
): Promise<{ ok: boolean; status: number; data: unknown } | null> => {
    if (typeof globalThis.fetch !== 'function') {
        return null;
    }

    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();

    if (outerSignal) {
        if (outerSignal.aborted) {
            controller.abort();
        } else {
            outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        }
    }

    const timeoutId = globalThis.setTimeout(() => {
        controller.abort();
    }, timeoutMs);

    try {
        const response = await globalThis.fetch(url, {
            method: 'GET',
            signal: controller.signal,
        });
        if (!response.ok) {
            return { ok: false, status: response.status, data: null };
        }
        const data: unknown = await response.json();
        return { ok: true, status: response.status, data };
    } catch {
        return null;
    } finally {
        globalThis.clearTimeout(timeoutId);
        if (outerSignal) {
            outerSignal.removeEventListener('abort', onOuterAbort);
        }
    }
};

const delayWithAbort = (ms: number, signal?: AbortSignal): Promise<boolean> => {
    if (signal?.aborted) {
        return Promise.resolve(false);
    }

    return new Promise((resolve) => {
        const onAbort = () => {
            globalThis.clearTimeout(timerId);
            resolve(false);
        };
        const timerId = globalThis.setTimeout(() => {
            if (signal) {
                signal.removeEventListener('abort', onAbort);
            }
            resolve(true);
        }, ms);
        if (signal) {
            signal.addEventListener('abort', onAbort, { once: true });
        }
    });
};

export const fetchAnimeFillerEpisodes = async (
    imdbId: string,
    season?: number,
    signal?: AbortSignal
): Promise<number[]> => {
    const trimmedId = typeof imdbId === 'string' ? imdbId.trim() : '';
    if (!trimmedId || signal?.aborted) {
        return [];
    }

    const normalizedSeason = typeof season === 'number' && Number.isFinite(season) ? season : undefined;
    const cacheKey = `${trimmedId}|${normalizedSeason ?? ''}`;
    const cache = readFillerCache();
    if (Object.prototype.hasOwnProperty.call(cache, cacheKey)) {
        return cache[cacheKey].episodes;
    }

    try {
        const malId = await resolveMalId(trimmedId, normalizedSeason, signal);
        if (signal?.aborted) {
            return [];
        }

        if (!malId) {
            writeFillerCacheEntry(cacheKey, []);
            return [];
        }

        const fillerSet = new Set<number>();
        let completedCleanly = true;

        for (let page = 1; page <= MAX_JIKAN_PAGES; page++) {
            if (signal?.aborted) {
                completedCleanly = false;
                break;
            }

            const url = `https://api.jikan.moe/v4/anime/${malId}/episodes?page=${page}`;
            let res = await fetchJsonWithTimeout(url, FETCH_TIMEOUT_MS, signal);
            if ((!res || res.status === 429) && !signal?.aborted) {
                const waited = await delayWithAbort(RETRY_DELAY_MS, signal);
                if (waited && !signal?.aborted) {
                    res = await fetchJsonWithTimeout(url, FETCH_TIMEOUT_MS, signal);
                }
            }
            if (!res || !res.ok || res.status === 429 || !isPlainObject(res.data)) {
                completedCleanly = false;
                break;
            }

            const episodesData = Array.isArray(res.data.data) ? res.data.data : [];
            for (const ep of episodesData) {
                if (
                    isPlainObject(ep) &&
                    ep.filler === true &&
                    typeof ep.mal_id === 'number' &&
                    Number.isFinite(ep.mal_id) &&
                    ep.mal_id > 0
                ) {
                    fillerSet.add(Math.trunc(ep.mal_id));
                }
            }

            const pagination = isPlainObject(res.data.pagination) ? res.data.pagination : null;
            if (!pagination || pagination.has_next_page !== true) {
                break;
            }
        }

        const sorted = Array.from(fillerSet).sort((a, b) => a - b);
        if (completedCleanly && !signal?.aborted) {
            writeFillerCacheEntry(cacheKey, sorted);
        }

        return sorted;
    } catch {
        return [];
    }
};

export default fetchAnimeFillerEpisodes;

export type AnimeFillerData = {
    filler: number[];
    mixed: number[];
};

export const FILLER_DATA_CACHE_STORAGE_KEY = 'stremio_enhanced_filler_data_v2';
const FILLER_DATA_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HELPER_FILLERS_TIMEOUT_MS = 8000;

type FillerDataCacheMap = Record<string, { timestamp: number; filler: number[]; mixed: number[] }>;

const readFillerDataCache = (): FillerDataCacheMap => {
    const storage = getStorage();
    if (!storage) {
        return {};
    }
    try {
        const parsed = JSON.parse(storage.getItem(FILLER_DATA_CACHE_STORAGE_KEY) ?? '{}');
        if (!isPlainObject(parsed)) {
            return {};
        }
        const now = Date.now();
        const valid: FillerDataCacheMap = {};
        for (const [key, entry] of Object.entries(parsed)) {
            if (
                isPlainObject(entry) &&
                typeof entry.timestamp === 'number' &&
                now - entry.timestamp < FILLER_DATA_CACHE_TTL_MS
            ) {
                valid[key] = {
                    timestamp: entry.timestamp,
                    filler: sanitizeEpisodes(entry.filler),
                    mixed: sanitizeEpisodes(entry.mixed),
                };
            }
        }
        return valid;
    } catch {
        return {};
    }
};

const writeFillerDataCacheEntry = (key: string, data: AnimeFillerData): void => {
    const storage = getStorage();
    if (!storage) {
        return;
    }
    try {
        const cache = readFillerDataCache();
        cache[key] = { timestamp: Date.now(), filler: data.filler, mixed: data.mixed };
        const keys = Object.keys(cache);
        if (keys.length > MAX_FILLER_CACHE_ENTRIES) {
            keys.sort((a, b) => cache[a].timestamp - cache[b].timestamp);
            for (let i = 0; i < keys.length - MAX_FILLER_CACHE_ENTRIES; i++) {
                delete cache[keys[i]];
            }
        }
        storage.setItem(FILLER_DATA_CACHE_STORAGE_KEY, JSON.stringify(cache));
    } catch {
        // Ignore storage quota or security errors.
    }
};

export type FetchAnimeFillerDataArgs = {
    title?: string | null;
    imdbId?: string | null;
    season?: number;
    helperUrl?: string | null;
    signal?: AbortSignal;
};

/**
 * Primary source: the local helper's /fillers route (animefillerlist.com, supports Filler + Mixed).
 * Fallback: Jikan (filler only). Misses are never cached so transient failures retry on next load.
 */
const requestFillers = createSharedRequest<AnimeFillerData>();
const loadAnimeFillerData = async ({
    title,
    imdbId,
    season,
    helperUrl,
    signal,
}: FetchAnimeFillerDataArgs): Promise<AnimeFillerData> => {
    const trimmedTitle = typeof title === 'string' ? title.trim() : '';
    const cacheKey = trimmedTitle.toLowerCase();

    if (trimmedTitle && !signal?.aborted) {
        const cached = readFillerDataCache()[cacheKey];
        if (cached && (cached.filler.length > 0 || cached.mixed.length > 0)) {
            return { filler: cached.filler, mixed: cached.mixed };
        }

        const base = typeof helperUrl === 'string' ? helperUrl.trim().replace(/\/+$/, '') : '';
        if (base) {
            const res = await fetchJsonWithTimeout(
                `${base}/fillers?title=${encodeURIComponent(trimmedTitle)}`,
                HELPER_FILLERS_TIMEOUT_MS,
                signal
            );
            if (res?.ok && isPlainObject(res.data) && res.data.ok === true) {
                const data: AnimeFillerData = {
                    filler: sanitizeEpisodes(res.data.filler),
                    mixed: sanitizeEpisodes(res.data.mixed),
                };
                // A successfully fetched but empty HTML parse is not proof that
                // the show has no filler. Continue with Jikan when an IMDb/MAL
                // mapping is available instead of caching a false negative.
                if ((data.filler.length > 0 || data.mixed.length > 0) && !signal?.aborted) {
                    writeFillerDataCacheEntry(cacheKey, data);
                    return data;
                }
                if (!imdbId) {
                    return data;
                }
            }
        }
    }

    if (signal?.aborted || !imdbId) {
        return { filler: [], mixed: [] };
    }
    const filler = await fetchAnimeFillerEpisodes(imdbId, season, signal);
    return { filler, mixed: [] };
};

export const fetchAnimeFillerData = (args: FetchAnimeFillerDataArgs): Promise<AnimeFillerData> => {
    const key = JSON.stringify([args.title?.trim().toLowerCase(), args.imdbId?.trim(), args.season, args.helperUrl?.replace(/\/+$/, '')]);
    return requestFillers(key, (signal) => loadAnimeFillerData({ ...args, signal }), args.signal)
        .catch(() => ({ filler: [], mixed: [] }));
};
