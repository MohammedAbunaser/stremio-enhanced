// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSetting, setSetting, subscribeSettings } from '../config.ts';

const HELPER_HEALTH_TIMEOUT_MS = 2000;
const HELPER_SYNC_TIMEOUT_MS = 48000;
const MIN_CONFIDENCE = 0.6;

export type AutoSyncTrack = {
    id: string;
    url?: string | null;
    fallbackUrl?: string | null;
    label?: string | null;
};

export type UseAutoSyncArgs = {
    stream: unknown | null;
    episodeId?: string | null;
    streamUrl?: string | null;
    selectedExtraTrack: AutoSyncTrack | null;
    loadedExtraTrackId?: string | null;
    currentTimeMs?: number | null;
    onDelayChanged: (delayMs: number) => void;
};

export type UseAutoSyncResult = {
    autoSyncEnabled: boolean;
    setAutoSyncEnabled: (enabled: boolean) => void;
    autoSyncStatus: string | null;
    cancelAutoSync: () => void;
    retryAutoSync: () => void;
};

const formatSyncStatus = (offsetMs: number): string => {
    const seconds = offsetMs / 1000;
    const sign = seconds >= 0 ? '+' : '';
    return `Auto-synced ${sign}${seconds.toFixed(1)}s`;
};

const fetchJsonWithTimeout = async (
    url: string,
    init: RequestInit,
    timeoutMs: number,
    outerSignal?: AbortSignal
): Promise<{ ok: boolean; data: Record<string, unknown> }> => {
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();

    if (outerSignal) {
        if (outerSignal.aborted) {
            controller.abort();
        } else {
            outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        }
    }

    const timeoutId = globalThis.setTimeout(() => {
        controller.abort();
    }, timeoutMs);

    try {
        const response = await fetch(url, {
            ...init,
            signal: controller.signal,
        });
        return { ok: response.ok, data: await response.json() };
    } finally {
        globalThis.clearTimeout(timeoutId);
        if (outerSignal) {
            outerSignal.removeEventListener('abort', onOuterAbort);
        }
    }
};

