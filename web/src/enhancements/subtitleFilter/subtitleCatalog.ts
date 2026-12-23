// Copyright (C) 2017-2026 Smart code 203358507

import { getSetting } from '../config.ts';

export type LanguageLookup = (value: string) => { code?: string } | null | undefined;
export type LanguageToCode = (value: string | null | undefined) => string | null | undefined;

export type CatalogTrack = {
    id?: string | null;
    lang?: string | null;
    label?: string | null;
    origin?: string | null;
    url?: string | null;
    fallbackUrl?: string | null;
    videoHash?: string | null;
    format?: string | null;
    ass?: boolean;
    embedded?: boolean;
    local?: boolean;
    exclusive?: boolean;
    unverifiedEpisode?: boolean;
};

export type EpisodeIdentity = {
    season?: number | null;
    episode?: number | null;
    seriesTitle?: string | null;
    absoluteEpisode?: number | null;
};

export type FormattedSubtitleName = {
    primary: string;
    tags: string[];
};

const LANGUAGE_ALIASES: Record<string, string> = {
    en: 'eng',
    eng: 'eng',
    english: 'eng',
    ar: 'ara',
    ara: 'ara',
    arb: 'ara',
    arz: 'ara',
    ary: 'ara',
    apc: 'ara',
    ars: 'ara',
    aeb: 'ara',
    ajp: 'ara',
    afb: 'ara',
    apd: 'ara',
    arabic: 'ara',
    'عربي': 'ara',
    'عربى': 'ara',
    'العربية': 'ara',
    'العربيه': 'ara',
    fr: 'fre',
    fre: 'fre',
    fra: 'fre',
    french: 'fre',
    es: 'spa',
    spa: 'spa',
    spanish: 'spa',
    de: 'ger',
    ger: 'ger',
    deu: 'ger',
    german: 'ger',
    ja: 'jpn',
    jpn: 'jpn',
    japanese: 'jpn',
};

const GENERIC_LANGUAGE_CODES = new Set(['und', 'undetermined', 'unknown', 'none', 'mul', 'mis', 'zxx', 'auto']);
const GENERIC_TRACK_LABEL_RE = /^track\s*\d+$/i;
const ARABIC_LABEL_RE = /arabic|العربية|العربيه|عربي|عربى|[\u0600-\u06FF]/i;
const ASS_URL_RE = /\.(ass|ssa)(?:$|[?#])/i;
const ASS_LABEL_RE = /(?:^|[^a-z0-9])(?:ass|ssa)(?:$|[^a-z0-9])/i;
const AUTO_SUBBING_LANG_RE = /^(?:make\b|sub toolbox\b|auto.?subbing\b)/i;
const PARTIAL_SUB_RE = /\b(?:forced|signs(?:\s*(?:and|&)\s*songs)?|songs only)\b/i;

export const ORIGIN_PRIORITIES = [
    'LOCAL',
    'EMBEDDED',
    'EXCLUSIVE',
];

export const canonicalizeLanguage = (raw?: string | null): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const cleaned = raw.trim().toLowerCase();
    if (!cleaned || GENERIC_LANGUAGE_CODES.has(cleaned) || GENERIC_TRACK_LABEL_RE.test(cleaned)) {
        return null;
    }

    if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, cleaned)) {
        return LANGUAGE_ALIASES[cleaned];
    }

    const base = cleaned.split(/[-_.\s/()[\]]+/).find((part) => part.length > 0);
    if (!base || GENERIC_LANGUAGE_CODES.has(base)) {
        return null;
    }

    if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, base)) {
        return LANGUAGE_ALIASES[base];
    }

    return base;
};

export const normalizeTrackLanguage = (
    language?: string | null,
    findLanguage?: LanguageLookup,
): string | undefined => {
    if (!language) {
        return undefined;
    }

    const value = language.trim();
    if (!value) {
        return undefined;
    }

    if (findLanguage) {
        const normalized = findLanguage(value) ?? findLanguage(value.toLowerCase());
        if (normalized?.code) {
            return normalized.code;
        }
        const cleaned = value.toLowerCase();
        if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, cleaned)) {
            return LANGUAGE_ALIASES[cleaned];
        }
        return undefined;
    }

    return canonicalizeLanguage(value) ?? undefined;
};

