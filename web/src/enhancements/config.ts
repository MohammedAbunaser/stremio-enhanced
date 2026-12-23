// Copyright (C) 2017-2026 Smart code 203358507

export type SkipSegmentsSettings = {
    enabled: boolean;
    intro: boolean;
    recap: boolean;
    outro: boolean;
    postCredits: boolean;
};

export type PosterRatingsProvider = 'off' | 'rpdb' | 'top_posters';

export type IntegrationsSettings = {
    tmdbApiKey: string;
    mdblistApiKey: string;
    animeSkipClientId: string;
    introDbApiKey: string;
    rpdbApiKey: string;
    topPostersApiKey: string;
    showPosterRatings: boolean;
    posterRatingsProvider: PosterRatingsProvider;
    showRatingsOnDetails: boolean;
    showCommentsOnDetails: boolean;
    useAniSkip: boolean;
    useAnimeSkip: boolean;
    useIntroDb: boolean;
};

export type SubtitleStyleSettings = {
    fontFamily: string;
    arabicFontFamily?: string;
    fontSize: number;
    textColor: string;
    shadowEnabled: boolean;
    shadowBlur?: number;
    shadowOffset?: number;
    shadowColor?: string;
    outlineEnabled: boolean;
    outlineWidth: number;
    outlineColor: string;
    backgroundColor: string;
    bottomOffset: number;
};

export type BufferCacheSettings = {
    enabled: boolean;
    startBufferSec: number;
    minBufferSec: number;
    maxBufferSec: number;
    backBufferSec: number;
    maxRamMb: number;
};

export type VideoShaderPreset = 'off' | 'anime4k-fast' | 'anime4k-hq';

export type EnhancedSettings = {
    allowedSubtitleLanguages: string[];
    preferOriginalAudio: boolean;
    audioDelayMs: number;
    videoShaderPreset: VideoShaderPreset;
    autoSyncSubtitles: boolean;
    autoSyncHelperUrl: string;
    suppressSubtitlesLoadedToast: boolean;
    skipSegments: SkipSegmentsSettings;
    enableNextEpisodePreload: boolean;
    showAnimeFillerBadges: boolean;
    showContentAdvisory: boolean;
    lowEffects: boolean;
    linuxFastSeek: boolean;
    linuxReuseLinks: boolean;
    linuxRefillSeconds: number;
    holdSpaceSpeed: number;
    showPlayPauseHud: boolean;
    gamepadSounds: boolean;
    gamepadHaptics: boolean;
    overrideEmbeddedAssStyle: boolean;
    playerAccentColor: string;
    seekbarGradientColor: string | null;
    subtitleStyle: SubtitleStyleSettings;
    bufferCache: BufferCacheSettings;
    integrations: IntegrationsSettings;
};

export const STORAGE_KEY = 'stremio_enhanced_settings_v1';
export const HOLD_SPACE_SPEEDS: readonly number[] = [1.25, 1.5, 1.75, 2, 2.5, 3];

export const DEFAULT_SETTINGS: EnhancedSettings = {
    allowedSubtitleLanguages: ['eng', 'en', 'ara', 'ar'],
    preferOriginalAudio: true,
    audioDelayMs: 0,
    videoShaderPreset: 'off',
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
    lowEffects: false,
    linuxFastSeek: true,
    linuxReuseLinks: true,
    linuxRefillSeconds: 0.3,
    holdSpaceSpeed: 2,
    showPlayPauseHud: true,
    gamepadSounds: true,
    gamepadHaptics: true,
    overrideEmbeddedAssStyle: false,
    playerAccentColor: '#ffffff',
    seekbarGradientColor: null,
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
    bufferCache: {
        enabled: true,
        startBufferSec: 3,
        minBufferSec: 60,
        maxBufferSec: 300,
        backBufferSec: 180,
        maxRamMb: 1536,
    },
    integrations: {
        tmdbApiKey: '',
        mdblistApiKey: '',
        animeSkipClientId: '',
        introDbApiKey: '',
        rpdbApiKey: '',
        topPostersApiKey: '',
        showPosterRatings: false,
        posterRatingsProvider: 'off',
        showRatingsOnDetails: true,
        showCommentsOnDetails: true,
        useAniSkip: true,
        useAnimeSkip: true,
        useIntroDb: true,
    },
};

