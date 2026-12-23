// Copyright (C) 2017-2026 Smart code 203358507

import { useEffect, useMemo, useRef, useState } from 'react';
import {
    findActiveCues,
    isDualSubtitleTrackSupported,
    mergeSubtitleCues,
    parseSubtitleCues,
    type SubtitleCue,
} from './parseSubtitleCues';

export { isDualSubtitleTrackSupported };

export type DualSubtitleTrack = {
    id: string;
    url?: string | null;
    fallbackUrl?: string | null;
    lang?: string | null;
    label?: string | null;
    origin?: string | null;
    embedded?: boolean;
    nativeExternal?: boolean;
    subtitleIndex?: number | null;
    ffIndex?: number | null;
    codec?: string | null;
    ass?: boolean;
};

type UseDualSubtitleArgs = {
    track: DualSubtitleTrack | null;
    helperUrl: string;
    streamUrl: string | null;
    autoSyncEnabled: boolean;
    currentTimeMs: number | null;
    paused?: boolean | null;
    playbackSpeed?: number | null;
    manualDelayMs?: number;
};

export type UseDualSubtitleResult = {
    activeCues: SubtitleCue[];
    status: string | null;
    isLoading: boolean;
    lang: string | null;
};

const SYNC_TIMEOUT_MS = 48_000;
const EMBEDDED_WINDOW_STEP_MS = 30_000;
const EMBEDDED_PREFETCH_THRESHOLD_MS = 20_000;

const resolveEmbeddedTrackIndices = (track: DualSubtitleTrack): { index: string; ordinal: string } | null => {
    let subIdx: number | null =
        typeof track.subtitleIndex === 'number' && Number.isInteger(track.subtitleIndex) && track.subtitleIndex >= 0
            ? track.subtitleIndex
            : null;
    if (subIdx === null) {
        const match = /^EMBEDDED_(\d+)$/i.exec(track.id);
        if (match) {
            subIdx = Math.max(0, Number.parseInt(match[1], 10) - 1);
        }
    }
    const ordinal = subIdx !== null ? `s:${subIdx}` : null;
    const ffIndex =
        typeof track.ffIndex === 'number' && Number.isInteger(track.ffIndex) && track.ffIndex >= 0
            ? String(track.ffIndex)
            : null;
    if (!ffIndex && !ordinal) return null;
    return {
        index: ffIndex ?? ordinal!,
        ordinal: ordinal ?? `s:0`,
    };
};

const cuesEqual = (a: readonly SubtitleCue[], b: readonly SubtitleCue[]): boolean => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i].startMs !== b[i].startMs || a[i].endMs !== b[i].endMs || a[i].text !== b[i].text) {
            return false;
        }
    }
    return true;
};

