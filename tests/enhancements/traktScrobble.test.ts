import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildTraktScrobblePayload,
    scrobbleTrakt,
    readTraktBookmark,
} from '../../src/enhancements/bingeSync/traktBookmark.js';

describe('enhancements/bingeSync/traktBookmark', () => {
    it('builds valid Trakt scrobble payloads for movies and series episodes', () => {
        assert.deepEqual(
            buildTraktScrobblePayload('movie', 'tt0133093', 'tt0133093', 84.567),
            { movie: { ids: { imdb: 'tt0133093' } }, progress: 84.57 }
        );
        assert.deepEqual(
            buildTraktScrobblePayload('series', 'tt3032476', 'tt3032476:6:10', 105),
            { show: { ids: { imdb: 'tt3032476' } }, episode: { season: 6, number: 10 }, progress: 100 }
        );
        assert.equal(buildTraktScrobblePayload('series', 'tt3032476', 'tt3032476', 50), null);
        assert.equal(buildTraktScrobblePayload('movie', 'kitsu:123', 'kitsu:123', 50), null);
    });

    it('sends scrobble actions through the local helper proxy and rejects non-localhost helper URLs', async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string, init: RequestInit) => {
            calls.push({ url, init });
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as typeof fetch;

        try {
            const ok = await scrobbleTrakt({
                helperBaseUrl: 'http://127.0.0.1:11471/',
                token: 'trakt-token-123',
                action: 'stop',
                type: 'series',
                id: 'tt3032476',
                videoId: 'tt3032476:6:10',
                progress: 92.5,
                keepalive: true,
            });
            assert.equal(ok, true);
            assert.equal(calls.length, 1);
            assert.equal(calls[0].url, 'http://127.0.0.1:11471/trakt/scrobble');
            assert.equal(calls[0].init.keepalive, true);
            const body = JSON.parse(String(calls[0].init.body));
            assert.equal(body.action, 'stop');
            assert.equal(body.token, 'trakt-token-123');
            assert.deepEqual(body.payload, {
                show: { ids: { imdb: 'tt3032476' } },
                episode: { season: 6, number: 10 },
                progress: 92.5,
            });

            const blocked = await scrobbleTrakt({
                helperBaseUrl: 'https://evil.example',
                token: 'trakt-token-123',
                action: 'start',
                type: 'movie',
                id: 'tt0133093',
                videoId: 'tt0133093',
                progress: 5,
            });
            assert.equal(blocked, false);
            assert.equal(calls.length, 1);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('reads Trakt playback bookmarks through the local helper proxy', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string) => {
            assert.equal(url, 'http://127.0.0.1:11471/trakt/playback');
            return new Response(JSON.stringify({
                ok: true,
                items: [
                    {
                        show: { ids: { imdb: 'tt3032476' } },
                        episode: { season: 6, number: 10 },
                        progress: 42.5,
                        paused_at: '2026-12-07T20:00:00.000Z',
                    },
                ],
            }), { status: 200 });
        }) as typeof fetch;

        try {
            const bookmark = await readTraktBookmark(
                'trakt-token-123',
                'series',
                'tt3032476',
                'tt3032476:6:10',
                undefined,
                'http://127.0.0.1:11471'
            );
            assert.equal(bookmark?.progress, 42.5);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});
