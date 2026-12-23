// Copyright (C) 2017-2026 Smart code 203358507

import { fetchCinemeta } from '../cinemeta.ts';
import { getSettings } from '../config.ts';
import {
    cleanAdvisoryItems,
    cleanAdvisoryTags,
    hasAllAgesRating,
    keywordAdvisories,
    officialRating,
} from './advisoryTags.mjs';

export const ADVISORY_CACHE_STORAGE_KEY = 'stremio_enhanced_advisory_cache_v11';
const ADVISORY_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ADVISORY_SECONDARY_TTL_MS = 24 * 60 * 60 * 1000;
const ADVISORY_SHORT_TTL_MS = 10 * 60 * 1000;
const MAX_ADVISORY_CACHE_ENTRIES = 500;

export type AdvisorySeverity = 'severe' | 'moderate' | 'mild';

export type ContentAdvisoryItem = {
    category: string;
    label: string;
    severity: AdvisorySeverity;
};

export type ContentAdvisoryData = {
    rating: string | null;
    descriptors: string[];
    items?: ContentAdvisoryItem[];
};

type AdvisoryCacheEntry = {
    timestamp: number;
    data: ContentAdvisoryData | null;
    expires?: number;
};

type AdvisoryCacheMap = Record<string, AdvisoryCacheEntry>;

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

export const formatRatingLabel = (raw: unknown): string | null => officialRating(raw).rating;

const readOfficialMetadata = (meta: Record<string, unknown>) => {
    const guide = isPlainObject(meta.parentalGuide) ? meta.parentalGuide : null;
    const tvRatings = isPlainObject(meta.content_ratings) ? meta.content_ratings.results : null;
    const filmRatings = isPlainObject(meta.release_dates) ? meta.release_dates.results : null;
    const tv = Array.isArray(tvRatings) ? tvRatings.find((item) => item?.iso_3166_1 === 'US') : null;
    const film = Array.isArray(filmRatings) ? filmRatings.find((item) => item?.iso_3166_1 === 'US') : null;
    const releases = Array.isArray(film?.release_dates) ? film.release_dates : [];
    const entries = [
        tv,
        ...releases,
        ...[meta.certification, meta.mpaaRating, meta.rated, meta.Rated, meta.contentRating,
            guide?.certification, guide?.rating, guide?.ageRating, meta.ageRating, meta.parentalRating,
            meta.age_rating].map((rating) => ({ rating })),
    ];
    const certs = entries.filter(isPlainObject).map((entry) => officialRating(
        entry.rating ?? entry.certification, [
            entry.ratingReason, entry.rating_reason,
            ...(Array.isArray(entry.descriptors) ? entry.descriptors : []),
        ]
    ));
    const cert = certs.find((item) => item.rating);
    const directReasons = [
        ...[meta.ratingReason, meta.ratingReasons].flat(),
        ...cleanAdvisoryTags(meta.contentDescriptors),
    ];
    const direct = officialRating(cert?.rating, directReasons);
    return {
        rating: direct.rating,
        descriptors: cleanAdvisoryTags([...(cert?.descriptors ?? []), ...direct.descriptors]),
    };
};

const sanitizeAdvisoryData = (raw: unknown): ContentAdvisoryData | null => {
    if (!isPlainObject(raw)) return null;
    const rating = formatRatingLabel(raw.rating);
    const allAges = hasAllAgesRating(rating);
    const descriptors = allAges ? [] : cleanAdvisoryTags(raw.descriptors);
    const items = allAges ? [] : (cleanAdvisoryItems(raw.items) as ContentAdvisoryItem[]);
    if (!rating && !descriptors.length && !items.length) return null;
    return items.length ? { rating, descriptors, items } : { rating, descriptors };
};

const readAdvisoryCache = (): AdvisoryCacheMap => {
    const storage = getStorage();
    if (!storage) {
        return {};
    }

    try {
        const raw = storage.getItem(ADVISORY_CACHE_STORAGE_KEY);
        if (!raw) {
            return {};
        }

        const parsed: unknown = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
            return {};
        }

        const now = Date.now();
        const valid: AdvisoryCacheMap = {};
        for (const [key, entry] of Object.entries(parsed)) {
            if (
                isPlainObject(entry) &&
                typeof entry.timestamp === 'number' &&
                Number.isFinite(entry.timestamp) &&
                now < Math.min(entry.timestamp + ADVISORY_CACHE_TTL_MS, typeof entry.expires === 'number' ? entry.expires : Infinity)
            ) {
                if (entry.data === null) {
                    valid[key] = { timestamp: entry.timestamp, data: null, expires: typeof entry.expires === 'number' ? entry.expires : undefined };
                } else {
                    const sanitized = sanitizeAdvisoryData(entry.data);
                    if (sanitized) {
                        valid[key] = { timestamp: entry.timestamp, data: sanitized, expires: typeof entry.expires === 'number' ? entry.expires : undefined };
                    }
                }
            }
        }
        return valid;
    } catch {
        return {};
    }
};