export const isArabicLanguage = (language?: string | null, findLanguage?: LanguageLookup): boolean => {
    if (!language) {
        return false;
    }

    const value = language.trim().toLowerCase();
    if (
        value === 'ar' ||
        value === 'ara' ||
        value === 'arb' ||
        value === 'arabic' ||
        value === 'عربي' ||
        value === 'عربى' ||
        value === 'العربية' ||
        value === 'العربيه' ||
        value.startsWith('ar-') ||
        value.startsWith('ar_')
    ) {
        return true;
    }

    return normalizeTrackLanguage(language, findLanguage) === 'ara';
};

export const isArabicTrack = (track: { lang?: string | null; label?: string | null }, findLanguage?: LanguageLookup): boolean => {
    if (isArabicLanguage(track.lang, findLanguage)) {
        return true;
    }

    const lang = typeof track.lang === 'string' ? track.lang.trim().toLowerCase() : '';
    const isGenericLang = !lang || GENERIC_LANGUAGE_CODES.has(lang) || GENERIC_TRACK_LABEL_RE.test(lang);
    return isGenericLang && typeof track.label === 'string' && ARABIC_LABEL_RE.test(track.label);
};

export const detectAssExtension = (track: { url?: string | null }): 'ass' | 'ssa' | null => {
    if (typeof track.url === 'string') {
        const match = ASS_URL_RE.exec(track.url);
        if (match) {
            return match[1].toLowerCase() === 'ssa' ? 'ssa' : 'ass';
        }
    }
    return null;
};

export const isAssTrack = (track: { ass?: boolean; url?: string | null; label?: string | null }): boolean => {
    if (track.ass === true) {
        return true;
    }
    if (detectAssExtension(track) !== null) {
        return true;
    }
    return typeof track.label === 'string' && ASS_LABEL_RE.test(track.label);
};

export const getLocalHelperBaseUrl = (helperUrl?: string | null): string | null => {
    if (typeof helperUrl !== 'string') {
        return null;
    }
    const trimmed = helperUrl.trim().replace(/\/+$/, '');
    if (!trimmed) {
        return null;
    }
    try {
        const parsed = new URL(trimmed);
        if (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
        ) {
            return trimmed;
        }
    } catch {
        return null;
    }
    return null;
};

export const proxySubtitleUrl = <T extends CatalogTrack>(track: T, helperBaseUrl: string | null): T => {
    if (!helperBaseUrl || !track.url || (!isArabicTrack(track) && !isAssTrack(track))) {
        return track;
    }
    if (!/^https?:\/\//i.test(track.url)) {
        return track;
    }
    if (track.url.startsWith(`${helperBaseUrl}/sub-utf8?`)) {
        return track;
    }
    try {
        const parsed = new URL(track.url);
        if (parsed.pathname === '/sub-utf8' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
            return track;
        }
    } catch {
        return track;
    }

    const assExt = detectAssExtension(track);
    return {
        ...track,
        ...(assExt ? { ass: true, format: track.format ?? assExt } : {}),
        fallbackUrl: track.fallbackUrl ?? track.url,
        url: `${helperBaseUrl}/sub-utf8?url=${encodeURIComponent(track.url)}`,
    };
};

