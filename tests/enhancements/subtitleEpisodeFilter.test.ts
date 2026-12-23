import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterSubtitleTracksForEpisode, subtitleReleaseRank } from '../../src/enhancements/subtitleFilter/subtitleCatalog.ts';

describe('enhancements/subtitleFilter episode safety', () => {
    it('removes tracks that explicitly name another episode while keeping unknown and local tracks', () => {
        const tracks = [
            { id: '1', label: 'Detective Conan S01E100 English' },
            { id: '2', label: 'Detective Conan S01E099 Arabic' },
            { id: '3', label: 'Conan 1x100 English' },
            { id: '4', label: 'release-unknown' },
            { id: '5', label: 'manual.srt', local: true },
        ];

        assert.deepEqual(
            filterSubtitleTracksForEpisode(tracks, { season: 1, episode: 100 }).map(({ id }) => id),
            ['1', '3', '4', '5']
        );
    });

    it('understands explicit episode-only labels and leaves tracks unchanged without episode context', () => {
        const tracks = [
            { id: '1', label: 'Episode 42 - English' },
            { id: '2', label: 'Ep. 41 - Arabic' },
        ];

        assert.deepEqual(
            filterSubtitleTracksForEpisode(tracks, { season: 2, episode: 42 }).map(({ id }) => id),
            ['1']
        );
        assert.equal(filterSubtitleTracksForEpisode(tracks, null), tracks);
    });

    it('checks nested filenames, prefers a matching cut, and accepts corroborated absolute numbering', () => {
        const wrong = { label: 'Episode 10', url: 'http://localhost/sub-utf8?url=https%3A%2F%2Fmedia.example%2FConan_S02E09.srt' };
        const correct = { label: 'Conan - Episode 110', url: 'https://media.example/Conan_S02E10_release.srt' };
        assert.deepEqual(filterSubtitleTracksForEpisode([wrong, correct], {
            season: 2, episode: 10, absoluteEpisode: 110,
        }), [correct]);
        assert.equal(subtitleReleaseRank(correct, 'Conan_S02E10_release.mkv'), 1);
        assert.equal(subtitleReleaseRank(wrong, 'Conan_S02E10_release.mkv'), 0);
    });
});

it('filters bare SubMaker release numbers for the active series', () => {
    const tracks = ['0174', '0052', '0179', '0418'].map(n => ({ label: 'Detective Conan Remastered ' + n + ' (Netflix WEB-DL)' }));
    assert.deepEqual(filterSubtitleTracksForEpisode(tracks, { season: 1, episode: 418, seriesTitle: 'Detective Conan' }), [tracks[3]]);
});

it('rejects conflicting episode evidence even if the subtitle URL names the current episode', () => {
    const mislabeled = {
        label: 'Detective Conan Remastered 0174',
        url: 'https://example.test/Detective.Conan.S01E418.srt',
    };
    const unknown = { label: 'Netflix WEB-DL' };
    assert.deepEqual(filterSubtitleTracksForEpisode([mislabeled, unknown], {
        season: 1, episode: 418, seriesTitle: 'Detective Conan',
    }), [unknown]);
});
