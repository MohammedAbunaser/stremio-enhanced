// Copyright (C) 2017-2026 Smart code 203358507

export type MetaLanguageInput = {
    id?: string;
    type?: string | null;
    country?: string | null;
    language?: string | null;
    genres?: string[];
};

export const ORIG_LANG_CACHE_KEY = 'stremio_nuvio_orig_lang_cache_v1';
export const SERIES_AUDIO_OVERRIDE_KEY = 'stremio_nuvio_series_audio_v1';
const CINEMETA_TIMEOUT_MS = 4000;

const LANGUAGE_MAP: Record<string, string> = {
    ja: 'jpn',
    jpn: 'jpn',
    japanese: 'jpn',
    fr: 'fre',
    fra: 'fre',
    fre: 'fre',
    french: 'fre',
    fi: 'fin',
    fin: 'fin',
    finnish: 'fin',
    es: 'spa',
    spa: 'spa',
    spanish: 'spa',
    ko: 'kor',
    kor: 'kor',
    korean: 'kor',
    de: 'ger',
    deu: 'ger',
    ger: 'ger',
    german: 'ger',
    it: 'ita',
    ita: 'ita',
    italian: 'ita',
    sv: 'swe',
    swe: 'swe',
    swedish: 'swe',
    no: 'nor',
    nor: 'nor',
    nb: 'nor',
    nob: 'nor',
    nn: 'nor',
    nno: 'nor',
    norwegian: 'nor',
    da: 'dan',
    dan: 'dan',
    danish: 'dan',
    tr: 'tur',
    tur: 'tur',
    turkish: 'tur',
    pt: 'por',
    por: 'por',
    portuguese: 'por',
    zh: 'chi',
    zho: 'chi',
    chi: 'chi',
    chinese: 'chi',
    mandarin: 'chi',
    cantonese: 'chi',
    ru: 'rus',
    rus: 'rus',
    russian: 'rus',
    hi: 'hin',
    hin: 'hin',
    hindi: 'hin',
    th: 'tha',
    tha: 'tha',
    thai: 'tha',
    ar: 'ara',
    ara: 'ara',
    arb: 'ara',
    arabic: 'ara',
    en: 'eng',
    eng: 'eng',
    english: 'eng',
};

const COUNTRY_MAP: Record<string, string> = {
    japan: 'jpn',
    france: 'fre',
    finland: 'fin',
    spain: 'spa',
    mexico: 'spa',
    argentina: 'spa',
    'south korea': 'kor',
    korea: 'kor',
    germany: 'ger',
    austria: 'ger',
    italy: 'ita',
    sweden: 'swe',
    norway: 'nor',
    denmark: 'dan',
    turkey: 'tur',
    brazil: 'por',
    portugal: 'por',
    china: 'chi',
    taiwan: 'chi',
    'hong kong': 'chi',
    russia: 'rus',
    india: 'hin',
    thailand: 'tha',
    arabic: 'ara',
    egypt: 'ara',
    'saudi arabia': 'ara',
    lebanon: 'ara',
    'united states': 'eng',
    usa: 'eng',
    'united kingdom': 'eng',
    uk: 'eng',
    canada: 'eng',
    australia: 'eng',
    'new zealand': 'eng',
};

const getStorage = (): Storage | null => {
    try {
        return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
    } catch {
        return null;
    }
};

const readStringMap = (storageKey: string): Record<string, string> => {
    const storage = getStorage();
    if (!storage) {
        return {};
    }

    try {
        const raw = storage.getItem(storageKey);
        if (!raw) {
            return {};
        }

        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return {};
        }

        const result: Record<string, string> = {};
        for (const [key, value] of Object.entries(parsed)) {
            if (typeof value === 'string' && value.length > 0) {
                result[key] = value;
            }
        }
        return result;
    } catch {
        return {};
    }
};