const OTHER_LANGUAGE_LABEL_PATTERNS: Array<{ re: RegExp; code: string }> = [
    { re: /(?:^|[\s._\-[(/])(?:french|français|francais)(?:$|[\s._\-\])/])/i, code: 'fre' },
    { re: /(?:^|[\s._\-[(/])(?:spanish|español|espanol)(?:$|[\s._\-\])/])/i, code: 'spa' },
    { re: /(?:^|[\s._\-[(/])(?:german|deutsch)(?:$|[\s._\-\])/])/i, code: 'ger' },
    { re: /(?:^|[\s._\-[(/])(?:italian|italiano)(?:$|[\s._\-\])/])/i, code: 'ita' },
    { re: /(?:^|[\s._\-[(/])(?:portuguese|português|portugues)(?:$|[\s._\-\])/])/i, code: 'por' },
    { re: /(?:^|[\s._\-[(/])(?:russian|русский)(?:$|[\s._\-\])/])/i, code: 'rus' },
    { re: /(?:^|[\s._\-[(/])(?:japanese|日本語)(?:$|[\s._\-\])/])/i, code: 'jpn' },
    { re: /(?:^|[\s._\-[(/])(?:korean|한국어)(?:$|[\s._\-\])/])/i, code: 'kor' },
    { re: /(?:^|[\s._\-[(/])(?:chinese|中文|mandarin|cantonese)(?:$|[\s._\-\])/])/i, code: 'chi' },
    { re: /(?:^|[\s._\-[(/])(?:turkish|türkçe|turkce)(?:$|[\s._\-\])/])/i, code: 'tur' },
    { re: /(?:^|[\s._\-[(/])(?:polish|polski)(?:$|[\s._\-\])/])/i, code: 'pol' },
    { re: /(?:^|[\s._\-[(/])(?:dutch|nederlands)(?:$|[\s._\-\])/])/i, code: 'dut' },
    { re: /(?:^|[\s._\-[(/])(?:swedish|svenska)(?:$|[\s._\-\])/])/i, code: 'swe' },
    { re: /(?:^|[\s._\-[(/])(?:norwegian|norsk)(?:$|[\s._\-\])/])/i, code: 'nor' },
    { re: /(?:^|[\s._\-[(/])(?:danish|dansk)(?:$|[\s._\-\])/])/i, code: 'dan' },
    { re: /(?:^|[\s._\-[(/])(?:finnish|suomi)(?:$|[\s._\-\])/])/i, code: 'fin' },
    { re: /(?:^|[\s._\-[(/])(?:greek|ελληνικά)(?:$|[\s._\-\])/])/i, code: 'gre' },
    { re: /(?:^|[\s._\-[(/])(?:hebrew|עברית)(?:$|[\s._\-\])/])/i, code: 'heb' },
    { re: /(?:^|[\s._\-[(/])(?:hindi|हिन्दी)(?:$|[\s._\-\])/])/i, code: 'hin' },
    { re: /(?:^|[\s._\-[(/])(?:thai|ไทย)(?:$|[\s._\-\])/])/i, code: 'tha' },
    { re: /(?:^|[\s._\-[(/])(?:vietnamese|tiếng việt)(?:$|[\s._\-\])/])/i, code: 'vie' },
    { re: /(?:^|[\s._\-[(/])(?:indonesian|bahasa indonesia)(?:$|[\s._\-\])/])/i, code: 'ind' },
    { re: /(?:^|[\s._\-[(/])(?:malay|bahasa melayu)(?:$|[\s._\-\])/])/i, code: 'may' },
    { re: /(?:^|[\s._\-[(/])(?:czech|čeština)(?:$|[\s._\-\])/])/i, code: 'cze' },
    { re: /(?:^|[\s._\-[(/])(?:hungarian|magyar)(?:$|[\s._\-\])/])/i, code: 'hun' },
    { re: /(?:^|[\s._\-[(/])(?:romanian|română)(?:$|[\s._\-\])/])/i, code: 'rum' },
    { re: /(?:^|[\s._\-[(/])(?:ukrainian|українська)(?:$|[\s._\-\])/])/i, code: 'ukr' },
    { re: /(?:^|[\s._\-[(/])(?:bulgarian|български)(?:$|[\s._\-\])/])/i, code: 'bul' },
    { re: /(?:^|[\s._\-[(/])(?:persian|farsi|فارسی)(?:$|[\s._\-\])/])/i, code: 'per' },
    { re: /(?:^|[\s._\-[(/])(?:urdu|اردو)(?:$|[\s._\-\])/])/i, code: 'urd' },
    { re: /(?:^|[\s._\-[(/])(?:catalan|croatian|serbian|slovak|slovenian|tagalog|filipino)(?:$|[\s._\-\])/])/i, code: 'other' },
];

const inferLanguageFromLabel = (label?: string | null): string | null => {
    if (typeof label !== 'string') {
        return null;
    }

    if (
        /english/i.test(label) ||
        /(?:^|[\s._\-[(/])(?:eng|en[-_](?:us|gb|au|ca)|en)(?:$|[\s._\-\])/])/i.test(label)
    ) {
        return 'eng';
    }

    if (
        /arabic/i.test(label) ||
        /العربية|العربيه|عربي|عربى|[\u0600-\u06FF]/.test(label) ||
        /(?:^|[\s._\-[(/])(?:ara|arb|ar[-_](?:sa|eg|ae|lb|sy|iq|ma|dz|tn)|ar)(?:$|[\s._\-\])/])/i.test(label)
    ) {
        return 'ara';
    }

    return null;
};

const inferOtherLanguageFromLabel = (label?: string | null): string | null => {
    if (typeof label !== 'string') {
        return null;
    }
    for (const entry of OTHER_LANGUAGE_LABEL_PATTERNS) {
        if (entry.re.test(label)) {
            return entry.code;
        }
    }
    return null;
};

