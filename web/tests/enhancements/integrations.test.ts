import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildExternalPosterUrl,
    extractImdbId,
    extractInlineImdbRating,
    formatPosterRatingDisplay,
    parseMdblistScores,
} from '../../src/enhancements/integrations/posterRatings.ts';
import {
    buildTraktRatingPayload,
    normalizeTmdbReview,
    normalizeTraktComment,
} from '../../src/enhancements/integrations/integrationsApi.ts';
import {
    fetchEpisodeSkipSegments,
    parseAnimeSkipTimestamps,
    parseAniSkipPayload,
} from '../../src/enhancements/skipSegments/segmentMatcher.ts';

test('posterRatings: extracts IMDb IDs, inline ratings, and builds RPDB/Top Posters URLs', () => {
    assert.equal(extractImdbId({ id: 'tt0131179' }), 'tt0131179');
    assert.equal(extractImdbId({ href: '#/detail/series/tt0944947' }), 'tt0944947');
    assert.equal(extractImdbId({ deepLinks: { metaDetailsVideos: 'stremio:///detail/movie/tt0133093' } }), 'tt0133093');
    assert.equal(extractImdbId({ id: 'kitsu:1234' }), null);

    assert.equal(extractInlineImdbRating({ imdbRating: '8.7' }), '8.7');
    assert.equal(extractInlineImdbRating({ links: [{ category: 'imdb', name: '9.1' }] }), '9.1');
    assert.equal(extractInlineImdbRating({ imdbRating: 'N/A' }), null);

    assert.equal(
        buildExternalPosterUrl('tt0133093', 'rpdb', 't0-free-rpdb', ''),
        'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg?fallback=true'
    );
    assert.equal(
        buildExternalPosterUrl('tt0133093', 'top_posters', '', 'tp-key-123'),
        'https://api.top-streaming.stream/tp-key-123/imdb/poster-default/tt0133093.jpg'
    );
    assert.equal(buildExternalPosterUrl('tt0133093', 'off', 't0-free-rpdb', 'tp-key-123'), null);
});

test('posterRatings: parses MDBList multi-source scores and formats poster badge', () => {
    const parsed = parseMdblistScores({
        score: 88,
        ratings: [
            { source: 'imdb', value: 8.7 },
            { source: 'tomatoes', value: 94 },
            { source: 'tomatoesaudience', value: 91 },
            { source: 'metacritic', value: 82 },
            { source: 'trakt', value: 86 },
            { source: 'tmdb', value: 84 },
            { source: 'myanimelist', value: 8.35 },
            { source: 'letterboxd', value: 4.2 },
        ],
    });
    assert.deepEqual(parsed, {
        score: 88,
        imdb: 8.7,
        tomatoes: 94,
        audience: 91,
        metacritic: 82,
        trakt: 86,
        tmdb: 8.4,
        mal: 8.3,
        letterboxd: 4.2,
    });

    assert.deepEqual(formatPosterRatingDisplay(parsed, null), {
        primary: '8.7',
        secondary: '94%',
        source: 'imdb',
    });
});

test('integrationsApi: builds Trakt rating payloads and normalizes Trakt & TMDB reviews', () => {
    assert.deepEqual(
        buildTraktRatingPayload({ imdbId: 'tt0133093', mediaType: 'movie', rating: 9 }),
        { movies: [{ rating: 9, ids: { imdb: 'tt0133093' } }] }
    );
    assert.deepEqual(
        buildTraktRatingPayload({ imdbId: 'tt0131179', mediaType: 'episode', season: 14, episode: 26, rating: 10 }),
        {
            shows: [{
                ids: { imdb: 'tt0131179' },
                seasons: [{ number: 14, episodes: [{ number: 26, rating: 10 }] }],
            }],
        }
    );

    const traktItem = normalizeTraktComment({
        id: 12345,
        comment: 'Great mystery episode with classic Conan deduction.',
        spoiler: true,
        likes: 12,
        replies: 2,
        user_rating: 9,
        created_at: '2025-05-01T10:00:00Z',
        user: { username: 'kudo' },
    });
    assert.equal(traktItem?.author, 'kudo');
    assert.equal(traktItem?.spoiler, true);
    assert.equal(traktItem?.rating, 9);
    assert.equal(traktItem?.source, 'trakt');

    const tmdbItem = normalizeTmdbReview({
        id: 'abc',
        author: 'Reviewer',
        author_details: { rating: 8 },
        content: 'Solid pacing and atmosphere.',
        created_at: '2025-04-01T00:00:00Z',
    });
    assert.equal(tmdbItem?.author, 'Reviewer');
    assert.equal(tmdbItem?.rating, 8);
    assert.equal(tmdbItem?.source, 'tmdb');
});

test('skipSegments: parses Anime-Skip timestamps, allows relaxed AniSkip fallback, and maps single-MAL absolute episodes', async () => {
    const animeSkipSegs = parseAnimeSkipTimestamps([
        { at: 0, type: { name: 'Recap' } },
        { at: 45, type: { name: 'Intro' } },
        { at: 135, type: { name: 'Canon' } },
        { at: 1310, type: { name: 'Credits' } },
        { at: 1400, type: { name: 'Preview' } },
    ], 1430);
    assert.deepEqual(animeSkipSegs, [
        { type: 'recap', start: 0, end: 45 },
        { type: 'intro', start: 45, end: 135 },
        { type: 'outro', start: 1310, end: 1400 },
        { type: 'postCredits', start: 1400, end: 1430 },
    ]);

    // Relaxed AniSkip duration fallback (e.g. uncut release 45s longer than reference)
    const relaxed = parseAniSkipPayload({
        results: [
            { skipType: 'op', interval: { startTime: 80, endTime: 170 }, episodeLength: 1420 },
        ],
    }, 1465);
    assert.deepEqual(relaxed, [{ type: 'intro', start: 80, end: 170 }]);

    // Single-MAL-entry anime (Detective Conan S14E26 -> absolute ep 410)
    const calledUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('arm.haglund.dev/api/v2/imdb')) {
            return new Response(JSON.stringify([{ media: 'TV', myanimelist: 235 }]), { status: 200 });
        }
        if (url.includes('api.aniskip.com/v2/skip-times/235/410')) {
            return new Response(JSON.stringify({
                found: true,
                results: [
                    { skipType: 'op', interval: { startTime: 65, endTime: 155 }, episodeLength: 1460 },
                ],
            }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    try {
        const segs = await fetchEpisodeSkipSegments(
            'tt0131179',
            14,
            26,
            undefined,
            null,
            1460,
            'The Evil Spirit Appears',
            { absoluteEpisode: 410, useIntroDb: false, useAnimeSkip: false, useAniSkip: true }
        );
        assert.ok(calledUrls.some((u) => u.includes('api.aniskip.com/v2/skip-times/235/410')));
        assert.deepEqual(segs, [{ type: 'intro', start: 65, end: 155 }]);
    } finally {
        globalThis.fetch = origFetch;
    }
});
