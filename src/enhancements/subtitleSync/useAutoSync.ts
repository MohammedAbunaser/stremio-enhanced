// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSetting, setSetting, subscribeSettings } from '../config.ts';
import { alignCues, parseSubtitleCues, type Cue } from './cueAlign.ts';

const FETCH_SUBTITLE_TIMEOUT_MS = 4000;
const HELPER_HEALTH_TIMEOUT_MS = 2000;
const HELPER_SYNC_TIMEOUT_MS = 12000;
const MIN_CONFIDENCE = 0.35;
const MIN_OFFSET_MS = 150;
const MIN_CUES = 5;

export type AutoSyncTrack = {
    id: string;
    url?: string | null;
};

export type AutoSyncPreviewCue = {
    startTime: number;
    endTime: number;
};

export type UseAutoSyncArgs = {
    stream: unknown | null;
    streamUrl?: string | null;
    selectedExtraTrack: AutoSyncTrack | null;
    loadedExtraTrackId?: string | null;
    currentTimeMs?: number | null;
    extraSubtitlesPreview?: AutoSyncPreviewCue[];
    referenceCues?: Cue[] | null;
    referenceTrackUrl?: string | null;
    onDelayChanged: (delayMs: number) => void;
};

export type UseAutoSyncResult = {
    autoSyncEnabled: boolean;
    setAutoSyncEnabled: (enabled: boolean) => void;
    autoSyncStatus: string | null;
};

const formatSyncStatus = (offsetMs: number): string => {
    const seconds = offsetMs / 1000;
    const sign = seconds >= 0 ? '+' : '';
    return `Auto-synced ${sign}${seconds.toFixed(1)}s`;
};

const previewToCues = (preview?: AutoSyncPreviewCue[] | null): Cue[] => {
    if (!Array.isArray(preview) || preview.length === 0) {
        return [];
    }

    const cues: Cue[] = [];
    for (const item of preview) {
        if (
            typeof item.startTime === 'number' &&
            typeof item.endTime === 'number' &&
            Number.isFinite(item.startTime) &&
            Number.isFinite(item.endTime) &&
            item.endTime > item.startTime
        ) {
            cues.push({
                startMs: item.startTime,
                endMs: item.endTime,
            });
        }
    }

    return cues;
};

const fetchWithTimeout = async (
    url: string,
    init: RequestInit,
    timeoutMs: number,
    outerSignal?: AbortSignal
): Promise<Response> => {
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
        return await fetch(url, {
            ...init,
            signal: controller.signal,
        });
    } finally {
        globalThis.clearTimeout(timeoutId);
        if (outerSignal) {
            outerSignal.removeEventListener('abort', onOuterAbort);
        }
    }
};

const fetchCuesFromUrl = async (url: string, outerSignal?: AbortSignal): Promise<Cue[]> => {
    const response = await fetchWithTimeout(url, { method: 'GET' }, FETCH_SUBTITLE_TIMEOUT_MS, outerSignal);
    if (!response.ok) {
        return [];
    }
    const text = await response.text();
    return parseSubtitleCues(text);
};