const writeStringMapEntry = (storageKey: string, entryKey: string, entryValue: string): void => {
    const storage = getStorage();
    if (!storage || !entryKey || !entryValue) {
        return;
    }

    const current = readStringMap(storageKey);
    current[entryKey] = entryValue;

    try {
        storage.setItem(storageKey, JSON.stringify(current));
    } catch {
        // Ignore quota or security errors when persisting audio metadata.
    }
};

const getPrimaryEntry = (raw?: string | null): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const first = raw.split(',')[0]?.trim().toLowerCase();
    return first ? first : null;
};

const resolvePrimaryLanguage = (language?: string | null): string | null => {
    const primary = getPrimaryEntry(language);
    if (!primary) {
        return null;
    }

    if (Object.prototype.hasOwnProperty.call(LANGUAGE_MAP, primary)) {
        return LANGUAGE_MAP[primary];
    }

    const base = primary.split(/[-_]/)[0];
    if (base && Object.prototype.hasOwnProperty.call(LANGUAGE_MAP, base)) {
        return LANGUAGE_MAP[base];
    }

    return null;
};

const resolvePrimaryCountry = (country?: string | null): string | null => {
    const primary = getPrimaryEntry(country);
    if (!primary) {
        return null;
    }

    return Object.prototype.hasOwnProperty.call(COUNTRY_MAP, primary)
        ? COUNTRY_MAP[primary]
        : null;
};

export const resolveOriginalLanguage = (meta: MetaLanguageInput | null): string | null => {
    if (!meta) {
        return null;
    }

    const metaId = typeof meta.id === 'string' ? meta.id.trim() : '';
    if (metaId) {
        const cache = readStringMap(ORIG_LANG_CACHE_KEY);
        if (typeof cache[metaId] === 'string' && cache[metaId].length > 0) {
            return cache[metaId];
        }
    }

    const resolved = resolvePrimaryLanguage(meta.language) ?? resolvePrimaryCountry(meta.country);
    if (resolved && metaId) {
        writeStringMapEntry(ORIG_LANG_CACHE_KEY, metaId, resolved);
    }

    return resolved;
};

export const fetchOriginalLanguageFromCinemeta = async (
    type: string,
    imdbId: string,
    signal?: AbortSignal
): Promise<string | null> => {
    const normalizedType = typeof type === 'string' ? type.trim() : '';
    const normalizedId = typeof imdbId === 'string' ? imdbId.trim() : '';
    if (!normalizedType || !normalizedId || signal?.aborted) {
        return null;
    }

    const cache = readStringMap(ORIG_LANG_CACHE_KEY);
    if (typeof cache[normalizedId] === 'string' && cache[normalizedId].length > 0) {
        return cache[normalizedId];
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

        const payload = (await response.json()) as {
            meta?: { language?: unknown; country?: unknown } | null;
        } | null;
        if (signal?.aborted || controller.signal.aborted) {
            return null;
        }

        const meta = payload?.meta;
        if (!meta || typeof meta !== 'object') {
            return null;
        }

        return resolveOriginalLanguage({
            id: normalizedId,
            language: typeof meta.language === 'string' ? meta.language : null,
            country: typeof meta.country === 'string' ? meta.country : null,
        });
    } catch {
        return null;
    } finally {
        globalThis.clearTimeout(timeoutId);
        if (signal) {
            signal.removeEventListener('abort', onOuterAbort);
        }
    }
};

export const getSeriesAudioOverride = (seriesId?: string | null): string | null => {
    const normalizedId = typeof seriesId === 'string' ? seriesId.trim() : '';
    if (!normalizedId) {
        return null;
    }

    const overrides = readStringMap(SERIES_AUDIO_OVERRIDE_KEY);
    return overrides[normalizedId] ?? null;
};

export const setSeriesAudioOverride = (seriesId: string, langCode: string): void => {
    const normalizedId = typeof seriesId === 'string' ? seriesId.trim() : '';
    const normalizedLang = typeof langCode === 'string' ? langCode.trim() : '';
    if (!normalizedId || !normalizedLang) {
        return;
    }

    writeStringMapEntry(SERIES_AUDIO_OVERRIDE_KEY, normalizedId, normalizedLang);
};
