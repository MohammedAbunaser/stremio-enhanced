// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSetting, subscribeSettings, type SkipSegmentsSettings } from '../config.ts';
import type { Cue } from '../subtitleSync/cueAlign.ts';
import {
    fetchEpisodeSkipSegments,
    getActiveSkipAction,
    mergeSkipSegments,
    type SkipAction,
    type SkipSegment,
} from './segmentMatcher.ts';

export type StremioIntroOutro = {
    intro?: {
        from?: number | null;
        to?: number | null;
    } | null;
    outro?: number | null;
};

export type SubtitlePreviewCue = {
    startTime: number;
    endTime: number;
};

export type UseSkipSegmentsArgs = {
    imdbId?: string | null;
    season?: number | null;
    episode?: number | null;
    malId?: number | string | null;
    currentTimeMs?: number | null;
    durationMs?: number | null;
    introOutro?: StremioIntroOutro | null;
    subtitleCues?: Cue[] | null;
    extraSubtitlesPreview?: SubtitlePreviewCue[] | null;
    onSeekMs: (targetMs: number) => void;
};

export type UseSkipSegmentsResult = {
    activeAction: SkipAction | null;
    outroStartMs: number | null;
    dismissCurrent: () => void;
    skipCurrent: () => void;
};

const stremioIntroOutroToSegments = (
    introOutro: StremioIntroOutro | null | undefined,
    durationSec: number | null
): SkipSegment[] => {
    if (!introOutro) {
        return [];
    }

    const result: SkipSegment[] = [];

    const introFrom = introOutro.intro?.from;
    const introTo = introOutro.intro?.to;
    if (
        typeof introFrom === 'number' &&
        typeof introTo === 'number' &&
        Number.isFinite(introFrom) &&
        Number.isFinite(introTo) &&
        introFrom >= 0 &&
        introTo > introFrom
    ) {
        result.push({
            type: 'intro',
            start: introFrom / 1000,
            end: introTo / 1000,
        });
    }

    const outroStartMs = introOutro.outro;
    if (
        typeof outroStartMs === 'number' &&
        Number.isFinite(outroStartMs) &&
        outroStartMs > 0 &&
        durationSec !== null &&
        durationSec > outroStartMs / 1000
    ) {
        result.push({
            type: 'outro',
            start: outroStartMs / 1000,
            end: durationSec,
        });
    }

    return result;
};

