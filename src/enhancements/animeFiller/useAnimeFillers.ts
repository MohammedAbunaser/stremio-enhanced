// Copyright (C) 2017-2026 Smart code 203358507

import { useEffect, useState } from 'react';
import { getSetting, subscribeSettings } from '../config.ts';
import { fetchAnimeFillerEpisodes } from './fetchAnimeFillers.ts';

export type UseAnimeFillersArgs = {
    imdbId?: string | null;
    season?: number | null;
    enabled?: boolean;
};

const EMPTY_SET = new Set<number>();

export const useAnimeFillers = ({
    imdbId = null,
    season = undefined,
    enabled = true,
}: UseAnimeFillersArgs = {}): Set<number> => {
    const [showBadges, setShowBadges] = useState<boolean>(() =>
        getSetting('showAnimeFillerBadges')
    );
    const [fillerEpisodes, setFillerEpisodes] = useState<Set<number>>(EMPTY_SET);

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setShowBadges(nextSettings.showAnimeFillerBadges);
        });
    }, []);

    useEffect(() => {
        const trimmedId = typeof imdbId === 'string' ? imdbId.trim() : '';
        if (!enabled || !showBadges || !trimmedId) {
            setFillerEpisodes(EMPTY_SET);
            return;
        }

        const controller = new AbortController();
        const normalizedSeason = typeof season === 'number' && Number.isFinite(season) ? season : undefined;

        setFillerEpisodes(EMPTY_SET);

        void fetchAnimeFillerEpisodes(trimmedId, normalizedSeason, controller.signal).then((episodes) => {
            if (!controller.signal.aborted) {
                setFillerEpisodes(episodes.length > 0 ? new Set(episodes) : EMPTY_SET);
            }
        });

        return () => {
            controller.abort();
        };
    }, [imdbId, season, enabled, showBadges]);

    return fillerEpisodes;
};

export default useAnimeFillers;
