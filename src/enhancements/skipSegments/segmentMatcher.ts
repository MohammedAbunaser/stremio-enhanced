// Copyright (C) 2017-2026 Smart code 203358507

import type { SkipSegmentsSettings } from '../config.ts';
import type { Cue } from '../subtitleSync/cueAlign.ts';

export type SkipSegmentType = 'intro' | 'recap' | 'outro' | 'postCredits';

export type SkipSegment = {
    type: SkipSegmentType;
    start: number;
    end: number;
};

export type SkipAction = {
    type: SkipSegmentType;
    label: string;
    targetSec: number;
};

const CACHE_STORAGE_KEY = 'stremio_nuvio_skip_cache_v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
export const MAL_CACHE_STORAGE_KEY = 'stremio_nuvio_mal_id_cache_v1';
const MAL_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_MAL_CACHE_ENTRIES = 500;
const FETCH_TIMEOUT_MS = 4000;

type CacheEntry = {
    timestamp: number;
    segments: SkipSegment[];
};

type CacheMap = Record<string, CacheEntry>;

type MalCacheEntry = {
    timestamp: number;
    malId: number | null;
};

type MalCacheMap = Record<string, MalCacheEntry>;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isValidSegment = (value: unknown): value is SkipSegment => {
    if (!isPlainObject(value)) {
        return false;
    }
    const { type, start, end } = value;
    return (
        (type === 'intro' || type === 'recap' || type === 'outro' || type === 'postCredits') &&
        typeof start === 'number' &&
        typeof end === 'number' &&
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        start >= 0 &&
        end > start
    );
};

const getStorage = (): Storage | null => {
    try {
        return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
    } catch {
        return null;
    }
};

const readCache = (): CacheMap => {
    const storage = getStorage();
    if (!storage) {
        return {};
    }

    try {
        const raw = storage.getItem(CACHE_STORAGE_KEY);
        if (!raw) {
            return {};
        }
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
            return {};
        }

        const now = Date.now();
        const valid: CacheMap = {};
        for (const [key, entry] of Object.entries(parsed)) {
            if (
                isPlainObject(entry) &&
                typeof entry.timestamp === 'number' &&
                Number.isFinite(entry.timestamp) &&
                now - entry.timestamp < CACHE_TTL_MS &&
                Array.isArray(entry.segments)
            ) {
                valid[key] = {
                    timestamp: entry.timestamp,
                    segments: entry.segments.filter(isValidSegment),
                };
            }
        }
        return valid;
    } catch {
        return {};
    }
};

const writeCacheEntry = (cacheKey: string, segments: SkipSegment[]): void => {
    const storage = getStorage();
    if (!storage) {
        return;
    }

    try {
        const cache = readCache();
        cache[cacheKey] = {
            timestamp: Date.now(),
            segments,
        };

        const keys = Object.keys(cache);
        if (keys.length > MAX_CACHE_ENTRIES) {
            keys.sort((a, b) => cache[a].timestamp - cache[b].timestamp);
            for (let i = 0; i < keys.length - MAX_CACHE_ENTRIES; i++) {
                delete cache[keys[i]];
            }
        }

        storage.setItem(CACHE_STORAGE_KEY, JSON.stringify(cache));
    } catch {
        // Ignore storage quota or security errors.
    }
};

const readMalCache = (): MalCacheMap => {
    const storage = getStorage();
    if (!storage) {
        return {};
    }

    try {
        const raw = storage.getItem(MAL_CACHE_STORAGE_KEY);
        if (!raw) {
            return {};
        }
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
            return {};
        }

        const now = Date.now();
        const valid: MalCacheMap = {};
        for (const [key, entry] of Object.entries(parsed)) {
            if (
                isPlainObject(entry) &&
                typeof entry.timestamp === 'number' &&
                Number.isFinite(entry.timestamp) &&
                now - entry.timestamp < MAL_CACHE_TTL_MS &&
                (entry.malId === null || (typeof entry.malId === 'number' && Number.isFinite(entry.malId) && entry.malId > 0))
            ) {
                valid[key] = {
                    timestamp: entry.timestamp,
                    malId: entry.malId === null ? null : Math.trunc(entry.malId),
                };
            }
        }
        return valid;
    } catch {
        return {};
    }
};