const previewToCues = (preview?: SubtitlePreviewCue[] | null): Cue[] => {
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

export const getSegmentKeyForAction = (
    action: SkipAction,
    currentTimeSec: number,
    segments: SkipSegment[]
): string => {
    const matchType = action.type === 'postCredits' ? 'outro' : action.type;
    const matched = segments.find(
        (seg) => seg.type === matchType && currentTimeSec >= seg.start && currentTimeSec < seg.end
    );
    const start = matched ? matched.start : action.targetSec;
    return `${action.type}:${start}`;
};

export const reconcileDismissedKeys = (
    dismissedKeys: string[],
    activeSegmentKey: string | null
): string[] => {
    if (dismissedKeys.length === 0) {
        return dismissedKeys;
    }
    if (!activeSegmentKey) {
        return [];
    }
    const next = dismissedKeys.filter((key) => key === activeSegmentKey);
    return next.length === dismissedKeys.length ? dismissedKeys : next;
};

export const useSkipSegments = ({
    imdbId = null,
    season = null,
    episode = null,
    malId = null,
    currentTimeMs = null,
    durationMs = null,
    introOutro = null,
    subtitleCues = null,
    extraSubtitlesPreview = null,
    onSeekMs,
}: UseSkipSegmentsArgs): UseSkipSegmentsResult => {
    const [skipConfig, setSkipConfig] = useState<SkipSegmentsSettings>(() =>
        getSetting('skipSegments')
    );
    const [fetchedSegments, setFetchedSegments] = useState<SkipSegment[]>([]);
    const [dismissedKeys, setDismissedKeys] = useState<string[]>([]);

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setSkipConfig(nextSettings.skipSegments);
        });
    }, []);

    const episodeKey = `${imdbId ?? ''}|${malId ?? ''}|${season ?? ''}|${episode ?? ''}`;

    const currentTimeSec =
        typeof currentTimeMs === 'number' && Number.isFinite(currentTimeMs)
            ? currentTimeMs / 1000
            : null;
    const durationSec =
        typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
            ? durationMs / 1000
            : null;
    const knownEpisodeLengthSec =
        durationSec !== null && durationSec > 60 ? Math.round(durationSec) : null;

    useEffect(() => {
        setDismissedKeys([]);
        setFetchedSegments([]);
    }, [episodeKey]);

    useEffect(() => {
        if (!skipConfig.enabled) {
            setFetchedSegments([]);
            return;
        }
        if (!imdbId && !malId) {
            return;
        }
        if (knownEpisodeLengthSec === null) {
            return;
        }

        const controller = new AbortController();
        const seasonNum = typeof season === 'number' && Number.isFinite(season) ? season : undefined;
        const episodeNum = typeof episode === 'number' && Number.isFinite(episode) ? episode : undefined;

        void fetchEpisodeSkipSegments(
            imdbId ?? '',
            seasonNum,
            episodeNum,
            controller.signal,
            malId,
            knownEpisodeLengthSec
        ).then((segments) => {
            if (!controller.signal.aborted) {
                setFetchedSegments(segments);
            }
        });

        return () => {
            controller.abort();
        };
    }, [episodeKey, imdbId, malId, season, episode, skipConfig.enabled, knownEpisodeLengthSec]);

    const mergedSegments = useMemo(() => {
        const builtinSegments = stremioIntroOutroToSegments(introOutro, durationSec);
        return mergeSkipSegments(fetchedSegments, builtinSegments);
    }, [fetchedSegments, introOutro, durationSec]);

    const normalizedCues = useMemo(() => {
        if (Array.isArray(subtitleCues) && subtitleCues.length > 0) {
            return subtitleCues;
        }
        return previewToCues(extraSubtitlesPreview);
    }, [subtitleCues, extraSubtitlesPreview]);

    const rawAction = useMemo(() => {
        if (currentTimeSec === null) {
            return null;
        }
        return getActiveSkipAction(
            currentTimeSec,
            mergedSegments,
            normalizedCues,
            skipConfig,
            durationSec
        );
    }, [currentTimeSec, mergedSegments, normalizedCues, skipConfig, durationSec]);

    const activeSegmentKey = useMemo(() => {
        if (!rawAction || currentTimeSec === null) {
            return null;
        }
        return getSegmentKeyForAction(rawAction, currentTimeSec, mergedSegments);
    }, [rawAction, currentTimeSec, mergedSegments]);

    useEffect(() => {
        setDismissedKeys((prev) => reconcileDismissedKeys(prev, activeSegmentKey));
    }, [activeSegmentKey]);

    const activeAction = useMemo(() => {
        if (!rawAction || !activeSegmentKey) {
            return null;
        }
        if (dismissedKeys.includes(activeSegmentKey)) {
            return null;
        }
        return rawAction;
    }, [rawAction, activeSegmentKey, dismissedKeys]);

    const dismissCurrent = useCallback(() => {
        if (!activeSegmentKey) {
            return;
        }
        setDismissedKeys((prev) =>
            prev.includes(activeSegmentKey) ? prev : [...prev, activeSegmentKey]
        );
    }, [activeSegmentKey]);

    const skipCurrent = useCallback(() => {
        if (!activeAction) {
            return;
        }
        onSeekMs(Math.round(activeAction.targetSec * 1000));
    }, [activeAction, onSeekMs]);

    const outroStartMs = useMemo(() => {
        const outroSeg = fetchedSegments.find((seg) => seg.type === 'outro');
        return outroSeg ? Math.round(outroSeg.start * 1000) : null;
    }, [fetchedSegments]);

    return {
        activeAction,
        outroStartMs,
        dismissCurrent,
        skipCurrent,
    };
};

export default useSkipSegments;