export const useDualSubtitle = ({
    track,
    helperUrl,
    streamUrl,
    autoSyncEnabled,
    currentTimeMs,
    paused = false,
    playbackSpeed = 1,
    manualDelayMs = 0,
}: UseDualSubtitleArgs): UseDualSubtitleResult => {
    const [cues, setCues] = useState<SubtitleCue[]>([]);
    const [syncTransform, setSyncTransform] = useState<{ offsetMs: number; scale: number }>({ offsetMs: 0, scale: 1 });
    const [status, setStatus] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [activeCues, setActiveCues] = useState<SubtitleCue[]>([]);

    const loadedKeyRef = useRef<string | null>(null);
    const fetchedWindowsRef = useRef<Set<number>>(new Set());
    const inFlightWindowsRef = useRef<Map<number, AbortController>>(new Map());
    const clockRef = useRef<{ baseTimeMs: number | null; basePerfMs: number }>({ baseTimeMs: null, basePerfMs: 0 });
    const activeCuesRef = useRef<SubtitleCue[]>([]);

    const isEmbedded = Boolean(track?.embedded);
    const trackUrl = !isEmbedded ? (track?.fallbackUrl ?? track?.url ?? null) : null;
    const embeddedIndices = useMemo(
        () => (track && isEmbedded ? resolveEmbeddedTrackIndices(track) : null),
        [track, isEmbedded],
    );
    const trimmedHelper = (helperUrl || 'http://127.0.0.1:11471').trim().replace(/\/+$/, '');

    const trackKey = useMemo(() => {
        if (!track || !isDualSubtitleTrackSupported(track)) return null;
        if (isEmbedded) {
            if (!streamUrl || !embeddedIndices) return null;
            return JSON.stringify(['embedded', track.id, streamUrl, embeddedIndices.index, embeddedIndices.ordinal, trimmedHelper]);
        }
        if (!trackUrl) return null;
        return JSON.stringify(['external', track.id, trackUrl, trimmedHelper]);
    }, [track, isEmbedded, streamUrl, embeddedIndices, trackUrl, trimmedHelper]);

    // Track clock anchor whenever video.state.time ticks
    useEffect(() => {
        if (typeof currentTimeMs === 'number' && Number.isFinite(currentTimeMs)) {
            clockRef.current = {
                baseTimeMs: currentTimeMs,
                basePerfMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
            };
        } else {
            clockRef.current = { baseTimeMs: null, basePerfMs: 0 };
        }
    }, [currentTimeMs]);

    // Reset state & abort in-flight window fetches when track changes
    useEffect(() => {
        for (const ctrl of inFlightWindowsRef.current.values()) {
            ctrl.abort();
        }
        inFlightWindowsRef.current.clear();
        fetchedWindowsRef.current.clear();
        loadedKeyRef.current = trackKey;
        setCues([]);
        setSyncTransform({ offsetMs: 0, scale: 1 });
        activeCuesRef.current = [];
        setActiveCues([]);

        if (!track || !trackKey) {
            setStatus(null);
            setIsLoading(false);
            return;
        }

        if (isEmbedded) {
            setStatus('Embedded · In sync');
            setIsLoading(true);
            return;
        }

        if (!trackUrl) {
            setStatus('Unavailable');
            setIsLoading(false);
            return;
        }

        const controller = new AbortController();
        setIsLoading(true);
        setStatus('Loading…');

        const fetchUrl = `${trimmedHelper}/sub-utf8?url=${encodeURIComponent(trackUrl)}`;
        fetch(fetchUrl, { signal: controller.signal })
            .then(async (res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.text();
            })
            .then((text) => {
                if (controller.signal.aborted || loadedKeyRef.current !== trackKey) return;
                const parsed = parseSubtitleCues(text);
                setCues(parsed);
                setIsLoading(false);
                setStatus(parsed.length > 0 ? null : 'Empty subtitle file');
            })
            .catch(() => {
                if (!controller.signal.aborted && loadedKeyRef.current === trackKey) {
                    setCues([]);
                    setIsLoading(false);
                    setStatus('Unavailable');
                }
            });

        return () => {
            controller.abort();
        };
    }, [trackKey, track, isEmbedded, trackUrl, trimmedHelper]);

    // Windowed extraction for embedded tracks via /embedded-subtitle-style
    const embeddedWindowBucket = useMemo(() => {
        if (!isEmbedded || !trackKey) return null;
        const safeTime = typeof currentTimeMs === 'number' && Number.isFinite(currentTimeMs) && currentTimeMs >= 0
            ? currentTimeMs
            : 0;
        return Math.floor(safeTime / EMBEDDED_WINDOW_STEP_MS) * EMBEDDED_WINDOW_STEP_MS;
    }, [isEmbedded, trackKey, currentTimeMs]);

    const shouldPrefetchNextWindow = Boolean(
        isEmbedded &&
        embeddedWindowBucket !== null &&
        typeof currentTimeMs === 'number' &&
        Number.isFinite(currentTimeMs) &&
        currentTimeMs - embeddedWindowBucket >= EMBEDDED_PREFETCH_THRESHOLD_MS,
    );

    useEffect(() => {
        if (!isEmbedded || !trackKey || !streamUrl || !embeddedIndices || embeddedWindowBucket === null) {
            return;
        }

        const fetchWindow = (fromMs: number, isPrimaryBucket: boolean) => {
            if (fetchedWindowsRef.current.has(fromMs) || inFlightWindowsRef.current.has(fromMs)) {
                return;
            }
            const controller = new AbortController();
            inFlightWindowsRef.current.set(fromMs, controller);
            if (isPrimaryBucket && fetchedWindowsRef.current.size === 0) {
                setIsLoading(true);
            }

            const url = new URL('/embedded-subtitle-style', trimmedHelper);
            url.searchParams.set('url', streamUrl);
            url.searchParams.set('index', embeddedIndices.index);
            url.searchParams.set('ordinal', embeddedIndices.ordinal);
            url.searchParams.set('from', String(fromMs));

            fetch(url.toString(), { signal: controller.signal })
                .then(async (res) => {
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    return res.text();
                })
                .then((text) => {
                    inFlightWindowsRef.current.delete(fromMs);
                    if (controller.signal.aborted || loadedKeyRef.current !== trackKey) return;
                    fetchedWindowsRef.current.add(fromMs);
                    const parsed = parseSubtitleCues(text);
                    if (parsed.length > 0) {
                        setCues((prev) => mergeSubtitleCues(prev, parsed));
                    }
                    setIsLoading(false);
                    setStatus('Embedded · In sync');
                })
                .catch(() => {
                    inFlightWindowsRef.current.delete(fromMs);
                    if (!controller.signal.aborted && loadedKeyRef.current === trackKey && isPrimaryBucket) {
                        setIsLoading(false);
                        if (fetchedWindowsRef.current.size === 0) {
                            setStatus('Failed to extract embedded track');
                        }
                    }
                });
        };

        fetchWindow(embeddedWindowBucket, true);
        if (shouldPrefetchNextWindow) {
            fetchWindow(embeddedWindowBucket + EMBEDDED_WINDOW_STEP_MS, false);
        }
    }, [isEmbedded, trackKey, streamUrl, embeddedIndices, trimmedHelper, embeddedWindowBucket, shouldPrefetchNextWindow]);

    // Auto-sync external dual tracks (embedded tracks are natively in sync with the video)
    useEffect(() => {
        if (isEmbedded || !autoSyncEnabled || !trackUrl || !streamUrl || !trimmedHelper || cues.length === 0) {
            return;
        }
        const controller = new AbortController();
        const timer = globalThis.setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);

        fetch(`${trimmedHelper}/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                streamUrl,
                subtitleUrl: trackUrl,
            }),
            signal: controller.signal,
        })
            .then(async (res) => ({ ok: res.ok, data: await res.json() }))
            .then(({ ok, data }) => {
                if (controller.signal.aborted || !ok || data?.ok !== true) return;
                const offsetMs = typeof data.offsetMs === 'number' && Number.isFinite(data.offsetMs)
                    ? data.offsetMs
                    : null;
                const scale = typeof data.scale === 'number' && Number.isFinite(data.scale) && data.scale > 0
                    ? data.scale
                    : 1;
                if (offsetMs !== null) {
                    setSyncTransform({ offsetMs, scale });
                    const secs = (offsetMs / 1000).toFixed(1);
                    setStatus(`Auto-synced (${offsetMs >= 0 ? '+' : ''}${secs}s)`);
                }
            })
            .catch(() => {
                // Keep unsynced secondary cues silently if auto-sync fails
            })
            .finally(() => {
                globalThis.clearTimeout(timer);
            });

        return () => {
            globalThis.clearTimeout(timer);
            controller.abort();
        };
    }, [isEmbedded, autoSyncEnabled, cues.length, streamUrl, trackUrl, trimmedHelper]);

    // Smooth RAF-driven cue selection so dual subtitles appear at exact ms boundaries
    useEffect(() => {
        if (cues.length === 0) {
            if (activeCuesRef.current.length > 0) {
                activeCuesRef.current = [];
                setActiveCues([]);
            }
            return;
        }

        const speed = typeof playbackSpeed === 'number' && Number.isFinite(playbackSpeed) && playbackSpeed > 0
            ? playbackSpeed
            : 1;
        const safeManualDelay = typeof manualDelayMs === 'number' && Number.isFinite(manualDelayMs)
            ? manualDelayMs
            : 0;

        const computeAtNow = () => {
            const { baseTimeMs, basePerfMs } = clockRef.current;
            if (baseTimeMs === null) return;
            const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
            const elapsed = paused ? 0 : Math.min(2500, Math.max(0, (nowPerf - basePerfMs) * speed));
            const effectiveTimeMs = baseTimeMs + elapsed;
            const cueTimeMs = (effectiveTimeMs - syncTransform.offsetMs - safeManualDelay) / syncTransform.scale;
            const next = findActiveCues(cues, cueTimeMs);
            if (!cuesEqual(activeCuesRef.current, next)) {
                activeCuesRef.current = next;
                setActiveCues(next);
            }
        };

        computeAtNow();
        if (paused || typeof requestAnimationFrame !== 'function') {
            return;
        }

        let rafId: number | null = null;
        const tick = () => {
            computeAtNow();
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);

        return () => {
            if (rafId !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafId);
            }
        };
    }, [cues, currentTimeMs, paused, playbackSpeed, manualDelayMs, syncTransform.offsetMs, syncTransform.scale]);

    return {
        activeCues,
        status,
        isLoading,
        lang: track?.lang ?? null,
    };
};

export default useDualSubtitle;