type SettingsListener = (s: EnhancedSettings) => void;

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

const cloneDefaults = (): EnhancedSettings => ({
    ...DEFAULT_SETTINGS,
    allowedSubtitleLanguages: [...DEFAULT_SETTINGS.allowedSubtitleLanguages],
    skipSegments: { ...DEFAULT_SETTINGS.skipSegments },
    subtitleStyle: { ...DEFAULT_SETTINGS.subtitleStyle },
    bufferCache: { ...DEFAULT_SETTINGS.bufferCache },
    integrations: { ...DEFAULT_SETTINGS.integrations },
});

const mergeSettings = (raw: unknown): EnhancedSettings => {
    if (!isPlainObject(raw)) {
        return cloneDefaults();
    }

    const skipSegmentsRaw = isPlainObject(raw.skipSegments)
        ? (raw.skipSegments as Partial<SkipSegmentsSettings>)
        : {};
    const subtitleStyleRaw = isPlainObject(raw.subtitleStyle)
        ? (raw.subtitleStyle as Partial<SubtitleStyleSettings>)
        : {};
    const bufferCacheRaw = isPlainObject(raw.bufferCache)
        ? (raw.bufferCache as Partial<BufferCacheSettings>)
        : {};
    const integrationsRaw = isPlainObject(raw.integrations)
        ? (raw.integrations as Partial<IntegrationsSettings>)
        : {};
    const validProvider: PosterRatingsProvider =
        integrationsRaw.posterRatingsProvider === 'rpdb' ||
        integrationsRaw.posterRatingsProvider === 'top_posters' ||
        integrationsRaw.posterRatingsProvider === 'off'
            ? integrationsRaw.posterRatingsProvider
            : DEFAULT_SETTINGS.integrations.posterRatingsProvider;

    return {
        ...DEFAULT_SETTINGS,
        ...(raw as Partial<EnhancedSettings>),
        allowedSubtitleLanguages: Array.isArray(raw.allowedSubtitleLanguages)
            ? raw.allowedSubtitleLanguages.filter((lang): lang is string => typeof lang === 'string')
            : [...DEFAULT_SETTINGS.allowedSubtitleLanguages],
        playerAccentColor: typeof raw.playerAccentColor === 'string' && raw.playerAccentColor.trim().length > 0
            ? raw.playerAccentColor.trim()
            : DEFAULT_SETTINGS.playerAccentColor,
        seekbarGradientColor: typeof raw.seekbarGradientColor === 'string' &&
            /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw.seekbarGradientColor.trim())
            ? raw.seekbarGradientColor.trim() : null,
        showContentAdvisory: typeof raw.showContentAdvisory === 'boolean'
            ? raw.showContentAdvisory
            : DEFAULT_SETTINGS.showContentAdvisory,
        lowEffects: raw.lowEffects === true,
        audioDelayMs: typeof raw.audioDelayMs === 'number' && Number.isFinite(raw.audioDelayMs)
            ? Math.max(-2000, Math.min(2000, Math.round(raw.audioDelayMs / 25) * 25))
            : DEFAULT_SETTINGS.audioDelayMs,
        videoShaderPreset: raw.videoShaderPreset === 'anime4k-fast' || raw.videoShaderPreset === 'anime4k-hq'
            ? raw.videoShaderPreset
            : 'off',
        linuxFastSeek: raw.linuxFastSeek !== false,
        linuxReuseLinks: raw.linuxReuseLinks !== false,
        linuxRefillSeconds: typeof raw.linuxRefillSeconds === 'number' && Number.isFinite(raw.linuxRefillSeconds)
            ? Math.max(0.1, Math.min(3, raw.linuxRefillSeconds)) : DEFAULT_SETTINGS.linuxRefillSeconds,
        holdSpaceSpeed: typeof raw.holdSpaceSpeed === 'number' && HOLD_SPACE_SPEEDS.includes(raw.holdSpaceSpeed)
            ? raw.holdSpaceSpeed : DEFAULT_SETTINGS.holdSpaceSpeed,
        showPlayPauseHud: raw.showPlayPauseHud !== false,
        gamepadSounds: raw.gamepadSounds !== false,
        gamepadHaptics: raw.gamepadHaptics !== false,
        overrideEmbeddedAssStyle: raw.overrideEmbeddedAssStyle === true,
        skipSegments: {
            ...DEFAULT_SETTINGS.skipSegments,
            ...skipSegmentsRaw,
        },
        subtitleStyle: {
            ...DEFAULT_SETTINGS.subtitleStyle,
            ...subtitleStyleRaw,
        },
        bufferCache: {
            ...DEFAULT_SETTINGS.bufferCache,
            ...bufferCacheRaw,
        },
        integrations: {
            ...DEFAULT_SETTINGS.integrations,
            ...integrationsRaw,
            tmdbApiKey: typeof integrationsRaw.tmdbApiKey === 'string' ? integrationsRaw.tmdbApiKey.trim() : '',
            mdblistApiKey: typeof integrationsRaw.mdblistApiKey === 'string' ? integrationsRaw.mdblistApiKey.trim() : '',
            animeSkipClientId: typeof integrationsRaw.animeSkipClientId === 'string' ? integrationsRaw.animeSkipClientId.trim() : '',
            introDbApiKey: typeof integrationsRaw.introDbApiKey === 'string' ? integrationsRaw.introDbApiKey.trim() : '',
            rpdbApiKey: typeof integrationsRaw.rpdbApiKey === 'string' ? integrationsRaw.rpdbApiKey.trim() : '',
            topPostersApiKey: typeof integrationsRaw.topPostersApiKey === 'string' ? integrationsRaw.topPostersApiKey.trim() : '',
            showPosterRatings: typeof integrationsRaw.showPosterRatings === 'boolean'
                ? integrationsRaw.showPosterRatings
                : DEFAULT_SETTINGS.integrations.showPosterRatings,
            posterRatingsProvider: validProvider,
            showRatingsOnDetails: typeof integrationsRaw.showRatingsOnDetails === 'boolean'
                ? integrationsRaw.showRatingsOnDetails
                : DEFAULT_SETTINGS.integrations.showRatingsOnDetails,
            showCommentsOnDetails: typeof integrationsRaw.showCommentsOnDetails === 'boolean'
                ? integrationsRaw.showCommentsOnDetails
                : DEFAULT_SETTINGS.integrations.showCommentsOnDetails,
            useAniSkip: typeof integrationsRaw.useAniSkip === 'boolean'
                ? integrationsRaw.useAniSkip
                : DEFAULT_SETTINGS.integrations.useAniSkip,
            useAnimeSkip: typeof integrationsRaw.useAnimeSkip === 'boolean'
                ? integrationsRaw.useAnimeSkip
                : DEFAULT_SETTINGS.integrations.useAnimeSkip,
            useIntroDb: typeof integrationsRaw.useIntroDb === 'boolean'
                ? integrationsRaw.useIntroDb
                : DEFAULT_SETTINGS.integrations.useIntroDb,
        },
    };
};

export const getSettings = (): EnhancedSettings => {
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

export const getSetting = <K extends keyof EnhancedSettings>(key: K): EnhancedSettings[K] => {
    return getSettings()[key];
};

export const setSetting = <K extends keyof EnhancedSettings>(key: K, value: EnhancedSettings[K]): void => {
    const next: EnhancedSettings = {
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

export const subscribeSettings = (listener: (s: EnhancedSettings) => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
