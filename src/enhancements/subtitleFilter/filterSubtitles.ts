// Copyright (C) 2017-2026 Smart code 203358507

import { getSetting } from '../config.ts';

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

const GENERIC_LANGUAGE_CODES = new Set(['und', 'unknown', 'none']);

const canonicalizeLanguage = (raw?: string | null): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const cleaned = raw.trim().toLowerCase();
    if (!cleaned || GENERIC_LANGUAGE_CODES.has(cleaned)) {
        return null;
    }

    if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, cleaned)) {
        return LANGUAGE_ALIASES[cleaned];
    }

    const base = cleaned.split(/[-_]/)[0];
    if (!base || GENERIC_LANGUAGE_CODES.has(base)) {
        return null;
    }

    if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, base)) {
        return LANGUAGE_ALIASES[base];
    }

    return base;
};

const inferLanguageFromLabel = (label?: string | null): string | null => {
    if (typeof label !== 'string') {
        return null;
    }

    if (/english/i.test(label)) {
        return 'eng';
    }

    if (/arabic/i.test(label) || /العربية|عربي/.test(label)) {
        return 'ara';
    }

    return null;
};

export const filterSubtitles = <T extends { lang?: string | null; label?: string | null }>(
    tracks: T[],
    allowed?: string[]
): T[] => {
    if (!Array.isArray(tracks) || tracks.length === 0) {
        return tracks;
    }

    const allowedList = allowed ?? getSetting('allowedSubtitleLanguages');
    if (allowedList.length === 0) {
        return tracks;
    }

    const allowedSet = new Set(
        allowedList
            .map((code) => canonicalizeLanguage(code))
            .filter((code): code is string => code !== null)
    );

    if (allowedSet.size === 0) {
        return tracks;
    }

    return tracks.filter((track) => {
        if ((track as { local?: boolean }).local === true) {
            return true;
        }

        const canonicalLang = canonicalizeLanguage(track.lang) ?? inferLanguageFromLabel(track.label);
        return canonicalLang !== null && allowedSet.has(canonicalLang);
    });
};