const writeMalCacheEntry = (cacheKey: string, malId: number | null): void => {
    const storage = getStorage();
    if (!storage) {
        return;
    }

    try {
        const cache = readMalCache();
        cache[cacheKey] = {
            timestamp: Date.now(),
            malId,
        };

        const keys = Object.keys(cache);
        if (keys.length > MAX_MAL_CACHE_ENTRIES) {
            keys.sort((a, b) => cache[a].timestamp - cache[b].timestamp);
            for (let i = 0; i < keys.length - MAX_MAL_CACHE_ENTRIES; i++) {
                delete cache[keys[i]];
            }
        }

        storage.setItem(MAL_CACHE_STORAGE_KEY, JSON.stringify(cache));
    } catch {
        // Ignore storage quota or security errors.
    }
};

const findPostCreditStartSec = (
    outroEndSec: number,
    segments: SkipSegment[],
    subtitleCues: Cue[],
    durationSec?: number | null
): number | null => {
    let earliest: number | null = null;
    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec);

    for (const seg of segments) {
        if (
            seg.type === 'postCredits' &&
            Number.isFinite(seg.start) &&
            seg.start >= outroEndSec + 5 &&
            (!hasDuration || seg.start < durationSec - 5)
        ) {
            if (earliest === null || seg.start < earliest) {
                earliest = seg.start;
            }
        }
    }

    if (Array.isArray(subtitleCues)) {
        for (const cue of subtitleCues) {
            if (!cue || typeof cue.startMs !== 'number' || !Number.isFinite(cue.startMs)) {
                continue;
            }
            const startSec = cue.startMs / 1000;
            if (startSec < outroEndSec + 5) {
                continue;
            }
            if (hasDuration && startSec >= durationSec - 5) {
                continue;
            }
            if (earliest === null || startSec < earliest) {
                earliest = startSec;
            }
        }
    }

    return earliest;
};

export const getActiveSkipAction = (
    currentTimeSec: number,
    segments: SkipSegment[],
    subtitleCues: Cue[],
    config: SkipSegmentsSettings,
    durationSec?: number | null
): SkipAction | null => {
    if (!config || !config.enabled) {
        return null;
    }
    if (!Number.isFinite(currentTimeSec) || !Array.isArray(segments) || segments.length === 0) {
        return null;
    }

    for (const seg of segments) {
        if (!isValidSegment(seg)) {
            continue;
        }
        if (currentTimeSec < seg.start || currentTimeSec >= seg.end) {
            continue;
        }

        if (seg.type === 'recap' && config.recap) {
            return {
                type: 'recap',
                label: 'Skip Recap',
                targetSec: seg.end,
            };
        }

        if (seg.type === 'intro' && config.intro) {
            return {
                type: 'intro',
                label: 'Skip Intro',
                targetSec: seg.end,
            };
        }

        if (seg.type === 'outro') {
            const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec);
            const postCreditStartSec =
                seg.end - seg.start >= 30
                    ? findPostCreditStartSec(seg.end, segments, subtitleCues, durationSec)
                    : null;

            if (
                postCreditStartSec !== null &&
                config.postCredits &&
                postCreditStartSec >= seg.end + 5 &&
                (!hasDuration || postCreditStartSec < durationSec - 5)
            ) {
                return {
                    type: 'postCredits',
                    label: 'Skip to Post-Credits',
                    targetSec: Math.max(seg.end, Math.floor(postCreditStartSec) - 1),
                };
            }

            if (config.outro) {
                return {
                    type: 'outro',
                    label: 'Skip Outro',
                    targetSec: seg.end,
                };
            }
        }
    }

    return null;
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

