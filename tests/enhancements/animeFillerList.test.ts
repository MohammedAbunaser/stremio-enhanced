// Copyright (C) 2017-2026 Smart code 203358507

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error: plain .mjs helper without type declarations
import {
    createAnimeFillerLookup,
    parseAnimeFillerListHtml,
    parseEpisodeRanges,
    slugifyShowTitle,
} from '../../tools/animeFillerList.mjs';

describe('tools/animeFillerList', () => {
    test('slugifyShowTitle builds animefillerlist slugs', () => {
        assert.equal(slugifyShowTitle('Naruto: Shippuden'), 'naruto-shippuden');
        assert.equal(slugifyShowTitle('One Piece'), 'one-piece');
        assert.equal(slugifyShowTitle("Frieren: Beyond Journey's End"), 'frieren-beyond-journeys-end');
        assert.equal(slugifyShowTitle(''), '');
    });

    test('parseEpisodeRanges expands ranges and ignores junk', () => {
        assert.deepEqual(parseEpisodeRanges('26, 97, 101-106'), [26, 97, 101, 102, 103, 104, 105, 106]);
        assert.deepEqual(parseEpisodeRanges('abc, 5-3, 7'), [7]);
        assert.deepEqual(parseEpisodeRanges(''), []);
    });

    test('parses the condensed quick list with anchors', () => {
        const html = [
            '<div id="Condensed">',
            '<div class="manga_canon"><span class="Label">Manga Canon Episodes:</span><span class="Episodes"><a>1-6</a>, <a>8</a></span></div>',
            '<div class="mixed_canon/filler"><span class="Label">Mixed Canon/Filler Episodes:</span><span class="Episodes"><a>7</a>, <a>14-16</a></span></div>',
            '<div class="filler"><span class="Label">Filler Episodes:</span><span class="Episodes"><a>26</a>, <a>101-102</a></span></div>',
            '</div>',
        ].join('');
        assert.deepEqual(parseAnimeFillerListHtml(html), {
            filler: [26, 101, 102],
            mixed: [7, 14, 15, 16],
        });
    });

    test('falls back to table rows', () => {
        const html = [
            '<table><tr class="odd filler"><td class="Number">26</td><td>x</td></tr>',
            '<tr class="even mixed_canon/filler"><td class="Number">7</td><td>y</td></tr></table>',
        ].join('');
        assert.deepEqual(parseAnimeFillerListHtml(html), { filler: [26], mixed: [7] });
    });

    test('returns empty for non-html input', () => {
        assert.deepEqual(parseAnimeFillerListHtml(''), { filler: [], mixed: [] });
    });

    test('createAnimeFillerLookup caches results and falls back to subtitle-stripped slug', async () => {
        const calls: string[] = [];
        const html = '<div class="filler"><span class="Label">Filler Episodes:</span><span class="Episodes"><a>6</a></span></div>';
        const lookup = createAnimeFillerLookup({
            fetchImpl: (async (url: string) => {
                calls.push(url);
                if (url.endsWith('/naruto')) {
                    return new Response(html, { status: 200 });
                }
                return new Response('Not found', { status: 404 });
            }) as unknown as typeof fetch,
        });

        const first = await lookup('Naruto: Some Subtitle');
        assert.deepEqual(first, { ok: true, filler: [6], mixed: [] });
        assert.equal(calls.length, 2);
        assert.ok(calls[0].endsWith('/naruto-some-subtitle'));
        assert.ok(calls[1].endsWith('/naruto'));

        const second = await lookup('Naruto: Some Subtitle');
        assert.deepEqual(second, { ok: true, filler: [6], mixed: [] });
        assert.equal(calls.length, 2);
    });
});
