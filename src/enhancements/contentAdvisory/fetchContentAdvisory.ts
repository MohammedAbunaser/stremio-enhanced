// Copyright (C) 2017-2026 Smart code 203358507

export const ADVISORY_CACHE_STORAGE_KEY = 'stremio_nuvio_advisory_cache_v1';
const ADVISORY_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ADVISORY_CACHE_ENTRIES = 500;
const CINEMETA_TIMEOUT_MS = 4000;
const MAX_DESCRIPTORS = 4;

export type ContentAdvisoryData = {
    rating: string;
    descriptors: string[];
};

type AdvisoryCacheEntry = {
    timestamp: number;
    data: ContentAdvisoryData | null;
};

type AdvisoryCacheMap = Record<string, AdvisoryCacheEntry>;

type RatingTier = 'mature' | 'teen' | 'pg' | 'general';

const INVALID_RATINGS = new Set([
    '',
    'N/A',
    'NA',
    'NONE',
    'UNKNOWN',
    'NULL',
    'UNDEFINED',
    'NOT RATED',
    'UNRATED',
    'NR',
    'TBD',
    '0',
    '0+',
]);

const DESCRIPTOR_SYNONYMS: Record<string, string> = {
    profanity: 'strong language',
    'coarse language': 'strong language',
    language: 'strong language',
    'sex & nudity': 'nudity',
    'sex and nudity': 'nudity',
    sexual: 'sexual content',
    'alcohol, drugs & smoking': 'substance use',
    'drugs & alcohol': 'substance use',
    drugs: 'substance use',
    'drug use': 'substance use',
    'frightening & intense scenes': 'suspense',
    'frightening scenes': 'horror',
    'violence & gore': 'violence',
    blood: 'gore',
};

const NOISY_DESCRIPTORS = new Set([
    'none',
    'n/a',
    'na',
    'unknown',
    'parental guidance',
    'general',
    'other',
]);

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

const cleanDescriptor = (raw: unknown): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    let text = raw
        .trim()
        .toLowerCase()
        .replace(/^(?:rated\s+for|for)\s+/i, '')
        .replace(/[.;:!?]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (!text || text.length > 32 || NOISY_DESCRIPTORS.has(text)) {
        return null;
    }

    if (/https?:\/\/|<[^>]+>|^\d+$/.test(text)) {
        return null;
    }

    if (text.split(' ').length > 4) {
        return null;
    }

    if (Object.prototype.hasOwnProperty.call(DESCRIPTOR_SYNONYMS, text)) {
        text = DESCRIPTOR_SYNONYMS[text];
    }

    return text;
};

const sanitizeDescriptors = (items: unknown): string[] => {
    if (!Array.isArray(items)) {
        return [];
    }

    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of items) {
        const cleaned = cleanDescriptor(item);
        if (cleaned && !seen.has(cleaned)) {
            seen.add(cleaned);
            result.push(cleaned);
            if (result.length >= MAX_DESCRIPTORS) {
                break;
            }
        }
    }
    return result;
};

