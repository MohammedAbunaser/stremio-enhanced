// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const { useParams, useNavigate, useLocation } = require('react-router');
const { useSearchParams } = require('react-router-dom');
const classnames = require('classnames');
const debounce = require('lodash.debounce');
const { useTranslation } = require('react-i18next');
const { default: useRouteFocused } = require('stremio/common/useRouteFocused');
const { useCore } = require('stremio/core');
const { useServices, useGamepad } = require('stremio/services');
const { useContentGamepadNavigation } = require('stremio/services/GamepadNavigation');
const { useSettings, useProfile, useFullscreen, useBinaryState, useToast, useStreamingServer, withCoreSuspender, usePlatform, useShortcut, getKeyboardShortcutKeys, useDiscord, EMPTY_DISCORD_TIMESTAMPS, getPlaybackDiscordActivity } = require('stremio/common');
const { EPG_PLAYER_NOW_REFRESH_INTERVAL, getEpgTimeRange, useLiveRefresh } = require('stremio/common/EPG');
const { default: toPath } = require('stremio-router/toPath');
const { useGoBack } = require('stremio-router');
const { Transition, ContextMenu } = require('stremio/components');
const { default: PlayerNavBar } = require('stremio/components/FloatingNavBar/PlayerNavBar');
const { default: Buffering } = require('./Buffering');
const VolumeChangeIndicator = require('./VolumeChangeIndicator');
const Error = require('./Error');
const ControlBar = require('./ControlBar');
const { default: SourcePicker } = require('./SourcePicker');
const NextVideoPopup = require('./NextVideoPopup');
const StatisticsMenu = require('./StatisticsMenu');
const OptionsMenu = require('./OptionsMenu');
const { default: CastDevicesMenu } = require('./CastDevicesMenu');
const SubtitlesMenu = require('./SubtitlesMenu');
const { default: LiveSyncSubtitlesModal } = require('./SubtitlesMenu/LiveSync/LiveSync');
const { default: AudioMenu } = require('./AudioMenu');
const SpeedMenu = require('./SpeedMenu');
const { default: SideDrawerButton } = require('./SideDrawerButton');
const { default: SideDrawer } = require('./SideDrawer');
const usePlayer = require('./usePlayer');
const { default: usePlayOnDevice } = require('./usePlayOnDevice');
const { default: useCastDevice } = require('./useCastDevice');
const { default: useKeyboardSeek } = require('./useKeyboardSeek');
const { default: usePlaybackSpeedHold } = require('./usePlaybackSpeedHold');
const { default: useStatistics } = require('./useStatistics');
const useVideo = require('./useVideo');
const { default: useAudio } = require('./useAudio');
const { default: useSubtitles } = require('./useSubtitles');
const { useNativeSubtitleStyle } = require('stremio/enhancements/subtitleStyle/useNativeSubtitleStyle');
const styles = require('./styles');
const Video = require('./Video');
const { default: Indicator } = require('./Indicator/Indicator');
const { default: SpeedPill } = require('stremio/enhancements/speedPill/SpeedPill');
const { default: ProgressPill } = require('stremio/enhancements/progressPill/ProgressPill');
const { default: ActionHud } = require('stremio/enhancements/actionHud/ActionHud');
const { default: PauseInfoOverlay } = require('stremio/enhancements/pauseInfo/PauseInfoOverlay');
const { default: ContentAdvisory } = require('stremio/enhancements/contentAdvisory/ContentAdvisory');
const { useContentAdvisory } = require('stremio/enhancements/contentAdvisory/useContentAdvisory');
const { useAnimeFillers } = require('stremio/enhancements/animeFiller/useAnimeFillers');
const { useSkipSegments } = require('stremio/enhancements/skipSegments/useSkipSegments');
const { useOpeningMarkers } = require('stremio/enhancements/skipSegments/useOpeningMarkers');
const { useBingeTransition } = require('stremio/enhancements/bingeSync/useBingeTransition');
const { readTraktBookmark, scrobbleTrakt } = require('stremio/enhancements/bingeSync/traktBookmark');
const { rememberSource } = require('stremio/enhancements/bingeSync/matchBingeStream');
const { IntroOutroPopup } = require('./IntroOutroPopup');
const { MINIMUM_OUTRO_DURATION } = require('stremio/common/CONSTANTS');
const { default: useMediaSession } = require('./useMediaSession');
const { getSettings, setSetting, subscribeSettings } = require('stremio/enhancements/config');
const { buildMpvBufferCacheProps } = require('stremio/enhancements/bufferCache/mpvBufferCache');
const { default: DualSubtitlesOverlay } = require('stremio/enhancements/dualSubtitles/DualSubtitlesOverlay');
const { useDualSubtitle, isDualSubtitleTrackSupported } = require('stremio/enhancements/dualSubtitles/useDualSubtitle');
const { emitGamepadFeedback } = require('stremio/enhancements/gamepadFeedback/gamepadFeedback');

const GAMEPAD_HANDLER_ID = 'player';

const CAST_DEVICES_REFRESH_INTERVAL = 5000;
const TORRENT_METADATA_TIMEOUT_MS = 5000;

const getContrastTextColor = (hex) => {
    if (typeof hex !== 'string') return '#0b0b12';
    const cleaned = hex.trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return '#0b0b12';
    const r = parseInt(cleaned.slice(0, 2), 16) / 255;
    const g = parseInt(cleaned.slice(2, 4), 16) / 255;
    const b = parseInt(cleaned.slice(4, 6), 16) / 255;
    const toLinear = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
    return luminance > 0.35 ? '#0b0b12' : '#ffffff';
};