const resolveAllowedLanguageSet = (allowed?: string[]): Set<string> => {
    const allowedList = allowed ?? getSetting('allowedSubtitleLanguages');
    if (!Array.isArray(allowedList) || allowedList.length === 0) {
        return new Set();
    }

    return new Set(
        allowedList
            .map((code) => canonicalizeLanguage(code))
            .filter((code): code is string => code !== null)
    );
};

export const filterSubtitles = <T extends { lang?: string | null; label?: string | null }>(
    tracks: T[],
    allowed?: string[]
): T[] => {
    if (!Array.isArray(tracks) || tracks.length === 0) {
        return tracks;
    }

    const allowedSet = resolveAllowedLanguageSet(allowed);
    if (allowedSet.size === 0) {
        return tracks;
    }

    const filtered = tracks.filter((track) => {
        if ((track as { local?: boolean }).local === true || AUTO_SUBBING_LANG_RE.test(track.lang || '')) {
            return true;
        }

        const canonicalLang = canonicalizeLanguage(track.lang) ?? inferLanguageFromLabel(track.label);
        return canonicalLang !== null && allowedSet.has(canonicalLang);
    });

    // Preserve all tracks as fallback when an addon provides unusable language metadata.
    return filtered.length > 0 ? filtered : tracks;
};

const PAIR_PATTERNS = [
    /\bs(?:eason)?\s*0*(\d{1,2})\s*[-_. ]*e(?:p(?:isode)?)?\s*0*(\d{1,4})\b/i,
    /\b0*(\d{1,2})\s*x\s*0*(\d{1,4})\b/i,
    /\bseason\s*0*(\d{1,2})\s*episode\s*0*(\d{1,4})\b/i,
];

const SINGLE_EPISODE_PATTERN = /\b(?:episode|ep|e)\.?\s*0*(\d{1,4})\b/i;

type ParsedEpisode = {
    season?: number;
    episode: number;
};

const asPositiveInt = (value: string | undefined): number | null => {
    if (!value) {
        return null;
    }
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const parseEpisode = (value: unknown, title?: string | null): ParsedEpisode | null => {
    if (typeof value !== 'string' || value.length === 0) {
        return null;
    }

    const text = value.replace(/_/g, ' ');
    for (const pattern of PAIR_PATTERNS) {
        const match = pattern.exec(text);
        const season = asPositiveInt(match?.[1]);
        const episode = asPositiveInt(match?.[2]);
        if (season !== null && episode !== null) {
            return { season, episode };
        }
    }

    const normalize = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const series = normalize(title || '');
    const normalized = ' ' + normalize(text) + ' ';
    const pos = series ? normalized.indexOf(' ' + series + ' ') : -1;
    const suffix = pos < 0 ? '' : normalized.slice(pos + series.length + 2);
    const bare = /^(?:remaster(?:ed)? )?(\d{1,4})(?:v\d+)? /.exec(suffix)?.[1];
    const n = Number(bare);
    const number = n >= 1900 && n <= 2099 || [480, 576, 720, 1080, 2160].includes(n) ? undefined : bare;
    const episode = asPositiveInt(SINGLE_EPISODE_PATTERN.exec(text)?.[1] ?? number);
    return episode === null ? null : { episode };
};

const fileName = (value?: string | null): string => {
    if (!value) return '';
    try {
        const parsed = new URL(value);
        const original = parsed.searchParams.get('from') ?? parsed.searchParams.get('url');
        const filename = original && /^https?:\/\//i.test(original) ? new URL(original).pathname : parsed.pathname;
        return decodeURIComponent(filename.split('/').at(-1) ?? '');
    } catch {
        return '';
    }
};

export const subtitleReleaseRank = (
    track: Pick<CatalogTrack, 'label' | 'url' | 'fallbackUrl'>,
    filename?: string | null
): number => {
    if (!filename) return 0;
    const release = (value: string) => value.toLowerCase().replace(/\.(mkv|mp4|ass|ssa|vtt|srt|avi|webm)$/i, '').replace(/[^\p{L}\p{N}]/gu, '');
    const expected = release(filename.split(/[\\/]/).at(-1) ?? '');
    if (expected.length < 12) return 0;
    return [track.label, fileName(track.url), fileName(track.fallbackUrl)].some((value) => value && release(value).includes(expected)) ? 1 : 0;
};

export const trackMatchesEpisode = (
    track: Pick<CatalogTrack, 'id' | 'label' | 'url' | 'fallbackUrl' | 'local'>,
    identity: EpisodeIdentity
): boolean | null => {
    if (track.local) {
        return true;
    }

    const fields = [track.label, fileName(track.fallbackUrl), fileName(track.url), track.id];
    const identities = fields.map((field) => parseEpisode(field, identity.seriesTitle)).filter((item): item is ParsedEpisode => item !== null);
    return identities.length > 0 ? identities.every(({ season, episode }) =>
        season === undefined ? episode === identity.episode || episode === identity.absoluteEpisode :
            season === identity.season && episode === identity.episode
    ) : null;
};

export const filterSubtitleTracksForEpisode = <T extends CatalogTrack>(
    tracks: T[],
    identity?: EpisodeIdentity | null,
): T[] => {
    const season = identity?.season;
    const episode = identity?.episode;
    if (
        !Array.isArray(tracks) ||
        typeof season !== 'number' || !Number.isFinite(season) || season <= 0 ||
        typeof episode !== 'number' || !Number.isFinite(episode) || episode <= 0
    ) {
        return tracks;
    }

    const expected = { ...identity, season, episode };
    return tracks.filter((track) => trackMatchesEpisode(track, expected) !== false);
};

const EXT_RE = /\.(srt|vtt|ass|ssa|sub)$/i;
const CRC_RE = /\[[0-9a-f]{8}\]/gi;
const LEADING_GROUP_RE = /^\s*\[([^\]]{1,28})\]\s*/;
const EPISODE_MARKER_RE = /\b(?:S\d{1,2}E\d{1,3}(?:-?E?\d{1,3})?|\d{1,2}x\d{1,3})\b/i;
const RESOLUTION_RE = /\b(2160p|4k|1080p|720p|480p)\b/i;
const SOURCE_RE = /\b(Blu-?Ray|BDRip|BRRip|WEB-?DL|WEBRip|HDTV|DVDRip|Remux|CR|Crunchyroll|NF|Netflix|AMZN|DSNP|HULU|ATVP)\b/i;
const TRAILING_GROUP_RE = /-([A-Za-z0-9]{2,16})$/;

