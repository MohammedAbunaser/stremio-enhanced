// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSetting, subscribeSettings, type IntegrationsSettings, type SkipSegmentsSettings } from '../config.ts';
import { buildAbsoluteEpisodeMap, resolveAbsoluteEpisode, type EpisodeRef } from '../animeFiller/absoluteEpisodes.ts';
import {
    fetchEpisodeSkipSegments,
    findPostCreditStartSec,
    getActiveSkipAction,
    mergeSkipSegments,
    snapSegmentsToChapters,
    type Cue,
    type MediaChapter,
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
    episodeTitle?: string | null;
    showTitle?: string | null;
    videos?: EpisodeRef[] | null;
    opening?: SkipSegment | null;
    malId?: number | string | null;
    currentTimeMs?: number | null;
    durationMs?: number | null;
    introOutro?: StremioIntroOutro | null;
    chapters?: MediaChapter[] | null;
    streamUrl?: string | null;
    helperUrl?: string | null;
    subtitleCues?: Cue[] | null;
    extraSubtitlesPreview?: SubtitlePreviewCue[] | null;
    onSeekMs: (targetMs: number) => void;
};

export type UseSkipSegmentsResult = {
    activeAction: SkipAction | null;
    activeSegmentKey: string | null;
    outroStartMs: number | null;
    hasPostCredits: boolean;
    timelineMarkersMs: number[];
    dismissCurrent: () => void;
    skipCurrent: () => void;
};

const EMPTY_SEGMENTS: SkipSegment[] = [];
const SKIP_REFINE_TIMEOUT_MS = 12_000;

