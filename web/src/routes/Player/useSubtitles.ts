// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CONSTANTS, getKeyboardShortcutKeys, languages, useFileDropListener, useInterval, useShortcut, useTimeout, useToast } from 'stremio/common';
import { getSetting, subscribeSettings, type SubtitleStyleSettings } from 'stremio/enhancements/config';
import {
    buildSubtitleCandidates,
    findSubtitleCandidateRank,
    findTrackById,
    prepareEmbeddedCatalog,
    prepareExternalCatalog,
    prepareExternalSubtitles,
    resolveBestSubtitleCandidate,
    subtitleReleaseRank,
    withFallbackLabels,
} from 'stremio/enhancements/subtitleFilter/subtitleCatalog';
import type { SubtitleSource, SubtitleTrack, UseSubtitlesArgs, UseSubtitlesResult } from './subtitleTypes';
import { applyCustomSubtitleStyle, areSubtitleStylesEqual, isDefaultSubtitleStyle } from 'stremio/enhancements/subtitleStyle/applyCustomSubtitleStyle';
import { useAutoSync } from 'stremio/enhancements/subtitleSync/useAutoSync';
import {
    getSubtitleDelayStepMultiplier,
    snapSubtitleDelay,
    SUBTITLES_DELAY_REPEAT_DELAY_MS,
    SUBTITLES_DELAY_REPEAT_INTERVAL_MS,
    SUBTITLES_DELAY_STEP_MS,
} from './subtitleDelay';

const EMPTY_TRACKS: SubtitleTrack[] = [];

type SubtitleDelayHold = {
    direction: number,
    key: string,
    repeated: boolean,
    startedAt: number,
    stream: unknown,
    value: number,
};

