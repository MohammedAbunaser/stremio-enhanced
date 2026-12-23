// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSetting, subscribeSettings } from '../config.ts';
import { fetchAnimeFillerData } from './fetchAnimeFillers.ts';
import { buildAbsoluteEpisodeMap, resolveAbsoluteEpisode } from './absoluteEpisodes.ts';
import type { EpisodeRef } from './absoluteEpisodes.ts';

export type UseAnimeFillersArgs = {
    imdbId?: string | null;
    title?: string | null;
    season?: number | null;
    videos?: EpisodeRef[] | null;
    enabled?: boolean;
};

export type AnimeFillerLookup = {
    isFiller: (season: number | null | undefined, episode: number | null | undefined) => boolean;
    isMixed: (season: number | null | undefined, episode: number | null | undefined) => boolean;
};

const EMPTY_SET = new Set<number>();

export const useAnimeFillers = ({
    imdbId = null,
    title = null,
    season = undefined,
    videos = null,
    enabled = true,
}: UseAnimeFillersArgs = {}): AnimeFillerLookup => {
    const [showBadges, setShowBadges] = useState<boolean>(() => getSetting('showAnimeFillerBadges'));
    const [helperUrl, setHelperUrl] = useState<string>(() => getSetting('autoSyncHelperUrl'));
    const [fillerEpisodes, setFillerEpisodes] = useState<Set<number>>(EMPTY_SET);
    const [mixedEpisodes, setMixedEpisodes] = useState<Set<number>>(EMPTY_SET);

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setShowBadges(nextSettings.showAnimeFillerBadges);
            setHelperUrl(nextSettings.autoSyncHelperUrl);
        });
    }, []);

    useEffect(() => {
        const trimmedId = typeof imdbId === 'string' ? imdbId.trim() : '';
        const trimmedTitle = typeof title === 'string' ? title.trim() : '';
        if (!enabled || !showBadges || (!trimmedId && !trimmedTitle)) {
            setFillerEpisodes(EMPTY_SET);
            setMixedEpisodes(EMPTY_SET);
            return;
        }

        const controller = new AbortController();
        const normalizedSeason = typeof season === 'number' && Number.isFinite(season) ? season : undefined;

        void fetchAnimeFillerData({
            title: trimmedTitle,
            imdbId: trimmedId,
            season: normalizedSeason,
            helperUrl,
            signal: controller.signal,
        }).then((data) => {
            if (!controller.signal.aborted) {
                setFillerEpisodes(data.filler.length > 0 ? new Set(data.filler) : EMPTY_SET);
                setMixedEpisodes(data.mixed.length > 0 ? new Set(data.mixed) : EMPTY_SET);
            }
        });

        return () => {
            controller.abort();
        };
    }, [imdbId, title, season, enabled, showBadges, helperUrl]);

    const absoluteMap = useMemo(() => buildAbsoluteEpisodeMap(videos), [videos]);

    const isFiller = useCallback((s: number | null | undefined, e: number | null | undefined) => {
        const abs = resolveAbsoluteEpisode(absoluteMap, s, e);
        return abs !== null && fillerEpisodes.has(abs);
    }, [absoluteMap, fillerEpisodes]);

    const isMixed = useCallback((s: number | null | undefined, e: number | null | undefined) => {
        const abs = resolveAbsoluteEpisode(absoluteMap, s, e);
        return abs !== null && mixedEpisodes.has(abs);
    }, [absoluteMap, mixedEpisodes]);

    return useMemo(() => ({ isFiller, isMixed }), [isFiller, isMixed]);
};

export default useAnimeFillers;