const writeAdvisoryCacheEntry = (cacheKey: string, data: ContentAdvisoryData | null, ttl: number): void => {
    const storage = getStorage();
    if (!storage) {
        return;
    }

    try {
        const cache = readAdvisoryCache();
        cache[cacheKey] = {
            timestamp: Date.now(),
            expires: Date.now() + ttl,
            data,
        };

        const keys = Object.keys(cache);
        if (keys.length > MAX_ADVISORY_CACHE_ENTRIES) {
            keys.sort((a, b) => cache[a].timestamp - cache[b].timestamp);
            for (let i = 0; i < keys.length - MAX_ADVISORY_CACHE_ENTRIES; i++) {
                delete cache[keys[i]];
            }
        }

        storage.setItem(ADVISORY_CACHE_STORAGE_KEY, JSON.stringify(cache));
    } catch {
        // Ignore storage quota or security errors.
    }
};

const normalizeImdbId = (rawId: string): string => {
    const trimmed = rawId.trim();
    if (trimmed.startsWith('tt') && trimmed.includes(':')) {
        return trimmed.split(':')[0];
    }
    return trimmed;
};

const getGuideId = (id: string, meta: Record<string, unknown>): string | undefined => {
    const explicit = [id, meta.imdb_id, meta.imdbId, meta.imdb];
    const match = explicit.find((item): item is string => typeof item === 'string' && /^tt\d{5,12}$/.test(item));
    if (match) return match;
    for (const link of Array.isArray(meta.links) ? meta.links : []) {
        const imdbUrl = /^https?:\/\/(?:www\.)?imdb\.com\/title\/(tt\d{5,12})(?:\/|\?|$)/i.exec(String(link?.url ?? ''));
        if (imdbUrl) return imdbUrl[1];
    }
};

const extractYear = (meta: Record<string, unknown>): string | null => {
    const match = /\b(19\d\d|20\d\d)\b/.exec(String(meta.releaseInfo ?? meta.year ?? ''));
    return match ? match[1] : null;
};