const Player = () => {
    const { stream, streamTransportUrl, metaTransportUrl, type, id, videoId } = useParams();
    const urlParams = React.useMemo(() => ({
        stream,
        streamTransportUrl,
        metaTransportUrl,
        type,
        id,
        videoId
    }), [stream, streamTransportUrl, metaTransportUrl, type, id, videoId]);
    const [queryParams] = useSearchParams();
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const goBack = useGoBack();
    const { t } = useTranslation();
    const services = useServices();
    const core = useCore();
    const gamepad = useGamepad();
    const forceTranscoding = React.useMemo(() => {
        return queryParams.has('forceTranscoding');
    }, [queryParams]);
    const profile = useProfile();
    const [player, videoParamsChanged, streamStateChanged, timeChanged, seek, pausedChanged, ended, nextVideo] = usePlayer(urlParams);
    const selectedEpisodeId = player.selected?.subtitlesPath?.id ?? player.selected?.streamRequest?.path?.id;
    const hasCurrentSelection = !urlParams.videoId || urlParams.videoId === selectedEpisodeId;
    const [settings] = useSettings();
    const streamingServer = useStreamingServer();
    const isTorrent = typeof player.selected?.stream.infoHash === 'string' ||
        player.selected?.stream.url?.startsWith('magnet:') === true;
    const streamingServerOffline = streamingServer.settings?.type === 'Err';
    const video = useVideo();
    const routeFocused = useRouteFocused();
    const platform = usePlatform();
    const toast = useToast();
    const discord = useDiscord();
    const discordTimestamps = React.useRef(EMPTY_DISCORD_TIMESTAMPS);

    const [seeking, setSeeking] = React.useState(false);

    const [casting, setCasting] = React.useState(() => {
        return services.chromecast.active && services.chromecast.transport.getCastState() === cast.framework.CastState.CONNECTED;
    });
    const playbackDevices = React.useMemo(() => streamingServer.playbackDevices !== null && streamingServer.playbackDevices.type === 'Ready' ? streamingServer.playbackDevices.content : [], [streamingServer]);

    const playerRef = React.useRef(null);
    const bufferingRef = React.useRef();
    const errorRef = React.useRef();

    const [immersed, setImmersed] = React.useState(true);
    const setImmersedDebounced = React.useCallback(debounce(setImmersed, 3000), []);
    const barPressed = React.useRef(false);
    const [fullscreen, , , toggleFullscreen, , setVideoElement] = useFullscreen();

    React.useEffect(() => {
        const el = video.containerRef.current?.querySelector('video');
        setVideoElement(el || null);
        return () => setVideoElement(null);
    }, [video.state.manifest]);

    const [optionsMenuOpen, , closeOptionsMenu, toggleOptionsMenu] = useBinaryState(false);
    const [subtitlesMenuOpen, , closeSubtitlesMenu, toggleSubtitlesMenu] = useBinaryState(false);
    const [liveSyncMenuOpen, openLiveSyncMenu, closeLiveSyncMenu] = useBinaryState(false);
    const [audioMenuOpen, , closeAudioMenu, toggleAudioMenu] = useBinaryState(false);
    const [speedMenuOpen, , closeSpeedMenu, toggleSpeedMenu] = useBinaryState(false);
    const [statisticsMenuOpen, openStatisticsMenu, closeStatisticsMenu, toggleStatisticsMenu] = useBinaryState(false);
    const statistics = useStatistics(player, streamingServer, statisticsMenuOpen ||
        (routeFocused && (!video.state.loaded || video.state.buffering === true)));
    const [castDevicesMenuOpen, , closeCastDevicesMenu, toggleCastDevicesMenu] = useBinaryState(false);
    const [playerAccentColor, setPlayerAccentColor] = React.useState(() => getSettings().playerAccentColor || '#ffffff');
    const [seekbarGradientColor, setSeekbarGradientColor] = React.useState(() => getSettings().seekbarGradientColor);
    const [lowEffects, setLowEffects] = React.useState(() => getSettings().lowEffects);
    const [holdSpaceSpeed, setHoldSpaceSpeed] = React.useState(() => getSettings().holdSpaceSpeed);
    const [showPlayPauseHud, setShowPlayPauseHud] = React.useState(() => getSettings().showPlayPauseHud);
    const [helperUrl, setHelperUrl] = React.useState(() => getSettings().autoSyncHelperUrl || 'http://127.0.0.1:11471');
    const [bufferCache, setBufferCache] = React.useState(() => getSettings().bufferCache);
    const [audioDelayMs, setAudioDelayMs] = React.useState(() => getSettings().audioDelayMs ?? 0);
    const [videoShaderPreset, setVideoShaderPreset] = React.useState(() => getSettings().videoShaderPreset ?? 'off');
    const [secondarySubtitleTrackId, setSecondarySubtitleTrackId] = React.useState(null);
    const [secondarySubtitleDelayMs, setSecondarySubtitleDelayMs] = React.useState(0);
    const [secondarySubtitleSizePercent, setSecondarySubtitleSizePercent] = React.useState(() => {
        try {
            const saved = Number(localStorage.getItem('se-dual-sub-size'));
            return Number.isFinite(saved) && saved >= 50 && saved <= 140 ? saved : 85;
        } catch {
            return 85;
        }
    });
    const [secondarySubtitleOffset, setSecondarySubtitleOffset] = React.useState(() => {
        try {
            const saved = Number(localStorage.getItem('se-dual-sub-offset'));
            return Number.isFinite(saved) && saved >= 1 && saved <= 35 ? saved : 4;
        } catch {
            return 4;
        }
    });
    const onSecondarySubtitleSizeChanged = React.useCallback((value) => {
        const clamped = Math.max(50, Math.min(140, Math.round(value)));
        setSecondarySubtitleSizePercent(clamped);
        try { localStorage.setItem('se-dual-sub-size', String(clamped)); } catch { /* ignore */ }
    }, []);
    const onSecondarySubtitleOffsetChanged = React.useCallback((value) => {
        const clamped = Math.max(1, Math.min(35, Math.round(value)));
        setSecondarySubtitleOffset(clamped);
        try { localStorage.setItem('se-dual-sub-offset', String(clamped)); } catch { /* ignore */ }
    }, []);
    React.useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setPlayerAccentColor(nextSettings.playerAccentColor || '#ffffff');
            setSeekbarGradientColor(nextSettings.seekbarGradientColor);
            setLowEffects(nextSettings.lowEffects);
            setHoldSpaceSpeed(nextSettings.holdSpaceSpeed);
            setShowPlayPauseHud(nextSettings.showPlayPauseHud);
            setHelperUrl(nextSettings.autoSyncHelperUrl || 'http://127.0.0.1:11471');
            setBufferCache(nextSettings.bufferCache);
            setAudioDelayMs(nextSettings.audioDelayMs ?? 0);
            setVideoShaderPreset(nextSettings.videoShaderPreset ?? 'off');
        });
    }, []);
    React.useEffect(() => {
        setSecondarySubtitleTrackId(null);
        setSecondarySubtitleDelayMs(0);
    }, [video.state.stream]);
    React.useEffect(() => {
        setSecondarySubtitleDelayMs(0);
    }, [secondarySubtitleTrackId]);
    React.useEffect(() => {
        if (!window.stremioLinux || !video.state.stream) return;
        window.stremioLinux.send('mpv-set-prop', ['audio-delay', audioDelayMs / 1000]);
    }, [audioDelayMs, video.state.stream]);
    React.useEffect(() => {
        if (!window.stremioLinux || !video.state.stream) return;
        window.stremioLinux.send('mpv-set-shader-preset', videoShaderPreset);
    }, [videoShaderPreset, video.state.stream]);
    const onAudioDelayChanged = React.useCallback((nextDelayMs) => {
        setSetting('audioDelayMs', nextDelayMs);
    }, []);
    React.useEffect(() => {
        if (!platform.shell.active) return;
        const props = buildMpvBufferCacheProps(bufferCache);
        if (window.stremioLinux && bufferCache.enabled) {
            // Read ahead in the background. Only pause to refill after a real underrun.
            for (const pair of props) {
                if (pair[0] === 'cache-pause-initial') pair[1] = 'no';
                if (pair[0] === 'cache-pause-wait') pair[1] = getSettings().linuxRefillSeconds;
            }
        }
        for (const pair of props) {
            platform.shell.send('mpv-set-prop', pair);
        }
    }, [platform.shell, bufferCache, video.state.stream]);
    const metaItemContent = player.metaItem !== null && player.metaItem.type === 'Ready' ? player.metaItem.content : null;

    const isEpg = (player.live ?? null) !== null;
    const currentEpgVideo = player.live?.currentProgram ?? null;
    const upcomingVideo = isEpg ? player.live?.nextProgram ?? null : player.nextVideo;
    const activeVideoId = player.selected?.streamRequest?.path?.id ?? urlParams.videoId ?? null;
    const activeVideo = React.useMemo(() => {
        if (isEpg && currentEpgVideo) {
            return currentEpgVideo;
        }
        if (!metaItemContent || !Array.isArray(metaItemContent.videos)) {
            return null;
        }
        if (activeVideoId) {
            const matchedById = metaItemContent.videos.find(({ id }) => id === activeVideoId);
            if (matchedById) {
                return matchedById;
            }
        }
        if (player.seriesInfo && typeof player.seriesInfo.season === 'number' && typeof player.seriesInfo.episode === 'number') {
            return metaItemContent.videos.find(
                (item) => item.season === player.seriesInfo.season && item.episode === player.seriesInfo.episode
            ) || null;
        }
        return null;
    }, [isEpg, currentEpgVideo, metaItemContent, activeVideoId, player.seriesInfo]);
    const animeFillers = useAnimeFillers({
        imdbId: metaItemContent?.id,
        title: metaItemContent?.name,
        season: player.seriesInfo?.season,
        videos: metaItemContent?.videos,
        enabled: !isEpg && activeVideo !== null,
    });
    const activeVideoIsFiller = activeVideo !== null && animeFillers.isFiller(activeVideo.season, activeVideo.episode);
    const activeVideoIsMixed = activeVideo !== null && animeFillers.isMixed(activeVideo.season, activeVideo.episode);
    const epgNow = useLiveRefresh('Player', 'player', isEpg, EPG_PLAYER_NOW_REFRESH_INTERVAL);
    const livePlayback = isEpg || video.state.live !== null;
    const seekStart = livePlayback ? video.state.live?.start : 0;
    const seekEnd = livePlayback ? video.state.live?.end : video.state.duration;
    const canSeek = Number.isFinite(seekStart) && Number.isFinite(seekEnd) && seekEnd > seekStart && Number.isFinite(video.state.time);
    const pendingSeek = React.useRef(null);
    const openingMarkers = useOpeningMarkers(
        activeVideoId ?? urlParams.id ?? null,
        !livePlayback && video.state.loaded ? urlParams.stream : undefined,
        video.state.duration
    );
    const videoStateRef = React.useRef({ time: null, volume: null, paused: null });
    videoStateRef.current.time = video.state.time;
    videoStateRef.current.volume = video.state.volume;
    videoStateRef.current.paused = video.state.paused;

    const indicatorVideoState = React.useMemo(() => ({
        playbackSpeed: video.state.playbackSpeed,
        extraSubtitlesDelay: video.state.extraSubtitlesDelay,
        videoScale: video.state.videoScale,
    }), [video.state.playbackSpeed, video.state.extraSubtitlesDelay, video.state.videoScale]);

    const setOpeningMarker = React.useCallback((action, explicitTime) => {
        const element = video.containerRef.current?.querySelector('video');
        const time = explicitTime ?? (element?.readyState > 0 && Number.isFinite(element.currentTime)
            ? element.currentTime * 1000
            : videoStateRef.current.time);
        return openingMarkers.setMarker(action, time);
    }, [openingMarkers.setMarker, video.containerRef]);
    const [nextVideoPopupDismissal, setNextVideoPopupDismissal] = React.useState(null);
    const nextVideoPopupDismissed = nextVideoPopupDismissal !== null && nextVideoPopupDismissal.stream === video.state.stream &&
        (!isEpg || nextVideoPopupDismissal.programId === currentEpgVideo?.id);
    const commitSeek = React.useCallback((time, timeline = false) => {
        if (!canSeek) {
            return;
        }
        const target = Math.max(seekStart, Math.min(seekEnd, time));
        pendingSeek.current = { target, expiresAt: performance.now() + 3000 };
        // Exact seeks still apply to keyboard steps, resume, chapter and intro markers.
        const current = videoStateRef.current.time;
        const fast = timeline && window.stremioLinux && platform.shell.active && !casting && !isEpg &&
            Number.isFinite(current) && Math.abs(target - current) >= 20000 && getSettings().linuxFastSeek;
        if (fast) window.stremioLinux.send('linux-timeline-seek', target / 1000);
        else video.setTime(target);
        seek(target, video.state.duration, video.state.manifest?.name);
    }, [canSeek, seekStart, seekEnd, video.state.duration, video.state.manifest, platform.shell, casting, isEpg]);
    const {
        time: keyboardSeekTime,
        seekBy: seekByKeyboard,
        seekTo: onSeekRequested,
        cancel: cancelKeyboardSeek,
        flush: flushKeyboardSeek,
        release: releaseKeyboardSeek,
    } = useKeyboardSeek({
        time: video.state.time,
        duration: seekEnd,
        minimum: seekStart,
        onSeek: commitSeek,
        setSeeking,
    });
    const onTimelineSeek = React.useCallback((time) => {
        cancelKeyboardSeek();
        commitSeek(time, true);
    }, [cancelKeyboardSeek, commitSeek]);
    const [mediaChapters, setMediaChapters] = React.useState([]);
    React.useEffect(() => {
        setMediaChapters([]);
        const shell = platform.shell;
        if (!shell.active || !video.state.loaded) return;
        shell.send('mpv-observe-prop', 'chapter-list');
        const onProp = (args) => {
            if (args?.name === 'chapter-list' && Array.isArray(args.data)) {
                setMediaChapters(args.data);
            }
        };
        shell.on('mpv-prop-change', onProp);
        return () => {
            shell.off('mpv-prop-change', onProp);
        };
    }, [platform.shell, video.state.stream, video.state.loaded]);

    const activeStreamUrl = React.useMemo(() => {
        const isHttpUrl = (value) => typeof value === 'string' && /^https?:\/\//i.test(value);
        const selected = player.selected?.stream;
        const deepLink = selected?.deepLinks?.externalPlayer?.streaming;
        if (selected?.behaviorHints?.proxyHeaders && isHttpUrl(deepLink)) return deepLink;
        if (isHttpUrl(video.state.stream?.url)) return video.state.stream.url;
        if (isHttpUrl(selected?.url)) return selected.url;
        const loadedUrl = player.stream?.type === 'Ready' ? player.stream.content?.url : undefined;
        if (isHttpUrl(loadedUrl)) return loadedUrl;
        return isHttpUrl(deepLink) ? deepLink : null;
    }, [player.selected, player.stream, video.state.stream]);

    const {
        activeAction: activeSkipAction,
        activeSegmentKey: activeSkipSegmentKey,
        outroStartMs: skipOutroStartMs,
        hasPostCredits,
        timelineMarkersMs,
        dismissCurrent: dismissSkipSegment,
        skipCurrent: triggerSkipSegment,
    } = useSkipSegments({
        imdbId: metaItemContent?.id ?? urlParams.id ?? null,
        season: activeVideo?.season ?? player.seriesInfo?.season ?? null,
        episode: activeVideo?.episode ?? player.seriesInfo?.episode ?? null,
        episodeTitle: activeVideo?.title,
        showTitle: metaItemContent?.name ?? null,
        videos: metaItemContent?.videos ?? null,
        opening: openingMarkers.opening,
        currentTimeMs: video.state.time,
        durationMs: video.state.duration,
        introOutro: player.introOutro ?? player.introData ?? null,
        chapters: mediaChapters,
        streamUrl: activeStreamUrl,
        extraSubtitlesPreview: video.state.extraSubtitlesPreview,
        onSeekMs: onSeekRequested,
    });
    const hasRealOutro = !isEpg && !hasPostCredits && Number.isFinite(skipOutroStartMs) && Number.isFinite(video.state.duration) &&
        skipOutroStartMs > 0 && video.state.duration - skipOutroStartMs >= MINIMUM_OUTRO_DURATION;
    const fallbackOutro = !hasPostCredits && Number.isFinite(player.introOutro?.outro) && Number.isFinite(video.state.duration) &&
        player.introOutro.outro > 0 && video.state.duration - player.introOutro.outro >= MINIMUM_OUTRO_DURATION ?
        player.introOutro.outro : null;
    const outro = hasRealOutro ? skipOutroStartMs : fallbackOutro;
    const liveEpgRange = currentEpgVideo === null ? null : getEpgTimeRange(currentEpgVideo);
    const nextVideoRemainingTime = isEpg ?
        liveEpgRange === null ? null : liveEpgRange.endTime - epgNow
        :
        video.state.time === null || video.state.duration === null ? null : video.state.duration - video.state.time;
    const nextVideoNotificationWindowMs = hasPostCredits
        ? Math.min(settings.nextVideoNotificationDuration, 10_000)
        : settings.nextVideoNotificationDuration;
    const nextVideoPopupOpen = upcomingVideo !== null &&
        !nextVideoPopupDismissed && settings.bingeWatching && settings.nextVideoNotificationDuration > 0 &&
        (hasRealOutro ?
            video.state.time !== null && video.state.time >= outro
            :
            ((outro !== null && video.state.time !== null && video.state.time >= outro) ||
                (nextVideoRemainingTime !== null && nextVideoRemainingTime > 0 &&
                    nextVideoRemainingTime <= nextVideoNotificationWindowMs)));
    const nextVideoPopupVisible = nextVideoPopupOpen && activeSkipAction === null;
    const [sideDrawerOpen, , closeSideDrawer, toggleSideDrawer] = useBinaryState(false);
    const [buttonsMenuOpen, , closeButtonsMenu, toggleButtonsMenu] = useBinaryState(false);
    const [sourcePickerOpen, openSourcePicker, closeSourcePicker] = useBinaryState(false);
    const sourceSwitchRef = React.useRef(null);

    const menusOpen = React.useMemo(() => {
        return optionsMenuOpen || subtitlesMenuOpen || liveSyncMenuOpen || audioMenuOpen || speedMenuOpen || statisticsMenuOpen || castDevicesMenuOpen || sideDrawerOpen || buttonsMenuOpen || sourcePickerOpen || nextVideoPopupVisible;
    }, [optionsMenuOpen, subtitlesMenuOpen, liveSyncMenuOpen, audioMenuOpen, speedMenuOpen, statisticsMenuOpen, castDevicesMenuOpen, sideDrawerOpen, buttonsMenuOpen, sourcePickerOpen, nextVideoPopupVisible]);
    const skipShortcutBlocked = optionsMenuOpen || subtitlesMenuOpen || liveSyncMenuOpen || audioMenuOpen || speedMenuOpen || statisticsMenuOpen || castDevicesMenuOpen || sideDrawerOpen || sourcePickerOpen;

    const closeMenus = React.useCallback(() => {
        closeOptionsMenu();
        closeSubtitlesMenu();
        closeLiveSyncMenu();
        closeAudioMenu();
        closeSpeedMenu();
        closeStatisticsMenu();
        closeCastDevicesMenu();
        closeSideDrawer();
        closeButtonsMenu();
        closeSourcePicker();
    }, [closeSourcePicker]);

    const castDevices = React.useMemo(() => {
        return playbackDevices
            .filter(({ type }) => type === 'chromecast' || type === 'tv')
            .sort((a, b) => a.type === b.type ? 0 : a.type === 'chromecast' ? -1 : 1);
    }, [playbackDevices]);
    const [castDevicesSearching, setCastDevicesSearching] = React.useState(false);
    const castDevicesLoading = platform.shell.active && (castDevicesSearching || (streamingServer.playbackDevices !== null && streamingServer.playbackDevices.type === 'Loading'));
    const { streamingUrl: castStreamingUrl } = usePlayOnDevice(player.selected?.stream ?? null);
    const shellCastSupported = platform.shell.active && castStreamingUrl !== null;
    const refreshCastDevices = React.useCallback(() => {
        if (platform.shell.active) {
            core.transport.dispatch({
                action: 'StreamingServer',
                args: {
                    action: 'RefreshPlaybackDevices',
                }
            });
        }
    }, [platform.shell.active]);
    React.useEffect(() => {
        if (castDevicesMenuOpen && platform.shell.active) {
            setCastDevicesSearching(true);
            refreshCastDevices();
            const interval = setInterval(refreshCastDevices, CAST_DEVICES_REFRESH_INTERVAL);
            const timeout = setTimeout(() => setCastDevicesSearching(false), CAST_DEVICES_REFRESH_INTERVAL);
            return () => {
                clearInterval(interval);
                clearTimeout(timeout);
                setCastDevicesSearching(false);
            };
        }
    }, [castDevicesMenuOpen, refreshCastDevices]);

    const onAudioTrackSelected = useAudio({
        player,
        video,
        settings,
        streamStateChanged,
        metaItem: metaItemContent,
    });

    const [actionHudEvent, setActionHudEvent] = React.useState(null);
    const [progressPillVisible, setProgressPillVisible] = React.useState(false);
    const progressPillTimerRef = React.useRef(null);
    const toggleProgressPill = React.useCallback(() => {
        if (progressPillTimerRef.current !== null) {
            clearTimeout(progressPillTimerRef.current);
            progressPillTimerRef.current = null;
        }
        setProgressPillVisible((prev) => {
            if (prev) return false;
            progressPillTimerRef.current = setTimeout(() => {
                progressPillTimerRef.current = null;
                setProgressPillVisible(false);
            }, 2500);
            return true;
        });
    }, []);
    React.useEffect(() => {
        return () => {
            if (progressPillTimerRef.current !== null) {
                clearTimeout(progressPillTimerRef.current);
                progressPillTimerRef.current = null;
            }
        };
    }, []);
    React.useEffect(() => {
        if (progressPillTimerRef.current !== null) {
            clearTimeout(progressPillTimerRef.current);
            progressPillTimerRef.current = null;
        }
        setProgressPillVisible(false);
    }, [video.state.stream]);
    const actionHudIdRef = React.useRef(0);
    const triggerActionHud = React.useCallback((type) => {
        actionHudIdRef.current += 1;
        setActionHudEvent({
            id: actionHudIdRef.current,
            type,
        });
    }, []);
    const onCaptionsToggle = React.useCallback((enabled) => {
        triggerActionHud(enabled ? 'captions-on' : 'captions-off');
    }, [triggerActionHud]);

    const {
        streamSubtitles,
        allSubtitleTracks,
        extraSubtitleTracks,
        selectedExtraSubtitleTrackId,
        subtitlesMenuProps,
        liveSyncMenuProps,
    } = useSubtitles({
        player,
        videoId: urlParams.videoId ?? null,
        seriesTitle: metaItemContent?.name,
        absoluteEpisode: activeVideo?.absoluteEpisode ?? activeVideo?.absoluteNumber ?? null,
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
    });

    const {
        canOverrideStyle,
        canResizeNativeSubtitles,
        useOwnStyle,
        onToggleStyle,
        menuOverrideProps,
    } = useNativeSubtitleStyle({
        platformShell: platform.shell,
        videoState: video.state,
        settings,
        setEmbeddedSubtitleStyleOverride: video.setEmbeddedSubtitleStyleOverride,
    });
    const secondarySubtitleTrack = React.useMemo(() => {
        if (!secondarySubtitleTrackId || !Array.isArray(allSubtitleTracks)) return null;
        const found = allSubtitleTracks.find((t) => t.id === secondarySubtitleTrackId) ?? null;
        return found && isDualSubtitleTrackSupported(found) ? found : null;
    }, [allSubtitleTracks, secondarySubtitleTrackId]);
    const dualSubtitle = useDualSubtitle({
        track: secondarySubtitleTrack,
        helperUrl,
        streamUrl: activeStreamUrl,
        autoSyncEnabled: Boolean(subtitlesMenuProps?.autoSyncEnabled),
        currentTimeMs: video.state.time,
        paused: video.state.paused,
        playbackSpeed: video.state.playbackSpeed,
        manualDelayMs: secondarySubtitleDelayMs,
    });
    const onSwapPrimaryAndDual = React.useCallback(() => {
        const currentPrimaryId = subtitlesMenuProps?.selectedSubtitlesTrackId || subtitlesMenuProps?.selectedExtraSubtitlesTrackId;
        const currentPrimaryTrack = currentPrimaryId && Array.isArray(allSubtitleTracks)
            ? allSubtitleTracks.find((t) => t.id === currentPrimaryId) ?? null
            : null;
        if (!currentPrimaryTrack || !secondarySubtitleTrack || !isDualSubtitleTrackSupported(currentPrimaryTrack)) {
            return;
        }
        if (secondarySubtitleTrack.embedded) {
            subtitlesMenuProps?.onSubtitlesTrackSelected?.(secondarySubtitleTrack);
        } else {
            subtitlesMenuProps?.onExtraSubtitlesTrackSelected?.(secondarySubtitleTrack);
        }
        setSecondarySubtitleTrackId(currentPrimaryTrack.id);
        setSecondarySubtitleDelayMs(0);
    }, [allSubtitleTracks, secondarySubtitleTrack, subtitlesMenuProps]);
    const playingOnExternalDevice = React.useRef(false);
    const { castToDevice, stopBeforeLocalPlay, isCasting } = useCastDevice(castStreamingUrl, streamingServer.casting, video, playingOnExternalDevice);
    const onCastDeviceSelected = (deviceId) => {
        castToDevice(deviceId);
        closeCastDevicesMenu();
    };
    const [error, setError] = React.useState(null);

    const VIDEO_SCALES = ['contain', 'cover', 'fill'];
    const VIDEO_SCALE_LABELS = { contain: t('PLAYER_SCALE_FIT'), cover: t('PLAYER_SCALE_CROP'), fill: t('PLAYER_SCALE_STRETCH') };

    const playbackSpeedHold = usePlaybackSpeedHold(routeFocused && !menusOpen, video.state.stream, video.state.playbackSpeed, video.setPlaybackSpeed, holdSpaceSpeed);
    const {
        start: startPlaybackSpeedHold,
        finish: finishPlaybackSpeedHold,
        releaseSpace,
        releaseGamepad,
        cancel: cancelPlaybackSpeedHold,
        isActive: isPlaybackSpeedHoldActive,
        consumeClick: consumePlaybackSpeedHoldClick,
    } = playbackSpeedHold;
    const detailsHold = React.useRef(null);
    const controlBarRef = React.useRef(null);

    const HOLD_DELAY = 400;

    const activeBingeGroup = player.selected?.stream?.behaviorHints?.bingeGroup ??
        (player.stream?.type === 'Ready' ? player.stream.content?.behaviorHints?.bingeGroup : null) ??
        null;
    // Prefer the loaded canonical metadata once available for metadata lookups.
    const activeStreamType = metaItemContent?.type ?? urlParams.type ?? null;
    const activeMetaTransportUrl = urlParams.metaTransportUrl ?? player.selected?.metaRequest?.base ?? null;
    const activeMetaId = metaItemContent?.id ?? urlParams.id ?? null;
    const sourcesVideoId = activeVideoId ?? (activeStreamType === 'movie' ? activeMetaId : null);
    const canChangeSource = !isEpg && Boolean(activeStreamType && activeMetaId && sourcesVideoId);
    const contentAdvisoryStreamKey = activeVideoId ?? player.selected?.stream?.url ?? video.state.stream;

    React.useEffect(() => {
        if (!settings.bingeWatching || !hasCurrentSelection || !video.state.loaded || activeStreamType !== 'series') return;
        const streamTransportUrl = player.selected?.streamRequest?.base ?? urlParams.streamTransportUrl;
        const addon = profile.addons.find((item) => item.transportUrl === streamTransportUrl);
        const meta = profile.addons.find((item) => item.transportUrl === activeMetaTransportUrl);
        if (addon && player.selected?.stream) rememberSource(profile.auth?.user?._id || 'guest',
            activeMetaId, addon.manifest.id, meta?.manifest.id ?? null, player.selected.stream);
    }, [settings.bingeWatching, hasCurrentSelection, video.state.loaded, activeStreamType, activeMetaId,
        activeMetaTransportUrl, urlParams.streamTransportUrl, profile, player.selected]);

    const currentStreamRef = React.useRef(video.state.stream);
    currentStreamRef.current = video.state.stream;

    React.useEffect(() => {
        setActionHudEvent(null);
    }, [video.state.stream]);

    const lastPlayPause = React.useRef(null);
    React.useEffect(() => {
        const previous = lastPlayPause.current;
        const paused = video.state.paused;
        lastPlayPause.current = routeFocused && video.state.loaded && typeof paused === 'boolean'
            ? { stream: video.state.stream, paused }
            : null;
        if (showPlayPauseHud && lastPlayPause.current && previous?.stream === video.state.stream &&
            previous?.paused !== paused) {
            triggerActionHud(paused ? 'paused' : 'playing');
        }
    }, [routeFocused, showPlayPauseHud, triggerActionHud, video.state.loaded, video.state.paused, video.state.stream]);

    const encodeStream = React.useCallback((stream) => core.transport.encodeStream(stream), [core.transport]);
    const navigateReplace = React.useCallback((path) => navigate(path, { replace: true }), [navigate]);

    const {
        preloadedReady: nextEpisodePreloadedReady,
        countdownSec: nextEpisodeCountdownSec,
        cancelCountdown: cancelNextEpisodeCountdown,
        navigateToNextVideo: handleNextVideoNavigation,
    } = useBingeTransition({
        isEpg,
        bingeWatching: settings.bingeWatching,
        nextVideo: player.nextVideo,
        remainingSec: !isEpg && nextVideoRemainingTime !== null ? nextVideoRemainingTime / 1000 : null,
        inOutro: !isEpg && (
            (outro !== null && video.state.time !== null && video.state.time >= outro) ||
            activeSkipAction?.type === 'outro' ||
            activeSkipAction?.type === 'postCredits'
        ),
        nextVideoPopupOpen: !isEpg && nextVideoPopupVisible,
        paused: video.state.paused === true || activeSkipAction?.type === 'postCredits',
        streamKey: video.state.stream,
        currentStream: player.selected?.stream ?? null,
        libraryBingeGroup: activeBingeGroup,
        streamTransportUrl: urlParams.streamTransportUrl,
        metaTransportUrl: activeMetaTransportUrl,
        streamType: activeStreamType,
        metaId: activeMetaId,
        encodeStream,
        toPath,
        onBeforeNextVideo: nextVideo,
        onNavigate: navigateReplace,
        onGoBack: goBack,
    });

    const episodeMinutes = Number.parseFloat(activeVideo?.runtime ?? metaItemContent?.runtime);
    const likelyShortExtra = !isEpg && activeStreamType === 'series' && episodeMinutes >= 10 &&
        video.state.duration > 0 && video.state.duration <= 180_000 && video.state.duration < episodeMinutes * 15_000;
    const onChangeSource = React.useCallback(() => {
        closeMenus();
        openSourcePicker();
    }, [closeMenus, openSourcePicker]);
    const onSelectSource = React.useCallback((path) => {
        closeSourcePicker();
        const targetPathname = path.split('?')[0];
        const selectedPath = toPath(player.selected?.stream?.deepLinks?.player ?? '').split('?')[0];
        if (targetPathname === pathname || targetPathname === selectedPath) return;
        const time = hasCurrentSelection && video.state.loaded && !likelyShortExtra && Number.isFinite(video.state.time)
            ? video.state.time : null;
        if (hasCurrentSelection && video.state.loaded && !likelyShortExtra) {
            timeChanged(video.state.time, video.state.duration, video.state.manifest?.name);
        }
        sourceSwitchRef.current = { pathname: targetPathname, previousSelection: player.selected, time, paused: video.state.paused };
        navigate(path, { replace: true });
    }, [closeSourcePicker, pathname, hasCurrentSelection, likelyShortExtra, navigate, player.selected, timeChanged,
        video.state.duration, video.state.loaded, video.state.manifest?.name, video.state.time, video.state.paused]);
    const shortNotice = React.useRef(null);
    React.useEffect(() => {
        if (!likelyShortExtra || shortNotice.current === video.state.stream) return;
        shortNotice.current = video.state.stream;
        toast.show({ type: 'warning', title: 'This source may be an opening or a sample',
            message: 'The file is under three minutes. Select another source for the full episode. Your episode progress is preserved.',
            timeout: 8500 });
    }, [likelyShortExtra, video.state.stream, toast]);

    const onEnded = React.useCallback(() => {
        if (likelyShortExtra) { goBack(); return; }
        ended();
        if (traktSessionRef.current.active) {
            const s = traktSessionRef.current;
            s.stopped = true;
            void scrobbleTrakt({
                helperBaseUrl: s.helperBaseUrl,
                token: s.token,
                action: 'stop',
                type: s.type,
                id: s.id,
                videoId: s.videoId,
                progress: 100,
                keepalive: true,
            });
        }

        if (isEpg) {
            return;
        }

        if (player.nextVideo !== null) {
            void handleNextVideoNavigation(player.nextVideo, profile.settings.bingeWatching, true);
        } else {
            goBack();
        }
    }, [isEpg, likelyShortExtra, player.nextVideo, profile.settings.bingeWatching, handleNextVideoNavigation, ended, goBack]);

    const onError = React.useCallback((error) => {
        console.error('Player', error);
        if (error.critical) {
            setError(error);
        } else {
            toast.show({
                type: 'error',
                title: t('ERROR'),
                message: t('PLAYER_VIDEO_ERROR_' + error.code, { defaultValue: error.message }),
                timeout: 3000
            });
        }
    }, [t, toast]);

    const onPlayRequested = React.useCallback(() => {
        setSeeking(false);
        if (stopBeforeLocalPlay()) return;
        playingOnExternalDevice.current = false;
        video.setPaused(false);
    }, []);

    const onPlayRequestedDebounced = React.useCallback(debounce(onPlayRequested, 200), []);

    const onPauseRequested = React.useCallback(() => {
        video.setPaused(true);
    }, []);

    const onPauseRequestedDebounced = React.useCallback(debounce(onPauseRequested, 200), []);
    const setVideoMuted = video.setMuted;
    const onMuteRequested = React.useCallback(() => {
        setVideoMuted(true);
        if (currentStreamRef.current !== null) {
            triggerActionHud('muted');
        }
    }, [setVideoMuted, triggerActionHud]);

    const onUnmuteRequested = React.useCallback(() => {
        setVideoMuted(false);
        if (currentStreamRef.current !== null) {
            triggerActionHud('unmuted');
        }
    }, [setVideoMuted, triggerActionHud]);

    const onVolumeChangeRequested = React.useCallback((volume) => {
        video.setVolume(volume);
    }, []);

    const onKeyboardSeekRequested = React.useCallback((offset) => {
        if (!canSeek) {
            return;
        }
        setImmersedDebounced.cancel();
        setImmersed(false);
        seekByKeyboard(offset);
    }, [canSeek, seekByKeyboard]);
    const overlayHidden = React.useMemo(() => {
        return keyboardSeekTime === null && immersed && !casting && video.state.paused !== null && !video.state.paused && !menusOpen;
    }, [keyboardSeekTime, immersed, casting, video.state.paused, menusOpen]);

    React.useEffect(() => {
        const shell = platform.shell;
        if (!shell.active || !shell.capabilities.idlePlaybackThrottle) return;
        // External captions can use the web playback clock to schedule cue changes.
        shell.send('playback-overlay-idle', Boolean(overlayHidden && !selectedExtraSubtitleTrackId && !secondarySubtitleTrackId));
        return () => shell.send('playback-overlay-idle', false);
    }, [platform.shell, overlayHidden, selectedExtraSubtitleTrackId, secondarySubtitleTrackId]);

    React.useEffect(() => {
        if (!video.state.manifest?.props.includes('subtitlesOffsetMinimum')) {
            return;
        }

        const videoContainerElement = video.containerRef.current;
        const controlBarElement = controlBarRef.current;
        if (!videoContainerElement || !controlBarElement) {
            return;
        }

        const updateSubtitlesOffsetMinimum = () => {
            const videoHeight = videoContainerElement.getBoundingClientRect().height;
            const controlBarHeight = overlayHidden ? 0 : controlBarElement.getBoundingClientRect().height;
            const offsetMinimum = videoHeight > 0 ? Math.ceil(controlBarHeight / videoHeight * 100) : 0;
            video.setSubtitlesOffsetMinimum(offsetMinimum);
        };

        updateSubtitlesOffsetMinimum();

        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', updateSubtitlesOffsetMinimum);
            return () => window.removeEventListener('resize', updateSubtitlesOffsetMinimum);
        }

        const resizeObserver = new ResizeObserver(updateSubtitlesOffsetMinimum);
        resizeObserver.observe(videoContainerElement);
        resizeObserver.observe(controlBarElement);
        return () => resizeObserver.disconnect();
    }, [overlayHidden, video.state.manifest, video.setSubtitlesOffsetMinimum]);

    const onPlaybackSpeedChanged = React.useCallback((speed) => {
        video.setPlaybackSpeed(speed);
        streamStateChanged({ playbackSpeed: speed });
    }, [video.setPlaybackSpeed, streamStateChanged]);

    const onVideoScaleChanged = React.useCallback(() => {
        const currentScale = video.state.videoScale || 'contain';
        const currentIndex = VIDEO_SCALES.indexOf(currentScale);
        const nextScale = VIDEO_SCALES[(currentIndex + 1) % VIDEO_SCALES.length];
        video.setVideoScale(nextScale);
        streamStateChanged({ videoScale: nextScale });
    }, [video.state.videoScale, video.setVideoScale, streamStateChanged]);

    const onNextVideoRequested = React.useCallback(() => {
        if (isEpg) {
            return;
        }

        if (player.nextVideo !== null) {
            cancelKeyboardSeek();
            void handleNextVideoNavigation(player.nextVideo, profile.settings.bingeWatching, false);
        }
    }, [player.nextVideo, isEpg, handleNextVideoNavigation, profile.settings.bingeWatching, cancelKeyboardSeek]);

    const onDismissNextVideoPopup = React.useCallback(() => {
        cancelNextEpisodeCountdown();
        setNextVideoPopupDismissal({ stream: video.state.stream, programId: currentEpgVideo?.id });
    }, [cancelNextEpisodeCountdown, video.state.stream, currentEpgVideo?.id]);

    const onVideoClick = React.useCallback(() => {
        if (video.state.paused !== null && !consumePlaybackSpeedHoldClick()) {
            if (video.state.paused) {
                onPlayRequestedDebounced();
            } else {
                onPauseRequestedDebounced();
            }
        }
    }, [video.state.paused, consumePlaybackSpeedHoldClick, onPlayRequestedDebounced, onPauseRequestedDebounced]);

    const onVideoDoubleClick = React.useCallback(() => {
        onPlayRequestedDebounced.cancel();
        onPauseRequestedDebounced.cancel();
        toggleFullscreen();
    }, [toggleFullscreen]);

    const onContainerMouseDown = React.useCallback((event) => {
        if (!event.nativeEvent.optionsMenuClosePrevented) {
            closeOptionsMenu();
        }
        if (!event.nativeEvent.subtitlesMenuClosePrevented) {
            closeSubtitlesMenu();
        }
        if (!event.nativeEvent.liveSyncMenuClosePrevented) {
            closeLiveSyncMenu();
        }
        if (!event.nativeEvent.audioMenuClosePrevented) {
            closeAudioMenu();
        }
        if (!event.nativeEvent.speedMenuClosePrevented) {
            closeSpeedMenu();
        }
        if (!event.nativeEvent.statisticsMenuClosePrevented) {
            closeStatisticsMenu();
        }
        if (!event.nativeEvent.castDevicesMenuClosePrevented) {
            closeCastDevicesMenu();
        }

        closeSideDrawer();
    }, []);

    const lastImmerseResetRef = React.useRef(0);
    const onContainerMouseMove = React.useCallback(() => {
        const now = performance.now();
        if (now - lastImmerseResetRef.current < 250) {
            return;
        }
        lastImmerseResetRef.current = now;
        setImmersed(false);
        if (!barPressed.current) {
            setImmersedDebounced(true);
        }
    }, []);

    const onContainerMouseLeave = React.useCallback(() => {
        lastImmerseResetRef.current = 0;
        setImmersedDebounced.cancel();
        setImmersed(true);
    }, []);

    const onBarMouseDown = React.useCallback((event) => {
        if (event.button !== 0) return;

        barPressed.current = true;
        setImmersedDebounced.cancel();
        setImmersed(false);
    }, []);

    const onPlayPause = React.useCallback(() => {
        if (!menusOpen && !nextVideoPopupVisible && video.state.paused !== null) {
            if (video.state.paused) {
                onPlayRequested();
                setSeeking(false);
            } else {
                onPauseRequested();
            }
        }
    }, [menusOpen, nextVideoPopupVisible, video.state.paused]);

    const onSeekPrev = React.useCallback((event) => {
        if (canSeek && !menusOpen && !nextVideoPopupVisible && video.state.time !== null) {
            const seekDuration = event?.shiftKey ? settings.seekShortTimeDuration : settings.seekTimeDuration;
            const seekTime = video.state.time - seekDuration;
            setSeeking(true);
            onSeekRequested(Math.max(seekTime, 0));
        }
    }, [canSeek, menusOpen, nextVideoPopupVisible, video.state.time]);

    const onSeekNext = React.useCallback((event) => {
        if (canSeek && !menusOpen && !nextVideoPopupVisible && video.state.time !== null) {
            const seekDuration = event?.shiftKey ? settings.seekShortTimeDuration : settings.seekTimeDuration;
            setSeeking(true);
            onSeekRequested(video.state.time + seekDuration);
        }
    }, [canSeek, menusOpen, nextVideoPopupVisible, video.state.time]);

    const onVolumeUp = React.useCallback(() => {
        if (!menusOpen && !nextVideoPopupVisible && video.state.volume !== null) {
            onVolumeChangeRequested(Math.min(video.state.volume + 5, 200));
        }
    }, [menusOpen, nextVideoPopupVisible, video.state.volume]);

    const onVolumeDown = React.useCallback(() => {
        if (!menusOpen && !nextVideoPopupVisible && video.state.volume !== null) {
            onVolumeChangeRequested(Math.max(video.state.volume - 5, 0));
        }
    }, [menusOpen, nextVideoPopupVisible, video.state.volume]);

    const onGamepadSeekAndVol = React.useCallback((axis) => {
        switch(axis) {
            case 'left': {
                onSeekPrev();
                break;
            }
            case 'right': {
                onSeekNext();
                break;
            }
            case 'up': {
                onVolumeUp();
                break;
            }
            case 'down': {
                onVolumeDown();
                break;
            }
        }
    }, [onSeekPrev, onSeekNext, onVolumeUp, onVolumeDown]);

    useContentGamepadNavigation(playerRef, `${GAMEPAD_HANDLER_ID}-menu`, menusOpen);

    const wakePlayerOverlay = React.useCallback(() => {
        setImmersed(false);
        setImmersedDebounced(true);
    }, []);

    const adjustSubtitlesDelay = (delta) => {
        if (typeof subtitlesMenuProps?.onExtraSubtitlesDelayChanged !== 'function') return;
        const currentDelay = subtitlesMenuProps.extraSubtitlesDelay ?? 0;
        const nextDelay = delta === null ? 0 : currentDelay + delta;
        subtitlesMenuProps.onExtraSubtitlesDelayChanged(nextDelay);
        const sign = nextDelay > 0 ? '+' : '';
        toast.show({
            type: 'info',
            title: `Subtitles delay: ${sign}${(nextDelay / 1000).toFixed(2)}s`,
            timeout: 1500,
        });
    };

    const playerGamepadRef = React.useRef({});
    playerGamepadRef.current = {
        onPlayPause: () => {
            onPlayPause();
            wakePlayerOverlay();
        },
        onBack: () => {
            const openDialog = document.querySelector('dialog[open]');
            if (openDialog && typeof openDialog.close === 'function') {
                emitGamepadFeedback('back');
                openDialog.close();
                return;
            }
            if (menusOpen) {
                emitGamepadFeedback('back');
                closeMenus();
            } else {
                emitGamepadFeedback('back', { silent: true });
                goBack();
            }
        },
        onFullscreen: () => toggleFullscreen(),
        onSeekPrev: () => {
            if (menusOpen) return;
            emitGamepadFeedback('move', { silent: true });
            onSeekPrev();
            wakePlayerOverlay();
        },
        onSeekNext: () => {
            if (menusOpen) return;
            emitGamepadFeedback('move', { silent: true });
            onSeekNext();
            wakePlayerOverlay();
        },
        onAnalogRight: (axis) => {
            if (menusOpen) return;
            onGamepadSeekAndVol(axis);
            wakePlayerOverlay();
        },
        onSubtitles: () => {
            if (subtitlesMenuOpen) {
                closeSubtitlesMenu();
            } else {
                closeMenus();
                toggleSubtitlesMenu();
            }
        },
        onAudio: () => {
            if (audioMenuOpen) {
                closeAudioMenu();
            } else if (video.state?.audioTracks?.length > 0) {
                closeMenus();
                toggleAudioMenu();
            }
        },
        onSideDrawer: () => {
            if (sideDrawerOpen) {
                closeSideDrawer();
            } else if (player.metaItem?.type === 'Ready') {
                closeMenus();
                toggleSideDrawer();
            }
        },
        onSpeed: () => {
            if (speedMenuOpen) {
                closeSpeedMenu();
            } else if (video.state.playbackSpeed !== null) {
                closeMenus();
                toggleSpeedMenu();
            }
        },
        onSourcePicker: () => {
            if (sourcePickerOpen) {
                closeSourcePicker();
            } else if (canChangeSource) {
                onChangeSource();
            }
        },
        onSubtitlesDelayMinus: () => adjustSubtitlesDelay(-250),
        onSubtitlesDelayPlus: () => adjustSubtitlesDelay(250),
        onSubtitlesDelayReset: () => adjustSubtitlesDelay(null),
        onLiveSync: () => {
            if (liveSyncMenuOpen) {
                closeLiveSyncMenu();
            } else if (typeof subtitlesMenuProps?.onOpenLiveSync === 'function') {
                subtitlesMenuProps.onOpenLiveSync();
            }
        },
        onVideoScale: () => {
            if (!menusOpen && video.state.videoScale !== null) {
                onVideoScaleChanged();
            }
        },
        onNextEpisode: () => {
            if (!isEpg && player.nextVideo) {
                onNextVideoRequested();
            }
        },
        onMute: () => {
            if (!menusOpen) {
                video.state.muted === true ? onUnmuteRequested() : onMuteRequested();
                wakePlayerOverlay();
            }
        },
        onPlaybackAnalog: (dir) => {
            onGamepadSeekAndVol(dir);
            wakePlayerOverlay();
        },
        onPlaybackConfirm: () => {
            if (activeSkipAction !== null) {
                emitGamepadFeedback('confirm', { silent: true });
                triggerSkipSegment();
            } else {
                emitGamepadFeedback('toggle', { silent: true });
                onPlayPause();
                wakePlayerOverlay();
            }
        },
        onPlaybackSpeedHoldStart: () => {
            if (!menusOpen) startPlaybackSpeedHold('gamepad');
        },
        onPlaybackConfirmUp: () => {
            releaseGamepad(() => playerGamepadRef.current.onPlaybackConfirm?.());
        },
        onSeekNextUp: () => {
            releaseGamepad(() => playerGamepadRef.current.onSeekNext?.());
        },
    };

    React.useEffect(() => {
        if (!routeFocused || !gamepad) return;

        const bindings = [
            ['buttonA', () => playerGamepadRef.current.onPlaybackSpeedHoldStart?.()],
            ['buttonA:up', () => playerGamepadRef.current.onPlaybackConfirmUp?.()],
            ['buttonX', () => {
                emitGamepadFeedback('toggle', { silent: true });
                playerGamepadRef.current.onPlayPause?.();
            }],
            ['buttonStart', () => {
                emitGamepadFeedback('toggle', { silent: true });
                playerGamepadRef.current.onPlayPause?.();
            }],
            ['buttonB', () => playerGamepadRef.current.onBack?.()],
            ['buttonY', () => playerGamepadRef.current.onFullscreen?.()],
            ['buttonLT', () => playerGamepadRef.current.onSeekPrev?.()],
            ['buttonRT', () => playerGamepadRef.current.onPlaybackSpeedHoldStart?.()],
            ['buttonRT:up', () => playerGamepadRef.current.onSeekNextUp?.()],
            ['buttonL2', () => playerGamepadRef.current.onSubtitles?.()],
            ['buttonR2', () => playerGamepadRef.current.onAudio?.()],
            ['buttonSelect', () => playerGamepadRef.current.onSideDrawer?.()],
            ['buttonL3', () => playerGamepadRef.current.onMute?.()],
            ['buttonR3', () => playerGamepadRef.current.onSourcePicker?.()],
            ['select+buttonLT', () => playerGamepadRef.current.onSubtitlesDelayMinus?.()],
            ['select+buttonRT', () => playerGamepadRef.current.onSubtitlesDelayPlus?.()],
            ['select+buttonB', () => playerGamepadRef.current.onSubtitlesDelayReset?.()],
            ['select+buttonL2', () => playerGamepadRef.current.onLiveSync?.()],
            ['select+buttonR2', () => playerGamepadRef.current.onSpeed?.()],
            ['select+buttonA', () => playerGamepadRef.current.onSourcePicker?.()],
            ['select+buttonY', () => playerGamepadRef.current.onVideoScale?.()],
            ['select+buttonStart', () => playerGamepadRef.current.onNextEpisode?.()],
            ['analog', (dir) => playerGamepadRef.current.onPlaybackAnalog?.(dir)],
            ['analogRight', (axis) => playerGamepadRef.current.onAnalogRight?.(axis)],
        ];

        for (const [event, handler] of bindings) {
            gamepad.on(event, GAMEPAD_HANDLER_ID, handler);
        }

        return () => {
            for (const [event] of bindings) {
                gamepad.off(event, GAMEPAD_HANDLER_ID);
            }
        };
    }, [gamepad, routeFocused]);

    React.useEffect(() => {
        if (!menusOpen) {
            if (document.activeElement instanceof HTMLElement && playerRef.current?.contains(document.activeElement)) {
                document.activeElement.blur();
            }
            return;
        }

        const focusSelector = '[tabindex]:not([data-focus-guard]):not([data-gamepad-skip]), button:not([disabled]):not([tabindex="-1"]):not([data-focus-guard]):not([data-gamepad-skip])';
        const isElementVisible = (el) => el.checkVisibility?.({ visibilityProperty: true }) ?? true;

        const timer = setTimeout(() => {
            const modals = Array.from(document.querySelectorAll('.modals-container')).filter((m) => m.children.length > 0);
            let scope = modals[modals.length - 1] ?? null;

            if (!scope && playerRef.current) {
                const overlays = Array.from(
                    playerRef.current.querySelectorAll('[class*="menu-layer"], [class*="side-drawer-layer"], [role="dialog"]')
                );
                for (let i = overlays.length - 1; i >= 0; i--) {
                    const overlay = overlays[i];
                    const rect = overlay.getBoundingClientRect();
                    if (isElementVisible(overlay) && rect.width > 0 && rect.height > 0 &&
                        Array.from(overlay.querySelectorAll(focusSelector)).some(isElementVisible)) {
                        scope = overlay;
                        break;
                    }
                }
            }

            if (!scope) return;

            const focusables = Array.from(scope.querySelectorAll(focusSelector)).filter(isElementVisible);
            if (focusables.length === 0) return;

            const preferred = focusables.find((el) => el.matches('.selected, [aria-selected="true"], [class*="active"]')) ?? focusables[0];
            preferred.focus({ focusVisible: true });
            preferred.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }, 60);

        return () => clearTimeout(timer);
    }, [menusOpen, subtitlesMenuOpen, audioMenuOpen, speedMenuOpen, sideDrawerOpen, optionsMenuOpen, castDevicesMenuOpen, liveSyncMenuOpen, sourcePickerOpen]);

    const traktInfo = profile.auth?.user?.trakt;
    const traktToken = traktInfo && typeof traktInfo.access_token === 'string' &&
        (Date.now() / 1000) < ((traktInfo.created_at || 0) + (traktInfo.expires_in || 0))
        ? traktInfo.access_token
        : null;
    const traktSessionRef = React.useRef({
        active: false,
        stopped: false,
        lastAction: null,
        helperBaseUrl: helperUrl,
        token: traktToken,
        type: urlParams.type,
        id: urlParams.id,
        videoId: urlParams.videoId,
        progress: 0,
    });
    const currentProgressPct = typeof video.state.time === 'number' && typeof video.state.duration === 'number' && video.state.duration > 0
        ? Math.max(0, Math.min(100, (video.state.time / video.state.duration) * 100))
        : 0;
    traktSessionRef.current.helperBaseUrl = helperUrl;
    traktSessionRef.current.token = traktToken;
    traktSessionRef.current.type = urlParams.type;
    traktSessionRef.current.id = urlParams.id;
    traktSessionRef.current.videoId = urlParams.videoId;
    if (video.state.loaded && currentProgressPct > 0) {
        traktSessionRef.current.progress = currentProgressPct;
    }

    React.useEffect(() => {
        const s = traktSessionRef.current;
        const sessionType = urlParams.type;
        const sessionId = urlParams.id;
        const sessionVideoId = urlParams.videoId;
        const sessionToken = traktToken;
        s.active = false;
        s.stopped = false;
        s.lastAction = null;
        s.progress = 0;
        return () => {
            if (s.active && !s.stopped && sessionToken) {
                s.stopped = true;
                void scrobbleTrakt({
                    helperBaseUrl: s.helperBaseUrl,
                    token: sessionToken,
                    action: 'stop',
                    type: sessionType,
                    id: sessionId,
                    videoId: sessionVideoId,
                    progress: s.progress,
                    keepalive: true,
                });
            }
        };
    }, [urlParams.type, urlParams.id, urlParams.videoId, traktToken]);

    React.useEffect(() => {
        if (!traktToken || isEpg || likelyShortExtra || !hasCurrentSelection || !video.state.loaded || video.state.paused === null) {
            return;
        }
        const s = traktSessionRef.current;
        const action = video.state.paused ? 'pause' : 'start';
        if (s.lastAction === action) return;
        s.active = true;
        s.stopped = false;
        s.lastAction = action;
        void scrobbleTrakt({
            helperBaseUrl: helperUrl,
            token: traktToken,
            action,
            type: urlParams.type,
            id: urlParams.id,
            videoId: urlParams.videoId,
            progress: s.progress,
        });
    }, [traktToken, helperUrl, isEpg, likelyShortExtra, hasCurrentSelection, video.state.loaded, video.state.paused, urlParams.type, urlParams.id, urlParams.videoId]);

    const resumeToken = queryParams.has('resume') ? traktToken : null;
    const [bookmarkResult, setBookmarkResult] = React.useState(null);
    const appliedBookmark = React.useRef(null);
    const bookmarkKey = JSON.stringify([profile.auth?.user?._id, urlParams.type, urlParams.id, urlParams.videoId]);
    React.useEffect(() => {
        if (!resumeToken) return;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(1800)]);
        readTraktBookmark(resumeToken, urlParams.type, urlParams.id, urlParams.videoId, signal, helperUrl).then((item) => {
            if (!controller.signal.aborted) setBookmarkResult({ key: bookmarkKey, item });
        });
        return () => controller.abort();
    }, [resumeToken, bookmarkKey, urlParams.type, urlParams.id, urlParams.videoId, helperUrl]);
    const waitingForBookmark = Boolean(resumeToken && bookmarkResult?.key !== bookmarkKey);
    const previousLibraryState = React.useRef(null);
    React.useEffect(() => {
        const bookmark = bookmarkResult?.key === bookmarkKey && bookmarkResult.item;
        if (!resumeToken || !bookmark || !video.state.loaded || !video.state.duration ||
            ((video.state.time || 0) > 2500 && !previousLibraryState.current?.timeOffset) || likelyShortExtra || appliedBookmark.current === bookmarkResult || !hasCurrentSelection) return;
        appliedBookmark.current = bookmarkResult;
        const saved = previousLibraryState.current;
        const modified = saved?.lastWatched || saved?.mtime;
        const localTimestamp = typeof modified === 'number' ? modified : Date.parse(modified);
        if (saved?.video_id === urlParams.videoId && saved?.timeOffset > 0 &&
            (!Number.isFinite(localTimestamp) || localTimestamp >= Date.parse(bookmark.paused_at))) return;
        video.setTime(Math.round(video.state.duration * bookmark.progress / 100));
    }, [resumeToken, bookmarkResult, bookmarkKey, video.state.loaded, video.state.duration, likelyShortExtra, hasCurrentSelection, urlParams.videoId, video.setTime]);
    const [torrentMetadataTimedOutFor, setTorrentMetadataTimedOutFor] = React.useState(null);
    const torrentMetadataTimedOut = torrentMetadataTimedOutFor === player.selected;
    const {
        activeAdvisory,
        clearActiveAdvisory,
    } = useContentAdvisory({
        streamKey: contentAdvisoryStreamKey,
        videoId: activeVideoId,
        type: activeStreamType,
        imdbId: activeMetaId,
        loadedMeta: metaItemContent,
        loaded: video.state.loaded,
        paused: video.state.paused,
        hasError: error !== null,
        disabled: isEpg,
    });
    const waitingForTorrentEpisode = !torrentMetadataTimedOut && player.metaItem?.type === 'Loading' &&
        !casting && streamingServer.baseUrl !== null &&
        player.selected?.streamRequest?.path?.type === 'series' &&
        typeof player.selected.stream.infoHash === 'string' && !/^https?:/i.test(player.selected.stream.url || '') &&
        (player.selected.stream.fileIdx === null || typeof player.selected.stream.fileIdx === 'undefined') &&
        !player.selected.stream.fileMustInclude?.length;

    React.useEffect(() => {
        if (!waitingForTorrentEpisode) return;
        const timeout = setTimeout(() => setTorrentMetadataTimedOutFor(player.selected), TORRENT_METADATA_TIMEOUT_MS);
        return () => clearTimeout(timeout);
    }, [player.selected, waitingForTorrentEpisode]);

    // The selected route owns playback even when core re-resolves the stream.
    const loadedPlaybackKey = React.useRef(null);
    const playbackKey = JSON.stringify([
        urlParams.stream, urlParams.videoId, urlParams.streamTransportUrl, forceTranscoding, casting,
    ]);
    React.useEffect(() => {
        if (loadedPlaybackKey.current === playbackKey) return;
        const sourceSwitch = sourceSwitchRef.current?.pathname === pathname ? sourceSwitchRef.current : null;
        if (sourceSwitch && sourceSwitch.previousSelection === player.selected) return;
        if (loadedPlaybackKey.current !== null) {
            loadedPlaybackKey.current = null;
            video.unload();
        }
        if (hasCurrentSelection && player.selected && player.stream?.type === 'Ready' && streamingServer.settings?.type !== 'Loading' && !waitingForTorrentEpisode) {
            loadedPlaybackKey.current = playbackKey;
            window.sourceLoad?.();
            sourceSwitchRef.current = null;
            pendingSeek.current = null;
            setError(null);
            cancelKeyboardSeek();
            previousLibraryState.current = { ...player.libraryItem?.state, mtime: player.libraryItem?._mtime };
            video.load({
                diskCacheSourceUrl: !casting && !isEpg &&
                    ['127.0.0.1', 'localhost'].includes(window.location.hostname) &&
                    /^https?:\/\/(?:localhost|127\.0\.0\.1):1147[012]\/?$/.test(streamingServer.selected?.transportUrl || '') ?
                    player.selected.stream.url : null,
                stream: {
                    ...player.stream.content,
                    subtitles: streamSubtitles
                },
                autoplay: sourceSwitch?.paused !== true,
                time: sourceSwitch?.time ?? (!isEpg && player.libraryItem !== null &&
                    player.selected.streamRequest !== null &&
                    player.selected.streamRequest.path !== null &&
                    player.libraryItem.state.video_id === player.selected.streamRequest.path.id ?
                    player.libraryItem.state.timeOffset
                    :
                    0),
                forceTranscoding: forceTranscoding || casting,
                maxAudioChannels: settings.surroundSound ? 32 : 2,
                audioPassthrough: platform.shell.capabilities.audioPassthrough ? settings.audioPassthrough : undefined,
                hardwareDecoding: settings.hardwareDecoding,
                assSubtitlesStyling: settings.assSubtitlesStyling,
                gpuVideoProcessing: settings.gpuVideoProcessing && platform.shell.capabilities.gpuVideoProcessing,
                videoMode: settings.videoMode,
                platform: platform.name,
                streamingServerURL: streamingServer.baseUrl ?
                    casting ?
                        streamingServer.baseUrl
                        :
                        streamingServer.selected.transportUrl
                    :
                    null,
                // A direct addon URL identifies the chosen file. Episode lookup would
                // replace it with a guessed torrent member in stremio-video.
                seriesInfo: /^https?:/.test(player.selected.stream.url || '') ? null :
                    player.seriesInfo ?? (() => {
                        const match = /:(\d+):(\d+)$/.exec(activeVideoId || '');
                        return match ? { season: Number(match[1]), episode: Number(match[2]) } : null;
                    })(),
                mediaTitle: player.title,
            }, {
                chromecastTransport: services.chromecast.active ? services.chromecast.transport : null,
                shellTransport: platform.shell.active ? platform.shell : null,
            });
        }
    }, [playbackKey, pathname, streamingServer.baseUrl, player.selected, player.stream, streamSubtitles, forceTranscoding, casting, cancelKeyboardSeek, waitingForTorrentEpisode, waitingForBookmark, hasCurrentSelection]);

    React.useEffect(() => {
        if (seeking || likelyShortExtra || !hasCurrentSelection || video.state.time === null ||
            loadedPlaybackKey.current !== playbackKey) return;
        const pending = pendingSeek.current;
        if (pending && performance.now() < pending.expiresAt && Math.abs(video.state.time - pending.target) > 2000) return;
        pendingSeek.current = null;
        timeChanged(video.state.time, video.state.duration, video.state.manifest?.name);
    }, [video.state.time, video.state.duration, video.state.manifest, seeking, likelyShortExtra, hasCurrentSelection, playbackKey, timeChanged]);

    React.useEffect(() => {
        if (playingOnExternalDevice.current && video.state.paused === false) {
            onPauseRequested();
        } else if (video.state.paused !== null) {
            pausedChanged(video.state.paused);
        }
    }, [video.state.paused]);

    React.useEffect(() => {
        videoParamsChanged(video.state.videoParams);
    }, [video.state.videoParams]);

    React.useEffect(() => {
        if (!isCasting()) playingOnExternalDevice.current = false;
    }, [video.state.stream, isCasting]);

    React.useEffect(() => {
        if (video.state.stream === null || !video.state.manifest?.props.includes('videoScale')) {
            return;
        }

        video.setVideoScale(player.streamState?.videoScale ?? 'contain');
    }, [player.streamState?.videoScale, video.state.manifest, video.state.stream, video.setVideoScale]);

    React.useEffect(() => {
        if (video.state.manifest?.props.includes('mediaTitle')) {
            video.setMediaTitle(player.title);
        }
    }, [player.title, video.state.manifest, video.setMediaTitle]);

    React.useEffect(() => {
        const speed = player.streamState?.playbackSpeed;
        if (video.state.stream === null || !video.state.manifest?.props.includes('playbackSpeed') || typeof speed !== 'number') {
            return;
        }

        video.setPlaybackSpeed(speed);
    }, [player.streamState?.playbackSpeed, video.state.manifest, video.state.stream, video.setPlaybackSpeed]);

    React.useEffect(() => {
        if (!Array.isArray(video.state.audioTracks) || video.state.audioTracks.length === 0) {
            closeAudioMenu();
        }
    }, [video.state.audioTracks]);

    React.useEffect(() => {
        if (video.state.playbackSpeed === null) {
            closeSpeedMenu();
        }
    }, [video.state.playbackSpeed]);

    React.useEffect(() => {
        const toastFilter = (item) => item?.dataset?.type === 'CoreEvent';
        toast.addFilter(toastFilter);
        const onCastStateChange = () => {
            setCasting(services.chromecast.active && services.chromecast.transport.getCastState() === cast.framework.CastState.CONNECTED);
        };
        const onChromecastServiceStateChange = () => {
            onCastStateChange();
            if (services.chromecast.active) {
                services.chromecast.transport.on(
                    cast.framework.CastContextEventType.CAST_STATE_CHANGED,
                    onCastStateChange
                );
            }
        };
        const onCoreEvent = (name) => {
            if (name === 'PlayingOnDevice') {
                playingOnExternalDevice.current = true;
                onPauseRequested();
            }
        };
        services.chromecast.on('stateChanged', onChromecastServiceStateChange);
        core.on('event', onCoreEvent);
        onChromecastServiceStateChange();
        return () => {
            toast.removeFilter(toastFilter);
            services.chromecast.off('stateChanged', onChromecastServiceStateChange);
            core.off('event', onCoreEvent);
            if (services.chromecast.active) {
                services.chromecast.transport.off(
                    cast.framework.CastContextEventType.CAST_STATE_CHANGED,
                    onCastStateChange
                );
            }
        };
    }, []);

    React.useEffect(() => {
        if (settings.pauseOnMinimize && (platform.shell.state.windowClosed || platform.shell.state.windowHidden)) {
            onPauseRequested();
        }
    }, [settings.pauseOnMinimize, platform.shell.state.windowClosed, platform.shell.state.windowHidden]);

    React.useEffect(() => {
        if (video.state.stream === null || typeof player?.title !== 'string') {
            discordTimestamps.current = EMPTY_DISCORD_TIMESTAMPS;
            discord.setActivity(null);
            return;
        }

        const { activity, timestamps } = getPlaybackDiscordActivity({
            title: player.title,
            image: metaItemContent?.poster || metaItemContent?.background || null,
            paused: video.state.paused,
            time: video.state.time,
            duration: video.state.duration,
            timestamps: discordTimestamps.current,
        });

        discordTimestamps.current = timestamps;
        discord.setActivity(activity);
    }, [discord.setActivity, player?.title, metaItemContent, video.state.duration, video.state.paused, video.state.stream, video.state.time]);

    React.useEffect(() => {
        return () => {
            discord.setActivity(null);
        };
    }, [discord.setActivity]);

    useMediaSession(video.state, player, fullscreen, onPlayRequested, onPauseRequested, onNextVideoRequested);

    React.useEffect(() => {
        const onMediaKey = (action) => {
            switch (action) {
                case 'play-pause':
                    if (video.state.paused !== null) {
                        video.state.paused ? onPlayRequested() : onPauseRequested();
                    }
                    break;
                case 'play':
                    onPlayRequested();
                    break;
                case 'pause':
                    onPauseRequested();
                    break;
                case 'next-track':
                    if (!isEpg && player.nextVideo !== null) {
                        video.setTime(0);
                        onNextVideoRequested();
                    }
                    break;
            }
        };
        platform.shell.on('media-key', onMediaKey);
        return () => platform.shell.off('media-key', onMediaKey);
    }, [isEpg, video.state.paused, player.nextVideo, onPlayRequested, onPauseRequested, onNextVideoRequested]);

    useShortcut('seekForward', React.useCallback((combo) => {
        const seekDuration = combo === 1 ? settings.seekShortTimeDuration : settings.seekTimeDuration;
        onKeyboardSeekRequested(seekDuration);
    }, [settings.seekShortTimeDuration, settings.seekTimeDuration, onKeyboardSeekRequested]), !menusOpen && canSeek);

    useShortcut('seekBackward', React.useCallback((combo) => {
        const seekDuration = combo === 1 ? settings.seekShortTimeDuration : settings.seekTimeDuration;
        onKeyboardSeekRequested(-seekDuration);
    }, [settings.seekShortTimeDuration, settings.seekTimeDuration, onKeyboardSeekRequested]), !menusOpen && canSeek);

    useShortcut('mute', React.useCallback(() => {
        video.state.muted === true ? onUnmuteRequested() : onMuteRequested();
    }, [onMuteRequested, onUnmuteRequested, video.state.muted]), !menusOpen);

    useShortcut('volume', React.useCallback((combo) => {
        if (video.state.volume !== null) {
            const maxVolume = 200;
            const volume = combo === 0 ? Math.min(video.state.volume + 5, maxVolume) : Math.max(video.state.volume - 5, 0);
            onVolumeChangeRequested(volume);
        }
    }, [onVolumeChangeRequested, video.state.volume, platform.shell.active]), routeFocused && !menusOpen);

    useShortcut('audioMenu', React.useCallback(() => {
        closeMenus();
        if (video.state?.audioTracks?.length > 0) {
            toggleAudioMenu();
        }
    }, [closeMenus, video.state?.audioTracks?.length, toggleAudioMenu]));

    useShortcut('infoMenu', React.useCallback(() => {
        closeMenus();
        if (player.metaItem?.type === 'Ready') {
            toggleSideDrawer();
        }
    }, [closeMenus, player.metaItem?.type, toggleSideDrawer]));

    useShortcut('speedMenu', React.useCallback(() => {
        closeMenus();
        if (video.state.playbackSpeed !== null) {
            toggleSpeedMenu();
        }
    }, [closeMenus, video.state.playbackSpeed, toggleSpeedMenu]));

    useShortcut('speed', React.useCallback((combo) => {
        if (video.state.playbackSpeed !== null) {
            const speed = combo === 0 ? Math.max(video.state.playbackSpeed - 0.25, 0.25) : Math.min(video.state.playbackSpeed + 0.25, 2);
            onPlaybackSpeedChanged(speed);
        }
    }, [video.state.playbackSpeed, onPlaybackSpeedChanged]), !menusOpen);

    useShortcut('videoScale', onVideoScaleChanged, !menusOpen && video.state.videoScale !== null);

    const statisticsMenuAvailable = typeof statistics.infoHash === 'string';

    const finishDetailsHold = React.useCallback(() => {
        const hold = detailsHold.current;
        if (hold === null) return null;

        detailsHold.current = null;
        if (hold.phase === 'pending') {
            clearTimeout(hold.timer);
        } else {
            closeStatisticsMenu();
        }
        return hold.phase;
    }, [closeStatisticsMenu]);

    const releaseDetailsHold = React.useCallback(() => {
        if (finishDetailsHold() !== 'pending') return;

        closeMenus();
        if (statisticsMenuAvailable) {
            toggleStatisticsMenu();
        }
    }, [finishDetailsHold, closeMenus, statisticsMenuAvailable, toggleStatisticsMenu]);

    useShortcut('statisticsMenu', React.useCallback(() => {
        if (detailsHold.current !== null || isPlaybackSpeedHoldActive()) return;

        const hold = { phase: 'pending', timer: null };
        hold.timer = setTimeout(() => {
            hold.phase = 'held';
            hold.timer = null;
            if (statisticsMenuAvailable) {
                closeMenus();
                openStatisticsMenu();
            }
        }, HOLD_DELAY);
        detailsHold.current = hold;
    }, [statisticsMenuAvailable, closeMenus, openStatisticsMenu, isPlaybackSpeedHoldActive]), routeFocused);

    useShortcut('playNext', React.useCallback(() => {
        closeMenus();
        if (!isEpg && player.nextVideo !== null) {
            void handleNextVideoNavigation(player.nextVideo, false, false);
        }
    }, [isEpg, closeMenus, player.nextVideo, handleNextVideoNavigation]));

    useShortcut('showProgress', toggleProgressPill, routeFocused && !menusOpen && video.state.time !== null);

    useShortcut('exit', React.useCallback(() => {
        closeMenus();
        if (sourcePickerOpen) return;
        // When escExitFullscreen is enabled, FullscreenProvider handles the first
        // Escape press by leaving fullscreen. Only skip navigating back in that case,
        // otherwise Escape would never exit the player in windowed mode.
        if (settings.escExitFullscreen && fullscreen) {
            return;
        }
        goBack();
    }, [closeMenus, sourcePickerOpen, settings.escExitFullscreen, fullscreen, goBack]));

    React.useLayoutEffect(() => {
        if (!routeFocused) {
            finishDetailsHold();
        }

        const onKeyDown = (e) => {
            if (!getKeyboardShortcutKeys(e).includes('Space') || e.isComposing) return;
            if (menusOpen || detailsHold.current !== null || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            if (e.target?.isContentEditable || e.target?.matches?.('input, textarea, select')) return;

            // Consume the whole press before a focused button or the browser
            // can treat repeats as separate play/pause actions.
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat && controlBarRef.current?.contains(document.activeElement)) {
                playerRef.current?.focus({ preventScroll: true });
            }
            startPlaybackSpeedHold('keyboard', e.repeat);
        };

        const onKeyUp = (e) => {
            const keyboardKeys = getKeyboardShortcutKeys(e);

            if (keyboardKeys.includes('KeyD') || keyboardKeys.includes('D')) {
                releaseDetailsHold();
                return;
            }

            if (!keyboardKeys.includes('Space') && !keyboardKeys.includes('ArrowRight') && !keyboardKeys.includes('ArrowLeft')) return;
            if (e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && keyboardKeys.includes('Space'))) {
                if (keyboardKeys.includes('Space')) finishPlaybackSpeedHold('keyboard');
                return;
            }

            if (keyboardKeys.includes('ArrowRight') || keyboardKeys.includes('ArrowLeft')) {
                releaseKeyboardSeek();
                setImmersed(false);
                setImmersedDebounced(true);
                return;
            }
            if (keyboardKeys.includes('Space')) {
                releaseSpace(() => {
                    const paused = videoStateRef.current.paused;
                    if (menusOpen || paused === null) return;
                    if (paused) {
                        onPlayRequested();
                        setSeeking(false);
                    } else {
                        onPauseRequested();
                    }
                });
            }
        };

        const onWheel = ({ deltaY }) => {
            const volume = videoStateRef.current.volume;
            if (menusOpen || volume === null) return;

            if (deltaY > 0) {
                onVolumeChangeRequested(Math.max(volume - 5, 0));
            } else {
                if (volume < 200) {
                    onVolumeChangeRequested(Math.min(volume + 5, 200));
                }
            }
        };

        const onMouseDownHold = (e) => {
            if (e.button !== 0) return; // left mouse button only
            if (menusOpen || detailsHold.current !== null) return;
            if (controlBarRef.current && controlBarRef.current.contains(e.target)) return;

            startPlaybackSpeedHold('pointer');
        };

        const onMouseUp = (e) => {
            if (e.button !== 0) return;

            finishPlaybackSpeedHold('pointer');
        };

        const onBlur = () => {
            cancelPlaybackSpeedHold();
            finishDetailsHold();
            flushKeyboardSeek();
            setImmersed(false);
            setImmersedDebounced(true);
        };

        if (routeFocused) {
            window.addEventListener('keyup', onKeyUp);
            window.addEventListener('keydown', onKeyDown, true);
            window.addEventListener('wheel', onWheel);
            window.addEventListener('mousedown', onMouseDownHold);
            window.addEventListener('mouseup', onMouseUp);
            window.addEventListener('blur', onBlur);
        } else {
            cancelKeyboardSeek();
        }
        return () => {
            window.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('wheel', onWheel);
            window.removeEventListener('mousedown', onMouseDownHold);
            window.removeEventListener('mouseup', onMouseUp);
            window.removeEventListener('blur', onBlur);
        };
    }, [routeFocused, menusOpen, finishDetailsHold, releaseDetailsHold, cancelKeyboardSeek, flushKeyboardSeek, releaseKeyboardSeek, startPlaybackSpeedHold, finishPlaybackSpeedHold, releaseSpace, cancelPlaybackSpeedHold]);

    React.useEffect(() => {
        if (!routeFocused || skipShortcutBlocked || !activeSkipAction) {
            return;
        }
        const onSkipKeyDown = (event) => {
            if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
                return;
            }
            const target = event.target;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable)
            ) {
                return;
            }
            const keys = getKeyboardShortcutKeys(event);
            const buttonTarget = target instanceof HTMLElement &&
                (target.tagName === 'BUTTON' || target.closest('button, a, [role="button"]'));
            if (keys.includes('S') || (keys.includes('Enter') && !buttonTarget)) {
                event.preventDefault();
                event.stopPropagation();
                triggerSkipSegment();
            }
        };
        window.addEventListener('keydown', onSkipKeyDown, true);
        return () => window.removeEventListener('keydown', onSkipKeyDown, true);
    }, [routeFocused, skipShortcutBlocked, activeSkipAction, triggerSkipSegment]);

    React.useEffect(() => {
        if (!routeFocused || menusOpen) {
            return;
        }
        const onArrowKeyDown = (event) => {
            if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
                return;
            }
            const keyboardKeys = getKeyboardShortcutKeys(event);
            const seeking = keyboardKeys.includes('ArrowLeft') || keyboardKeys.includes('ArrowRight');
            const changingVolume = !event.shiftKey && (keyboardKeys.includes('ArrowUp') || keyboardKeys.includes('ArrowDown'));
            if (!seeking && !changingVolume) {
                return;
            }
            const target = event.target;
            if (
                target instanceof HTMLElement &&
                (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
                    target.isContentEditable ||
                    (playerRef.current && target !== document.body && target !== document.documentElement && !playerRef.current.contains(target)))
            ) {
                return;
            }
            event.spatialNavigationPrevented = true;
            event.preventDefault();
            const playerElement = playerRef.current;
            if (seeking && document.activeElement !== playerElement && playerElement?.contains(document.activeElement)) {
                playerElement.focus({ preventScroll: true });
            }
        };
        window.addEventListener('keydown', onArrowKeyDown, true);
        return () => window.removeEventListener('keydown', onArrowKeyDown, true);
    }, [routeFocused, menusOpen]);

    React.useEffect(() => {
        video.events.on('error', onError);
        video.events.on('ended', onEnded);

        return () => {
            video.events.off('error', onError);
            video.events.off('ended', onEnded);
        };
    }, [onEnded, onError]);

    React.useEffect(() => {
        const onBarMouseUp = () => {
            if (!barPressed.current) return;

            barPressed.current = false;
            setImmersedDebounced(true);
        };

        window.addEventListener('mouseup', onBarMouseUp);
        window.addEventListener('blur', onBarMouseUp);
        return () => {
            window.removeEventListener('mouseup', onBarMouseUp);
            window.removeEventListener('blur', onBarMouseUp);
        };
    }, []);

    React.useLayoutEffect(() => {
        return () => {
            clearTimeout(detailsHold.current?.timer);
            setImmersedDebounced.cancel();
            onPlayRequestedDebounced.cancel();
            onPauseRequestedDebounced.cancel();
        };
    }, []);

    return (
        <div ref={playerRef} tabIndex={-1} className={classnames(styles['player-container'], { [styles['overlayHidden']]: overlayHidden })}
            data-low-effects={lowEffects || undefined}
            style={{
                '--enhanced-accent': playerAccentColor,
                '--enhanced-seekbar-gradient-end': seekbarGradientColor,
                '--enhanced-accent-contrast': getContrastTextColor(playerAccentColor),
            }}
            data-next-episode-ready={nextEpisodePreloadedReady ? 'true' : undefined}
            data-next-episode-countdown={nextEpisodeCountdownSec !== null ? String(nextEpisodeCountdownSec) : undefined}
            onMouseDown={onContainerMouseDown}
            onMouseMove={onContainerMouseMove}
            onMouseOver={onContainerMouseMove}
            onMouseLeave={onContainerMouseLeave}>
            <Video
                ref={video.containerRef}
                className={styles['layer']}
                onClick={onVideoClick}
                onDoubleClick={onVideoDoubleClick}
            />
            {
                !video.state.loaded ?
                    <div className={classnames(styles['layer'], styles['background-layer'])}>
                        <img className={styles['image']} src={metaItemContent?.background} />
                    </div>
                    :
                    null
            }
            {
                (video.state.buffering || !video.state.loaded) && !error ?
                    <Buffering
                        ref={bufferingRef}
                        className={classnames(styles['layer'], styles['buffering-layer'])}
                        logo={metaItemContent?.logo}
                        progress={statistics.progress}
                    />
                    :
                    null
            }
            {
                error !== null ?
                    <Error
                        ref={errorRef}
                        className={classnames(styles['layer'], styles['error-layer'])}
                        stream={video.state.stream}
                        {...error}
                        onRetry={error.playbackInterrupted ? () => {
                            setError(null);
                            video.retryInterruptedPlayback();
                        } : undefined}
                        message={isTorrent && streamingServerOffline
                            ? t('SETTINGS_SERVER_UNAVAILABLE')
                            : t('PLAYER_VIDEO_ERROR_' + error.code, { defaultValue: error.message })}
                    />
                    :
                    null
            }
            {
                menusOpen ?
                    <div className={styles['layer']} />
                    :
                    null
            }
            {
                Number.isFinite(video.state.volume) ?
                    <VolumeChangeIndicator
                        key={playbackKey}
                        muted={video.state.muted}
                        volume={video.state.volume}
                    />
                    :
                    null
            }
            <ContextMenu on={[video.containerRef, bufferingRef, errorRef]} autoClose>
                <OptionsMenu
                    className={classnames(styles['layer'], styles['menu-layer'])}
                    stream={player?.selected?.stream}
                    playbackDevices={playbackDevices}
                    extraSubtitlesTracks={extraSubtitleTracks}
                    selectedExtraSubtitlesTrackId={selectedExtraSubtitleTrackId}
                />
            </ContextMenu>
            <PauseInfoOverlay
                paused={video.state.paused}
                disabled={menusOpen || error !== null || video.state.loaded !== true}
                metaItem={metaItemContent}
                video={activeVideo}
                seriesInfo={player.seriesInfo}
                title={player.title}
                timeMs={video.state.paused ? video.state.time : null}
                durationMs={video.state.duration}
            />
            {dualSubtitle.activeCues.length > 0 && (
                <DualSubtitlesOverlay
                    cues={dualSubtitle.activeCues}
                    lang={dualSubtitle.lang}
                    fontSizePercent={settings.subtitlesSize}
                    sizeScalePercent={secondarySubtitleSizePercent}
                    topOffsetPercent={secondarySubtitleOffset}
                    textColor={settings.subtitlesTextColor}
                    backgroundColor={settings.subtitlesBackgroundColor}
                />
            )}
            <PlayerNavBar
                className={classnames(styles['layer'], styles['nav-bar-layer'])}
                title={''}
                hdrInfo={video.state.hdrInfo}
                onMouseDown={onBarMouseDown}
            />
            {
                player.metaItem?.type === 'Ready' ?
                    <SideDrawerButton
                        className={classnames(styles['layer'], styles['side-drawer-button-layer'], { [styles['hidden']]: sideDrawerOpen })}
                        onClick={toggleSideDrawer}
                        isEpg={isEpg}
                    />
                    :
                    null
            }
            <ControlBar
                ref={controlBarRef}
                className={classnames(styles['layer'], styles['control-bar-layer'])}
                paused={video.state.paused}
                time={keyboardSeekTime ?? video.state.time}
                duration={video.state.duration}
                buffered={video.state.buffered}
                volume={video.state.volume}
                muted={video.state.muted}
                playbackSpeed={video.state.playbackSpeed}
                subtitlesTracks={allSubtitleTracks}
                audioTracks={video.state.audioTracks}
                metaItem={player.metaItem}
                video={activeVideo}
                seriesInfo={player.seriesInfo}
                title={player.title}
                nextVideo={isEpg ? null : player.nextVideo}
                stream={player.selected !== null ? player.selected.stream : null}
                introOutro={player?.introOutro}
                timedMarkers={timelineMarkersMs}
                statisticsAvailable={statisticsMenuAvailable}
                onChangeSource={canChangeSource ? onChangeSource : undefined}
                onPlayRequested={onPlayRequested}
                onPauseRequested={onPauseRequested}
                onNextVideoRequested={onNextVideoRequested}
                onMuteRequested={onMuteRequested}
                onUnmuteRequested={onUnmuteRequested}
                onVolumeChangeRequested={onVolumeChangeRequested}
                onSeekRequested={onTimelineSeek}
                onToggleOptionsMenu={toggleOptionsMenu}
                shellCastSupported={shellCastSupported}
                onToggleCastDevicesMenu={toggleCastDevicesMenu}
                onToggleSubtitlesMenu={toggleSubtitlesMenu}
                onToggleAudioMenu={toggleAudioMenu}
                onToggleSpeedMenu={toggleSpeedMenu}
                videoScale={video.state.videoScale}
                videoScaleLabel={VIDEO_SCALE_LABELS[video.state.videoScale || 'contain']}
                live={livePlayback}
                liveTiming={video.state.live}
                seekable={canSeek}
                buffering={video.state.buffering || !video.state.loaded}
                onVideoScaleChanged={onVideoScaleChanged}
                onToggleStatisticsMenu={toggleStatisticsMenu}
                onToggleSideDrawer={toggleSideDrawer}
                buttonsMenuOpen={buttonsMenuOpen}
                onToggleButtonsMenu={toggleButtonsMenu}
                onMouseDown={onBarMouseDown}
                onTouchEnd={onContainerMouseLeave}
            />
            <Indicator
                className={classnames(styles['layer'], styles['indicator-layer'])}
                videoState={indicatorVideoState}
                disabled={subtitlesMenuOpen || speedMenuOpen}
            />
            <SpeedPill speed={playbackSpeedHold.holdingSpeed} />
            <ProgressPill
                visible={progressPillVisible && playbackSpeedHold.holdingSpeed === null}
                time={keyboardSeekTime ?? video.state.time}
                duration={video.state.duration}
            />
            <ActionHud event={!showPlayPauseHud && ['paused', 'playing'].includes(actionHudEvent?.type) ? null : actionHudEvent} />
            {
                activeVideoIsFiller || activeVideoIsMixed ?
                    <div className={styles['filler-indicator']} role="status">
                        {activeVideoIsFiller ? t('FILLER', { defaultValue: 'Filler' }) : t('MIXED', { defaultValue: 'Mixed Canon/Filler' })}
                    </div>
                    :
                    null
            }
            {
                activeAdvisory !== null ?
                    <ContentAdvisory
                        key={activeAdvisory.id}
                        data={activeAdvisory.data}
                        onExited={clearActiveAdvisory}
                    />
                    :
                    null
            }
            {
                nextVideoPopupVisible ?
                    <NextVideoPopup
                        className={classnames(styles['layer'], styles['next-video-layer'])}
                        metaItem={metaItemContent}
                        nextVideo={upcomingVideo}
                        isEpg={isEpg}
                        countdownSec={nextEpisodeCountdownSec}
                        onDismiss={onDismissNextVideoPopup}
                        onNextVideoRequested={isEpg ? undefined : onNextVideoRequested}
                    />
                    :
                    null
            }
            {
                activeSkipAction !== null ?
                    <IntroOutroPopup
                        className={styles['intro-outro-layer']}
                        onClick={triggerSkipSegment}
                        onDismiss={dismissSkipSegment}
                        type={activeSkipAction.type}
                        label={activeSkipAction.label}
                        segmentKey={activeSkipSegmentKey}
                        overlayHidden={overlayHidden}
                    />
                    :
                    null
            }
            <Transition when={statisticsMenuOpen} name={'fade'}>
                <StatisticsMenu
                    className={classnames(styles['layer'], styles['menu-layer'])}
                    {...statistics}
                />
            </Transition>
            <Transition when={castDevicesMenuOpen} name={'fade'}>
                <CastDevicesMenu
                    className={classnames(styles['layer'], styles['menu-layer'])}
                    devices={castDevices}
                    loading={castDevicesLoading}
                    onDeviceSelected={onCastDeviceSelected}
                />
            </Transition>
            <Transition when={sideDrawerOpen} name={'slide-left'}>
                <SideDrawer
                    className={classnames(styles['layer'], styles['side-drawer-layer'])}
                    metaItem={metaItemContent}
                    seriesInfo={player.seriesInfo}
                    isEpg={isEpg}
                    closeSideDrawer={closeSideDrawer}
                    selected={player.selected?.streamRequest?.path?.id}
                />
            </Transition>
            <Transition when={subtitlesMenuOpen} name={'fade'}>
                <SubtitlesMenu
                    className={classnames(styles['layer'], styles['menu-layer'])}
                    {...subtitlesMenuProps}
                    canOverrideStyle={canOverrideStyle}
                    canResizeNativeSubtitles={canResizeNativeSubtitles}
                    useOwnStyle={useOwnStyle}
                    onToggleStyle={onToggleStyle}
                    secondarySubtitleTrackId={secondarySubtitleTrackId}
                    secondarySubtitleStatus={dualSubtitle.status}
                    secondarySubtitleLoading={dualSubtitle.isLoading}
                    secondarySubtitleDelayMs={secondarySubtitleDelayMs}
                    secondarySubtitleSizePercent={secondarySubtitleSizePercent}
                    secondarySubtitleOffset={secondarySubtitleOffset}
                    onSecondarySubtitleTrackChanged={setSecondarySubtitleTrackId}
                    onSecondarySubtitleDelayChanged={setSecondarySubtitleDelayMs}
                    onSecondarySubtitleSizeChanged={onSecondarySubtitleSizeChanged}
                    onSecondarySubtitleOffsetChanged={onSecondarySubtitleOffsetChanged}
                    onSwapPrimaryAndDual={onSwapPrimaryAndDual}
                    {...menuOverrideProps}
                />
            </Transition>
            <Transition when={audioMenuOpen} name={'fade'}>
                <AudioMenu
                    className={classnames(styles['layer'], styles['menu-layer'])}
                    audioTracks={video.state.audioTracks}
                    selectedAudioTrackId={video.state.selectedAudioTrackId}
                    onAudioTrackSelected={onAudioTrackSelected}
                    audioDelayMs={audioDelayMs}
                    onAudioDelayChanged={onAudioDelayChanged}
                />
            </Transition>
            <Transition when={speedMenuOpen} name={'fade'}>
                <SpeedMenu
                    className={classnames(styles['layer'], styles['menu-layer'])}
                    playbackSpeed={video.state.playbackSpeed}
                    onPlaybackSpeedChanged={onPlaybackSpeedChanged}
                />
            </Transition>
            <Transition when={optionsMenuOpen} name={'fade'}>
                <OptionsMenu
                    className={classnames(styles['layer'], styles['menu-layer'])}
                    stream={player.selected?.stream}
                    canMarkOpening={openingMarkers.canMark && video.state.paused === true}
                    openingMarker={openingMarkers.marker}
                    onOpeningMarker={setOpeningMarker}
                    playbackDevices={playbackDevices}
                    extraSubtitlesTracks={extraSubtitleTracks}
                    selectedExtraSubtitlesTrackId={selectedExtraSubtitleTrackId}
                />
            </Transition>
            <Transition when={liveSyncMenuOpen} name={'fade'}>
                <LiveSyncSubtitlesModal
                    {...liveSyncMenuProps}
                    onClose={closeLiveSyncMenu}
                />
            </Transition>
            {sourcePickerOpen && canChangeSource &&
                <SourcePicker
                    type={activeStreamType}
                    id={activeMetaId}
                    videoId={sourcesVideoId}
                    onClose={closeSourcePicker}
                    onSelectSource={onSelectSource}
                />
            }
        </div>
    );
};

const PlayerFallback = () => (
    <div className={classnames(styles['player-container'])} />
);

module.exports = withCoreSuspender(Player, PlayerFallback);