export const formatRatingLabel = (raw: unknown): string | null => {
    if (typeof raw === 'number') {
        if (Number.isInteger(raw) && raw >= 6 && raw <= 21) {
            return `${raw}+`;
        }
        return null;
    }

    if (typeof raw !== 'string') {
        return null;
    }

    let cleaned = raw
        .trim()
        .replace(/^rated\s+/i, '')
        .replace(/^[a-z]{2}:\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (!cleaned || /^\d+\.\d+$/.test(cleaned) || cleaned.length > 16) {
        return null;
    }

    const upper = cleaned.toUpperCase();
    if (INVALID_RATINGS.has(upper)) {
        return null;
    }

    if (/^TV[\s-]?Y7[\s-]?FV$/.test(upper)) return 'TV-Y7-FV';
    if (/^TV[\s-]?Y7$/.test(upper)) return 'TV-Y7';
    if (/^TV[\s-]?Y$/.test(upper)) return 'TV-Y';
    if (/^TV[\s-]?G$/.test(upper)) return 'TV-G';
    if (/^TV[\s-]?PG$/.test(upper)) return 'TV-PG';
    if (/^TV[\s-]?14$/.test(upper)) return 'TV-14';
    if (/^TV[\s-]?MA$/.test(upper)) return 'TV-MA';
    if (/^PG[\s-]?13$/.test(upper)) return 'PG-13';
    if (/^NC[\s-]?17$/.test(upper)) return 'NC-17';
    if (/^MA[\s-]?15\+?$/.test(upper)) return 'MA15+';

    if (/^\d{1,2}$/.test(upper)) {
        const age = Number.parseInt(upper, 10);
        if (age >= 6 && age <= 21) {
            return `${age}+`;
        }
        return null;
    }

    cleaned = upper.replace(/\s+/g, '-');
    return INVALID_RATINGS.has(cleaned) ? null : cleaned;
};

const getRatingTier = (rating: string): RatingTier => {
    const upper = rating.toUpperCase();
    if (
        upper === 'TV-MA' ||
        upper === 'R' ||
        upper === 'NC-17' ||
        upper === 'X' ||
        upper === '18+' ||
        upper === '17+'
    ) {
        return 'mature';
    }
    if (
        upper === 'TV-14' ||
        upper === 'PG-13' ||
        upper === 'MA15+' ||
        upper === 'M' ||
        upper === '16+' ||
        upper === '15+' ||
        upper === '14+' ||
        upper === '13+'
    ) {
        return 'teen';
    }
    if (
        upper === 'PG' ||
        upper === 'TV-PG' ||
        upper === '12+' ||
        upper === '12A' ||
        upper === '10+'
    ) {
        return 'pg';
    }
    return 'general';
};

const extractRatingFromMeta = (meta: Record<string, unknown>): string | null => {
    const directCandidates: unknown[] = [
        meta.certification,
        meta.ageRating,
        meta.contentRating,
        meta.mpaaRating,
        meta.rated,
        meta.Rated,
        meta.parentalRating,
        meta.age_rating,
    ];

    if (isPlainObject(meta.parentalGuide)) {
        directCandidates.push(
            meta.parentalGuide.certification,
            meta.parentalGuide.rating,
            meta.parentalGuide.ageRating
        );
    }

    for (const candidate of directCandidates) {
        const formatted = formatRatingLabel(candidate);
        if (formatted) {
            return formatted;
        }
    }

    // TMDB-style release_dates / content_ratings structures if included on meta.
    if (isPlainObject(meta.content_ratings) && Array.isArray(meta.content_ratings.results)) {
        const results = meta.content_ratings.results.filter(isPlainObject);
        const usEntry = results.find((entry) => entry.iso_3166_1 === 'US');
        for (const entry of usEntry ? [usEntry, ...results] : results) {
            const formatted = formatRatingLabel(entry.rating);
            if (formatted) {
                return formatted;
            }
        }
    }

    if (isPlainObject(meta.release_dates) && Array.isArray(meta.release_dates.results)) {
        const results = meta.release_dates.results.filter(isPlainObject);
        const usEntry = results.find((entry) => entry.iso_3166_1 === 'US');
        for (const entry of usEntry ? [usEntry, ...results] : results) {
            if (Array.isArray(entry.release_dates)) {
                for (const release of entry.release_dates) {
                    if (isPlainObject(release)) {
                        const formatted = formatRatingLabel(release.certification);
                        if (formatted) {
                            return formatted;
                        }
                    }
                }
            }
        }
    }

    return null;
};

const extractExplicitDescriptors = (meta: Record<string, unknown>): string[] => {
    const sources: unknown[] = [
        meta.contentAdvisory,
        meta.advisories,
        meta.descriptors,
        meta.parentalDescriptors,
        meta.contentDescriptors,
        meta.warnings,
    ];

    if (Array.isArray(meta.parentalGuide)) {
        sources.push(meta.parentalGuide);
    } else if (isPlainObject(meta.parentalGuide)) {
        sources.push(meta.parentalGuide.descriptors, meta.parentalGuide.advisories);
    }

    const collected: string[] = [];
    for (const source of sources) {
        if (Array.isArray(source)) {
            for (const item of source) {
                if (typeof item === 'string') {
                    collected.push(item);
                }
            }
        } else if (typeof source === 'string') {
            for (const part of source.split(/[,;]/)) {
                collected.push(part);
            }
        }
    }

    return sanitizeDescriptors(collected);
};

const buildDescriptorsFromGenresAndRating = (rating: string, rawGenres: string[]): string[] => {
    const tier = getRatingTier(rating);
    const descriptors: string[] = [];
    const add = (label: string) => {
        if (!descriptors.includes(label) && descriptors.length < MAX_DESCRIPTORS) {
            descriptors.push(label);
        }
    };

    for (const genre of rawGenres) {
        const normalized = genre.trim().toLowerCase();
        if (!normalized) {
            continue;
        }

        if (normalized === 'horror') {
            add('horror');
        } else if (normalized === 'crime' || normalized === 'war' || normalized === 'western') {
            add('violence');
        } else if (normalized === 'action') {
            add('action');
        } else if (normalized === 'thriller' || normalized === 'mystery') {
            add('suspense');
        } else if (normalized === 'drama') {
            add(tier === 'mature' || tier === 'teen' ? 'mature themes' : 'thematic elements');
        } else if (normalized === 'comedy') {
            if (tier === 'mature') {
                add('strong language');
            } else if (tier === 'teen') {
                add('crude humor');
            } else {
                add('comedy');
            }
        } else if (normalized === 'romance') {
            add(tier === 'mature' ? 'sensuality' : 'romance');
        } else if (normalized === 'sci-fi' || normalized === 'science fiction') {
            add('sci-fi');
        } else if (normalized === 'fantasy') {
            add('fantasy');
        } else if (normalized === 'adventure') {
            add('adventure');
        } else if (normalized === 'family') {
            add('family');
        } else if (normalized === 'documentary') {
            add(tier === 'mature' ? 'mature themes' : 'documentary');
        } else if (normalized === 'history' || normalized === 'biography') {
            add(tier === 'mature' || tier === 'teen' ? 'mature themes' : 'historical themes');
        } else if (normalized === 'music' || normalized === 'musical') {
            add('music');
        } else if (normalized === 'sport' || normalized === 'sports') {
            add('sports');
        }
    }

    if (tier === 'mature' && descriptors.length < MAX_DESCRIPTORS) {
        if (!descriptors.includes('mature themes') && descriptors.length < 2) {
            add('mature themes');
        }
        add('strong language');
    }

    if (descriptors.length === 0) {
        if (tier === 'mature') {
            add('mature themes');
            add('strong language');
        } else if (tier === 'teen') {
            add('thematic elements');
        } else if (tier === 'pg') {
            add('mild themes');
        } else if (rating === 'TV-Y7' || rating === 'TV-Y7-FV') {
            add('fantasy action');
        } else {
            add('suitable for all ages');
        }
    }

    return descriptors.slice(0, MAX_DESCRIPTORS);
};

const sanitizeAdvisoryData = (raw: unknown): ContentAdvisoryData | null => {
    if (!isPlainObject(raw)) {
        return null;
    }

    const rating = formatRatingLabel(raw.rating);
    if (!rating) {
        return null;
    }

    const descriptors = sanitizeDescriptors(raw.descriptors);
    if (descriptors.length === 0) {
        return {
            rating,
            descriptors: buildDescriptorsFromGenresAndRating(rating, []),
        };
    }

    return { rating, descriptors };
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
                now - entry.timestamp < ADVISORY_CACHE_TTL_MS
            ) {
                if (entry.data === null) {
                    valid[key] = { timestamp: entry.timestamp, data: null };
                } else {
                    const sanitized = sanitizeAdvisoryData(entry.data);
                    if (sanitized) {
                        valid[key] = { timestamp: entry.timestamp, data: sanitized };
                    }
                }
            }
        }
        return valid;
    } catch {
        return {};
    }
};

