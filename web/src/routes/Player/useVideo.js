// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const Video = require('@stremio/stremio-video');
const EventEmitter = require('eventemitter3');
const { recordPlaybackEvent, startPlaybackTrace } = require('stremio/enhancements/playbackTrace');

const { getSettings } = require('stremio/enhancements/config');
const releaseMedia = (request) => {
    request?.probe?.abort();
    if (!request?.alias) return;
    void fetch(request.alias, { method: 'DELETE', keepalive: true }).catch(() => {});
    request.alias = null;
};

const TRACED_STATE = new Set(['loaded', 'paused', 'buffering', 'time', 'duration']);

const useVideo = () => {
    const [events] = React.useState(() => new EventEmitter());
    const video = React.useRef(null);
    const containerRef = React.useRef(null);
    const playbackRequest = React.useRef(null);
    const pendingSubtitlesTrackTimer = React.useRef(null);

    const [state, setState] = React.useState({
        manifest: null,
        loaded: null,
        stream: null,
        paused: null,
        time: null,
        duration: null,
        live: null,
        buffering: null,
        buffered: null,
        volume: null,
        muted: null,
        playbackSpeed: null,
        videoScale: null,
        videoParams: null,
        hdrInfo: null,
        audioTracks: [],
        selectedAudioTrackId: null,
        subtitlesTracks: [],
        selectedSubtitlesTrackId: null,
        subtitlesOffset: null,
        subtitlesSize: null,
        subtitlesTextColor: null,
        subtitlesBackgroundColor: null,
        subtitlesOutlineColor: null,
        subtitlesBold: null,
        extraSubtitlesTracks: [],
        selectedExtraSubtitlesTrackId: null,
        extraSubtitlesSize: null,
        extraSubtitlesDelay: null,
        extraSubtitlesOffset: null,
        extraSubtitlesTextColor: null,
        extraSubtitlesBackgroundColor: null,
        extraSubtitlesOutlineColor: null,
        extraSubtitlesBold: null,
        extraSubtitlesPreview: [],
        assSubtitlesStylingActive: false,
        fullscreen: null,
    });

    const dispatch = React.useCallback((action, options) => {
        if (video.current && containerRef.current) {
            try {
                if (action.type === 'command' && ['load', 'unload'].includes(action.commandName)) {
                    recordPlaybackEvent('video:' + action.commandName, action.commandArgs?.time);
                } else if (action.type === 'setProp' && ['time', 'selectedSubtitlesTrackId', 'selectedExtraSubtitlesTrackId'].includes(action.propName)) {
                    recordPlaybackEvent('request:' + action.propName,
                        action.propName === 'time' ? action.propValue : action.propValue !== null);
                }
                video.current.dispatch(action, {
                    ...options,
                    containerElement: containerRef.current,
                });
            } catch (error) {
                console.error('Video:', error);
            }
        }
    }, []);

    const load = React.useCallback((args, options) => {
        if (pendingSubtitlesTrackTimer.current !== null) {
            clearTimeout(pendingSubtitlesTrackTimer.current);
            pendingSubtitlesTrackTimer.current = null;
        }
        const { diskCacheSourceUrl, ...loadArgs } = args;
        const request = { args: loadArgs, options, retried: false, recoveredAtTime: null, interruption: null };
        releaseMedia(playbackRequest.current);
        playbackRequest.current = request;
        const start = (cachedUrl, filename) => {
            if (playbackRequest.current !== request) return;
            if (cachedUrl) {
                const behaviorHints = loadArgs.stream.behaviorHints;
                const hints = filename && !behaviorHints?.filename ? { ...behaviorHints, filename } : behaviorHints;
                request.args = { ...loadArgs, stream: { ...loadArgs.stream, url: cachedUrl, behaviorHints: hints } };
            }
            dispatch({ type: 'command', commandName: 'load', commandArgs: request.args }, options);
        };
        // Register a short-lived handle. Registration performs no network or disk I/O.
        // mpv requests bytes immediately and owns the seekable cache.
        if (window.stremioLinux && options?.shellTransport && !loadArgs.forceTranscoding) {
            const hints = loadArgs.stream.behaviorHints;
            const source = diskCacheSourceUrl;
            if (!getSettings().linuxReuseLinks || hints?.proxyHeaders || !/^https?:\/\//i.test(source || '') ||
                /\.(m3u8?|mpd|pls)(?:[?#]|$)/i.test(source) || /\.(m3u8?|mpd|pls)$/i.test(hints?.filename || '')) {
                start(null);
                return;
            }
            request.probe = new AbortController();
            void fetch('http://127.0.0.1:11471/native-media', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: source }),
                signal: AbortSignal.any([request.probe.signal, AbortSignal.timeout(300)]),
            }).then((r) => r.ok ? r.json() : null).then((data) => {
                if (!/^http:\/\/127\.0\.0\.1:11471\/native-media\/[0-9a-f-]{36}$/.test(data?.url || '')) {
                    start(null);
                    return;
                }
                request.alias = data.url;
                if (playbackRequest.current !== request) return releaseMedia(request);
                request.direct = loadArgs;
                start(request.alias);
            }, () => start(null));
            return;
        }
        if (!/^https?:\/\//i.test(diskCacheSourceUrl || '') || loadArgs.stream.behaviorHints?.proxyHeaders) {
            start(null);
            return;
        }
        request.probe = new AbortController();
        void fetch('http://127.0.0.1:11471/disk-media', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: diskCacheSourceUrl }),
            signal: AbortSignal.any([request.probe.signal, AbortSignal.timeout(1000)]),
        }).then((result) => result.ok ? result.json() : null).then(
            (data) => start(/^http:\/\/127\.0\.0\.1:11471\/disk-media\/[0-9a-f-]{36}$/.test(data?.url || '') ? data.url : null, data?.filename),
            () => start(null),
        );
    }, [dispatch]);

    const unload = React.useCallback(() => {
        if (pendingSubtitlesTrackTimer.current !== null) {
            clearTimeout(pendingSubtitlesTrackTimer.current);
            pendingSubtitlesTrackTimer.current = null;
        }
        releaseMedia(playbackRequest.current);
        playbackRequest.current = null;
        dispatch({
            type: 'command',
            commandName: 'unload',
        });
    }, [dispatch]);

    const retryInterruptedPlayback = React.useCallback(() => {
        const request = playbackRequest.current;
        if (!request?.interruption) return;
        const { time, wasPaused } = request.interruption;
        request.interruption = null;
        request.pauseAfterRecovery = wasPaused;
        request.retried = true;
        request.recoveredAtTime = time;
        // Let ShellVideo and the streaming wrapper finish unloading first.
        queueMicrotask(() => {
            if (playbackRequest.current !== request) return;
            recordPlaybackEvent('video:retry', time);
            dispatch({
                type: 'command',
                commandName: 'load',
                commandArgs: { ...request.args, time },
            }, request.options);
        });
    }, [dispatch]);

    const addExtraSubtitlesTracks = React.useCallback((tracks) => {
        dispatch({
            type: 'command',
            commandName: 'addExtraSubtitlesTracks',
            commandArgs: {
                tracks,
            },
        });
    }, [dispatch]);

    const addLocalSubtitles = React.useCallback((filename, buffer) => {
        dispatch({
            type: 'command',
            commandName: 'addLocalSubtitles',
            commandArgs: {
                filename,
                buffer,
            },
        });
    }, [dispatch]);

    const setProp = React.useCallback((name, value) => {
        dispatch({ type: 'setProp', propName: name, propValue: value });
    }, [dispatch]);

    const setPaused = React.useCallback((state) => {
        setProp('paused', state);
    }, [setProp]);

    const setEmbeddedSubtitleStyleOverride = React.useCallback((helperUrl) => {
        setProp('embeddedSubtitleStyleOverride', helperUrl);
    }, [setProp]);

    const setVolume = React.useCallback((volume) => {
        setProp('volume', volume);
    }, [setProp]);

    const setMuted = React.useCallback((state) => {
        setProp('muted', state);
    }, [setProp]);

    const setTime = React.useCallback((time) => {
        setProp('time', time);
    }, [setProp]);

    const setPlaybackSpeed = React.useCallback((rate) => {
        setProp('playbackSpeed', rate);
    }, [setProp]);

    const setAudioTrack = React.useCallback((id) => {
        setProp('selectedAudioTrackId', id);
    }, [setProp]);

    const setSubtitlesTrack = React.useCallback((id) => {
        if (pendingSubtitlesTrackTimer.current !== null) {
            clearTimeout(pendingSubtitlesTrackTimer.current);
            pendingSubtitlesTrackTimer.current = null;
        }
        setProp('selectedExtraSubtitlesTrackId', null);
        if (id === null) {
            setProp('selectedSubtitlesTrackId', null);
            return;
        }
        // Coalesce rapid embedded subtitle switches so libmpv's demuxer is not thrashed into EOF.
        pendingSubtitlesTrackTimer.current = setTimeout(() => {
            pendingSubtitlesTrackTimer.current = null;
            setProp('selectedSubtitlesTrackId', id);
        }, 90);
    }, [setProp]);

    const setExtraSubtitlesTrack = React.useCallback((id) => {
        if (pendingSubtitlesTrackTimer.current !== null) {
            clearTimeout(pendingSubtitlesTrackTimer.current);
            pendingSubtitlesTrackTimer.current = null;
        }
        setProp('selectedSubtitlesTrackId', null);
        setProp('selectedExtraSubtitlesTrackId', id);
    }, [setProp]);

    const setSubtitlesDelay = React.useCallback((delay) => {
        setProp('extraSubtitlesDelay', delay);
    }, [setProp]);

    const setSubtitlesSize = React.useCallback((size) => {
        setProp('subtitlesSize', size);
        setProp('extraSubtitlesSize', size);
    }, [setProp]);

    const setSubtitlesOffset = React.useCallback((offset) => {
        setProp('subtitlesOffset', offset);
        setProp('extraSubtitlesOffset', offset);
    }, [setProp]);

    const setSubtitlesOffsetMinimum = React.useCallback((offset) => {
        dispatch({
            type: 'setProp',
            propName: 'subtitlesOffsetMinimum',
            propValue: offset,
        });
    }, [dispatch]);

    const setVideoScale = React.useCallback((scale) => {
        setProp('videoScale', scale);
    }, [setProp]);

    const setMediaTitle = React.useCallback((title) => {
        setProp('mediaTitle', title);
    }, [setProp]);

    const setFullscreen = React.useCallback((state) => {
        setProp('fullscreen', state);
    }, [setProp]);

    const setSubtitlesTextColor = React.useCallback((color) => {
        setProp('subtitlesTextColor', color);
        setProp('extraSubtitlesTextColor', color);
    }, [setProp]);

    const setSubtitlesBackgroundColor = React.useCallback((color) => {
        setProp('subtitlesBackgroundColor', color);
        setProp('extraSubtitlesBackgroundColor', color);
    }, [setProp]);

    const setSubtitlesOutlineColor = React.useCallback((color) => {
        setProp('subtitlesOutlineColor', color);
        setProp('extraSubtitlesOutlineColor', color);
    }, [setProp]);

    const setSubtitlesBold = React.useCallback((bold) => {
        setProp('subtitlesBold', bold);
        setProp('extraSubtitlesBold', bold);
    }, [setProp]);

    const onError = (error) => {
        recordPlaybackEvent('video:error', { critical: Boolean(error.critical), code: Number(error.code) });
        const request = playbackRequest.current;
        if (error.critical && request?.direct && !request.loaded) {
            // Some hosts insist on the player's own network stack. Fall back once.
            releaseMedia(request);
            request.args = request.direct;
            request.direct = null;
            queueMicrotask(() => {
                if (playbackRequest.current !== request) return;
                dispatch({ type: 'command', commandName: 'load', commandArgs: request.args }, request.options);
            });
            return;
        }
        if (error.playbackInterrupted && request && Number.isFinite(error.resumeTime)) {
            request.interruption = { time: Math.max(0, error.resumeTime), wasPaused: error.wasPaused };
            if (!request.retried) {
                retryInterruptedPlayback();
                return;
            }
        }
        events.emit('error', error);
    };

    const onEnded = () => {
        events.emit('ended');
    };

    const onSubtitlesTrackLoaded = (track) => {
        events.emit('subtitlesTrackLoaded', track);
    };

    const onExtraSubtitlesTrackLoaded = (track) => {
        events.emit('extraSubtitlesTrackLoaded', track);
    };

    const onExtraSubtitlesTrackAdded = (track) => {
        events.emit('extraSubtitlesTrackAdded', track);
    };

    const onPropChanged = (name, value) => {
        if (TRACED_STATE.has(name)) recordPlaybackEvent('video:' + name, value);
        const request = playbackRequest.current;
        if (name === 'loaded' && value === true && request) request.loaded = true;
        if (name === 'loaded' && value === true && request?.pauseAfterRecovery) {
            request.pauseAfterRecovery = false;
            setPaused(true);
        }
        if (
            name === 'time' &&
            typeof value === 'number' &&
            request?.retried &&
            typeof request.recoveredAtTime === 'number' &&
            value >= request.recoveredAtTime + 10000
        ) {
            request.retried = false;
            request.recoveredAtTime = null;
        }
        setState((state) => Object.is(state[name], value) ? state : ({
            ...state,
            [name]: value
        }));
    };

    const onImplementationChanged = (manifest) => {
        setState((state) => ({
            ...state,
            manifest,
            live: null,
        }));
        manifest.props.forEach((propName) => dispatch(({ type: 'observeProp', propName })));

        events.emit('implementationChanged', manifest);
    };

    React.useEffect(() => {
        const stopTrace = startPlaybackTrace();
        video.current = new Video();
        video.current.on('error', onError);
        video.current.on('ended', onEnded);
        video.current.on('propChanged', onPropChanged);
        video.current.on('propValue', onPropChanged);
        video.current.on('implementationChanged', onImplementationChanged);
        video.current.on('subtitlesTrackLoaded', onSubtitlesTrackLoaded);
        video.current.on('extraSubtitlesTrackLoaded', onExtraSubtitlesTrackLoaded);
        video.current.on('extraSubtitlesTrackAdded', onExtraSubtitlesTrackAdded);

        return () => {
            if (pendingSubtitlesTrackTimer.current !== null) {
                clearTimeout(pendingSubtitlesTrackTimer.current);
                pendingSubtitlesTrackTimer.current = null;
            }
            releaseMedia(playbackRequest.current);
            playbackRequest.current = null;
            stopTrace();
            if (video.current) {
                try {
                    video.current.destroy();
                } catch (err) {
                    console.error('Error destroying video:', err);
                }
            }
        };
    }, [events]);

    return {
        events,
        containerRef,
        state,
        load,
        unload,
        retryInterruptedPlayback,
        addExtraSubtitlesTracks,
        addLocalSubtitles,
        setPaused,
        setEmbeddedSubtitleStyleOverride,
        setVolume,
        setMuted,
        setTime,
        setPlaybackSpeed,
        setAudioTrack,
        setSubtitlesTrack,
        setSubtitlesDelay,
        setSubtitlesSize,
        setSubtitlesOffset,
        setSubtitlesOffsetMinimum,
        setSubtitlesTextColor,
        setSubtitlesBackgroundColor,
        setSubtitlesOutlineColor,
        setSubtitlesBold,
        setExtraSubtitlesTrack,
        setVideoScale,
        setMediaTitle,
        setFullscreen,
    };
};

module.exports = useVideo;