const useSubtitles = ({
    player,
    videoId,
    seriesTitle,
    absoluteEpisode,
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

    const requestedEpisode = player.selected?.subtitlesPath?.id ?? player.selected?.streamRequest?.path?.id;
    const hasCurrentEpisode = !videoId || requestedEpisode === videoId;
    const season = hasCurrentEpisode ? player.seriesInfo?.season : undefined;
    const episode = hasCurrentEpisode ? player.seriesInfo?.episode : undefined;
    const identity = useMemo(() => ({ season, episode, absoluteEpisode, seriesTitle }), [season, episode, absoluteEpisode, seriesTitle]);
    const streamTrackSource = hasCurrentEpisode ? player.selected?.stream.subtitles : undefined;
    const streamSubtitles = useMemo(() => withFallbackLabels(streamTrackSource), [streamTrackSource]);

    const addonTrackSource = hasCurrentEpisode ? player.subtitles : EMPTY_TRACKS;
    const externalSubtitles = useMemo(
        () => prepareExternalSubtitles(addonTrackSource, identity, autoSyncHelperUrl),
        [autoSyncHelperUrl, addonTrackSource, identity],
    );
    const releaseFilename = video.state.videoParams?.filename;
    const hash = video.state.videoParams?.hash?.toLowerCase();
    const currentAddonTracks = useMemo(() => new Map(externalSubtitles.map((track) => [
        track.id, { url: track.url, rank: hash && typeof track.videoHash === 'string' && track.videoHash.toLowerCase() === hash ? 3 : subtitleReleaseRank(track, releaseFilename) },
    ])), [externalSubtitles, releaseFilename, hash]);
    const prevSubtitleStyleRef = useRef<SubtitleStyleSettings | null>(null);
    const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);
    const [loadedExtraTrackId, setLoadedExtraTrackId] = useState<string | null>(null);
    const [pendingSelection, setPendingSelection] = useState<{ id: string; source: SubtitleSource } | null>(null);
    const lastCaption = useRef<{ id: string; source: SubtitleSource; delay: number | null } | null>(null);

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
                if (isDefaultSubtitleStyle(nextSettings.subtitleStyle)) {
                    applySubtitleStyle();
                } else {
                    applyCustomSubtitleStyle(videoRef.current, nextSettings.subtitleStyle);
                }
            }
        });
    }, [applySubtitleStyle]);

    const filteredSubtitlesTracks = useMemo(
        () => prepareEmbeddedCatalog(video.state.subtitlesTracks, allowedSubtitleLanguages),
        [video.state.subtitlesTracks, allowedSubtitleLanguages],
    );

    const filteredExtraSubtitlesTracks = useMemo(() => {
        if (!hasCurrentEpisode) return EMPTY_TRACKS;
        return prepareExternalCatalog({
            tracks: video.state.extraSubtitlesTracks,
            currentAddonTracks,
            identity,
            allowedLanguages: allowedSubtitleLanguages,
        });
    }, [video.state.extraSubtitlesTracks, allowedSubtitleLanguages, hasCurrentEpisode, currentAddonTracks, identity]);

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
        const state = videoRef.current.state;
        if (state.selectedExtraSubtitlesTrackId) {
            lastCaption.current = { id: state.selectedExtraSubtitlesTrackId, source: 'external', delay: state.extraSubtitlesDelay };
        } else if (state.selectedSubtitlesTrackId) {
            lastCaption.current = { id: state.selectedSubtitlesTrackId, source: 'embedded', delay: null };
        }
        trackSelectionLocked.current = true;
        appliedTrack.current = null;
        setPendingSelection(null);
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

        if (
            appliedTrack.current?.source === 'embedded' &&
            appliedTrack.current.id === track.id &&
            videoRef.current.state.selectedSubtitlesTrackId === track.id
        ) {
            trackSelectionLocked.current = true;
            return;
        }

        trackSelectionLocked.current = true;
        appliedTrack.current = { id: track.id, source: 'embedded' };
        setPendingSelection({ id: track.id, source: 'embedded' });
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

        if (
            appliedTrack.current?.source === 'external' &&
            appliedTrack.current.id === track.id &&
            videoRef.current.state.selectedExtraSubtitlesTrackId === track.id
        ) {
            trackSelectionLocked.current = true;
            return;
        }

        trackSelectionLocked.current = true;
        appliedTrack.current = { id: track.id, source: 'external' };
        setPendingSelection({ id: track.id, source: 'external' });
        setLoadingTrackId(track.id);
        setLoadedExtraTrackId(null);
        setExtraSubtitlesTrack(track.id);
        rememberTrack(track, false);
    }, [disableSubtitles, rememberTrack, setExtraSubtitlesTrack]);

    const saveDelay = useCallback((delay: number) => {
        setSubtitlesDelay(delay);
        streamStateChanged({ subtitleDelay: delay });
    }, [streamStateChanged, setSubtitlesDelay]);
    const savedDelay = player.streamState?.subtitleDelay;

    const selectedEmbeddedTrack = useMemo(() => {
        return findTrackById(video.state.subtitlesTracks, video.state.selectedSubtitlesTrackId) ?? null;
    }, [video.state.subtitlesTracks, video.state.selectedSubtitlesTrackId]);

    const selectedExtraTrack = useMemo(() => {
        return findTrackById(filteredExtraSubtitlesTracks, video.state.selectedExtraSubtitlesTrackId) ?? null;
    }, [filteredExtraSubtitlesTracks, video.state.selectedExtraSubtitlesTrackId]);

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

    const { autoSyncEnabled, setAutoSyncEnabled, autoSyncStatus, cancelAutoSync, retryAutoSync } = useAutoSync({
        stream: video.state.stream,
        episodeId: videoId,
        streamUrl,
        selectedExtraTrack,
        loadedExtraTrackId,
        currentTimeMs: video.state.time,
        onDelayChanged: setSubtitlesDelay,
    });
    const changeDelay = useCallback((delay: number) => {
        cancelAutoSync();
        saveDelay(delay);
    }, [cancelAutoSync, saveDelay]);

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
        if (video.state.stream !== null && externalSubtitles.length > 0) {
            video.addExtraSubtitlesTracks(externalSubtitles);
        }
    }, [externalSubtitles, video.state.stream]);

    useEffect(() => {
        trackSelectionLocked.current = false;
        appliedTrack.current = null;
        lastCaption.current = null;
        setPendingSelection(null);
        setLoadingTrackId(null);
        setLoadedExtraTrackId(null);
    }, [video.state.stream, videoId]);

    useEffect(() => {
        if (!pendingSelection) return;
        const confirmed = pendingSelection.source === 'embedded'
            ? video.state.selectedSubtitlesTrackId === pendingSelection.id
            : video.state.selectedExtraSubtitlesTrackId === pendingSelection.id;
        if (confirmed) {
            setPendingSelection(null);
        }
    }, [pendingSelection, video.state.selectedSubtitlesTrackId, video.state.selectedExtraSubtitlesTrackId]);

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

        const candidates = buildSubtitleCandidates(
            player.streamState?.subtitleTrack,
            subtitlesEnabled,
            settings.subtitlesLanguage,
            CONSTANTS.DEFAULT_SUBTITLES_LANGUAGE,
            languages.find,
        );
        const bestCandidate = resolveBestSubtitleCandidate(
            candidates,
            filteredSubtitlesTracks,
            filteredExtraSubtitlesTracks,
            languages.find,
        );
        const selectedSource: SubtitleSource | undefined = video.state.selectedSubtitlesTrackId !== null ?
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
            findSubtitleCandidateRank(candidates, selectedSource, selectedTrack, languages.find)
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

        if (typeof savedDelay === 'number') setSubtitlesDelay(savedDelay);
    }, [savedDelay, setSubtitlesDelay, video.state.stream]);

    useEffect(() => {
        if (video.state.stream === null) return;
        const assActive = Boolean(
            video.state.assSubtitlesStylingActive ||
            (settings.assSubtitlesStyling && (selectedEmbeddedTrack?.ass || selectedExtraTrack?.ass))
        );
        const size = player.streamState?.subtitleSize;
        if (typeof size === 'number' && (!assActive || (selectedEmbeddedTrack?.ass && selectedEmbeddedTrack?.codec))) {
            setSubtitlesSize(size);
        }
        if (!assActive) {
            const offset = player.streamState?.subtitleOffset;
            if (typeof offset === 'number') {
                setSubtitlesOffset(offset);
            }
        }
    }, [
        player.streamState,
        selectedEmbeddedTrack?.ass,
        selectedEmbeddedTrack?.codec,
        selectedExtraTrack?.ass,
        settings.assSubtitlesStyling,
        video.state.assSubtitlesStylingActive,
        video.state.stream,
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
            if (appliedTrack.current !== null && appliedTrack.current.source !== 'embedded') {
                return;
            }
            setLoadingTrackId(null);
            setPendingSelection((prev) => (prev?.source === 'embedded' ? null : prev));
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
            if (appliedTrack.current !== null) {
                if (appliedTrack.current.source !== 'external' || appliedTrack.current.id !== track.id) {
                    return;
                }
            } else if (track.id !== videoRef.current.state.selectedExtraSubtitlesTrackId) {
                return;
            }
            setLoadingTrackId(null);
            setPendingSelection((prev) => (prev?.source === 'external' && prev.id === track.id ? null : prev));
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
            setPendingSelection(null);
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

        const previous = lastCaption.current;
        const previousTrack = previous && findTrackById(
            previous.source === 'embedded' ? filteredSubtitlesTracks : filteredExtraSubtitlesTracks,
            previous.id,
        );
        if (previous && previousTrack) {
            if (previous.source === 'embedded') {
                selectEmbeddedTrack(previousTrack);
            } else {
                selectExtraTrack(previousTrack);
                if (previous.delay !== null) setSubtitlesDelay(previous.delay);
            }
            onCaptionsToggle?.(true);
            return;
        }

        const candidates = buildSubtitleCandidates(
            player.streamState?.subtitleTrack,
            true,
            settings.subtitlesLanguage,
            CONSTANTS.DEFAULT_SUBTITLES_LANGUAGE,
            languages.find,
        );
        const bestCandidate = resolveBestSubtitleCandidate(
            candidates,
            filteredSubtitlesTracks,
            filteredExtraSubtitlesTracks,
            languages.find,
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
        setSubtitlesDelay,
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

    const effectiveEmbeddedId = pendingSelection
        ? (pendingSelection.source === 'embedded' ? pendingSelection.id : null)
        : video.state.selectedSubtitlesTrackId;
    const effectiveExtraId = pendingSelection
        ? (pendingSelection.source === 'external' ? pendingSelection.id : null)
        : video.state.selectedExtraSubtitlesTrackId;

    const menuProps = useMemo(() => ({
        subtitlesLanguage: settings.subtitlesLanguage,
        interfaceLanguage: settings.interfaceLanguage,
        subtitlesTracks: filteredSubtitlesTracks,
        selectedSubtitlesTrackId: effectiveEmbeddedId,
        subtitlesOffset: video.state.subtitlesOffset,
        subtitlesSize: video.state.subtitlesSize,
        extraSubtitlesTracks: filteredExtraSubtitlesTracks,
        selectedExtraSubtitlesTrackId: effectiveExtraId,
        extraSubtitlesOffset: video.state.extraSubtitlesOffset,
        hasExtraSubtitlesPreview: video.state.extraSubtitlesPreview.length > 0,
        extraSubtitlesDelay: video.state.extraSubtitlesDelay,
        extraSubtitlesSize: video.state.extraSubtitlesSize,
        assSubtitlesStylingActive: video.state.assSubtitlesStylingActive,
        loadingTrackId,
        autoSyncEnabled,
        autoSyncStatus,
        onAutoSyncChanged: setAutoSyncEnabled,
        onAutoSyncRetry: retryAutoSync,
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
        effectiveEmbeddedId,
        effectiveExtraId,
        filteredExtraSubtitlesTracks,
        filteredSubtitlesTracks,
        loadingTrackId,
        openLiveSync,
        retryAutoSync,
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
        streamUrl,
        streamSubtitles,
        allSubtitleTracks: allTracks,
        extraSubtitleTracks: video.state.extraSubtitlesTracks,
        selectedExtraSubtitleTrackId: video.state.selectedExtraSubtitlesTrackId,
        subtitlesMenuProps: menuProps,
        liveSyncMenuProps,
    };
};

export default useSubtitles;
