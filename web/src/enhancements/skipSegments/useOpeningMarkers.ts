// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SkipSegment } from './segmentMatcher.ts';

const STORAGE_KEY = 'stremio_enhanced_opening_markers_v1';
const MAX_ENTRIES = 200;
type Marker = { startMs: number; endMs?: number };

const readMarkers = (): [string, Marker][] => {
    try {
        const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
};

export const useOpeningMarkers = (episodeId: string | null, release: string | undefined, durationMs: number | null) => {
    const [record, setRecord] = useState<{ identity: string; key: string; marker?: Marker } | null>(null);
    const identity = episodeId && release ? JSON.stringify([episodeId, release]) : null;
    useEffect(() => {
        if (!identity || !globalThis.crypto?.subtle) return;
        let stale = false;
        void crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity)).then((digest) => {
            if (stale) return;
            const key = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
            setRecord({ identity, key, marker: readMarkers().find((entry) => entry?.[0] === key)?.[1] });
        }).catch(() => {});
        return () => { stale = true; };
    }, [identity]);

    const current = identity && record?.identity === identity ? record : null;
    const setMarker = useCallback((action: 'start' | 'end' | 'clear', timeMs?: number) => {
        if (!current) return false;
        let marker: Marker | undefined;
        if (action !== 'clear') {
            if (timeMs === undefined || !Number.isFinite(timeMs) || timeMs < 0 || !durationMs || timeMs >= durationMs) return false;
            const time = Math.round(timeMs);
            if (action === 'start') {
                marker = { startMs: time, endMs: current.marker?.endMs && current.marker.endMs > time ? current.marker.endMs : undefined };
            } else {
                if (!current.marker || time <= current.marker.startMs) return false;
                marker = { ...current.marker, endMs: time };
            }
        }
        const entries = readMarkers().filter((entry) => Array.isArray(entry) && entry[0] !== current.key);
        if (marker) entries.push([current.key, marker]);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
        } catch {
            return false;
        }
        setRecord({ ...current, marker });
        return true;
    }, [current, durationMs]);

    const opening = useMemo<SkipSegment | null>(() => {
        const marker = current?.marker;
        if (!marker || !Number.isFinite(marker.startMs) || marker.startMs < 0 ||
            marker.endMs === undefined || !Number.isFinite(marker.endMs) ||
            marker.endMs <= marker.startMs || !durationMs || marker.endMs >= durationMs) return null;
        return { type: 'intro', start: marker.startMs / 1000, end: marker.endMs / 1000 };
    }, [current, durationMs]);

    return { opening, canMark: Boolean(current && durationMs), marker: current?.marker, setMarker };
};