const writeAdvisoryCacheEntry = (cacheKey: string, data: ContentAdvisoryData | null): void => {
    const storage = getStorage();
    if (!storage) {
        return;
    }

    try {
        const cache = readAdvisoryCache();
        cache[cacheKey] = {
            timestamp: Date.now(),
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

export const fetchContentAdvisory = async (
    type: string,
    imdbId: string,
    metaGenres?: string[],
    signal?: AbortSignal
): Promise<ContentAdvisoryData | null> => {
    const normalizedType = typeof type === 'string' ? type.trim() : '';
    const normalizedId = typeof imdbId === 'string' ? normalizeImdbId(imdbId) : '';
    if (!normalizedType || !normalizedId || signal?.aborted) {
        return null;
    }

    const cacheKey = `${normalizedType}|${normalizedId}`;
    const cache = readAdvisoryCache();
    if (Object.prototype.hasOwnProperty.call(cache, cacheKey)) {
        return cache[cacheKey].data;
    }

    if (typeof globalThis.fetch !== 'function') {
        return null;
    }

    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) {
        signal.addEventListener('abort', onOuterAbort, { once: true });
    }

    const timeoutId = globalThis.setTimeout(() => {
        controller.abort();
    }, CINEMETA_TIMEOUT_MS);

    try {
        const url = `https://v3-cinemeta.strem.io/meta/${encodeURIComponent(normalizedType)}/${encodeURIComponent(normalizedId)}.json`;
        const response = await globalThis.fetch(url, {
            method: 'GET',
            signal: controller.signal,
        });

        if (!response.ok || signal?.aborted || controller.signal.aborted) {
            return null;
        }

        const payload: unknown = await response.json();
        if (!isPlainObject(payload) || signal?.aborted || controller.signal.aborted) {
            return null;
        }

        const meta = isPlainObject(payload.meta) ? payload.meta : null;
        if (!meta) {
            return null;
        }

        const rating = extractRatingFromMeta(meta);
        if (!rating) {
            writeAdvisoryCacheEntry(cacheKey, null);
            return null;
        }

        const explicitDescriptors = extractExplicitDescriptors(meta);
        let descriptors = explicitDescriptors;
        if (descriptors.length === 0) {
            const combinedGenres: string[] = [];
            const pushGenre = (value: unknown) => {
                if (typeof value === 'string') {
                    const trimmed = value.trim();
                    if (trimmed && !combinedGenres.includes(trimmed)) {
                        combinedGenres.push(trimmed);
                    }
                }
            };
            if (Array.isArray(meta.genres)) {
                meta.genres.forEach(pushGenre);
            }
            if (Array.isArray(metaGenres)) {
                metaGenres.forEach(pushGenre);
            }
            descriptors = buildDescriptorsFromGenresAndRating(rating, combinedGenres);
        }

        const result: ContentAdvisoryData = {
            rating,
            descriptors,
        };

        writeAdvisoryCacheEntry(cacheKey, result);
        return result;
    } catch {
        return null;
    } finally {
        globalThis.clearTimeout(timeoutId);
        if (signal) {
            signal.removeEventListener('abort', onOuterAbort);
        }
    }
};

export default fetchContentAdvisory;
