// Copyright (C) 2017-2026 Smart code 203358507

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildAbsoluteEpisodeMap, resolveAbsoluteEpisode } from '../../src/enhancements/animeFiller/absoluteEpisodes.ts';
import { fetchAnimeFillerData, FILLER_DATA_CACHE_STORAGE_KEY } from '../../src/enhancements/animeFiller/fetchAnimeFillers.ts';

describe('enhancements/animeFiller absolute numbering', () => {
    it('keeps episode numbers for single-season shows', () => {
        const map = buildAbsoluteEpisodeMap([
            { season: 1, episode: 1 },
            { season: 1, episode: 2 },
        ]);
        assert.equal(resolveAbsoluteEpisode(map, 1, 2), 2);
    });

    it('maps multi-season shows to absolute numbers and ignores specials', () => {
        const map = buildAbsoluteEpisodeMap([
            { season: 0, episode: 1 },
            { season: 1, episode: 1 },
            { season: 1, episode: 2 },
            { season: 2, episode: 1 },
            { season: 2, episode: 2 },
        ]);
        assert.equal(resolveAbsoluteEpisode(map, 1, 1), 1);
        assert.equal(resolveAbsoluteEpisode(map, 2, 1), 3);
        assert.equal(resolveAbsoluteEpisode(map, 2, 2), 4);
    });

    it('falls back to the raw episode and rejects invalid numbers', () => {
        const map = buildAbsoluteEpisodeMap(null);
        assert.equal(resolveAbsoluteEpisode(map, 5, 7), 7);
        assert.equal(resolveAbsoluteEpisode(map, 1, null), null);
        assert.equal(resolveAbsoluteEpisode(map, 1, 0), null);
    });
});

describe('enhancements/animeFiller fetchAnimeFillerData', () => {
    const realFetch = globalThis.fetch;
    const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    let store: Record<string, string>;

    beforeEach(() => {
        store = {};
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: {
                getItem: (k: string) => (k in store ? store[k] : null),
                setItem: (k: string, v: string) => { store[k] = v; },
                removeItem: (k: string) => { delete store[k]; },
            },
        });
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        if (realStorage) {
            Object.defineProperty(globalThis, 'localStorage', realStorage);
        } else {
            delete (globalThis as { localStorage?: unknown }).localStorage;
        }
    });

    it('uses the helper /fillers route and caches hits', async () => {
        let calls = 0;
        globalThis.fetch = (async (url: string) => {
            calls++;
            assert.ok(String(url).startsWith('http://127.0.0.1:11471/fillers?title=Naruto'));
            return new Response(JSON.stringify({ ok: true, filler: [26, 97], mixed: [7] }), { status: 200 });
        }) as typeof fetch;

        const args = { title: 'Naruto', imdbId: 'tt0409591', helperUrl: 'http://127.0.0.1:11471/' };
        assert.deepEqual(await fetchAnimeFillerData(args), { filler: [26, 97], mixed: [7] });
        assert.deepEqual(await fetchAnimeFillerData(args), { filler: [26, 97], mixed: [7] });
        assert.equal(calls, 1);
        assert.ok(store[FILLER_DATA_CACHE_STORAGE_KEY]);
    });

    it('does not cache helper misses and returns empty when everything fails', async () => {
        globalThis.fetch = (async () => {
            throw new Error('network down');
        }) as typeof fetch;

        const result = await fetchAnimeFillerData({ title: 'Nope', helperUrl: 'http://127.0.0.1:11471' });
        assert.deepEqual(result, { filler: [], mixed: [] });
        assert.equal(store[FILLER_DATA_CACHE_STORAGE_KEY], undefined);
    });
});