const getLocalHelperBaseUrl = (rawUrl?: string | null): string | null => {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
        ) {
            return trimmed;
        }
    } catch {
        return null;
    }
    return null;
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
    episodeTitle = null,
    showTitle = null,
    videos = null,
    opening = null,
    malId = null,
    currentTimeMs = null,
    durationMs = null,
    introOutro = null,
    chapters = null,
    streamUrl = null,
    helperUrl = undefined,
    subtitleCues = null,
    extraSubtitlesPreview = null,
    onSeekMs,
}: UseSkipSegmentsArgs): UseSkipSegmentsResult => {
    const [skipConfig, setSkipConfig] = useState<SkipSegmentsSettings>(() =>
        getSetting('skipSegments')
    );
    const [configuredHelperUrl, setConfiguredHelperUrl] = useState<string>(() =>
        getSetting('autoSyncHelperUrl')
    );
    const [integrations, setIntegrations] = useState<IntegrationsSettings>(() =>
        getSetting('integrations')
    );
    const [fetched, setFetched] = useState<{ episodeKey: string; key: string; segments: SkipSegment[] } | null>(null);
    const [refined, setRefined] = useState<{ streamUrl: string; key: string; segments: SkipSegment[] } | null>(null);
    const [dismissedKeys, setDismissedKeys] = useState<string[]>([]);

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setSkipConfig(nextSettings.skipSegments);
            setIntegrations(nextSettings.integrations);
            setConfiguredHelperUrl((prev) =>
                prev === nextSettings.autoSyncHelperUrl ? prev : nextSettings.autoSyncHelperUrl
            );
        });
    }, []);

    const absoluteEpisodeMap = useMemo(() => buildAbsoluteEpisodeMap(videos), [videos]);
    const absoluteEpisode = useMemo(
        () => resolveAbsoluteEpisode(absoluteEpisodeMap, season, episode),
        [absoluteEpisodeMap, season, episode]
    );
    const helperBaseUrl = getLocalHelperBaseUrl(helperUrl !== undefined ? helperUrl : configuredHelperUrl);

    const episodeKey = `${imdbId ?? ''}|${malId ?? ''}|${season ?? ''}|${episode ?? ''}`;

    const currentTimeSec =
        typeof currentTimeMs === 'number' && Number.isFinite(currentTimeMs)
            ? Math.floor(currentTimeMs / 1000)
            : null;
    const durationSec =
        typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
            ? durationMs / 1000
            : null;
    const knownEpisodeLengthSec =
        durationSec !== null && durationSec > 60 ? Math.round(durationSec / 2) * 2 : null;
    const lookupKey = JSON.stringify([episodeKey, knownEpisodeLengthSec, episodeTitle]);

    useEffect(() => {
        setDismissedKeys([]);
    }, [episodeKey]);

    useEffect(() => {
        if (!skipConfig.enabled) {
            setFetched(null);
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
            knownEpisodeLengthSec,
            episodeTitle,
            {
                showTitle,
                absoluteEpisode,
                helperUrl: helperBaseUrl,
                useAniSkip: integrations.useAniSkip,
                useAnimeSkip: integrations.useAnimeSkip,
                useIntroDb: integrations.useIntroDb,
                animeSkipClientId: integrations.animeSkipClientId,
                introDbApiKey: integrations.introDbApiKey,
            }
        ).then((segments) => {
            if (!controller.signal.aborted) {
                setFetched({ episodeKey, key: lookupKey, segments });
            }
        });

        return () => {
            controller.abort();
        };
    }, [
        episodeKey,
        lookupKey,
        imdbId,
        malId,
        season,
        episode,
        episodeTitle,
        showTitle,
        absoluteEpisode,
        helperBaseUrl,
        skipConfig.enabled,
        integrations.useAniSkip,
        integrations.useAnimeSkip,
        integrations.useIntroDb,
        integrations.animeSkipClientId,
        integrations.introDbApiKey,
        knownEpisodeLengthSec,
    ]);

    const fetchedSegments = fetched?.episodeKey === episodeKey ? fetched.segments : EMPTY_SEGMENTS;
    const automaticSegments = useMemo(
        () => snapSegmentsToChapters(fetchedSegments, chapters, durationSec),
        [fetchedSegments, chapters, durationSec]
    );

    const refineKey = useMemo(
        () => JSON.stringify([streamUrl, knownEpisodeLengthSec, automaticSegments]),
        [streamUrl, knownEpisodeLengthSec, automaticSegments]
    );

    useEffect(() => {
        if (!skipConfig.enabled || !streamUrl || knownEpisodeLengthSec === null || !helperBaseUrl || typeof globalThis.fetch !== 'function') {
            return;
        }
        if (!/^https?:\/\//i.test(streamUrl)) {
            return;
        }

        const controller = new AbortController();
        let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;
        // Defer local ffprobe/blackdetect refinement slightly after stream start so MPV's
        // initial demuxer buffer fill and subtitle auto-sync run without I/O contention.
        const deferId = globalThis.setTimeout(() => {
            if (controller.signal.aborted) return;
            timeoutId = globalThis.setTimeout(() => controller.abort(), SKIP_REFINE_TIMEOUT_MS);

            void globalThis.fetch(`${helperBaseUrl}/skip-refine`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    streamUrl,
                    durationSec: knownEpisodeLengthSec,
                    segments: automaticSegments,
                }),
                signal: controller.signal,
            })
                .then((res) => (res.ok ? res.json() : null))
                .then((data: { ok?: boolean; segments?: SkipSegment[] } | null) => {
                    if (!controller.signal.aborted && data?.ok === true && Array.isArray(data.segments)) {
                        setRefined({ streamUrl, key: refineKey, segments: data.segments });
                    }
                })
                .catch(() => undefined)
                .finally(() => {
                    if (timeoutId !== null) {
                        globalThis.clearTimeout(timeoutId);
                        timeoutId = null;
                    }
                });
        }, 6000);

        return () => {
            globalThis.clearTimeout(deferId);
            if (timeoutId !== null) {
                globalThis.clearTimeout(timeoutId);
            }
            controller.abort();
        };
    }, [skipConfig.enabled, streamUrl, knownEpisodeLengthSec, helperBaseUrl, refineKey, automaticSegments]);

    const refinedSegments = refined?.streamUrl === streamUrl && refined.key === refineKey
        ? refined.segments
        : automaticSegments;

    const mergedSegments = useMemo(() => {
        const builtinSegments = stremioIntroOutroToSegments(introOutro, durationSec);
        const segments = mergeSkipSegments(refinedSegments, builtinSegments);
        return opening ? [opening, ...segments.filter(({ type }) => type !== 'intro')] : segments;
    }, [refinedSegments, introOutro, durationSec, opening]);
    const timelineMarkersMs = useMemo(() =>
        mergedSegments.flatMap(({ start, end }) => [Math.round(start * 1000), Math.round(end * 1000)]),
    [mergedSegments]);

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
        const outroSeg = refinedSegments.find((seg) => seg.type === 'outro');
        return outroSeg ? Math.round(outroSeg.start * 1000) : null;
    }, [refinedSegments]);

    const hasPostCredits = useMemo(() => {
        if (!skipConfig.enabled || !skipConfig.postCredits) {
            return false;
        }
        const outroSeg = mergedSegments.find((seg) => seg.type === 'outro');
        if (!outroSeg || outroSeg.end - outroSeg.start < 30) {
            return false;
        }
        const postStart = findPostCreditStartSec(
            outroSeg.start,
            outroSeg.end,
            mergedSegments,
            normalizedCues,
            durationSec
        );
        return (
            postStart !== null &&
            postStart >= outroSeg.end + 5 &&
            (durationSec === null || postStart < durationSec - 5)
        );
    }, [skipConfig.enabled, skipConfig.postCredits, mergedSegments, normalizedCues, durationSec]);

    return {
        activeAction,
        activeSegmentKey,
        outroStartMs,
        hasPostCredits,
        timelineMarkersMs,
        dismissCurrent,
        skipCurrent,
    };
};

export default useSkipSegments;