const parseRangeSeconds = (value: unknown): { start: number; end: number } | null => {
    if (!isPlainObject(value)) {
        return null;
    }

    if (typeof value.start_ms === 'number' && typeof value.end_ms === 'number') {
        const start = value.start_ms / 1000;
        const end = value.end_ms / 1000;
        return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
    }

    const startCandidate =
        typeof value.start_sec === 'number'
            ? value.start_sec
            : typeof value.start === 'number'
                ? value.start
                : typeof value.startTime === 'number'
                    ? value.startTime
                    : null;
    const endCandidate =
        typeof value.end_sec === 'number'
            ? value.end_sec
            : typeof value.end === 'number'
                ? value.end
                : typeof value.endTime === 'number'
                    ? value.endTime
                    : null;

    if (
        startCandidate !== null &&
        endCandidate !== null &&
        Number.isFinite(startCandidate) &&
        Number.isFinite(endCandidate) &&
        startCandidate >= 0 &&
        endCandidate > startCandidate
    ) {
        return { start: startCandidate, end: endCandidate };
    }

    return null;
};

const mapTypeName = (raw: unknown): SkipSegmentType | null => {
    if (typeof raw !== 'string') {
        return null;
    }
    const normalized = raw.toLowerCase();
    if (normalized === 'intro' || normalized === 'op' || normalized === 'opening') {
        return 'intro';
    }
    if (normalized === 'recap') {
        return 'recap';
    }
    if (normalized === 'outro' || normalized === 'ed' || normalized === 'ending' || normalized === 'credits') {
        return 'outro';
    }
    if (normalized === 'postcredits' || normalized === 'post_credits' || normalized === 'post-credits') {
        return 'postCredits';
    }
    return null;
};

const parseIntroDbPayload = (data: unknown): SkipSegment[] => {
    if (!isPlainObject(data)) {
        return [];
    }

    const segments: SkipSegment[] = [];
    const directKeys: [string, SkipSegmentType][] = [
        ['recap', 'recap'],
        ['intro', 'intro'],
        ['outro', 'outro'],
        ['credits', 'outro'],
        ['postCredits', 'postCredits'],
        ['post_credits', 'postCredits'],
    ];

    for (const [key, segType] of directKeys) {
        const range = parseRangeSeconds(data[key]);
        if (range) {
            segments.push({ type: segType, start: range.start, end: range.end });
        }
    }

    const list = Array.isArray(data.segments)
        ? data.segments
        : Array.isArray(data.results)
            ? data.results
            : [];

    for (const item of list) {
        if (!isPlainObject(item)) {
            continue;
        }
        const segType = mapTypeName(item.type ?? item.category ?? item.segment_type);
        const range = parseRangeSeconds(item);
        if (segType && range) {
            segments.push({ type: segType, start: range.start, end: range.end });
        }
    }

    return segments;
};

const parseAniSkipPayload = (data: unknown): SkipSegment[] => {
    if (!isPlainObject(data) || !Array.isArray(data.results)) {
        return [];
    }

    const segments: SkipSegment[] = [];
    for (const item of data.results) {
        if (!isPlainObject(item)) {
            continue;
        }
        const segType = mapTypeName(item.skipType);
        const range = parseRangeSeconds(item.interval);
        if (segType && range) {
            segments.push({ type: segType, start: range.start, end: range.end });
        }
    }

    return segments;
};

export const mergeSkipSegments = (
    primary: SkipSegment[],
    secondary: SkipSegment[]
): SkipSegment[] => {
    const merged: SkipSegment[] = [];
    const seen = new Set<string>();
    let hasPrimaryOutro = false;

    for (const seg of primary) {
        if (!isValidSegment(seg)) {
            continue;
        }
        if (seg.type === 'outro') {
            hasPrimaryOutro = true;
        }
        const key = `${seg.type}:${Math.round(seg.start)}:${Math.round(seg.end)}`;
        if (!seen.has(key)) {
            seen.add(key);
            merged.push(seg);
        }
    }

    for (const seg of secondary) {
        if (!isValidSegment(seg)) {
            continue;
        }
        if (seg.type === 'outro' && hasPrimaryOutro) {
            continue;
        }
        const key = `${seg.type}:${Math.round(seg.start)}:${Math.round(seg.end)}`;
        if (!seen.has(key)) {
            seen.add(key);
            merged.push(seg);
        }
    }

    return merged;
};

