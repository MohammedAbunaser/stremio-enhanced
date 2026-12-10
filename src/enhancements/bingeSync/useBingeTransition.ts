// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSetting, subscribeSettings } from '../config.ts';
import {
    extractBingeGroup,
    matchBingeStream,
    matchPreferredStream,
    resolveBingeRoute,
    type BingeStream,
} from './matchBingeStream.ts';

const PRELOAD_THRESHOLD_SEC = 90;
const COUNTDOWN_START_SEC = 10;

export type NextVideoItem = {
    id?: string | null;
    deepLinks?: {
        player?: string | null;
        metaDetailsStreams?: string | null;
    } | null;
};

export type UseBingeTransitionArgs = {
    isEpg?: boolean;
    bingeWatching: boolean;
    nextVideo: NextVideoItem | null;
    remainingSec?: number | null;
    inOutro?: boolean;
    nextVideoPopupOpen: boolean;
    paused?: boolean;
    streamKey?: unknown;
    currentStream?: BingeStream | null;
    nextStreams?: BingeStream[] | null;
    libraryBingeGroup?: string | null;
    streamTransportUrl?: string | null;
    metaTransportUrl?: string | null;
    streamType?: string | null;
    metaId?: string | null;
    encodeStream: (stream: BingeStream) => Promise<string | null | undefined>;
    toPath: (deepLink: string) => string;
    onBeforeNextVideo: () => void;
    onNavigate: (path: string) => void;
    onGoBack: () => void;
};

export type UseBingeTransitionResult = {
    preloadedReady: boolean;
    countdownSec: number | null;
    cancelCountdown: () => void;
    navigateToNextVideo: (nextVideoItem: NextVideoItem, useBingeWatching: boolean, isEnded: boolean) => Promise<void>;
};

