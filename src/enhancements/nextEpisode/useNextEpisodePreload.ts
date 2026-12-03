// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSetting, subscribeSettings } from '../config.ts';
import {
    extractBingeGroup,
    matchBingeStream,
    type BingeStream,
} from '../bingeSync/matchBingeStream.ts';

const PRELOAD_THRESHOLD_SEC = 90;
const COUNTDOWN_START_SEC = 10;

export type UseNextEpisodePreloadArgs = {
    hasNextVideo: boolean;
    remainingSec?: number | null;
    inOutro?: boolean;
    nextVideoPopupOpen: boolean;
    paused?: boolean;
    streamKey?: unknown;
    currentStream?: BingeStream | null;
    nextStreams?: BingeStream[] | null;
    nextVideoDeepLinkPlayer?: string | null;
    libraryBingeGroup?: string | null;
    onPlayNext: () => void;
};

export type UseNextEpisodePreloadResult = {
    preloadedReady: boolean;
    countdownSec: number | null;
    cancelCountdown: () => void;
};

export const useNextEpisodePreload = ({
    hasNextVideo,
    remainingSec = null,
    inOutro = false,
    nextVideoPopupOpen,
    paused = false,
    streamKey = null,
    currentStream = null,
    nextStreams = null,
    nextVideoDeepLinkPlayer = null,
    libraryBingeGroup = null,
    onPlayNext,
}: UseNextEpisodePreloadArgs): UseNextEpisodePreloadResult => {
    const [enabled, setEnabled] = useState<boolean>(() =>
        getSetting('enableNextEpisodePreload')
    );
    const [preloadedReady, setPreloadedReady] = useState<boolean>(false);
    const [countdownSec, setCountdownSec] = useState<number | null>(null);
    const [cancelled, setCancelled] = useState<boolean>(false);

    const onPlayNextRef = useRef(onPlayNext);
    const autoPlayedRef = useRef(false);

    useEffect(() => {
        onPlayNextRef.current = onPlayNext;
    }, [onPlayNext]);

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setEnabled(nextSettings.enableNextEpisodePreload);
        });
    }, []);

    // Reset state cleanly whenever the active stream changes.
    useEffect(() => {
        setPreloadedReady(false);
        setCountdownSec(null);
        setCancelled(false);
        autoPlayedRef.current = false;
    }, [streamKey]);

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

    const cancelCountdown = useCallback(() => {
        setCancelled(true);
        setCountdownSec(null);
    }, []);

    const countdownActive = enabled && hasNextVideo && nextVideoPopupOpen && !cancelled;

    // Initialize or clear countdown when popup visibility / enablement changes.
    useEffect(() => {
        if (!countdownActive) {
            setCountdownSec(null);
            autoPlayedRef.current = false;
            return;
        }

        setCountdownSec((prev) => (prev === null ? COUNTDOWN_START_SEC : prev));
    }, [countdownActive]);

    // Tick countdown every second while active and unpaused.
    useEffect(() => {
        if (!countdownActive || paused || countdownSec === null) {
            return;
        }

        if (countdownSec <= 0) {
            if (!autoPlayedRef.current) {
                autoPlayedRef.current = true;
                onPlayNextRef.current();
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
    };
};

export default useNextEpisodePreload;
