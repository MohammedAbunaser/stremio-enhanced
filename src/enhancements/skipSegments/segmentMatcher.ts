// Copyright (C) 2017-2026 Smart code 203358507

import type { SkipSegmentsSettings } from '../config.ts';

export type Cue = {
    startMs: number;
    endMs: number;
};

export type SkipSegmentType = 'intro' | 'recap' | 'outro' | 'postCredits';

export type SkipSegment = {
    type: SkipSegmentType;
    start: number;
    end: number;
};

export type MediaChapter = {
    title?: string | null;
    time: number;
};

export type SkipAction = {
    type: SkipSegmentType;
    label: string;
    targetSec: number;
};

const CACHE_STORAGE_KEY = 'stremio_enhanced_skip_cache_v5';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
export const MAL_CACHE_STORAGE_KEY = 'stremio_enhanced_mal_id_cache_v2';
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
    isSingleEntry?: boolean;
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
                    isSingleEntry: entry.isSingleEntry === true,
                };
            }
        }
        return valid;
    } catch {
        return {};
    }
};

const writeMalCacheEntry = (cacheKey: string, malId: number | null, isSingleEntry = false): void => {
    const storage = getStorage();
    if (!storage) {
        return;
    }

    try {
        const cache = readMalCache();
        cache[cacheKey] = {
            timestamp: Date.now(),
            malId,
            isSingleEntry,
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

export const sanitizeSkipSegments = (
    segments: SkipSegment[],
    durationSec?: number | null
): SkipSegment[] => {
    if (!Array.isArray(segments) || segments.length === 0) {
        return [];
    }
    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
    const sanitized: SkipSegment[] = [];

    for (const seg of segments) {
        if (!isValidSegment(seg)) {
            continue;
        }
        let end = seg.end;
        if (hasDuration) {
            if (seg.start >= durationSec) {
                continue;
            }
            if (end > durationSec) {
                if (end <= durationSec + 2) {
                    end = durationSec;
                } else {
                    continue;
                }
            }
        }
        const length = end - seg.start;
        if (length < 5) {
            continue;
        }
        if (seg.type === 'intro') {
            if (length > 300 || (hasDuration && seg.start > durationSec * 0.55)) {
                continue;
            }
        }
        if (seg.type === 'outro' && hasDuration && seg.start < durationSec * 0.5) {
            continue;
        }
        sanitized.push({ type: seg.type, start: seg.start, end });
    }

    return sanitized;
};

const CHAPTER_RECAP_RE = /\b(recap|previously|last time)\b/i;
const CHAPTER_INTRO_RE = /^(op|opening|intro|theme|main title|title sequence|credits?\s*\(op\))(?:\b|\s|\d)|(?:\bopening(?:\s+theme)?\b)/i;
const CHAPTER_OUTRO_RE = /^(ed|ending|outro|end credits|closing|credits)(?:\b|\s|\d)|(?:\bending(?:\s+theme)?\b)/i;
const CHAPTER_POST_CREDITS_RE = /\b(post[- ]?credits?|epilogue|c[- ]?part|after[- ]?credits?|stinger|preview|next episode|teaser)\b/i;

export const parseChaptersToSkipSegments = (
    chapters?: MediaChapter[] | null,
    durationSec?: number | null
): SkipSegment[] => {
    if (!Array.isArray(chapters) || chapters.length === 0) {
        return [];
    }

    const sorted = chapters
        .filter((chapter): chapter is MediaChapter =>
            Boolean(chapter) && typeof chapter.time === 'number' && Number.isFinite(chapter.time) && chapter.time >= 0
        )
        .slice()
        .sort((a, b) => a.time - b.time);

    if (sorted.length === 0) {
        return [];
    }

    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
    const segments: SkipSegment[] = [];
    let sawOutro = false;

    for (let i = 0; i < sorted.length; i++) {
        const current = sorted[i];
        const title = typeof current.title === 'string' ? current.title.trim() : '';
        if (!title) {
            continue;
        }

        const start = current.time;
        const end = i + 1 < sorted.length
            ? sorted[i + 1].time
            : (hasDuration ? durationSec : null);

        if (end === null || !Number.isFinite(end) || end <= start) {
            continue;
        }

        const dur = end - start;
        if (CHAPTER_RECAP_RE.test(title)) {
            if (dur >= 10 && dur <= 300) {
                segments.push({ type: 'recap', start, end });
            }
        } else if (CHAPTER_INTRO_RE.test(title)) {
            if (dur >= 15 && dur <= 240 && (!hasDuration || start <= durationSec * 0.55)) {
                segments.push({ type: 'intro', start, end });
            }
        } else if (CHAPTER_OUTRO_RE.test(title)) {
            if (dur >= 15 && dur <= 300 && (!hasDuration || start >= durationSec * 0.5)) {
                segments.push({ type: 'outro', start, end });
                sawOutro = true;
            }
        } else if (CHAPTER_POST_CREDITS_RE.test(title)) {
            if (dur >= 5 && (sawOutro || (hasDuration && start >= durationSec * 0.75))) {
                segments.push({ type: 'postCredits', start, end });
            }
        }
    }

    return sanitizeSkipSegments(segments, durationSec);
};

export const snapSegmentsToChapters = (
    segments: SkipSegment[],
    chapters?: MediaChapter[] | null,
    durationSec?: number | null
): SkipSegment[] => {
    const namedSegments = parseChaptersToSkipSegments(chapters, durationSec);
    const merged = mergeSkipSegments(namedSegments, segments);

    if (!Array.isArray(chapters) || chapters.length === 0 || merged.length === 0) {
        return sanitizeSkipSegments(merged, durationSec);
    }

    const sortedTimes = chapters
        .map((c) => c?.time)
        .filter((time): time is number => typeof time === 'number' && Number.isFinite(time) && time >= 0)
        .sort((a, b) => a - b);

    if (sortedTimes.length === 0) {
        return sanitizeSkipSegments(merged, durationSec);
    }

    const namedTypes = new Set(namedSegments.map((seg) => seg.type));
    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;

    const snapped = merged.map((seg) => {
        if (namedTypes.has(seg.type)) {
            return seg;
        }

        if (seg.type === 'outro') {
            let bestTime: number | null = null;
            let bestDist = Number.POSITIVE_INFINITY;
            for (const time of sortedTimes) {
                if (hasDuration && time < durationSec * 0.55) {
                    continue;
                }
                const dist = Math.abs(time - seg.start);
                if (dist <= 28 && dist < bestDist) {
                    bestDist = dist;
                    bestTime = time;
                }
            }
            if (bestTime !== null) {
                const nextChapterTime = sortedTimes.find((time) => time > bestTime + 10);
                const end = seg.end > bestTime + 10
                    ? seg.end
                    : (nextChapterTime ?? (hasDuration ? durationSec : seg.end));
                return { type: 'outro' as const, start: bestTime, end };
            }
            return seg;
        }

        if (seg.type === 'intro' || seg.type === 'recap') {
            const segDuration = seg.end - seg.start;
            let bestStart: number | null = null;
            let bestStartDist = Number.POSITIVE_INFINITY;
            for (const time of sortedTimes) {
                const dist = Math.abs(time - seg.start);
                if (dist <= 25 && dist < bestStartDist) {
                    bestStartDist = dist;
                    bestStart = time;
                }
            }
            if (bestStart !== null) {
                let bestEnd: number | null = null;
                let bestEndDist = Number.POSITIVE_INFINITY;
                for (const time of sortedTimes) {
                    if (time <= bestStart + 10) {
                        continue;
                    }
                    const dist = Math.abs(time - seg.end);
                    if (dist <= 25 && Math.abs((time - bestStart) - segDuration) <= 12 && dist < bestEndDist) {
                        bestEndDist = dist;
                        bestEnd = time;
                    }
                }
                if (bestEnd !== null) {
                    return { type: seg.type, start: bestStart, end: bestEnd };
                }
            }
        }

        return seg;
    });

    return sanitizeSkipSegments(snapped, durationSec);
};

export const findPostCreditStartSec = (
    outroStartSec: number,
    outroEndSec: number,
    segments: SkipSegment[],
    subtitleCues: Cue[],
    durationSec?: number | null
): number | null => {
    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
    if (hasDuration && outroStartSec < durationSec * 0.6) {
        return null;
    }

    let earliest: number | null = null;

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
        const postCues: { startSec: number; durationMs: number }[] = [];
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
            const cueDurationMs = typeof cue.endMs === 'number' && Number.isFinite(cue.endMs)
                ? Math.max(0, cue.endMs - cue.startMs)
                : 0;
            postCues.push({ startSec, durationMs: cueDurationMs });
        }

        if (postCues.length >= 2 || postCues.some((cue) => cue.durationMs >= 2000)) {
            for (const cue of postCues) {
                if (earliest === null || cue.startSec < earliest) {
                    earliest = cue.startSec;
                }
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
                    ? findPostCreditStartSec(seg.start, seg.end, segments, subtitleCues, durationSec)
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

export const parseIntroDbPayload = (data: unknown, durationSec?: number, season?: number, episode?: number): SkipSegment[] => {
    if (!isPlainObject(data)) {
        return [];
    }
    if ((season !== undefined && data.season !== null && data.season !== undefined && data.season !== season) ||
        (episode !== undefined && data.episode !== null && data.episode !== undefined && data.episode !== episode)) {
        return [];
    }
    if (durationSec && typeof data.group_duration_ms === 'number' &&
        Math.abs(data.group_duration_ms / 1000 - durationSec) > Math.max(15, durationSec * 0.018)) {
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
        ['preview', 'postCredits'],
    ];

    for (const [key, segType] of directKeys) {
        const value = data[key];
        for (const item of Array.isArray(value) ? value : [value]) {
            const range = isPlainObject(item) ? parseRangeSeconds({
                ...item,
                start_ms: item.start_ms === null ? 0 : item.start_ms,
                end_ms: item.end_ms === null && (segType === 'outro' || segType === 'postCredits') && durationSec
                    ? durationSec * 1000
                    : item.end_ms,
            }) : null;
            if (range && (!durationSec || range.end <= durationSec + 1)) {
                segments.push({ type: segType, start: range.start, end: range.end });
            }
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

    return sanitizeSkipSegments(segments, durationSec);
};

export const parseIntroDbAppPayload = (data: unknown, durationSec?: number): SkipSegment[] => {
    if (!isPlainObject(data)) {
        return [];
    }

    const segments: SkipSegment[] = [];
    const directKeys: [string, SkipSegmentType][] = [
        ['recap', 'recap'],
        ['intro', 'intro'],
        ['outro', 'outro'],
        ['post_credits', 'postCredits'],
        ['postCredits', 'postCredits'],
    ];

    for (const [key, segType] of directKeys) {
        const range = parseRangeSeconds(data[key]);
        if (range && (!durationSec || range.end <= durationSec + 2)) {
            segments.push({ type: segType, start: range.start, end: range.end });
        }
    }

    return sanitizeSkipSegments(segments, durationSec);
};

export const parseAnimeSkipTimestamps = (
    timestamps: unknown,
    durationSec?: number | null
): SkipSegment[] => {
    if (!Array.isArray(timestamps) || timestamps.length === 0) {
        return [];
    }

    const sorted = timestamps
        .filter((item): item is Record<string, unknown> =>
            isPlainObject(item) && typeof item.at === 'number' && Number.isFinite(item.at) && item.at >= 0
        )
        .slice()
        .sort((a, b) => (a.at as number) - (b.at as number));

    const segments: SkipSegment[] = [];
    for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i];
        const rawType = isPlainObject(cur.type) ? cur.type.name : cur.typeName;
        const normalizedType = typeof rawType === 'string' ? rawType.toLowerCase().trim() : '';
        let segType: SkipSegmentType | null = null;
        if (normalizedType === 'intro' || normalizedType === 'new intro' || normalizedType === 'mixed intro') {
            segType = 'intro';
        } else if (normalizedType === 'recap') {
            segType = 'recap';
        } else if (normalizedType === 'credits' || normalizedType === 'new credits' || normalizedType === 'mixed credits' || normalizedType === 'outro') {
            segType = 'outro';
        } else if (normalizedType === 'preview') {
            segType = 'postCredits';
        }
        if (!segType) {
            continue;
        }
        const start = cur.at as number;
        const end = i + 1 < sorted.length
            ? (sorted[i + 1].at as number)
            : (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > start ? durationSec : null);
        if (end !== null && end > start) {
            segments.push({ type: segType, start, end });
        }
    }

    return sanitizeSkipSegments(segments, durationSec);
};

export const parseAniSkipPayload = (data: unknown, durationSec?: number): SkipSegment[] => {
    if (!isPlainObject(data) || !Array.isArray(data.results)) {
        return [];
    }

    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 60;
    const strictTolerance = hasDuration ? Math.max(15, durationSec * 0.025) : Number.POSITIVE_INFINITY;
    const relaxedTolerance = 95;
    const strictByType = new Map<SkipSegmentType, { segment: SkipSegment; diff: number }>();
    const relaxedByType = new Map<SkipSegmentType, { segment: SkipSegment; diff: number }>();

    for (const item of data.results) {
        if (!isPlainObject(item)) {
            continue;
        }
        const segType = mapTypeName(item.skipType);
        const range = parseRangeSeconds(item.interval);
        if (!segType || !range) {
            continue;
        }

        const itemLength = typeof item.episodeLength === 'number' && Number.isFinite(item.episodeLength) && item.episodeLength > 0
            ? item.episodeLength
            : 0;
        const diff = hasDuration && itemLength > 0 ? Math.abs(itemLength - durationSec) : 0;
        if (hasDuration && itemLength > 0 && diff > relaxedTolerance) {
            continue;
        }

        const candidate: SkipSegment = { type: segType, start: range.start, end: range.end };
        const sanitized = sanitizeSkipSegments([candidate], durationSec);
        if (sanitized.length === 0) {
            continue;
        }

        const targetMap = (!hasDuration || itemLength === 0 || diff <= strictTolerance) ? strictByType : relaxedByType;
        const existing = targetMap.get(segType);
        if (!existing || diff < existing.diff) {
            targetMap.set(segType, { segment: sanitized[0], diff });
        }
    }

    const result: SkipSegment[] = [];
    const seenTypes = new Set<SkipSegmentType>();
    for (const [segType, entry] of strictByType.entries()) {
        seenTypes.add(segType);
        result.push(entry.segment);
    }
    for (const [segType, entry] of relaxedByType.entries()) {
        if (!seenTypes.has(segType)) {
            result.push(entry.segment);
        }
    }

    return result;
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
        if ((seg.type === 'intro' || seg.type === 'recap') &&
            merged.some((item) => item.type === seg.type && item.start < seg.end && seg.start < item.end)) {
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

const extractMalMappingFromArmPayload = (data: unknown, season?: number): { malId: number | null; isSingleEntry: boolean } => {
    let entry: unknown = data;
    let isSingleEntry = true;
    if (Array.isArray(data)) {
        if (data.length === 0) {
            return { malId: null, isSingleEntry: false };
        }
        const tvEntries = data.filter(
            (item) => isPlainObject(item) && typeof item.media === 'string' && item.media.toUpperCase() === 'TV'
        );
        const candidates = tvEntries.length > 0 ? tvEntries : data;
        isSingleEntry = candidates.length === 1;
        const seasonIndex = Math.max(0, (typeof season === 'number' && Number.isFinite(season) ? season : 1) - 1);
        entry = candidates[seasonIndex] ?? candidates[0];
    }

    if (!isPlainObject(entry)) {
        return { malId: null, isSingleEntry };
    }

    const rawMalId = entry.myanimelist;
    if (typeof rawMalId === 'number' && Number.isFinite(rawMalId) && rawMalId > 0) {
        return { malId: Math.trunc(rawMalId), isSingleEntry };
    }
    if (typeof rawMalId === 'string' && /^\d+$/.test(rawMalId.trim())) {
        const parsed = Number.parseInt(rawMalId.trim(), 10);
        return { malId: parsed > 0 ? parsed : null, isSingleEntry };
    }

    return { malId: null, isSingleEntry };
};

export const resolveMalMapping = async (
    imdbId: string,
    season?: number,
    signal?: AbortSignal
): Promise<{ malId: number | null; isSingleEntry: boolean }> => {
    const trimmedId = typeof imdbId === 'string' ? imdbId.trim() : '';
    if (!trimmedId || signal?.aborted) {
        return { malId: null, isSingleEntry: false };
    }

    if (trimmedId.startsWith('mal:')) {
        const raw = trimmedId.slice(4).trim();
        if (/^\d+$/.test(raw)) {
            const parsed = Number.parseInt(raw, 10);
            return { malId: parsed > 0 ? parsed : null, isSingleEntry: true };
        }
        return { malId: null, isSingleEntry: false };
    }

    let armUrl: string | null = null;
    if (trimmedId.startsWith('tt')) {
        armUrl = `https://arm.haglund.dev/api/v2/imdb?id=${encodeURIComponent(trimmedId)}`;
    } else if (trimmedId.startsWith('kitsu:')) {
        const kitsuId = trimmedId.slice('kitsu:'.length).split(':')[0].trim();
        if (!kitsuId) {
            return { malId: null, isSingleEntry: false };
        }
        armUrl = `https://arm.haglund.dev/api/v2/kitsu?id=${encodeURIComponent(kitsuId)}`;
    }

    if (!armUrl) {
        return { malId: null, isSingleEntry: false };
    }

    const normalizedSeason = typeof season === 'number' && Number.isFinite(season) ? season : undefined;
    const cacheKey = `${trimmedId}|${normalizedSeason ?? ''}`;
    const cache = readMalCache();
    if (Object.prototype.hasOwnProperty.call(cache, cacheKey)) {
        return {
            malId: cache[cacheKey].malId,
            isSingleEntry: cache[cacheKey].isSingleEntry === true,
        };
    }

    const res = await fetchJsonWithTimeout(armUrl, FETCH_TIMEOUT_MS, signal);
    if (!res) {
        return { malId: null, isSingleEntry: false };
    }

    if (!res.ok) {
        if (res.status === 404 && !signal?.aborted) {
            writeMalCacheEntry(cacheKey, null, false);
        }
        return { malId: null, isSingleEntry: false };
    }

    const mapping = extractMalMappingFromArmPayload(res.data, normalizedSeason);
    if (!signal?.aborted) {
        writeMalCacheEntry(cacheKey, mapping.malId, mapping.isSingleEntry);
    }
    return mapping;
};

export const resolveMalId = async (
    imdbId: string,
    season?: number,
    signal?: AbortSignal
): Promise<number | null> => {
    const mapping = await resolveMalMapping(imdbId, season, signal);
    return mapping.malId;
};

const fetchAniSkipSegments = (
    malId: string | number,
    episode: number,
    signal?: AbortSignal,
    episodeLengthSec?: number
): Promise<{ source: 'aniskip'; responded: boolean; segments: SkipSegment[] }> => {
    const episodeLength =
        typeof episodeLengthSec === 'number' && Number.isFinite(episodeLengthSec) && episodeLengthSec > 60
            ? Math.round(episodeLengthSec)
            : 0;
    const aniSkipUrl = `https://api.aniskip.com/v2/skip-times/${encodeURIComponent(String(malId))}/${episode}?types=op&types=ed&types=recap&episodeLength=${episodeLength}`;
    return fetchJsonWithTimeout(aniSkipUrl, FETCH_TIMEOUT_MS, signal).then((res) => {
        if (!res) {
            return { source: 'aniskip', responded: false, segments: [] };
        }
        return {
            source: 'aniskip',
            responded: res.ok || res.status === 404,
            segments: res.ok ? parseAniSkipPayload(res.data, episodeLength || undefined) : [],
        };
    });
};

export type FetchSkipOptions = {
    showTitle?: string | null;
    absoluteEpisode?: number | null;
    helperUrl?: string | null;
    useAniSkip?: boolean;
    useAnimeSkip?: boolean;
    useIntroDb?: boolean;
    animeSkipClientId?: string;
    introDbApiKey?: string;
};

const fetchAnimeSkipSegments = async (
    clientId: string,
    showTitle: string,
    season: number | undefined,
    episode: number | undefined,
    absoluteEpisode: number | null | undefined,
    durationSec: number,
    helperUrl: string | null | undefined,
    signal?: AbortSignal
): Promise<{ source: 'animeskip'; responded: boolean; segments: SkipSegment[] }> => {
    if (typeof globalThis.fetch !== 'function' || !clientId.trim() || !showTitle.trim()) {
        return { source: 'animeskip', responded: false, segments: [] };
    }
    const cleanHelper = typeof helperUrl === 'string' && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(helperUrl.trim().replace(/\/+$/, ''))
        ? helperUrl.trim().replace(/\/+$/, '')
        : null;
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const timeoutId = globalThis.setTimeout(() => controller.abort(), 7000);
    try {
        if (cleanHelper) {
            const res = await globalThis.fetch(`${cleanHelper}/animeskip/segments`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    clientId: clientId.trim(),
                    showTitle: showTitle.trim(),
                    season,
                    episode,
                    absoluteEpisode: absoluteEpisode ?? undefined,
                    durationSec: durationSec || undefined,
                }),
                signal: controller.signal,
            });
            if (res.ok) {
                const payload = await res.json().catch(() => null);
                const rawSegs = Array.isArray(payload?.segments) ? payload.segments : [];
                return {
                    source: 'animeskip',
                    responded: true,
                    segments: sanitizeSkipSegments(rawSegs, durationSec || undefined),
                };
            }
        }
        return { source: 'animeskip', responded: false, segments: [] };
    } catch {
        return { source: 'animeskip', responded: false, segments: [] };
    } finally {
        globalThis.clearTimeout(timeoutId);
        if (signal) signal.removeEventListener('abort', onOuterAbort);
    }
};

export const fetchEpisodeSkipSegments = async (
    imdbId: string,
    season?: number,
    episode?: number,
    signal?: AbortSignal,
    malId?: number | string | null,
    episodeLengthSec?: number,
    episodeTitle?: string | null,
    options?: FetchSkipOptions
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

    const useAniSkip = options?.useAniSkip !== false;
    const useAnimeSkip = options?.useAnimeSkip !== false;
    const useIntroDb = options?.useIntroDb !== false;
    const animeSkipClientId = typeof options?.animeSkipClientId === 'string' ? options.animeSkipClientId.trim() : '';
    const introDbApiKey = typeof options?.introDbApiKey === 'string' ? options.introDbApiKey.trim() : '';
    const absoluteEpisode = typeof options?.absoluteEpisode === 'number' && Number.isFinite(options.absoluteEpisode) && options.absoluteEpisode > 0
        ? Math.trunc(options.absoluteEpisode)
        : null;
    const showTitle = typeof options?.showTitle === 'string' ? options.showTitle.trim() : '';
    const cleanHelper = typeof options?.helperUrl === 'string' && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(options.helperUrl.trim().replace(/\/+$/, ''))
        ? options.helperUrl.trim().replace(/\/+$/, '')
        : null;

    const normalizedEpisodeLength =
        typeof episodeLengthSec === 'number' && Number.isFinite(episodeLengthSec) && episodeLengthSec > 60
            ? Math.round(episodeLengthSec)
            : 0;
    const cacheKey = JSON.stringify([
        trimmedId,
        explicitMalId,
        season,
        episode,
        absoluteEpisode,
        normalizedEpisodeLength,
        episodeTitle,
        useAniSkip,
        useAnimeSkip && Boolean(animeSkipClientId),
        useIntroDb,
    ]);
    const cache = readCache();
    if (cache[cacheKey]) {
        return cache[cacheKey].segments;
    }

    const requests: Promise<{
        source: 'introdb' | 'introdb_app' | 'aniskip' | 'animeskip';
        responded: boolean;
        segments: SkipSegment[];
        referenceDurationSec?: number;
    }>[] = [];

    if (isImdbId && useIntroDb) {
        if (introDbApiKey && cleanHelper && typeof globalThis.fetch === 'function') {
            requests.push(
                globalThis.fetch(`${cleanHelper}/introdb/segments`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        imdbId: trimmedId,
                        season,
                        episode,
                        durationSec: normalizedEpisodeLength || undefined,
                        episodeTitle: episodeTitle || undefined,
                        apiKey: introDbApiKey,
                    }),
                    signal,
                })
                    .then((res) => (res.ok ? res.json() : null))
                    .then((payload) => {
                        if (!payload?.ok) {
                            return { source: 'introdb' as const, responded: false, segments: [] };
                        }
                        const v4Segs = parseIntroDbPayload(payload.theIntroDb, normalizedEpisodeLength, season, episode);
                        const appSegs = parseIntroDbAppPayload(payload.introDbApp, normalizedEpisodeLength);
                        return {
                            source: 'introdb' as const,
                            responded: true,
                            segments: mergeSkipSegments(v4Segs, appSegs),
                        };
                    })
                    .catch(() => ({ source: 'introdb' as const, responded: false, segments: [] }))
            );
        } else {
            const params = new URLSearchParams({ imdb_id: trimmedId });
            if (typeof season === 'number' && Number.isFinite(season)) {
                params.set('season', String(season));
            }
            if (typeof episode === 'number' && Number.isFinite(episode)) {
                params.set('episode', String(episode));
            }
            if (normalizedEpisodeLength) {
                params.set('duration_ms', String(normalizedEpisodeLength * 1000));
                params.set('details', 'true');
            }
            if (episodeTitle && episode !== undefined) params.set('episode_title', episodeTitle);
            const introDbUrl = `https://api.theintrodb.org/v4/media?${params.toString()}`;
            requests.push(
                fetchJsonWithTimeout(introDbUrl, FETCH_TIMEOUT_MS, signal).then((res) => {
                    if (!res) {
                        return { source: 'introdb', responded: false, segments: [] };
                    }
                    const groupDurationSec = isPlainObject(res.data) && typeof res.data.group_duration_ms === 'number'
                        ? res.data.group_duration_ms / 1000
                        : undefined;
                    return {
                        source: 'introdb',
                        responded: res.ok || res.status === 404,
                        segments: res.ok ? parseIntroDbPayload(res.data, normalizedEpisodeLength, season, episode) : [],
                        referenceDurationSec: groupDurationSec,
                    };
                })
            );

            const appParams = new URLSearchParams({ imdb_id: trimmedId });
            if (typeof season === 'number' && Number.isFinite(season)) {
                appParams.set('season', String(season));
            }
            if (typeof episode === 'number' && Number.isFinite(episode)) {
                appParams.set('episode', String(episode));
            }
            const introDbAppUrl = `https://api.introdb.app/segments?${appParams.toString()}`;
            requests.push(
                fetchJsonWithTimeout(introDbAppUrl, FETCH_TIMEOUT_MS, signal).then((res) => {
                    if (!res) {
                        return { source: 'introdb_app', responded: false, segments: [] };
                    }
                    const segments = res.ok ? parseIntroDbAppPayload(res.data, normalizedEpisodeLength) : [];
                    const outroEnd = segments.find((seg) => seg.type === 'outro')?.end;
                    return {
                        source: 'introdb_app',
                        responded: res.ok || res.status === 404,
                        segments,
                        referenceDurationSec: outroEnd,
                    };
                })
            );
        }
    }

    if (useAniSkip && typeof episode === 'number' && Number.isFinite(episode)) {
        if (explicitMalId) {
            const preferredEp = absoluteEpisode && absoluteEpisode !== episode ? absoluteEpisode : episode;
            requests.push(
                fetchAniSkipSegments(explicitMalId, preferredEp, signal, normalizedEpisodeLength).then((res) => {
                    if (res.segments.length > 0 || preferredEp === episode || signal?.aborted) {
                        return res;
                    }
                    return fetchAniSkipSegments(explicitMalId, episode, signal, normalizedEpisodeLength);
                })
            );
        } else if (isImdbId || isKitsuId) {
            requests.push(
                resolveMalMapping(trimmedId, season, signal).then(async ({ malId: lookedUpMalId, isSingleEntry }) => {
                    if (!lookedUpMalId || signal?.aborted) {
                        return { source: 'aniskip' as const, responded: false, segments: [] };
                    }
                    // Long-running single-MAL-entry anime (Detective Conan, One Piece, Naruto, Bleach)
                    // are indexed on AniSkip by absolute episode number rather than season episode number.
                    const preferredEp = isSingleEntry && absoluteEpisode && absoluteEpisode !== episode
                        ? absoluteEpisode
                        : episode;
                    const primary = await fetchAniSkipSegments(lookedUpMalId, preferredEp, signal, normalizedEpisodeLength);
                    if (primary.segments.length > 0 || preferredEp === episode || signal?.aborted) {
                        return primary;
                    }
                    return fetchAniSkipSegments(lookedUpMalId, episode, signal, normalizedEpisodeLength);
                })
            );
        }
    }

    if (useAnimeSkip && animeSkipClientId && showTitle && typeof episode === 'number' && Number.isFinite(episode)) {
        requests.push(
            fetchAnimeSkipSegments(
                animeSkipClientId,
                showTitle,
                season,
                episode,
                absoluteEpisode,
                normalizedEpisodeLength,
                cleanHelper,
                signal
            )
        );
    }

    if (requests.length === 0) {
        return [];
    }

    try {
        const results = await Promise.all(requests);
        const aniSkipSegments = results.find((r) => r.source === 'aniskip')?.segments ?? [];
        const animeSkipSegments = results.find((r) => r.source === 'animeskip')?.segments ?? [];
        const introDbRes = results.find((r) => r.source === 'introdb');
        const introDbAppRes = results.find((r) => r.source === 'introdb_app');
        const introDbSegments = introDbRes?.segments ?? [];
        const introDbAppSegments = introDbAppRes?.segments ?? [];
        const anyResponded = results.some((r) => r.responded);

        let orderedSecondary: SkipSegment[];
        if (normalizedEpisodeLength > 0 && introDbSegments.length > 0 && introDbAppSegments.length > 0) {
            const theIntroDbDiff = introDbRes?.referenceDurationSec
                ? Math.abs(introDbRes.referenceDurationSec - normalizedEpisodeLength)
                : Number.POSITIVE_INFINITY;
            const introDbAppDiff = introDbAppRes?.referenceDurationSec
                ? Math.abs(introDbAppRes.referenceDurationSec - normalizedEpisodeLength)
                : Number.POSITIVE_INFINITY;
            orderedSecondary = introDbAppDiff + 3 < theIntroDbDiff
                ? mergeSkipSegments(introDbAppSegments, introDbSegments)
                : mergeSkipSegments(introDbSegments, introDbAppSegments);
        } else {
            orderedSecondary = introDbSegments.length > 0
                ? mergeSkipSegments(introDbSegments, introDbAppSegments)
                : introDbAppSegments;
        }

        const animeCombined = aniSkipSegments.length > 0
            ? mergeSkipSegments(aniSkipSegments, animeSkipSegments)
            : animeSkipSegments;

        const merged = animeCombined.length > 0
            ? mergeSkipSegments(animeCombined, orderedSecondary)
            : orderedSecondary;

        if (anyResponded && merged.length > 0 && !signal?.aborted) {
            writeCacheEntry(cacheKey, merged);
        }

        return merged;
    } catch {
        return [];
    }
};
