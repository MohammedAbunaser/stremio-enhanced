import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseEpisodeSearchQuery,
    filterAndSortEpisodeItems,
} from '../../src/routes/Details/Videos/matchEpisodeSearch.ts';

const makeEp = (season: number, episode: number, title: string, releasedLabel = '2024') => ({
    video: { season, episode, title },
    releasedLabel,
});

describe('Details/Videos/matchEpisodeSearch', () => {
    it('parses episode numbers, prefixed forms, and season+episode shorthands', () => {
        assert.deepEqual(parseEpisodeSearchQuery('42'), { kind: 'episode-number', episode: 42, digits: '42', text: '42' });
        assert.deepEqual(parseEpisodeSearchQuery('ep 1071'), { kind: 'episode-number', episode: 1071, digits: '1071', text: 'ep 1071' });
        assert.deepEqual(parseEpisodeSearchQuery('#07'), { kind: 'episode-number', episode: 7, digits: '7', text: '#07' });
        assert.deepEqual(parseEpisodeSearchQuery('S6E10'), { kind: 'season-episode', season: 6, episode: 10, text: 's6e10' });
        assert.deepEqual(parseEpisodeSearchQuery('6x10'), { kind: 'season-episode', season: 6, episode: 10, text: '6x10' });
    });

    it('ranks exact episode number matches first and falls back across seasons', () => {
        const s1 = [
            makeEp(1, 1, 'Pilot'),
            makeEp(1, 12, 'Twelve'),
            makeEp(1, 2, 'Second'),
            makeEp(1, 20, 'Twenty'),
        ];
        const s2 = [
            makeEp(2, 10, 'Season 2 Ep 10'),
            makeEp(2, 42, 'Season 2 Ep 42'),
        ];
        const all = [...s1, ...s2];

        const exactFirst = filterAndSortEpisodeItems(s1, all, '2');
        assert.equal(exactFirst[0].video.episode, 2);
        assert.deepEqual(exactFirst.map((i) => i.video.episode), [2, 12, 20]);

        const crossSeason = filterAndSortEpisodeItems(s1, all, 'S2E10');
        assert.equal(crossSeason.length, 1);
        assert.equal(crossSeason[0].video.season, 2);
        assert.equal(crossSeason[0].video.episode, 10);

        const fallbackAllSeasons = filterAndSortEpisodeItems(s1, all, '42');
        assert.equal(fallbackAllSeasons.length, 1);
        assert.equal(fallbackAllSeasons[0].video.season, 2);
        assert.equal(fallbackAllSeasons[0].video.episode, 42);
    });
});
