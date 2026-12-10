export type SearchableVideoItem<T extends { season?: number; episode?: number; title?: string }> = {
    video: T;
    releasedLabel: string | null | false | undefined;
};

const SEASON_EPISODE_RE = /^(?:s(?:eason)?\s*(\d+)\s*[-:.\s]*e(?:p(?:isode)?)?\s*(\d+)|(\d+)\s*[x:]\s*(\d+))$/i;
const EPISODE_NUMBER_RE = /^(?:#|e|ep|episode)?\s*(\d+)$/i;

export const parseEpisodeSearchQuery = (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return { kind: 'empty' as const };

    const seMatch = SEASON_EPISODE_RE.exec(trimmed);
    if (seMatch) {
        const season = Number(seMatch[1] ?? seMatch[3]);
        const episode = Number(seMatch[2] ?? seMatch[4]);
        if (Number.isFinite(season) && Number.isFinite(episode)) {
            return { kind: 'season-episode' as const, season, episode, text: trimmed.toLowerCase() };
        }
    }

    const epMatch = EPISODE_NUMBER_RE.exec(trimmed);
    if (epMatch) {
        const episode = Number(epMatch[1]);
        if (Number.isFinite(episode)) {
            return { kind: 'episode-number' as const, episode, digits: String(episode), text: trimmed.toLowerCase() };
        }
    }

    return { kind: 'text' as const, text: trimmed.toLowerCase() };
};

export const filterAndSortEpisodeItems = <T extends { season?: number; episode?: number; title?: string }>(
    currentSeasonItems: SearchableVideoItem<T>[],
    allSeasonItems: SearchableVideoItem<T>[],
    rawQuery: string
): SearchableVideoItem<T>[] => {
    const parsed = parseEpisodeSearchQuery(rawQuery);
    if (parsed.kind === 'empty') {
        return currentSeasonItems;
    }

    if (parsed.kind === 'season-episode') {
        return allSeasonItems.filter(
            ({ video }) => video.season === parsed.season && video.episode === parsed.episode
        );
    }

    if (parsed.kind === 'episode-number') {
        const exactCurrent: SearchableVideoItem<T>[] = [];
        const partialCurrent: SearchableVideoItem<T>[] = [];

        for (const item of currentSeasonItems) {
            const ep = item.video.episode;
            if (typeof ep === 'number' && ep === parsed.episode) {
                exactCurrent.push(item);
            } else if (
                (typeof ep === 'number' && String(ep).includes(parsed.digits)) ||
                item.video.title?.toLowerCase().includes(parsed.text) ||
                (parsed.digits.length >= 4 && typeof item.releasedLabel === 'string' && item.releasedLabel.toLowerCase().includes(parsed.text))
            ) {
                partialCurrent.push(item);
            }
        }

        if (exactCurrent.length > 0 || partialCurrent.length > 0) {
            return [...exactCurrent, ...partialCurrent];
        }

        // Fall back across all seasons when searching a number not present in the current season
        return allSeasonItems.filter(({ video }) => video.episode === parsed.episode);
    }

    return currentSeasonItems.filter(({ video, releasedLabel }) => {
        const epLabel = typeof video.episode === 'number' ? `e${video.episode} ep${video.episode} episode ${video.episode}` : '';
        return Boolean(
            video.title?.toLowerCase().includes(parsed.text) ||
            (typeof releasedLabel === 'string' && releasedLabel.toLowerCase().includes(parsed.text)) ||
            (epLabel && epLabel.includes(parsed.text))
        );
    });
};
