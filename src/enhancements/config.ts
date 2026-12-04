// Copyright (C) 2017-2026 Smart code 203358507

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
    showAnimeFillerBadges: boolean;
    showContentAdvisory: boolean;
    playerAccentColor: string;
    subtitleStyle: SubtitleStyleSettings;
};

export const STORAGE_KEY = 'stremio_nuvio_settings_v1';

export const DEFAULT_SETTINGS: NuvioSettings = {
    allowedSubtitleLanguages: ['eng', 'en', 'ara', 'ar'],
    preferOriginalAudio: true,
    autoSyncSubtitles: true,
    autoSyncHelperUrl: 'http://127.0.0.1:11471',
    suppressSubtitlesLoadedToast: true,
    skipSegments: {
        enabled: true,
        intro: true,
        recap: true,
        outro: true,
        postCredits: true,
    },
    enableNextEpisodePreload: true,
    showAnimeFillerBadges: true,
    showContentAdvisory: true,
    playerAccentColor: '#ffffff',
    subtitleStyle: {
        fontFamily: 'Cairo, "Segoe UI", sans-serif',
        fontSize: 100,
        textColor: '#FFFFFF',
        shadowEnabled: true,
        outlineEnabled: false,
        outlineWidth: 2,
        outlineColor: '#000000',
        backgroundColor: '#00000000',
        bottomOffset: 0,
    },
};

type SettingsListener = (s: NuvioSettings) => void;

const listeners = new Set<SettingsListener>();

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

const cloneDefaults = (): NuvioSettings => ({
    ...DEFAULT_SETTINGS,
    allowedSubtitleLanguages: [...DEFAULT_SETTINGS.allowedSubtitleLanguages],
    skipSegments: { ...DEFAULT_SETTINGS.skipSegments },
    subtitleStyle: { ...DEFAULT_SETTINGS.subtitleStyle },
});

const mergeSettings = (raw: unknown): NuvioSettings => {
    if (!isPlainObject(raw)) {
        return cloneDefaults();
    }

    const skipSegmentsRaw = isPlainObject(raw.skipSegments)
        ? (raw.skipSegments as Partial<SkipSegmentsSettings>)
        : {};
    const subtitleStyleRaw = isPlainObject(raw.subtitleStyle)
        ? (raw.subtitleStyle as Partial<SubtitleStyleSettings>)
        : {};

    return {
        ...DEFAULT_SETTINGS,
        ...(raw as Partial<NuvioSettings>),
        allowedSubtitleLanguages: Array.isArray(raw.allowedSubtitleLanguages)
            ? raw.allowedSubtitleLanguages.filter((lang): lang is string => typeof lang === 'string')
            : [...DEFAULT_SETTINGS.allowedSubtitleLanguages],
        playerAccentColor: typeof raw.playerAccentColor === 'string' && raw.playerAccentColor.trim().length > 0
            ? raw.playerAccentColor.trim()
            : DEFAULT_SETTINGS.playerAccentColor,
        showContentAdvisory: typeof raw.showContentAdvisory === 'boolean'
            ? raw.showContentAdvisory
            : DEFAULT_SETTINGS.showContentAdvisory,
        skipSegments: {
            ...DEFAULT_SETTINGS.skipSegments,
            ...skipSegmentsRaw,
        },
        subtitleStyle: {
            ...DEFAULT_SETTINGS.subtitleStyle,
            ...subtitleStyleRaw,
        },
    };
};

export const getSettings = (): NuvioSettings => {
    const storage = getStorage();
    if (!storage) {
        return cloneDefaults();
    }

    try {
        const raw = storage.getItem(STORAGE_KEY);
        if (!raw) {
            return cloneDefaults();
        }
        return mergeSettings(JSON.parse(raw));
    } catch {
        return cloneDefaults();
    }
};

export const getSetting = <K extends keyof NuvioSettings>(key: K): NuvioSettings[K] => {
    return getSettings()[key];
};

export const setSetting = <K extends keyof NuvioSettings>(key: K, value: NuvioSettings[K]): void => {
    const next: NuvioSettings = {
        ...getSettings(),
        [key]: value,
    };

    const storage = getStorage();
    if (storage) {
        try {
            storage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
            // Ignore quota or security errors when persisting settings.
        }
    }

    for (const listener of Array.from(listeners)) {
        listener(next);
    }
};

export const subscribeSettings = (listener: (s: NuvioSettings) => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
