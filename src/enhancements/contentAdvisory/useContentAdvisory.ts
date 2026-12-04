// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSetting, subscribeSettings } from '../config.ts';
import { fetchContentAdvisory, type ContentAdvisoryData } from './fetchContentAdvisory.ts';

export type UseContentAdvisoryArgs = {
    streamKey: unknown;
    type: string | null;
    imdbId: string | null;
    metaGenres?: string[];
    currentTimeMs: number | null;
    loaded: boolean | null;
    paused: boolean | null;
    hasError: boolean;
    disabled?: boolean;
};

export type ActiveContentAdvisory = {
    id: number;
    data: ContentAdvisoryData;
};

const TRIGGER_TIME_MS = 1500;

export const useContentAdvisory = ({
    streamKey,
    type,
    imdbId,
    metaGenres,
    currentTimeMs,
    loaded,
    paused,
    hasError,
    disabled = false,
}: UseContentAdvisoryArgs) => {
    const [enabled, setEnabled] = useState<boolean>(() => getSetting('showContentAdvisory'));
    const [advisoryData, setAdvisoryData] = useState<ContentAdvisoryData | null>(null);
    const [activeAdvisory, setActiveAdvisory] = useState<ActiveContentAdvisory | null>(null);

    const triggeredStreamRef = useRef<unknown>(null);
    const nextInstanceIdRef = useRef<number>(0);
    const metaGenresRef = useRef<string[] | undefined>(metaGenres);
    metaGenresRef.current = metaGenres;

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setEnabled(nextSettings.showContentAdvisory);
        });
    }, []);

    useEffect(() => {
        setActiveAdvisory(null);
        triggeredStreamRef.current = null;
    }, [streamKey]);

    useEffect(() => {
        if (!enabled) {
            setActiveAdvisory(null);
        }
    }, [enabled]);

    useEffect(() => {
        const normalizedType = typeof type === 'string' ? type.trim() : '';
        const normalizedId = typeof imdbId === 'string' ? imdbId.trim() : '';
        if (!enabled || disabled || !normalizedType || !normalizedId) {
            setAdvisoryData(null);
            return;
        }

        const controller = new AbortController();
        setAdvisoryData(null);

        void fetchContentAdvisory(normalizedType, normalizedId, metaGenresRef.current, controller.signal).then((data) => {
            if (!controller.signal.aborted) {
                setAdvisoryData(data);
            }
        });

        return () => {
            controller.abort();
        };
    }, [enabled, disabled, type, imdbId]);

    useEffect(() => {
        if (
            !enabled ||
            disabled ||
            streamKey === null ||
            triggeredStreamRef.current === streamKey ||
            advisoryData === null ||
            loaded !== true ||
            hasError ||
            paused !== false ||
            typeof currentTimeMs !== 'number' ||
            !Number.isFinite(currentTimeMs) ||
            currentTimeMs < TRIGGER_TIME_MS
        ) {
            return;
        }

        triggeredStreamRef.current = streamKey;
        nextInstanceIdRef.current += 1;
        setActiveAdvisory({
            id: nextInstanceIdRef.current,
            data: advisoryData,
        });
    }, [enabled, disabled, streamKey, advisoryData, loaded, hasError, paused, currentTimeMs]);

    const clearActiveAdvisory = useCallback(() => {
        setActiveAdvisory(null);
    }, []);

    return {
        activeAdvisory,
        clearActiveAdvisory,
    };
};

export default useContentAdvisory;