export const fetchContentAdvisory = async (
    type: string,
    imdbId: string,
    signal?: AbortSignal,
    loadedMeta?: unknown,
    videoId?: string | null
): Promise<ContentAdvisoryData | null> => {
    const normalizedType = typeof type === 'string' ? type.trim() : '';
    const normalizedId = typeof imdbId === 'string' ? normalizeImdbId(imdbId) : '';
    if (!normalizedType || !normalizedId || signal?.aborted) {
        return null;
    }

    const localMeta = isPlainObject(loadedMeta) ? loadedMeta : null;
    const local = typeof location !== 'undefined' && ['localhost', '127.0.0.1'].includes(location.hostname);
    const tmdbKey = local ? getSettings().integrations.tmdbApiKey.trim() : '';
    const cacheKey = [normalizedType, normalizedId, videoId, 'US', tmdbKey && 'tmdb'].filter(Boolean).join('|');
    const cached = readAdvisoryCache()[cacheKey]?.data;
    if (cached) return cached;
    const meta = localMeta ?? await fetchCinemeta(normalizedType, normalizedId, signal);
    if (signal?.aborted) return null;
    const metadata = meta ?? {};
    const episode = Array.isArray(metadata.videos) && videoId ? metadata.videos.find((v) => v?.id === videoId) : null;
    const seriesOfficial = readOfficialMetadata(metadata);
    const episodeOfficial = episode ? readOfficialMetadata(episode) : null;
    let rating = episodeOfficial?.rating ?? seriesOfficial.rating;
    let descriptors = episodeOfficial?.descriptors.length ? episodeOfficial.descriptors : seriesOfficial.descriptors;
    let items: ContentAdvisoryItem[] = [];
    const suppliedDescriptors = descriptors;
    let source: string | null = descriptors.length ? 'official' : null;
    const name = typeof metadata.name === 'string' ? metadata.name : '';
    const year = extractYear(metadata);
    const genres = Array.isArray(metadata.genres)
        ? metadata.genres.filter((g): g is string => typeof g === 'string' && g.trim().length > 0).slice(0, 6)
        : [];
    const title = episode?.title ?? episode?.name;
    const guideId = getGuideId(normalizedId, metadata);
    if (local && guideId) {
        try {
            const query = new URLSearchParams({ imdbId: guideId, type: normalizedType });
            if (rating) query.set('rating', rating);
            if (episodeOfficial?.rating) query.set('episodeRating', episodeOfficial.rating);
            if (name) query.set('title', name);
            if (year) query.set('year', year);
            genres.forEach((genre) => query.append('genre', genre));
            const episodeImdbId = episode?.imdbId ?? videoId;
            if (episodeImdbId && episodeImdbId !== guideId && /^tt\d{5,12}$/.test(episodeImdbId)) {
                query.set('episodeImdbId', episodeImdbId);
            }
            suppliedDescriptors.forEach((descriptor) => query.append('descriptor', descriptor));
            const headers: Record<string, string> = {};
            if (tmdbKey) headers['X-TMDB-Key'] = tmdbKey;
            const timeout = AbortSignal.timeout(14000);
            const response = await fetch('/ratings/advisory?' + query, {
                headers,
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
            const data = response.ok ? await response.json() : null;
            if (data) {
                rating = formatRatingLabel(data.rating) ?? rating;
                descriptors = cleanAdvisoryTags(data.descriptors);
                items = cleanAdvisoryItems(data.items) as ContentAdvisoryItem[];
                source = data.source;
            }
        } catch { /* Use supplied official metadata if the local helper is unavailable. */ }
    }
    const hasRichGuide = source === 'imdb' || source === 'imdb-cache' || source === 'csm';
    if (!descriptors.length && !items.length && !hasRichGuide && !hasAllAgesRating(rating)) {
        const keywords = metadata.keywords;
        if (isPlainObject(keywords)) descriptors = keywordAdvisories(keywords.keywords ?? keywords.results);
    }
    const needsEpisodeRating = episode && !episodeOfficial?.rating && source !== 'imdb' && source !== 'imdb-cache';
    if ((!rating || needsEpisodeRating) && name && (normalizedType === 'movie' || title)) {
        const search = new URLSearchParams({ country: 'US', entity: episode ? 'tvEpisode' : 'movie',
            term: episode ? name + ' ' + title : name, limit: '10' });
        const normalize = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        try {
            const timeout = AbortSignal.timeout(3500);
            const res = await fetch((local ? '/ratings/search?' : 'https://itunes.apple.com/search?') + search, {
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
            const data = res.ok ? await res.json() : {};
            const match = data.results?.find((row: Record<string, unknown>) => {
                if (!episode) return normalize(row.trackName) === normalize(name) &&
                    String(row.releaseDate).slice(0, 4) === String(metadata.releaseInfo ?? metadata.year).slice(0, 4);
                if (normalize(row.artistName) !== normalize(name)) return false;
                const prefix = /^Season (\d+), Episode (\d+):\s*(.+)$/i.exec(String(row.trackName));
                if (prefix) return Number(prefix[1]) === episode.season && Number(prefix[2]) === episode.episode &&
                    normalize(prefix[3]) === normalize(title);
                return normalize(row.trackName) === normalize(title) && row.trackNumber === episode.episode &&
                    Number(/Season (\d+)/i.exec(String(row.collectionName))?.[1]) === episode.season;
            });
            rating = formatRatingLabel(match?.contentAdvisoryRating) ?? rating;
        } catch { /* Ratings must never delay playback. */ }
    }
    if (signal?.aborted) return null;
    const result = sanitizeAdvisoryData({ rating, descriptors, items });
    if (result) {
        const ttl = !local || source === 'imdb'
            ? ADVISORY_CACHE_TTL_MS
            : (source === 'csm' || source === 'imdb-cache' || source === 'official')
                ? ADVISORY_SECONDARY_TTL_MS
                : ADVISORY_SHORT_TTL_MS;
        writeAdvisoryCacheEntry(cacheKey, result, ttl);
    }
    return result;
};

export default fetchContentAdvisory;