export const useAutoSync = ({
    stream,
    episodeId,
    streamUrl = null,
    selectedExtraTrack,
    loadedExtraTrackId,
    currentTimeMs = null,
    onDelayChanged,
}: UseAutoSyncArgs): UseAutoSyncResult => {
    const [autoSyncEnabled, setAutoSyncEnabledState] = useState<boolean>(
        () => getSetting('autoSyncSubtitles')
    );
    const [autoSyncHelperUrl, setAutoSyncHelperUrl] = useState<string>(
        () => getSetting('autoSyncHelperUrl')
    );
    const [autoSyncStatus, setAutoSyncStatus] = useState<string | null>(null);

    const onDelayChangedRef = useRef(onDelayChanged);
    onDelayChangedRef.current = onDelayChanged;

    const currentTimeMsRef = useRef(currentTimeMs);
    currentTimeMsRef.current = currentTimeMs;

    const activeRequest = useRef<AbortController | null>(null);
    const [retry, setRetry] = useState(0);
    const ignoredRetry = useRef(0);
    const syncResults = useRef(new Map<string, Record<string, unknown>>());
    const [drift, setDrift] = useState<{ offset: number; scale: number; stream: unknown; trackId: string; url: string } | null>(null);
    const lastAppliedDelay = useRef<number | null>(null);
    const cancelAutoSync = useCallback(() => {
        activeRequest.current?.abort();
        setDrift(null);
        setAutoSyncStatus(null);
    }, []);
    const retryAutoSync = useCallback(() => setRetry((value) => value + 1), []);

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setAutoSyncEnabledState((prev) => (
                prev === nextSettings.autoSyncSubtitles ? prev : nextSettings.autoSyncSubtitles
            ));
            setAutoSyncHelperUrl((prev) => (
                prev === nextSettings.autoSyncHelperUrl ? prev : nextSettings.autoSyncHelperUrl
            ));
        });
    }, []);

    const setAutoSyncEnabled = useCallback((value: boolean) => {
        setSetting('autoSyncSubtitles', value);
        if (!value) {
            cancelAutoSync();
        }
    }, [cancelAutoSync]);

    const selectedTrackId = selectedExtraTrack?.id ?? null;
    const selectedTrackUrl = selectedExtraTrack?.fallbackUrl ?? selectedExtraTrack?.url ?? null;
    const addonSynced = /\b(?:auto[- ]synced|pre[- ]synced|synced (?:to|for) (?:this|current) (?:video|stream|release))\b/i
        .test(selectedExtraTrack?.label ?? '');
    const isTrackLoaded = selectedTrackId !== null && (
        loadedExtraTrackId === undefined || loadedExtraTrackId === selectedTrackId
    );

    useEffect(() => {
        setDrift(null);
        lastAppliedDelay.current = null;
        setAutoSyncStatus(null);
        if (!autoSyncEnabled || stream === null || !selectedTrackId || !isTrackLoaded) return;
        const manualRetry = retry !== ignoredRetry.current;
        ignoredRetry.current = retry;
        if (addonSynced && !manualRetry) {
            setAutoSyncStatus('Auto-synced by addon');
            return;
        }

        const controller = new AbortController();
        activeRequest.current = controller;

        const runSync = async () => {
            try {
                // Only align against subtitles extracted from the active stream.
                // A different addon track can be from another episode; comparing
                // timestamp patterns alone can still look "confident" and apply
                // a very wrong delay. The local helper verifies the reference is
                // part of the stream currently being played.
                const trimmedHelperUrl = autoSyncHelperUrl.trim().replace(/\/+$/, '');
                if (!trimmedHelperUrl || !streamUrl || !selectedTrackUrl) {
                    setAutoSyncStatus('Auto-sync unavailable for this track');
                    return;
                }

                const cacheKey = JSON.stringify([trimmedHelperUrl, episodeId, streamUrl, selectedTrackUrl]);
                let syncData = manualRetry ? undefined : syncResults.current.get(cacheKey);
                if (!syncData) {
                    setAutoSyncStatus('Syncing…');
                    const healthRes = await fetchJsonWithTimeout(
                        `${trimmedHelperUrl}/health`,
                        { method: 'GET' },
                        HELPER_HEALTH_TIMEOUT_MS,
                        controller.signal
                    );

                    if (!healthRes.ok) {
                        if (!controller.signal.aborted) {
                            setAutoSyncStatus('Local sync helper unavailable');
                        }
                        return;
                    }

                    const healthData = healthRes.data;
                    if (healthData?.ok !== true || !healthData.engine || healthData.engine === 'none') {
                        if (!controller.signal.aborted) {
                            setAutoSyncStatus('Local sync helper unavailable');
                        }
                        return;
                    }

                    const syncRes = await fetchJsonWithTimeout(
                        `${trimmedHelperUrl}/sync`,
                        {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                streamUrl,
                                subtitleUrl: selectedTrackUrl,
                            }),
                        },
                        HELPER_SYNC_TIMEOUT_MS,
                        controller.signal
                    );

                    if (controller.signal.aborted) {
                        return;
                    }

                    syncData = syncRes.data;
                    if (!syncRes.ok || syncData.ok !== true) {
                        const reasons: Record<string, string> = {
                            no_embedded_subtitles: 'No sync reference. Install ffsubsync for audio sync.',
                            low_confidence: 'Could not confidently match subtitle timing',
                            audio_busy: 'Audio sync is busy. Try again shortly.',
                            unsupported_subtitle: 'This subtitle format could not be synced',
                        };
                        setAutoSyncStatus(reasons[String(syncData.reason)] ?? 'Auto-sync unavailable');
                        return;
                    }
                }

                const confidence =
                    typeof syncData?.confidence === 'number' && Number.isFinite(syncData.confidence)
                        ? syncData.confidence
                        : 0;
                if (
                    (confidence >= MIN_CONFIDENCE || syncData.source === 'audio') &&
                    typeof syncData?.offsetMs === 'number' &&
                    Number.isFinite(syncData.offsetMs)
                ) {
                    const results = syncResults.current;
                    results.set(cacheKey, syncData);
                    if (results.size > 12) {
                        const oldest = results.keys().next().value;
                        if (oldest !== undefined) results.delete(oldest);
                    }
                    const activeTimeMs =
                        typeof currentTimeMsRef.current === 'number' &&
                        Number.isFinite(currentTimeMsRef.current) &&
                        currentTimeMsRef.current >= 0
                            ? currentTimeMsRef.current
                            : 0;
                    const scale =
                        typeof syncData.scale === 'number' &&
                        Number.isFinite(syncData.scale) &&
                        syncData.scale > 0
                            ? syncData.scale
                            : 1;
                    const roundedOffset = Math.round(activeTimeMs - (activeTimeMs - syncData.offsetMs) / scale);
                    onDelayChangedRef.current(roundedOffset);
                    lastAppliedDelay.current = roundedOffset;
                    if (scale !== 1) {
                        setDrift({ offset: syncData.offsetMs, scale, stream, trackId: selectedTrackId, url: selectedTrackUrl });
                    }
                    setAutoSyncStatus(syncData.source === 'audio'
                        ? `${formatSyncStatus(roundedOffset)} · Audio`
                        : formatSyncStatus(roundedOffset));
                    return;
                }

                setAutoSyncStatus('Could not confidently match subtitle timing');
            } catch {
                // Fail silently when helper or subtitle fetch is unavailable
                if (!controller.signal.aborted) {
                    setAutoSyncStatus('Auto-sync unavailable or timed out');
                }
            }
        };

        void runSync();

        return () => {
            controller.abort();
        };
    }, [
        addonSynced,
        autoSyncEnabled,
        autoSyncHelperUrl,
        episodeId,
        isTrackLoaded,
        retry,
        selectedTrackId,
        selectedTrackUrl,
        stream,
        streamUrl,
    ]);

    useEffect(() => {
        if (!autoSyncEnabled || !drift || drift.url !== selectedTrackUrl ||
            drift.stream !== stream || drift.trackId !== selectedTrackId ||
            typeof currentTimeMs !== 'number' || !Number.isFinite(currentTimeMs)) return;
        const delay = Math.round(currentTimeMs - (currentTimeMs - drift.offset) / drift.scale);
        if (Math.abs(delay - (lastAppliedDelay.current ?? 0)) >= 100) {
            lastAppliedDelay.current = delay;
            onDelayChangedRef.current(delay);
        }
    }, [autoSyncEnabled, currentTimeMs, drift, selectedTrackId, selectedTrackUrl, stream]);

    return {
        autoSyncEnabled,
        setAutoSyncEnabled,
        autoSyncStatus,
        cancelAutoSync,
        retryAutoSync,
    };
};

export default useAutoSync;