export const useBingeTransition = ({
    isEpg = false,
    bingeWatching,
    nextVideo,
    remainingSec = null,
    inOutro = false,
    nextVideoPopupOpen,
    paused = false,
    streamKey = null,
    currentStream = null,
    nextStreams = null,
    libraryBingeGroup = null,
    streamTransportUrl = null,
    metaTransportUrl = null,
    streamType = null,
    metaId = null,
    encodeStream,
    toPath,
    onBeforeNextVideo,
    onNavigate,
    onGoBack,
}: UseBingeTransitionArgs): UseBingeTransitionResult => {
    const [enabled, setEnabled] = useState<boolean>(() =>
        getSetting('enableNextEpisodePreload')
    );
    const [preloadedReady, setPreloadedReady] = useState<boolean>(false);
    const [countdownSec, setCountdownSec] = useState<number | null>(null);
    const [cancelled, setCancelled] = useState<boolean>(false);

    const hasNextVideo = !isEpg && nextVideo !== null;
    const nextVideoDeepLinkPlayer = nextVideo?.deepLinks?.player ?? null;

    const currentStreamKeyRef = useRef(streamKey);
    currentStreamKeyRef.current = streamKey;
    const unmountedRef = useRef(false);
    const preloadedNextBingeRef = useRef<{ stream: unknown; nextVideoId: string; path: string } | null>(null);
    const pendingBingeResolveRef = useRef<{
        stream: unknown;
        nextVideoId: string;
        promise: Promise<string | null>;
        controller: AbortController;
    } | null>(null);
    const navigatingNextRef = useRef(false);
    const autoPlayedRef = useRef(false);

    useEffect(() => subscribeSettings((nextSettings) => {
        setEnabled(nextSettings.enableNextEpisodePreload);
    }), []);

    useEffect(() => {
        unmountedRef.current = false;
        return () => {
            unmountedRef.current = true;
            if (pendingBingeResolveRef.current) {
                pendingBingeResolveRef.current.controller.abort();
                pendingBingeResolveRef.current = null;
            }
        };
    }, []);

    // Reset transition & preload state whenever the active stream changes.
    useEffect(() => {
        setPreloadedReady(false);
        setCountdownSec(null);
        setCancelled(false);
        autoPlayedRef.current = false;
        navigatingNextRef.current = false;
        preloadedNextBingeRef.current = null;
        if (pendingBingeResolveRef.current) {
            pendingBingeResolveRef.current.controller.abort();
            pendingBingeResolveRef.current = null;
        }
    }, [streamKey]);

    const resolveBingePlayerPath = useCallback(async (nextVideoItem: NextVideoItem | null): Promise<string | null> => {
        const nextVideoId = nextVideoItem?.id;
        if (!nextVideoId || !streamTransportUrl || !streamType) {
            return null;
        }

        const streamAtStart = currentStreamKeyRef.current;
        if (
            preloadedNextBingeRef.current &&
            preloadedNextBingeRef.current.stream === streamAtStart &&
            preloadedNextBingeRef.current.nextVideoId === nextVideoId
        ) {
            return preloadedNextBingeRef.current.path;
        }

        if (
            pendingBingeResolveRef.current &&
            pendingBingeResolveRef.current.stream === streamAtStart &&
            pendingBingeResolveRef.current.nextVideoId === nextVideoId
        ) {
            return pendingBingeResolveRef.current.promise;
        }

        const controller = new AbortController();
        const promise = (async () => {
            try {
                const playerPath = await resolveBingeRoute({
                    streamTransportUrl,
                    metaTransportUrl,
                    type: streamType,
                    id: metaId,
                    videoId: nextVideoId,
                    matchStreams: (streams) => matchPreferredStream(streams, currentStream),
                    encodeStream,
                    signal: controller.signal,
                });
                if (playerPath && !unmountedRef.current && currentStreamKeyRef.current === streamAtStart) {
                    preloadedNextBingeRef.current = {
                        stream: streamAtStart,
                        nextVideoId,
                        path: playerPath,
                    };
                }
                return playerPath;
            } finally {
                if (pendingBingeResolveRef.current?.promise === promise) {
                    pendingBingeResolveRef.current = null;
                }
            }
        })();

        pendingBingeResolveRef.current = {
            stream: streamAtStart,
            nextVideoId,
            promise,
            controller,
        };

        return promise;
    }, [streamTransportUrl, metaTransportUrl, streamType, metaId, currentStream, encodeStream]);

    const withinPreloadWindow =
        enabled &&
        hasNextVideo &&
        (inOutro ||
            (typeof remainingSec === 'number' &&
                Number.isFinite(remainingSec) &&
                remainingSec >= 0 &&
                remainingSec <= PRELOAD_THRESHOLD_SEC));

    useEffect(() => {
        if (!withinPreloadWindow) {
            if (!enabled || !hasNextVideo) {
                setPreloadedReady(false);
            }
            return;
        }

        const targetBingeGroup =
            extractBingeGroup(currentStream) ??
            (typeof libraryBingeGroup === 'string' && libraryBingeGroup.length > 0
                ? libraryBingeGroup
                : null);

        const matchedStream = Array.isArray(nextStreams)
            ? matchBingeStream(nextStreams, targetBingeGroup)
            : null;
        const hasNextDeepLink =
            typeof nextVideoDeepLinkPlayer === 'string' && nextVideoDeepLinkPlayer.length > 0;
        const hasNextStreams = Array.isArray(nextStreams) && nextStreams.length > 0;

        if (matchedStream !== null || hasNextDeepLink || hasNextStreams || targetBingeGroup !== null) {
            setPreloadedReady(true);
        }
    }, [
        withinPreloadWindow,
        enabled,
        hasNextVideo,
        currentStream,
        libraryBingeGroup,
        nextStreams,
        nextVideoDeepLinkPlayer,
    ]);

    useEffect(() => {
        if (!isEpg && bingeWatching && preloadedReady && nextVideo !== null && !nextVideoDeepLinkPlayer) {
            void resolveBingePlayerPath(nextVideo);
        }
    }, [isEpg, bingeWatching, preloadedReady, nextVideo, nextVideoDeepLinkPlayer, resolveBingePlayerPath]);

    const navigateToNextVideo = useCallback(async (
        nextVideoItem: NextVideoItem,
        useBingeWatching: boolean,
        isEnded: boolean
    ) => {
        if (isEnded && !useBingeWatching) {
            onBeforeNextVideo();
            onGoBack();
            return;
        }

        const deepLinks = nextVideoItem?.deepLinks;
        if (navigatingNextRef.current) {
            return;
        }
        navigatingNextRef.current = true;
        const streamAtStart = currentStreamKeyRef.current;

        try {
            const resolvedPath = await resolveBingePlayerPath(nextVideoItem);
            if (unmountedRef.current || currentStreamKeyRef.current !== streamAtStart) {
                return;
            }
            onBeforeNextVideo();
            if (resolvedPath) {
                onNavigate(resolvedPath);
            } else if (deepLinks?.player) {
                onNavigate(toPath(deepLinks.player));
            } else if (deepLinks?.metaDetailsStreams) {
                onNavigate(toPath(deepLinks.metaDetailsStreams));
            }
        } finally {
            if (!unmountedRef.current && currentStreamKeyRef.current === streamAtStart) {
                navigatingNextRef.current = false;
            }
        }
    }, [onBeforeNextVideo, onGoBack, onNavigate, resolveBingePlayerPath, toPath]);

    const navigateRef = useRef<(() => void) | null>(null);
    navigateRef.current = () => {
        if (nextVideo !== null && !isEpg) {
            void navigateToNextVideo(nextVideo, bingeWatching, false);
        }
    };

    const cancelCountdown = useCallback(() => {
        setCancelled(true);
        setCountdownSec(null);
    }, []);

    const countdownActive = enabled && hasNextVideo && nextVideoPopupOpen && !cancelled;

    useEffect(() => {
        if (!countdownActive) {
            setCountdownSec(null);
            autoPlayedRef.current = false;
            return;
        }

        setCountdownSec((prev) => (prev === null ? COUNTDOWN_START_SEC : prev));
    }, [countdownActive]);

    useEffect(() => {
        if (!countdownActive || paused || countdownSec === null) {
            return;
        }

        if (countdownSec <= 0) {
            if (!autoPlayedRef.current) {
                autoPlayedRef.current = true;
                navigateRef.current?.();
            }
            return;
        }

        const timer = setTimeout(() => {
            setCountdownSec((prev) => (prev === null ? null : Math.max(0, prev - 1)));
        }, 1000);

        return () => {
            clearTimeout(timer);
        };
    }, [countdownActive, paused, countdownSec]);

    return {
        preloadedReady,
        countdownSec,
        cancelCountdown,
        navigateToNextVideo,
    };
};

export default useBingeTransition;