const TAG_PATTERNS: { re: RegExp; label: string }[] = [
    { re: /\b(?:SDH|HI)\b/i, label: 'SDH' },
    { re: /\bForced\b/i, label: 'Forced' },
    { re: /\bSigns?\s*(?:&|and)?\s*Songs?\b/i, label: 'Signs & Songs' },
    { re: /\bCC\b/, label: 'CC' },
    { re: /\b(?:Uncut|Uncensored)\b/i, label: 'Uncut' },
];

const NOISE_TOKEN_RE = /^(?:x264|x265|h\.?264|h\.?265|hevc|avc|av1|10bit|8bit|aac\d*(?:\.\d)?|ddp?\d*(?:\.\d)?|ac3|eac3|dts(?:-hd)?|flac|opus|mp3|dual-?audio|multi|repack|proper|v\d|eng|en|ara|ar|arabic|english|sub|subs|subtitle|subtitles)$/i;

const normalizeSource = (raw: string): string => {
    const lower = raw.toLowerCase();
    if (lower === 'bluray' || lower === 'blu-ray') return 'BluRay';
    if (lower === 'webdl' || lower === 'web-dl') return 'WEB-DL';
    if (lower === 'webrip') return 'WEBRip';
    if (lower === 'crunchyroll') return 'CR';
    if (lower === 'netflix') return 'NF';
    return raw;
};

const isReleaseFilename = (raw: string): boolean => {
    return (
        EXT_RE.test(raw) ||
        EPISODE_MARKER_RE.test(raw) ||
        RESOLUTION_RE.test(raw) ||
        SOURCE_RE.test(raw) ||
        (raw.match(/\./g)?.length ?? 0) >= 3 ||
        raw.length > 42
    );
};

