// Copyright (C) 2017-2026 Smart code 203358507

import { useEffect, useState } from 'react';
import { getSetting, subscribeSettings, type IntegrationsSettings } from '../config';
import {
    formatPosterRatingDisplay,
    getCachedPosterScores,
    requestPosterScores,
    subscribePosterScores,
    type PosterRatingDisplay,
} from './posterRatings';

export const useIntegrationsSettings = (): IntegrationsSettings => {
    const [integrations, setIntegrations] = useState<IntegrationsSettings>(() => getSetting('integrations'));

    useEffect(() => {
        return subscribeSettings((next) => {
            setIntegrations(next.integrations);
        });
    }, []);

    return integrations;
};

export const usePosterRating = (
    imdbId: string | null,
    mediaType: string | undefined,
    inlineRating: string | null,
    enabled: boolean,
    hasMdblistKey: boolean
): PosterRatingDisplay | null => {
    const [, setTick] = useState(0);

    useEffect(() => {
        if (!enabled || !imdbId || !hasMdblistKey) {
            return;
        }
        const unsubscribe = subscribePosterScores(imdbId, () => {
            setTick((prev) => prev + 1);
        });
        requestPosterScores(imdbId, mediaType);
        return unsubscribe;
    }, [enabled, imdbId, mediaType, hasMdblistKey]);

    if (!enabled) {
        return null;
    }

    const cachedScores = imdbId ? getCachedPosterScores(imdbId) : null;
    return formatPosterRatingDisplay(cachedScores, inlineRating);
};