const extractMalIdFromArmPayload = (data: unknown, season?: number): number | null => {
    let entry: unknown = data;
    if (Array.isArray(data)) {
        if (data.length === 0) {
            return null;
        }
        const tvEntries = data.filter(
            (item) => isPlainObject(item) && typeof item.media === 'string' && item.media.toUpperCase() === 'TV'
        );
        const candidates = tvEntries.length > 0 ? tvEntries : data;
        const seasonIndex = Math.max(0, (typeof season === 'number' && Number.isFinite(season) ? season : 1) - 1);
        entry = candidates[seasonIndex] ?? candidates[0];
    }

    if (!isPlainObject(entry)) {
        return null;
    }

    const rawMalId = entry.myanimelist;
    if (typeof rawMalId === 'number' && Number.isFinite(rawMalId) && rawMalId > 0) {
        return Math.trunc(rawMalId);
    }
    if (typeof rawMalId === 'string' && /^\d+$/.test(rawMalId.trim())) {
        const parsed = Number.parseInt(rawMalId.trim(), 10);
        return parsed > 0 ? parsed : null;
    }

    return null;
};

export const resolveMalId = async (
    imdbId: string,
    season?: number,
    signal?: AbortSignal
): Promise<number | null> => {
    const trimmedId = typeof imdbId === 'string' ? imdbId.trim() : '';
    if (!trimmedId || signal?.aborted) {
        return null;
    }

    if (trimmedId.startsWith('mal:')) {
        const raw = trimmedId.slice(4).trim();
        if (/^\d+$/.test(raw)) {
            const parsed = Number.parseInt(raw, 10);
            return parsed > 0 ? parsed : null;
        }
        return null;
    }

    let armUrl: string | null = null;
    if (trimmedId.startsWith('tt')) {
        armUrl = `https://arm.haglund.dev/api/v2/imdb?id=${encodeURIComponent(trimmedId)}`;
    } else if (trimmedId.startsWith('kitsu:')) {
        const kitsuId = trimmedId.slice('kitsu:'.length).split(':')[0].trim();
        if (!kitsuId) {
            return null;
        }
        armUrl = `https://arm.haglund.dev/api/v2/kitsu?id=${encodeURIComponent(kitsuId)}`;
    }

    if (!armUrl) {
        return null;
    }

    const normalizedSeason = typeof season === 'number' && Number.isFinite(season) ? season : undefined;
    const cacheKey = `${trimmedId}|${normalizedSeason ?? ''}`;
    const cache = readMalCache();
    if (Object.prototype.hasOwnProperty.call(cache, cacheKey)) {
        return cache[cacheKey].malId;
    }

    const res = await fetchJsonWithTimeout(armUrl, FETCH_TIMEOUT_MS, signal);
    if (!res) {
        return null;
    }

    if (!res.ok) {
        if (res.status === 404 && !signal?.aborted) {
            writeMalCacheEntry(cacheKey, null);
        }
        return null;
    }

    const malId = extractMalIdFromArmPayload(res.data, normalizedSeason);
    if (!signal?.aborted) {
        writeMalCacheEntry(cacheKey, malId);
    }
    return malId;
};