export const formatSubtitleName = (rawLabel?: string | null): FormattedSubtitleName => {
    const trimmed = typeof rawLabel === 'string' ? rawLabel.trim() : '';
    if (!trimmed) {
        return { primary: '', tags: [] };
    }

    const withoutExt = trimmed.replace(EXT_RE, '').replace(CRC_RE, '').trim();
    if (!isReleaseFilename(trimmed)) {
        return {
            primary: withoutExt.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim(),
            tags: [],
        };
    }

    const tags: string[] = [];
    for (const { re, label } of TAG_PATTERNS) {
        if (re.test(withoutExt) && !tags.includes(label)) {
            tags.push(label);
        }
    }

    let working = withoutExt;
    let group: string | null = null;

    const leadingGroup = LEADING_GROUP_RE.exec(working);
    if (leadingGroup) {
        group = leadingGroup[1].trim();
        working = working.slice(leadingGroup[0].length);
    }

    const resMatch = RESOLUTION_RE.exec(working);
    const resolution = resMatch ? (resMatch[1].toLowerCase() === '4k' ? '4K' : resMatch[1].toLowerCase()) : null;

    const sourceMatch = SOURCE_RE.exec(working);
    const source = sourceMatch ? normalizeSource(sourceMatch[1]) : null;

    if (!group) {
        const strippedLang = working.replace(/(?:[._\s-]+(?:eng|en|ara|ar|sdh|hi|forced|cc))+$/i, '').trim();
        const trailingMatch = TRAILING_GROUP_RE.exec(strippedLang);
        if (trailingMatch && !NOISE_TOKEN_RE.test(trailingMatch[1]) && !/^(?:DL|Ray|HD|TV|Rip)$/i.test(trailingMatch[1])) {
            group = trailingMatch[1];
        }
    }

    const parts: string[] = [];
    if (group) parts.push(group);
    if (source && (!group || group.toLowerCase() !== source.toLowerCase())) {
        parts.push(resolution ? `${source} ${resolution}` : source);
    } else if (resolution) {
        parts.push(resolution);
    }

    if (parts.length > 0) {
        return { primary: parts.join(' · '), tags };
    }

    const cleanedTokens = working
        .replace(/[._]+/g, ' ')
        .split(/\s+/)
        .filter((token) => token.length > 0 && !NOISE_TOKEN_RE.test(token));
    const fallback = cleanedTokens.join(' ').trim() || withoutExt.replace(/[._]+/g, ' ').trim();
    return {
        primary: fallback.length > 44 ? `${fallback.slice(0, 41).trimEnd()}…` : fallback,
        tags,
    };
};

export const withFallbackLabels = <T extends CatalogTrack>(tracks?: T[] | null): T[] => {
    if (!Array.isArray(tracks)) {
        return [];
    }

    return tracks.map((track) => ({
        ...track,
        label: track.label || track.lang,
        origin: track.origin || 'ADDON',
    }));
};

export const prepareExternalSubtitles = <T extends CatalogTrack>(
    tracks: T[] | null | undefined,
    identity: EpisodeIdentity,
    helperUrl?: string | null,
): T[] => {
    const helperBaseUrl = getLocalHelperBaseUrl(helperUrl);
    return filterSubtitleTracksForEpisode(withFallbackLabels(tracks), identity)
        .map((track) => proxySubtitleUrl(track, helperBaseUrl));
};

export const prepareEmbeddedCatalog = <T extends CatalogTrack>(
    tracks: T[],
    allowedLanguages?: string[],
): T[] => {
    if (!Array.isArray(tracks) || tracks.length === 0) {
        return [];
    }

    const allowedSet = resolveAllowedLanguageSet(allowedLanguages);
    const candidates = allowedSet.size === 0
        ? tracks
        : (() => {
            const kept = tracks.filter((track) => {
                if (track.local === true || AUTO_SUBBING_LANG_RE.test(track.lang || '')) {
                    return true;
                }
                const canonicalLang = canonicalizeLanguage(track.lang);
                if (canonicalLang !== null) {
                    return allowedSet.has(canonicalLang);
                }
                const inferredLang = inferLanguageFromLabel(track.label);
                if (inferredLang !== null) {
                    return allowedSet.has(inferredLang);
                }
                const otherLang = inferOtherLanguageFromLabel(track.label);
                if (otherLang !== null) {
                    return allowedSet.has(otherLang);
                }
                // Keep untagged/generic embedded tracks (e.g. "Track 1", "und", empty lang)
                // so they are not dropped when another embedded track has a matching tag.
                return true;
            });
            return kept.length > 0 ? kept : tracks;
        })();

    return [...candidates]
        .sort((first, second) => Number(PARTIAL_SUB_RE.test(first.label || '')) - Number(PARTIAL_SUB_RE.test(second.label || '')));
};

