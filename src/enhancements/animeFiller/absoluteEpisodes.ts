// Copyright (C) 2017-2026 Smart code 203358507

export type EpisodeRef = {
    season?: number | null;
    episode?: number | null;
};

const isPositiveInt = (value: unknown): value is number => {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
};

/**
 * AnimeFillerList numbers episodes absolutely across the whole show, while Stremio metadata
 * often splits them into seasons. This maps "season:episode" to the absolute number.
 * Single-season shows keep their own episode numbers.
 */
export const buildAbsoluteEpisodeMap = (videos: EpisodeRef[] | null | undefined): Map<string, number> => {
    const map = new Map<string, number>();
    if (!Array.isArray(videos)) {
        return map;
    }

    const refs = videos.filter(
        (v): v is { season: number; episode: number } => isPositiveInt(v?.season) && isPositiveInt(v?.episode)
    );
    const seasons = new Set(refs.map((v) => v.season));

    if (seasons.size <= 1) {
        for (const v of refs) {
            map.set(`${v.season}:${v.episode}`, v.episode);
        }
        return map;
    }

    const sorted = [...refs].sort((a, b) => a.season - b.season || a.episode - b.episode);
    sorted.forEach((v, index) => {
        map.set(`${v.season}:${v.episode}`, index + 1);
    });
    return map;
};

export const resolveAbsoluteEpisode = (
    map: Map<string, number>,
    season: number | null | undefined,
    episode: number | null | undefined
): number | null => {
    if (!isPositiveInt(episode)) {
        return null;
    }
    if (isPositiveInt(season)) {
        const abs = map.get(`${season}:${episode}`);
        if (typeof abs === 'number') {
            return abs;
        }
    }
    return episode;
};
