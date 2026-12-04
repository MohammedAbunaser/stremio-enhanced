// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CONSTANTS, getKeyboardShortcutKeys, languages, useFileDropListener, useInterval, useShortcut, useTimeout, useToast } from 'stremio/common';
import { DEFAULT_SETTINGS, getSetting, subscribeSettings, type SubtitleStyleSettings } from 'stremio/enhancements/config';
import { filterSubtitles } from 'stremio/enhancements/subtitleFilter/filterSubtitles';
import { applyCustomSubtitleStyle } from 'stremio/enhancements/subtitleStyle/applyCustomSubtitleStyle';
import { useAutoSync } from 'stremio/enhancements/subtitleSync/useAutoSync';
import {
    getSubtitleDelayStepMultiplier,
    snapSubtitleDelay,
    SUBTITLES_DELAY_REPEAT_DELAY_MS,
    SUBTITLES_DELAY_REPEAT_INTERVAL_MS,
    SUBTITLES_DELAY_STEP_MS,
} from './subtitleDelay';

const ASS_URL_RE = /\.(ass|ssa)(?:$|[?#])/i;
const ASS_LABEL_RE = /(?:^|[^a-z0-9])(?:ass|ssa)(?:$|[^a-z0-9])/i;
const ARABIC_LABEL_RE = /arabic|العربية|العربيه|عربي|عربى|[\u0600-\u06FF]/i;

const isArabicLanguage = (language?: string | null): boolean => {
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

    return normalizeLanguage(language) === 'ara';
};

const isArabicTrack = (track: SubtitleTrack): boolean => {
    if (isArabicLanguage(track.lang)) {
        return true;
    }

    const lang = typeof track.lang === 'string' ? track.lang.trim().toLowerCase() : '';
    const isGenericLang = !lang || lang === 'und' || lang === 'unknown' || lang === 'none' || lang === 'undetermined';
    return isGenericLang && typeof track.label === 'string' && ARABIC_LABEL_RE.test(track.label);
};

const detectAssExtension = (track: SubtitleTrack): 'ass' | 'ssa' | null => {
    if (typeof track.url === 'string') {
        const match = ASS_URL_RE.exec(track.url);
        if (match) {
            return match[1].toLowerCase() === 'ssa' ? 'ssa' : 'ass';
        }
    }
    return null;
};

const isAssTrack = (track: SubtitleTrack): boolean => {
    if (track.ass === true) {
        return true;
    }
    if (detectAssExtension(track) !== null) {
        return true;
    }
    return typeof track.label === 'string' && ASS_LABEL_RE.test(track.label);
};

const getLocalHelperBaseUrl = (helperUrl?: string | null): string | null => {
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

const proxySubtitleUrl = (track: SubtitleTrack, helperBaseUrl: string | null): SubtitleTrack => {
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
        url: `${helperBaseUrl}/sub-utf8?url=${encodeURIComponent(track.url)}`,
    };
};

const withFallbackLabels = (tracks?: SubtitleTrack[] | null): SubtitleTrack[] => {
    if (!Array.isArray(tracks)) {
        return [];
    }

    return tracks.map((track) => ({
        ...track,
        label: track.label || track.url || '',
    }));
};

const findTrackById = (tracks: SubtitleTrack[], id?: string | null) => {
    if (!id) {
        return undefined;
    }

    return tracks.find((track) => track.id === id);
};

const normalizeLanguage = (language?: string | null) => {
    if (!language) {
        return undefined;
    }

    const value = language.trim();
    const normalized = languages.find(value) ?? languages.find(value.toLowerCase());

    return normalized?.code;
};

const findTrackByLanguage = (tracks: SubtitleTrack[], language?: string | null) => {
    const languageCode = normalizeLanguage(language);
    if (!languageCode) {
        return undefined;
    }

    return tracks.find((track) => normalizeLanguage(track.lang) === languageCode);
};

type SubtitleCandidate = {
    source: SubtitleSource,
    id?: string,
    language?: string,
};

type ResolvedSubtitleCandidate = {
    source: SubtitleSource,
    rank: number,
    track: SubtitleTrack,
};

type SubtitleDelayHold = {
    direction: number,
    key: string,
    repeated: boolean,
    startedAt: number,
    stream: unknown,
    value: number,
};

const candidateMatchesTrack = (
    candidate: SubtitleCandidate,
    source: SubtitleSource,
    track: SubtitleTrack,
) => {
    if (candidate.source !== source || (candidate.id && candidate.id !== track.id)) {
        return false;
    }

    return !candidate.language || normalizeLanguage(track.lang) === candidate.language;
};

const resolveCandidate = (
    candidate: SubtitleCandidate,
    subtitlesTracks: SubtitleTrack[],
    extraSubtitlesTracks: SubtitleTrack[],
) => {
    const tracks = candidate.source === 'embedded' ? subtitlesTracks : extraSubtitlesTracks;
    const track = candidate.id ?
        findTrackById(tracks, candidate.id)
        :
        findTrackByLanguage(tracks, candidate.language);

    return track && (!candidate.language || normalizeLanguage(track.lang) === candidate.language) ?
        track
        :
        undefined;
};

const buildCandidates = (
    savedTrack: SubtitlesTrackState | null | undefined,
    subtitlesEnabled: boolean | undefined,
    globalLanguage: string | null,
) => {
    const candidates: SubtitleCandidate[] = [];
    const languagesOrder: string[] = [];
    const savedLanguage = normalizeLanguage(savedTrack?.language);
    const savedSource: SubtitleSource | undefined = savedTrack ?
        (savedTrack.embedded ? 'embedded' : 'external')
        :
        undefined;
    const sources: SubtitleSource[] = savedSource === 'external' ?
        ['external', 'embedded']
        :
        ['embedded', 'external'];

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
    addLanguage(normalizeLanguage(globalLanguage));
    if (subtitlesEnabled) {
        addLanguage(normalizeLanguage(CONSTANTS.DEFAULT_SUBTITLES_LANGUAGE));
    }

    // Keep language ahead of source so the selected language can cross source types.
    languagesOrder.forEach((language) => {
        sources.forEach((source) => candidates.push({ source, language }));
    });

    return candidates;
};

const resolveBestCandidate = (
    candidates: SubtitleCandidate[],
    subtitlesTracks: SubtitleTrack[],
    extraSubtitlesTracks: SubtitleTrack[],
): ResolvedSubtitleCandidate | undefined => {
    for (let rank = 0; rank < candidates.length; rank++) {
        const candidate = candidates[rank];
        const track = resolveCandidate(candidate, subtitlesTracks, extraSubtitlesTracks);
        if (track) {
            return { source: candidate.source, rank, track };
        }
    }

    return undefined;
};

const findCandidateRank = (
    candidates: SubtitleCandidate[],
    source: SubtitleSource,
    track: SubtitleTrack,
) => {
    return candidates.findIndex((candidate) => candidateMatchesTrack(candidate, source, track));
};

const areSubtitleStylesEqual = (a: SubtitleStyleSettings, b: SubtitleStyleSettings): boolean => (
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    a.textColor === b.textColor &&
    a.shadowEnabled === b.shadowEnabled &&
    a.outlineEnabled === b.outlineEnabled &&
    a.outlineWidth === b.outlineWidth &&
    a.outlineColor === b.outlineColor &&
    a.backgroundColor === b.backgroundColor &&
    a.bottomOffset === b.bottomOffset
);

const useSubtitles = ({
    player,
    video,
    settings,
    streamStateChanged,
    menusOpen,
    closeMenus,
    closeSubtitlesMenu,
    toggleSubtitlesMenu,
    closeButtonsMenu,
    openLiveSyncMenu,
    onCaptionsToggle,
}: UseSubtitlesArgs): UseSubtitlesResult => {
    const { t } = useTranslation();
    const { setSubtitlesTrack, setExtraSubtitlesTrack, setSubtitlesDelay, setSubtitlesSize, setSubtitlesOffset } = video;
    const toast = useToast();
    const videoRef = useRef(video);
    const settingsRef = useRef(settings);
    const trackSelectionLocked = useRef(false);
    const appliedTrack = useRef<{ id: string, source: SubtitleSource } | null>(null);
    const subtitleDelayHold = useRef<SubtitleDelayHold | null>(null);
    const subtitleDelayInterval = useInterval(SUBTITLES_DELAY_REPEAT_INTERVAL_MS);
    const subtitleDelayTimeout = useTimeout(SUBTITLES_DELAY_REPEAT_DELAY_MS);

    videoRef.current = video;
    settingsRef.current = settings;

    const [allowedSubtitleLanguages, setAllowedSubtitleLanguages] = useState<string[]>(
        () => getSetting('allowedSubtitleLanguages')
    );
    const [suppressSubtitlesLoadedToast, setSuppressSubtitlesLoadedToast] = useState<boolean>(
        () => getSetting('suppressSubtitlesLoadedToast')
    );
    const [autoSyncHelperUrl, setAutoSyncHelperUrl] = useState<string>(
        () => getSetting('autoSyncHelperUrl')
    );

    const streamSubtitles = useMemo(() => {
        return withFallbackLabels(player.selected?.stream.subtitles);
    }, [player.selected]);

    const externalSubtitles = useMemo(() => {
        const helperBaseUrl = getLocalHelperBaseUrl(autoSyncHelperUrl);
        return withFallbackLabels(player.subtitles).map((track) => proxySubtitleUrl(track, helperBaseUrl));
    }, [autoSyncHelperUrl, player.subtitles]);
    const prevSubtitleStyleRef = useRef<SubtitleStyleSettings | null>(null);
    const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);
    const [loadedExtraTrackId, setLoadedExtraTrackId] = useState<string | null>(null);

    const applySubtitleStyle = useCallback(() => {
        const currentSettings = settingsRef.current;
        const currentVideo = videoRef.current;
        const activeEmbedded = findTrackById(
            currentVideo.state.subtitlesTracks,
            currentVideo.state.selectedSubtitlesTrackId
        );
        const activeExtra = findTrackById(
            currentVideo.state.extraSubtitlesTracks,
            currentVideo.state.selectedExtraSubtitlesTrackId
        );
        const assActive = Boolean(
            currentVideo.state.assSubtitlesStylingActive ||
            (currentSettings.assSubtitlesStyling && (activeEmbedded?.ass || activeExtra?.ass))
        );

        if (!assActive) {
            currentVideo.setSubtitlesSize(currentSettings.subtitlesSize);
            currentVideo.setSubtitlesOffset(currentSettings.subtitlesOffset);
        }
        currentVideo.setSubtitlesTextColor(currentSettings.subtitlesTextColor);
        currentVideo.setSubtitlesBackgroundColor(currentSettings.subtitlesBackgroundColor);
        currentVideo.setSubtitlesOutlineColor(currentSettings.subtitlesOutlineColor);
        currentVideo.setSubtitlesBold(currentSettings.subtitlesBold);
        applyCustomSubtitleStyle(currentVideo);
    }, []);

    useEffect(() => {
        prevSubtitleStyleRef.current = getSetting('subtitleStyle');
        applyCustomSubtitleStyle(videoRef.current);
        return subscribeSettings((nextSettings) => {
            setAllowedSubtitleLanguages((prev) => {
                if (
                    prev.length === nextSettings.allowedSubtitleLanguages.length &&
                    prev.every((lang, index) => lang === nextSettings.allowedSubtitleLanguages[index])
                ) {
                    return prev;
                }
                return nextSettings.allowedSubtitleLanguages;
            });
            setSuppressSubtitlesLoadedToast((prev) => (
                prev === nextSettings.suppressSubtitlesLoadedToast ? prev : nextSettings.suppressSubtitlesLoadedToast
            ));
            setAutoSyncHelperUrl((prev) => (
                prev === nextSettings.autoSyncHelperUrl ? prev : nextSettings.autoSyncHelperUrl
            ));
            const prevStyle = prevSubtitleStyleRef.current;
            if (!prevStyle || !areSubtitleStylesEqual(prevStyle, nextSettings.subtitleStyle)) {
                prevSubtitleStyleRef.current = nextSettings.subtitleStyle;
                if (areSubtitleStylesEqual(nextSettings.subtitleStyle, DEFAULT_SETTINGS.subtitleStyle)) {
                    applySubtitleStyle();
                } else {
                    applyCustomSubtitleStyle(videoRef.current, nextSettings.subtitleStyle);
                }
            }
        });
    }, [applySubtitleStyle]);

    const filteredSubtitlesTracks = useMemo(() => {
        return filterSubtitles(video.state.subtitlesTracks, allowedSubtitleLanguages);
    }, [video.state.subtitlesTracks, allowedSubtitleLanguages]);

    const filteredExtraSubtitlesTracks = useMemo(() => {
        return filterSubtitles(video.state.extraSubtitlesTracks, allowedSubtitleLanguages);
    }, [video.state.extraSubtitlesTracks, allowedSubtitleLanguages]);

    const allTracks = useMemo(() => {
        return filteredSubtitlesTracks.concat(filteredExtraSubtitlesTracks);
    }, [filteredSubtitlesTracks, filteredExtraSubtitlesTracks]);

    const hasTracks = allTracks.length > 0;

    const rememberTrack = useCallback((track: SubtitleTrack, embedded: boolean) => {
        streamStateChanged({
            subtitleTrack: {
                id: track.id,
                embedded,
                language: track.lang,
            },
            subtitlesEnabled: true,
        });
    }, [streamStateChanged]);

    const disableSubtitles = useCallback(() => {
        trackSelectionLocked.current = true;
        appliedTrack.current = null;
        setLoadingTrackId(null);
        setLoadedExtraTrackId(null);
        setSubtitlesTrack(null);
        setExtraSubtitlesTrack(null);
        streamStateChanged({ subtitlesEnabled: false });
    }, [streamStateChanged, setSubtitlesTrack, setExtraSubtitlesTrack]);

    const selectEmbeddedTrack = useCallback((track: SubtitleTrack | null) => {
        if (!track) {
            disableSubtitles();
            return;
        }

        if (videoRef.current.state.selectedSubtitlesTrackId === track.id) {
            trackSelectionLocked.current = true;
            return;
        }

        trackSelectionLocked.current = true;
        appliedTrack.current = { id: track.id, source: 'embedded' };
        setLoadingTrackId(track.id);
        setLoadedExtraTrackId(null);
        setSubtitlesTrack(track.id);
        rememberTrack(track, true);
    }, [disableSubtitles, rememberTrack, setSubtitlesTrack]);

    const selectExtraTrack = useCallback((track: SubtitleTrack | null) => {
        if (!track) {
            disableSubtitles();
            return;
        }

        if (videoRef.current.state.selectedExtraSubtitlesTrackId === track.id) {
            trackSelectionLocked.current = true;
            return;
        }

        trackSelectionLocked.current = true;
        appliedTrack.current = { id: track.id, source: 'external' };
        setLoadingTrackId(track.id);
        setLoadedExtraTrackId(null);
        setExtraSubtitlesTrack(track.id);
        rememberTrack(track, false);
    }, [disableSubtitles, rememberTrack, setExtraSubtitlesTrack]);

    const changeDelay = useCallback((delay: number) => {
        setSubtitlesDelay(delay);
        streamStateChanged({ subtitleDelay: delay });
    }, [streamStateChanged, setSubtitlesDelay]);

    const selectedEmbeddedTrack = useMemo(() => {
        return findTrackById(video.state.subtitlesTracks, video.state.selectedSubtitlesTrackId) ?? null;
    }, [video.state.subtitlesTracks, video.state.selectedSubtitlesTrackId]);

    const selectedExtraTrack = useMemo(() => {
        return findTrackById(video.state.extraSubtitlesTracks, video.state.selectedExtraSubtitlesTrackId) ?? null;
    }, [video.state.extraSubtitlesTracks, video.state.selectedExtraSubtitlesTrackId]);

    const streamUrl = useMemo(() => {
        const isHttpUrl = (value: unknown): value is string => (
            typeof value === 'string' && /^https?:\/\//i.test(value)
        );
        const selectedStream = player.selected?.stream as {
            url?: unknown,
            behaviorHints?: { proxyHeaders?: unknown },
            deepLinks?: { externalPlayer?: { streaming?: unknown } },
        } | undefined;
        const streamingDeepLink = selectedStream?.deepLinks?.externalPlayer?.streaming;
        if (selectedStream?.behaviorHints?.proxyHeaders && isHttpUrl(streamingDeepLink)) {
            return streamingDeepLink;
        }
        const videoStream = video.state.stream as { url?: unknown } | null;
        if (isHttpUrl(videoStream?.url)) {
            return videoStream.url;
        }
        if (isHttpUrl(selectedStream?.url)) {
            return selectedStream.url;
        }
        const loadedStream = player.stream?.type === 'Ready' ?
            (player.stream.content as { url?: unknown } | undefined)
            :
            undefined;
        if (isHttpUrl(loadedStream?.url)) {
            return loadedStream.url;
        }
        return isHttpUrl(streamingDeepLink) ? streamingDeepLink : null;
    }, [player.selected, player.stream, video.state.stream]);

    const referenceTrackUrl = useMemo(() => {
        const candidate = streamSubtitles.find((track) => Boolean(track.url) && track.id !== selectedExtraTrack?.id);
        return candidate?.url ?? null;
    }, [selectedExtraTrack?.id, streamSubtitles]);

    const { autoSyncEnabled, setAutoSyncEnabled, autoSyncStatus } = useAutoSync({
        stream: video.state.stream,
        streamUrl,
        selectedExtraTrack,
        loadedExtraTrackId,
        currentTimeMs: video.state.time,
        extraSubtitlesPreview: video.state.extraSubtitlesPreview,
        referenceTrackUrl,
        onDelayChanged: changeDelay,
    });

    const finishSubtitleDelayHold = useCallback((applyStep: boolean) => {
        const hold = subtitleDelayHold.current;
        subtitleDelayInterval.cancel();
        subtitleDelayTimeout.cancel();
        subtitleDelayHold.current = null;

        if (applyStep && hold && !hold.repeated) {
            const delay = hold.value + hold.direction * SUBTITLES_DELAY_STEP_MS;
            changeDelay(snapSubtitleDelay(delay, hold.direction));
        }
    }, [changeDelay]);

    const startSubtitleDelayHold = useCallback((combo: number, key: string, repeat: boolean) => {
        if (repeat || subtitleDelayHold.current) return;

        const hold = {
            direction: combo === 1 ? 1 : -1,
            key: key.toUpperCase(),
            repeated: false,
            startedAt: performance.now(),
            stream: videoRef.current.state.stream,
            value: videoRef.current.state.extraSubtitlesDelay ?? 0,
        };
        subtitleDelayHold.current = hold;

        subtitleDelayTimeout.start(() => subtitleDelayInterval.start(() => {
            if (subtitleDelayHold.current !== hold) return;
            if (videoRef.current.state.stream !== hold.stream) {
                finishSubtitleDelayHold(false);
                return;
            }

            hold.repeated = true;
            const multiplier = getSubtitleDelayStepMultiplier(performance.now() - hold.startedAt);
            const delay = hold.value + hold.direction * SUBTITLES_DELAY_STEP_MS * multiplier;
            hold.value = snapSubtitleDelay(delay, hold.direction);
            changeDelay(hold.value);
        }));
    }, [changeDelay, finishSubtitleDelayHold]);

    useEffect(() => {
        const onKeyUp = (event: KeyboardEvent) => {
            const key = subtitleDelayHold.current?.key;
            if (!key) return;

            const keys = getKeyboardShortcutKeys(event);
            if (keys.includes(`Key${key}`) || keys.includes(key)) {
                finishSubtitleDelayHold(true);
            }
        };
        const onBlur = () => finishSubtitleDelayHold(false);

        document.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', onBlur);
        return () => {
            document.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('blur', onBlur);
        };
    }, [finishSubtitleDelayHold]);

    useEffect(() => {
        if (menusOpen) finishSubtitleDelayHold(false);
    }, [finishSubtitleDelayHold, menusOpen]);

    const changeSize = useCallback((size: number) => {
        setSubtitlesSize(size);
        streamStateChanged({ subtitleSize: size });
    }, [streamStateChanged, setSubtitlesSize]);

    const updateSize = useCallback((delta: number) => {
        const sizes = CONSTANTS.SUBTITLES_SIZES as number[];
        const sizeIndex = sizes.indexOf(video.state.subtitlesSize ?? -1);
        const nextIndex = Math.max(0, Math.min(sizes.length - 1, sizeIndex + delta));

        changeSize(sizes[nextIndex]);
    }, [changeSize, video.state.subtitlesSize]);

    const changeOffset = useCallback((offset: number) => {
        setSubtitlesOffset(offset);
        streamStateChanged({ subtitleOffset: offset });
    }, [streamStateChanged, setSubtitlesOffset]);

    const openLiveSync = useCallback(() => {
        closeSubtitlesMenu();
        closeButtonsMenu();
        openLiveSyncMenu();
    }, [closeButtonsMenu, closeSubtitlesMenu, openLiveSyncMenu]);

    const onSubtitlesDrop = useCallback((file: File, buffer: ArrayBuffer) => {
        videoRef.current.addLocalSubtitles(file.name, buffer);
    }, []);

    useFileDropListener(CONSTANTS.SUPPORTED_LOCAL_SUBTITLES, onSubtitlesDrop);

    useEffect(() => {
        if (video.state.stream !== null) {
            video.addExtraSubtitlesTracks(externalSubtitles);
        }
    }, [externalSubtitles, video.state.stream]);

    useEffect(() => {
        trackSelectionLocked.current = false;
        appliedTrack.current = null;
        setLoadingTrackId(null);
        setLoadedExtraTrackId(null);
    }, [video.state.stream]);

    useEffect(() => {
        if (trackSelectionLocked.current) {
            return;
        }

        const subtitlesEnabled = player.streamState?.subtitlesEnabled;

        if (subtitlesEnabled === false || (!subtitlesEnabled && settings.subtitlesLanguage === null)) {
            if (video.state.selectedSubtitlesTrackId !== null ||
                video.state.selectedExtraSubtitlesTrackId !== null) {
                setSubtitlesTrack(null);
                setExtraSubtitlesTrack(null);
            }
            appliedTrack.current = null;
            return;
        }

        const candidates = buildCandidates(player.streamState?.subtitleTrack, subtitlesEnabled, settings.subtitlesLanguage);
        const bestCandidate = resolveBestCandidate(
            candidates,
            filteredSubtitlesTracks,
            filteredExtraSubtitlesTracks,
        );
        const selectedSource = video.state.selectedSubtitlesTrackId !== null ?
            'embedded'
            :
            video.state.selectedExtraSubtitlesTrackId !== null ?
                'external'
                :
                undefined;
        const selectedTrack = selectedSource === 'embedded' ?
            findTrackById(video.state.subtitlesTracks, video.state.selectedSubtitlesTrackId)
            :
            selectedSource === 'external' ?
                findTrackById(video.state.extraSubtitlesTracks, video.state.selectedExtraSubtitlesTrackId)
                :
                undefined;

        if (!bestCandidate) {
            if (subtitlesEnabled && selectedTrack) {
                setSubtitlesTrack(null);
                setExtraSubtitlesTrack(null);
            }
            appliedTrack.current = null;
            return;
        }

        const selectedRank = selectedTrack && selectedSource ?
            findCandidateRank(candidates, selectedSource, selectedTrack)
            :
            -1;
        const trackToApply = selectedRank === bestCandidate.rank && selectedTrack && selectedSource ?
            { source: selectedSource, track: selectedTrack }
            :
            bestCandidate;

        // Reapply once per stream even if the controller already reports the same track.
        if (appliedTrack.current?.id === trackToApply.track.id &&
            appliedTrack.current.source === trackToApply.source) {
            return;
        }

        trackToApply.source === 'embedded' ?
            setSubtitlesTrack(trackToApply.track.id)
            :
            setExtraSubtitlesTrack(trackToApply.track.id);

        const delay = player.streamState?.subtitleDelay;
        // Selecting an external track resets its delay in stremio-video.
        if (trackToApply.source === 'external' && typeof delay === 'number') {
            setSubtitlesDelay(delay);
        }
        appliedTrack.current = {
            id: trackToApply.track.id,
            source: trackToApply.source,
        };
    }, [
        filteredExtraSubtitlesTracks,
        filteredSubtitlesTracks,
        player.streamState,
        settings.subtitlesLanguage,
        setSubtitlesTrack,
        setExtraSubtitlesTrack,
        setSubtitlesDelay,
        video.state.extraSubtitlesTracks,
        video.state.selectedExtraSubtitlesTrackId,
        video.state.selectedSubtitlesTrackId,
        video.state.stream,
        video.state.subtitlesTracks,
    ]);

    useEffect(() => {
        if (video.state.stream === null) {
            return;
        }

        const delay = player.streamState?.subtitleDelay;
        if (typeof delay === 'number') {
            setSubtitlesDelay(delay);
        }

        const assActive = Boolean(
            video.state.assSubtitlesStylingActive ||
            (settings.assSubtitlesStyling && (selectedEmbeddedTrack?.ass || selectedExtraTrack?.ass))
        );
        if (!assActive) {
            const size = player.streamState?.subtitleSize;
            if (typeof size === 'number') {
                setSubtitlesSize(size);
            }

            const offset = player.streamState?.subtitleOffset;
            if (typeof offset === 'number') {
                setSubtitlesOffset(offset);
            }
        }
    }, [
        player.streamState,
        selectedEmbeddedTrack?.ass,
        selectedExtraTrack?.ass,
        settings.assSubtitlesStyling,
        video.state.assSubtitlesStylingActive,
        video.state.stream,
        setSubtitlesDelay,
        setSubtitlesSize,
        setSubtitlesOffset,
    ]);

    useEffect(() => {
        if (!hasTracks) {
            closeSubtitlesMenu();
        }
    }, [closeSubtitlesMenu, hasTracks]);

    useEffect(() => {
        if (!loadingTrackId) {
            return;
        }

        const timeoutId = globalThis.setTimeout(() => {
            setLoadingTrackId(null);
        }, 10000);

        return () => {
            globalThis.clearTimeout(timeoutId);
        };
    }, [loadingTrackId]);

    useEffect(() => {
        const onSubtitlesTrackLoaded = () => {
            setLoadingTrackId(null);
            if (suppressSubtitlesLoadedToast) {
                return;
            }

            toast.show({
                type: 'success',
                title: t('PLAYER_SUBTITLES_LOADED'),
                message: t('PLAYER_SUBTITLES_LOADED_EMBEDDED'),
                timeout: 3000,
            });
        };

        const onExtraSubtitlesTrackLoaded = (track: SubtitleTrack) => {
            setLoadingTrackId(null);
            setLoadedExtraTrackId(track.id);
            if (suppressSubtitlesLoadedToast) {
                return;
            }

            toast.show({
                type: 'success',
                title: t('PLAYER_SUBTITLES_LOADED'),
                message: track.exclusive ?
                    t('PLAYER_SUBTITLES_LOADED_EXCLUSIVE')
                    :
                    track.local ?
                        t('PLAYER_SUBTITLES_LOADED_LOCAL')
                        :
                        t('PLAYER_SUBTITLES_LOADED_ORIGIN', { origin: track.origin }),
                timeout: 3000,
            });
        };

        const onExtraSubtitlesTrackAdded = (track: SubtitleTrack) => {
            if (track.local) {
                trackSelectionLocked.current = true;
                appliedTrack.current = { id: track.id, source: 'external' };
                videoRef.current.setExtraSubtitlesTrack(track.id);
            }
        };

        const onVideoError = () => {
            setLoadingTrackId(null);
        };

        video.events.on('subtitlesTrackLoaded', onSubtitlesTrackLoaded);
        video.events.on('extraSubtitlesTrackLoaded', onExtraSubtitlesTrackLoaded);
        video.events.on('extraSubtitlesTrackAdded', onExtraSubtitlesTrackAdded);
        video.events.on('error', onVideoError);
        video.events.on('implementationChanged', applySubtitleStyle);

        return () => {
            video.events.off('subtitlesTrackLoaded', onSubtitlesTrackLoaded);
            video.events.off('extraSubtitlesTrackLoaded', onExtraSubtitlesTrackLoaded);
            video.events.off('extraSubtitlesTrackAdded', onExtraSubtitlesTrackAdded);
            video.events.off('error', onVideoError);
            video.events.off('implementationChanged', applySubtitleStyle);
        };
    }, [applySubtitleStyle, suppressSubtitlesLoadedToast, t, toast, video.events]);

    useShortcut('subtitlesDelay', startSubtitleDelayHold, !menusOpen);

    useShortcut('subtitlesSize', useCallback((combo) => {
        combo === 1 ? updateSize(1) : updateSize(-1);
    }, [updateSize]), !menusOpen);

    useShortcut('toggleSubtitles', useCallback(() => {
        const subtitlesEnabled = video.state.selectedSubtitlesTrackId !== null ||
            video.state.selectedExtraSubtitlesTrackId !== null;

        if (subtitlesEnabled) {
            disableSubtitles();
            onCaptionsToggle?.(false);
            return;
        }

        const candidates = buildCandidates(player.streamState?.subtitleTrack, true, settings.subtitlesLanguage);
        const bestCandidate = resolveBestCandidate(
            candidates,
            filteredSubtitlesTracks,
            filteredExtraSubtitlesTracks,
        );
        if (!bestCandidate) {
            trackSelectionLocked.current = false;
            appliedTrack.current = null;
            streamStateChanged({ subtitlesEnabled: true });
            return;
        }

        bestCandidate.source === 'embedded' ?
            selectEmbeddedTrack(bestCandidate.track)
            :
            selectExtraTrack(bestCandidate.track);
        onCaptionsToggle?.(true);
    }, [
        disableSubtitles,
        filteredExtraSubtitlesTracks,
        filteredSubtitlesTracks,
        onCaptionsToggle,
        player.streamState,
        selectEmbeddedTrack,
        selectExtraTrack,
        settings.subtitlesLanguage,
        streamStateChanged,
        video.state.selectedExtraSubtitlesTrackId,
        video.state.selectedSubtitlesTrackId,
    ]), !menusOpen);

    useShortcut('subtitlesMenu', useCallback(() => {
        closeMenus();
        if (hasTracks) {
            toggleSubtitlesMenu();
        }
    }, [closeMenus, hasTracks, toggleSubtitlesMenu]));

    const menuProps = useMemo(() => ({
        subtitlesLanguage: settings.subtitlesLanguage,
        interfaceLanguage: settings.interfaceLanguage,
        subtitlesTracks: filteredSubtitlesTracks,
        selectedSubtitlesTrackId: video.state.selectedSubtitlesTrackId,
        subtitlesOffset: video.state.subtitlesOffset,
        subtitlesSize: video.state.subtitlesSize,
        extraSubtitlesTracks: filteredExtraSubtitlesTracks,
        selectedExtraSubtitlesTrackId: video.state.selectedExtraSubtitlesTrackId,
        extraSubtitlesOffset: video.state.extraSubtitlesOffset,
        hasExtraSubtitlesPreview: video.state.extraSubtitlesPreview.length > 0,
        extraSubtitlesDelay: video.state.extraSubtitlesDelay,
        extraSubtitlesSize: video.state.extraSubtitlesSize,
        assSubtitlesStylingActive: video.state.assSubtitlesStylingActive,
        loadingTrackId,
        autoSyncEnabled,
        autoSyncStatus,
        onAutoSyncChanged: setAutoSyncEnabled,
        onSubtitlesTrackSelected: selectEmbeddedTrack,
        onExtraSubtitlesTrackSelected: selectExtraTrack,
        onSubtitlesOffsetChanged: changeOffset,
        onSubtitlesSizeChanged: changeSize,
        onExtraSubtitlesOffsetChanged: changeOffset,
        onExtraSubtitlesDelayChanged: changeDelay,
        onExtraSubtitlesSizeChanged: changeSize,
        onOpenLiveSync: openLiveSync,
    }), [
        autoSyncEnabled,
        autoSyncStatus,
        changeDelay,
        changeOffset,
        changeSize,
        filteredExtraSubtitlesTracks,
        filteredSubtitlesTracks,
        loadingTrackId,
        openLiveSync,
        selectEmbeddedTrack,
        selectExtraTrack,
        setAutoSyncEnabled,
        settings.interfaceLanguage,
        settings.subtitlesLanguage,
        video.state.extraSubtitlesDelay,
        video.state.extraSubtitlesOffset,
        video.state.extraSubtitlesPreview.length,
        video.state.extraSubtitlesSize,
        video.state.assSubtitlesStylingActive,
        video.state.selectedExtraSubtitlesTrackId,
        video.state.selectedSubtitlesTrackId,
        video.state.subtitlesOffset,
        video.state.subtitlesSize,
    ]);

    const liveSyncMenuProps = useMemo(() => ({
        subtitles: video.state.extraSubtitlesPreview,
        videoTime: video.state.time ?? 0,
        delay: video.state.extraSubtitlesDelay ?? 0,
        onDelayChanged: changeDelay,
    }), [
        changeDelay,
        video.state.extraSubtitlesDelay,
        video.state.extraSubtitlesPreview,
        video.state.time,
    ]);

    return {
        streamSubtitles,
        allSubtitleTracks: allTracks,
        extraSubtitleTracks: video.state.extraSubtitlesTracks,
        selectedExtraSubtitleTrackId: video.state.selectedExtraSubtitlesTrackId,
        subtitlesMenuProps: menuProps,
        liveSyncMenuProps,
    };
};

export default useSubtitles;