export const prepareExternalCatalog = <T extends CatalogTrack>({
    tracks,
    currentAddonTracks,
    identity,
    allowedLanguages,
}: {
    tracks: T[];
    currentAddonTracks: Map<string, { url?: string | null; rank: number }>;
    identity: EpisodeIdentity;
    allowedLanguages?: string[];
}): T[] => {
    const currentTracks = filterSubtitleTracksForEpisode(tracks.filter((track) => (
        track.local || track.exclusive || (
            Boolean(track.id) &&
            currentAddonTracks.has(track.id!) &&
            [track.url, track.fallbackUrl].includes(currentAddonTracks.get(track.id!)?.url ?? undefined)
        )
    )), identity);
    const rank = (track: T) => track.exclusive ? 2 : (track.id ? currentAddonTracks.get(track.id)?.rank ?? 0 : 0);
    currentTracks.sort((a, b) => rank(b) - rank(a));

    const hasEpisode = Boolean(identity.season && identity.episode);
    return filterSubtitles(currentTracks, allowedLanguages).map((track) => ({
        ...track,
        unverifiedEpisode: AUTO_SUBBING_LANG_RE.test(track.lang || '') || Boolean(
            hasEpisode &&
            !track.exclusive &&
            !track.local &&
            !rank(track) &&
            trackMatchesEpisode(track, identity) === null
        ),
    }));
};

export type SubtitleSourceType = 'embedded' | 'external';

export type SubtitleCandidate = {
    source: SubtitleSourceType;
    id?: string;
    language?: string;
};

export type ResolvedSubtitleCandidate<T extends CatalogTrack = CatalogTrack> = {
    source: SubtitleSourceType;
    rank: number;
    track: T;
};

export const findTrackById = <T extends CatalogTrack>(tracks: T[], id?: string | null): T | undefined => {
    if (!id) {
        return undefined;
    }
    return tracks.find((track) => track.id === id);
};

const findTrackByLanguage = <T extends CatalogTrack>(
    tracks: T[],
    language?: string | null,
    findLanguage?: LanguageLookup,
): T | undefined => {
    const languageCode = normalizeTrackLanguage(language, findLanguage);
    if (!languageCode) {
        return undefined;
    }
    return tracks.find((track) => normalizeTrackLanguage(track.lang, findLanguage) === languageCode);
};

export const candidateMatchesTrack = (
    candidate: SubtitleCandidate,
    source: SubtitleSourceType,
    track: CatalogTrack,
    findLanguage?: LanguageLookup,
): boolean => {
    if (candidate.source !== source || (candidate.id && candidate.id !== track.id)) {
        return false;
    }
    return !candidate.language || normalizeTrackLanguage(track.lang, findLanguage) === candidate.language;
};

export const resolveSubtitleCandidate = <T extends CatalogTrack>(
    candidate: SubtitleCandidate,
    subtitlesTracks: T[],
    extraSubtitlesTracks: T[],
    findLanguage?: LanguageLookup,
): T | undefined => {
    const tracks = candidate.source === 'embedded' ? subtitlesTracks : extraSubtitlesTracks;
    const track = candidate.id
        ? findTrackById(tracks, candidate.id)
        : findTrackByLanguage(tracks.filter((item) => !item.unverifiedEpisode), candidate.language, findLanguage);

    return track && (!candidate.language || normalizeTrackLanguage(track.lang, findLanguage) === candidate.language)
        ? track
        : undefined;
};

export const buildSubtitleCandidates = (
    savedTrack: { id?: string | null; embedded?: boolean; language?: string | null } | null | undefined,
    subtitlesEnabled: boolean | undefined,
    globalLanguage: string | null,
    defaultLanguage: string,
    findLanguage?: LanguageLookup,
): SubtitleCandidate[] => {
    const candidates: SubtitleCandidate[] = [];
    const languagesOrder: string[] = [];
    const savedLanguage = normalizeTrackLanguage(savedTrack?.language, findLanguage);
    const savedSource: SubtitleSourceType | undefined = savedTrack
        ? (savedTrack.embedded ? 'embedded' : 'external')
        : undefined;
    const sources: SubtitleSourceType[] = savedSource === 'external'
        ? ['external', 'embedded']
        : ['embedded', 'external'];

    const addLanguage = (language?: string) => {
        if (language && !languagesOrder.includes(language)) {
            languagesOrder.push(language);
        }
    };

    if (savedSource && savedTrack?.id) {
        candidates.push({
            source: savedSource,
            id: savedTrack.id,
            ...(savedLanguage ? { language: savedLanguage } : {}),
        });
    }

    addLanguage(savedLanguage);
    addLanguage(normalizeTrackLanguage(globalLanguage, findLanguage));
    if (subtitlesEnabled) {
        addLanguage(normalizeTrackLanguage(defaultLanguage, findLanguage));
    }

    // Keep language ahead of source so the selected language can cross source types.
    languagesOrder.forEach((language) => {
        sources.forEach((source) => candidates.push({ source, language }));
    });

    return candidates;
};

