// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSetting, subscribeSettings } from '../config.ts';
import { fetchContentAdvisory, type ContentAdvisoryData } from './fetchContentAdvisory.ts';

export type UseContentAdvisoryArgs = {
    streamKey: unknown;
    type: string | null;
    imdbId: string | null;
    videoId?: string | null;
    loadedMeta?: unknown;
    loaded: boolean | null;
    paused: boolean | null;
    hasError: boolean;
    disabled?: boolean;
};

export type ActiveContentAdvisory = {
    id: number;
    data: ContentAdvisoryData;
};

export const useContentAdvisory = ({
    streamKey,
    type,
    imdbId,
    videoId,
    loadedMeta,
    loaded,
    paused,
    hasError,
    disabled = false,
}: UseContentAdvisoryArgs) => {
    const [enabled, setEnabled] = useState<boolean>(() => getSetting('showContentAdvisory'));
    const [advisory, setAdvisory] = useState<{ key: string; data: ContentAdvisoryData } | null>(null);
    const [activeAdvisory, setActiveAdvisory] = useState<ActiveContentAdvisory | null>(null);

    const triggeredStreamRef = useRef<unknown>(null);
    const nextInstanceIdRef = useRef<number>(0);
    const loadedMetaRef = useRef(loadedMeta);
    loadedMetaRef.current = loadedMeta;
    const hasMetadata = Boolean(loadedMeta);
    const titleKey = JSON.stringify([type, imdbId, videoId]);
    const advisoryData = advisory?.key === titleKey ? advisory.data : null;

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
            setAdvisory(null);
            return;
        }

        const controller = new AbortController();

        void fetchContentAdvisory(normalizedType, normalizedId, controller.signal, loadedMetaRef.current, videoId).then((data) => {
            if (!controller.signal.aborted) {
                setAdvisory(data ? { key: titleKey, data } : null);
            }
        });

        return () => {
            controller.abort();
        };
    }, [enabled, disabled, type, imdbId, hasMetadata, titleKey]);

    useEffect(() => {
        if (
            !enabled ||
            disabled ||
            streamKey === null ||
            triggeredStreamRef.current === streamKey ||
            advisoryData === null ||
            loaded !== true ||
            hasError ||
            paused !== false
        ) {
            return;
        }

        triggeredStreamRef.current = streamKey;
        nextInstanceIdRef.current += 1;
        setActiveAdvisory({ id: nextInstanceIdRef.current, data: advisoryData });
    }, [enabled, disabled, streamKey, advisoryData, loaded, hasError, paused]);

    const clearActiveAdvisory = useCallback(() => {
        setActiveAdvisory(null);
    }, []);

    return {
        activeAdvisory,
        clearActiveAdvisory,
    };
};

export default useContentAdvisory;