const fetchAniSkipSegments = (
    malId: string | number,
    episode: number,
    signal?: AbortSignal,
    episodeLengthSec?: number
): Promise<{ responded: boolean; segments: SkipSegment[] }> => {
    const episodeLength =
        typeof episodeLengthSec === 'number' && Number.isFinite(episodeLengthSec) && episodeLengthSec > 60
            ? Math.round(episodeLengthSec)
            : 0;
    const aniSkipUrl = `https://api.aniskip.com/v2/skip-times/${encodeURIComponent(String(malId))}/${episode}?types=op&types=ed&types=recap&episodeLength=${episodeLength}`;
    return fetchJsonWithTimeout(aniSkipUrl, FETCH_TIMEOUT_MS, signal).then((res) => {
        if (!res) {
            return { responded: false, segments: [] };
        }
        return {
            responded: res.ok || res.status === 404,
            segments: res.ok ? parseAniSkipPayload(res.data) : [],
        };
    });
};

export const fetchEpisodeSkipSegments = async (
    imdbId: string,
    season?: number,
    episode?: number,
    signal?: AbortSignal,
    malId?: number | string | null,
    episodeLengthSec?: number
): Promise<SkipSegment[]> => {
    const trimmedId = typeof imdbId === 'string' ? imdbId.trim() : '';
    const explicitMalId =
        malId !== null && malId !== undefined && String(malId).trim() !== ''
            ? String(malId).trim()
            : trimmedId.startsWith('mal:')
                ? trimmedId.slice(4).trim()
                : null;
    const isImdbId = trimmedId.startsWith('tt');
    const isKitsuId = trimmedId.startsWith('kitsu:');

    if (!isImdbId && !isKitsuId && !explicitMalId) {
        return [];
    }

    const normalizedEpisodeLength =
        typeof episodeLengthSec === 'number' && Number.isFinite(episodeLengthSec) && episodeLengthSec > 60
            ? Math.round(episodeLengthSec)
            : 0;
    const cacheKey = `${trimmedId}|${explicitMalId ?? ''}|${season ?? ''}|${episode ?? ''}|${normalizedEpisodeLength}`;
    const cache = readCache();
    if (cache[cacheKey]) {
        return cache[cacheKey].segments;
    }

    const requests: Promise<{ responded: boolean; segments: SkipSegment[] }>[] = [];

    if (isImdbId) {
        const params = new URLSearchParams({ imdb_id: trimmedId });
        if (typeof season === 'number' && Number.isFinite(season)) {
            params.set('season', String(season));
        }
        if (typeof episode === 'number' && Number.isFinite(episode)) {
            params.set('episode', String(episode));
        }
        const introDbUrl = `https://api.theintrodb.dev/v1/media?${params.toString()}`;
        requests.push(
            fetchJsonWithTimeout(introDbUrl, FETCH_TIMEOUT_MS, signal).then((res) => {
                if (!res) {
                    return { responded: false, segments: [] };
                }
                return {
                    responded: res.ok || res.status === 404,
                    segments: res.ok ? parseIntroDbPayload(res.data) : [],
                };
            })
        );
    }

    if (typeof episode === 'number' && Number.isFinite(episode)) {
        if (explicitMalId) {
            requests.push(fetchAniSkipSegments(explicitMalId, episode, signal, normalizedEpisodeLength));
        } else if (isImdbId || isKitsuId) {
            requests.push(
                resolveMalId(trimmedId, season, signal).then((lookedUpMalId) => {
                    if (!lookedUpMalId || signal?.aborted) {
                        return { responded: false, segments: [] };
                    }
                    return fetchAniSkipSegments(lookedUpMalId, episode, signal, normalizedEpisodeLength);
                })
            );
        }
    }

    if (requests.length === 0) {
        return [];
    }

    try {
        const results = await Promise.all(requests);
        let merged: SkipSegment[] = [];
        let anyResponded = false;

        for (const result of results) {
            if (result.responded) {
                anyResponded = true;
            }
            merged = mergeSkipSegments(merged, result.segments);
        }

        if (anyResponded && !signal?.aborted) {
            writeCacheEntry(cacheKey, merged);
        }

        return merged;
    } catch {
        return [];
    }
};