export const resolveBestSubtitleCandidate = <T extends CatalogTrack>(
    candidates: SubtitleCandidate[],
    subtitlesTracks: T[],
    extraSubtitlesTracks: T[],
    findLanguage?: LanguageLookup,
): ResolvedSubtitleCandidate<T> | undefined => {
    for (let rank = 0; rank < candidates.length; rank++) {
        const candidate = candidates[rank];
        const track = resolveSubtitleCandidate(candidate, subtitlesTracks, extraSubtitlesTracks, findLanguage);
        if (track) {
            return { source: candidate.source, rank, track };
        }
    }
    return undefined;
};

export const findSubtitleCandidateRank = (
    candidates: SubtitleCandidate[],
    source: SubtitleSourceType,
    track: CatalogTrack,
    findLanguage?: LanguageLookup,
): number => {
    return candidates.findIndex((candidate) => candidateMatchesTrack(candidate, source, track, findLanguage));
};

export const sortByPriorityValues = <T>(
    items: T[],
    values: string[],
    getValue: (item: T) => string | null | undefined = (item) => String(item),
): T[] => {
    return [...items].sort((a, b) => {
        const left = values.indexOf(getValue(a) ?? '');
        const right = values.indexOf(getValue(b) ?? '');
        if (left === -1 && right === -1) return 0;
        if (left === -1) return 1;
        if (right === -1) return -1;
        return left - right;
    });
};

export const groupAndSortMenuSubtitles = <T extends CatalogTrack>({
    subtitlesTracks,
    extraSubtitlesTracks,
    selectedSubtitlesTrackId,
    selectedExtraSubtitlesTrackId,
    subtitlesLanguage,
    interfaceLanguage,
    defaultLanguage,
    localLanguage,
    browsingLanguage,
    toCode,
}: {
    subtitlesTracks?: T[] | null;
    extraSubtitlesTracks?: T[] | null;
    selectedSubtitlesTrackId?: string | null;
    selectedExtraSubtitlesTrackId?: string | null;
    subtitlesLanguage?: string | null;
    interfaceLanguage?: string | null;
    defaultLanguage: string;
    localLanguage: string;
    browsingLanguage?: string | null;
    toCode?: LanguageToCode;
}) => {
    const normalizeLang = (tracks?: T[] | null): T[] => {
        if (!Array.isArray(tracks)) return [];
        return tracks.map((track) => ({
            ...track,
            lang: (toCode ? toCode(track.lang) : canonicalizeLanguage(track.lang)) ?? track.lang,
        }));
    };

    const normalizedEmbedded = normalizeLang(subtitlesTracks);
    const normalizedExternal = normalizeLang(extraSubtitlesTracks);
    const allSubtitles = normalizedEmbedded.concat(normalizedExternal);

    const resolveCode = (value?: string | null) =>
        (toCode ? toCode(value) : canonicalizeLanguage(value)) ?? defaultLanguage;
    const priorities = [localLanguage, resolveCode(subtitlesLanguage), resolveCode(interfaceLanguage)];
    const uniqueLangs = Array.from(new Set(allSubtitles.map(({ lang }) => lang).filter((lang): lang is string => typeof lang === 'string')))
        .sort((a, b) => a.localeCompare(b));
    const languages = sortByPriorityValues(uniqueLangs, priorities, (item) => item);

    const selectedLanguage = typeof selectedSubtitlesTrackId === 'string'
        ? normalizedEmbedded.find(({ id }) => id === selectedSubtitlesTrackId)?.lang ?? null
        : typeof selectedExtraSubtitlesTrackId === 'string'
            ? normalizedExternal.find(({ id }) => id === selectedExtraSubtitlesTrackId)?.lang ?? null
            : null;

    const displayLanguage = browsingLanguage ?? selectedLanguage;
    const tracksForLanguage = sortByPriorityValues(
        allSubtitles.filter(({ lang }) => lang === displayLanguage),
        ORIGIN_PRIORITIES,
        ({ origin }) => origin,
    ).sort((a, b) => Number(Boolean(a.unverifiedEpisode)) - Number(Boolean(b.unverifiedEpisode)));

    return {
        allSubtitles,
        languages,
        selectedLanguage,
        tracksForLanguage,
    };
};

export const pickPreferredTrackForLanguage = <T extends CatalogTrack>(
    allSubtitles: T[],
    language?: string | null,
): T | undefined => {
    const tracks = allSubtitles.filter(({ lang, unverifiedEpisode }) => lang === language && !unverifiedEpisode);
    return sortByPriorityValues(tracks, ORIGIN_PRIORITIES, ({ origin }) => origin)[0];
};
