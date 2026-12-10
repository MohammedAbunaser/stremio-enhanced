import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    collectTraktSyncCandidates,
    syncTraktLibrary,
    pushTraktWatchlist,
    pushTraktWatched,
} from '../../src/enhancements/traktSync/traktLibrarySync.ts';

describe('enhancements/traktSync/traktLibrarySync', () => {
    it('deduplicates Trakt watchlist, playback, and watched entries by IMDb id', () => {
        const candidates = collectTraktSyncCandidates({
            watchlistMovies: [{ movie: { title: 'The Matrix', ids: { imdb: 'tt0133093' } } }],
            watchlistShows: [{ show: { title: 'Better Call Saul', ids: { imdb: 'tt3032476' } } }],
            watchedMovies: [{ movie: { title: 'The Matrix', ids: { imdb: 'tt0133093' } } }],
            playbackEpisodes: [{ show: { title: 'Death Note', ids: { imdb: 'tt0877057' } } }],
        });

        assert.equal(candidates.length, 3);
        const matrix = candidates.find((c) => c.id === 'tt0133093');
        assert.equal(matrix?.watched, true);
        assert.equal(matrix?.inWatchlist, true);
        assert.equal(candidates.some((c) => c.id === 'tt0877057' && c.type === 'series'), true);
    });

    it('imports missing Trakt items into Stremio library and marks watched movies', async () => {
        const dispatched: unknown[] = [];
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string, init?: RequestInit) => {
            if (url.endsWith('/trakt/sync')) {
                const body = JSON.parse(String(init?.body || '{}'));
                if (body.endpoint === 'sync/watchlist/shows') {
                    return new Response(JSON.stringify({
                        ok: true,
                        data: [{ show: { title: 'Better Call Saul', ids: { imdb: 'tt3032476' } } }],
                    }), { status: 200 });
                }
                if (body.endpoint === 'sync/watched/movies') {
                    return new Response(JSON.stringify({
                        ok: true,
                        data: [{ movie: { title: 'The Matrix', ids: { imdb: 'tt0133093' } } }],
                    }), { status: 200 });
                }
                return new Response(JSON.stringify({ ok: true, data: [] }), { status: 200 });
            }
            if (url.includes('v3-cinemeta.strem.io/meta/')) {
                return new Response(JSON.stringify({
                    meta: { name: 'Resolved Title', poster: 'https://poster.example/p.jpg', posterShape: 'poster' },
                }), { status: 200 });
            }
            return new Response(JSON.stringify({}), { status: 404 });
        }) as typeof fetch;

        try {
            const res = await syncTraktLibrary({
                profile: { auth: { user: { _id: 'u1', trakt: { access_token: 'tok', created_at: Math.floor(Date.now() / 1000), expires_in: 3600 } } } },
                helperBaseUrl: 'http://127.0.0.1:11471',
                force: true,
                core: {
                    transport: {
                        getState: async () => ({ library: { items: {} } }),
                        dispatch: async (action) => { dispatched.push(action); },
                    },
                },
            });

            assert.equal(res.ok, true);
            assert.equal(res.added, 2);
            assert.equal(res.markedWatched, 1);
            assert.equal(dispatched.some((a: any) => a?.args?.action === 'AddToLibrary' && a.args.args.id === 'tt3032476'), true);
            assert.equal(dispatched.some((a: any) => a?.args?.action === 'LibraryItemMarkAsWatched' && a.args.args.id === 'tt0133093'), true);
            assert.equal(dispatched.some((a: any) => a?.args?.action === 'SyncLibraryWithAPI'), true);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('pushes watchlist and episode watched updates to Trakt', async () => {
        const calls: Array<{ endpoint: string; payload: unknown }> = [];
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (_url: string, init?: RequestInit) => {
            const body = JSON.parse(String(init?.body || '{}'));
            calls.push({ endpoint: body.endpoint, payload: body.payload });
            return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 });
        }) as typeof fetch;

        const profile = { auth: { user: { trakt: { access_token: 'tok', created_at: Math.floor(Date.now() / 1000), expires_in: 3600 } } } };
        try {
            const added = await pushTraktWatchlist({
                profile,
                type: 'series',
                id: 'tt3032476',
                add: true,
                helperBaseUrl: 'http://127.0.0.1:11471',
            });
            const watched = await pushTraktWatched({
                profile,
                type: 'series',
                id: 'tt3032476',
                videoId: 'tt3032476:6:10',
                watched: true,
                helperBaseUrl: 'http://127.0.0.1:11471',
            });
            assert.equal(added, true);
            assert.equal(watched, true);
            assert.equal(calls[0].endpoint, 'sync/watchlist');
            assert.equal(calls[1].endpoint, 'sync/history');
            assert.deepEqual(calls[1].payload, {
                shows: [{ ids: { imdb: 'tt3032476' }, seasons: [{ number: 6, episodes: [{ number: 10 }] }] }],
            });
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});