export const useAutoSync = ({
    stream,
    streamUrl = null,
    selectedExtraTrack,
    loadedExtraTrackId,
    currentTimeMs = null,
    extraSubtitlesPreview,
    referenceCues = null,
    referenceTrackUrl = null,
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

    const extraSubtitlesPreviewRef = useRef(extraSubtitlesPreview);
    extraSubtitlesPreviewRef.current = extraSubtitlesPreview;

    const referenceCuesRef = useRef(referenceCues);
    referenceCuesRef.current = referenceCues;

    const lastSyncedRef = useRef<{ stream: unknown; trackId: string; streamUrl: string | null } | null>(null);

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
            lastSyncedRef.current = null;
            setAutoSyncStatus(null);
        }
    }, []);

    useEffect(() => {
        lastSyncedRef.current = null;
        setAutoSyncStatus(null);
    }, [stream]);

    useEffect(() => {
        if (!selectedExtraTrack) {
            setAutoSyncStatus(null);
        }
    }, [selectedExtraTrack]);

    const selectedTrackId = selectedExtraTrack?.id ?? null;
    const selectedTrackUrl = selectedExtraTrack?.url ?? null;
    const isTrackLoaded = selectedTrackId !== null && (
        loadedExtraTrackId === undefined || loadedExtraTrackId === selectedTrackId
    );

    useEffect(() => {
        if (!autoSyncEnabled) {
            lastSyncedRef.current = null;
            return;
        }
        if (stream === null || !selectedTrackId || !isTrackLoaded) {
            return;
        }

        const lastSynced = lastSyncedRef.current;
        if (
            lastSynced !== null &&
            lastSynced.stream === stream &&
            lastSynced.trackId === selectedTrackId &&
            lastSynced.streamUrl === streamUrl
        ) {
            return;
        }

        const controller = new AbortController();

        const runSync = async () => {
            try {
                // Mode 1: In-browser cue alignment when reference cues are available
                let refCues: Cue[] = Array.isArray(referenceCuesRef.current) ? referenceCuesRef.current : [];
                if (refCues.length < MIN_CUES && referenceTrackUrl) {
                    try {
                        refCues = await fetchCuesFromUrl(referenceTrackUrl, controller.signal);
                    } catch {
                        refCues = [];
                    }
                }

                if (controller.signal.aborted) {
                    return;
                }

                if (refCues.length >= MIN_CUES) {
                    let targetCues: Cue[] = [];
                    if (selectedTrackUrl) {
                        try {
                            targetCues = await fetchCuesFromUrl(selectedTrackUrl, controller.signal);
                        } catch {
                            targetCues = [];
                        }
                    }
                    if (targetCues.length < MIN_CUES) {
                        const previewCues = previewToCues(extraSubtitlesPreviewRef.current);
                        if (previewCues.length > targetCues.length) {
                            targetCues = previewCues;
                        }
                    }

                    if (controller.signal.aborted) {
                        return;
                    }

                    if (targetCues.length >= MIN_CUES) {
                        const result = alignCues(refCues, targetCues);
                        const activeTimeMs =
                            typeof currentTimeMsRef.current === 'number' &&
                            Number.isFinite(currentTimeMsRef.current) &&
                            currentTimeMsRef.current >= 0
                                ? currentTimeMsRef.current
                                : 0;
                        const effectiveOffsetMs =
                            result.scale !== 1
                                ? result.offsetMs + activeTimeMs * (result.scale - 1)
                                : result.offsetMs;
                        const roundedOffset = Math.round(effectiveOffsetMs);
                        if (result.confidence >= MIN_CONFIDENCE) {
                            if (Math.abs(roundedOffset) >= MIN_OFFSET_MS) {
                                onDelayChangedRef.current(roundedOffset);
                                setAutoSyncStatus(formatSyncStatus(roundedOffset));
                            } else {
                                setAutoSyncStatus('Auto-synced');
                            }
                            return;
                        }
                    }

                    setAutoSyncStatus(null);
                    return;
                }

                // Mode 2: Optional local helper fallback
                const trimmedHelperUrl = autoSyncHelperUrl.trim().replace(/\/+$/, '');
                if (!trimmedHelperUrl || !streamUrl || !selectedTrackUrl) {
                    setAutoSyncStatus(null);
                    return;
                }

                const healthRes = await fetchWithTimeout(
                    `${trimmedHelperUrl}/health`,
                    { method: 'GET' },
                    HELPER_HEALTH_TIMEOUT_MS,
                    controller.signal
                );

                if (!healthRes.ok) {
                    if (!controller.signal.aborted) {
                        setAutoSyncStatus(null);
                    }
                    return;
                }

                const healthData = (await healthRes.json()) as { ok?: unknown; engine?: unknown };
                if (healthData?.ok !== true || !healthData.engine || healthData.engine === 'none') {
                    if (!controller.signal.aborted) {
                        setAutoSyncStatus(null);
                    }
                    return;
                }

                const syncRes = await fetchWithTimeout(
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

                if (!syncRes.ok) {
                    setAutoSyncStatus(null);
                    return;
                }

                const syncData = (await syncRes.json()) as {
                    offsetMs?: unknown;
                    scale?: unknown;
                    confidence?: unknown;
                };
                const confidence =
                    typeof syncData?.confidence === 'number' && Number.isFinite(syncData.confidence)
                        ? syncData.confidence
                        : 1;
                if (
                    confidence >= MIN_CONFIDENCE &&
                    typeof syncData?.offsetMs === 'number' &&
                    Number.isFinite(syncData.offsetMs)
                ) {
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
                    const effectiveOffsetMs =
                        scale !== 1
                            ? syncData.offsetMs + activeTimeMs * (scale - 1)
                            : syncData.offsetMs;
                    const roundedOffset = Math.round(effectiveOffsetMs);
                    if (Math.abs(roundedOffset) >= MIN_OFFSET_MS) {
                        onDelayChangedRef.current(roundedOffset);
                        setAutoSyncStatus(formatSyncStatus(roundedOffset));
                    } else {
                        setAutoSyncStatus('Auto-synced');
                    }
                    return;
                }

                setAutoSyncStatus(null);
            } catch {
                // Fail silently when helper or subtitle fetch is unavailable
                if (!controller.signal.aborted) {
                    setAutoSyncStatus(null);
                }
            } finally {
                if (!controller.signal.aborted) {
                    lastSyncedRef.current = { stream, trackId: selectedTrackId, streamUrl };
                }
            }
        };

        void runSync();

        return () => {
            controller.abort();
        };
    }, [
        autoSyncEnabled,
        autoSyncHelperUrl,
        isTrackLoaded,
        referenceTrackUrl,
        selectedTrackId,
        selectedTrackUrl,
        stream,
        streamUrl,
    ]);

    return {
        autoSyncEnabled,
        setAutoSyncEnabled,
        autoSyncStatus,
    };
};

export default useAutoSync;
