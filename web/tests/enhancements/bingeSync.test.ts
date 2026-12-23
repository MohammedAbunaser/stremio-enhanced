import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildAddonStreamUrl,
    buildPlayerRoutePath,
    extractBingeGroup,
    matchBingeStream,
    rememberSource,
    resolveBingeRoute,
    resolveContinueWatchingRoute,
    type BingeStream,
} from '../../src/enhancements/bingeSync/matchBingeStream.ts';

describe('enhancements/bingeSync/matchBingeStream', () => {
    it('matches exact bingeGroup stream first', () => {
        const streams: BingeStream[] = [
            {
                url: 'https://cdn.example/ep2-720p.mkv',
                behaviorHints: { bingeGroup: 'torrentio|720p|x264' },
            },
            {
                url: 'https://cdn.example/ep2-1080p-ci.mkv',
                behaviorHints: { bingeGroup: 'TORRENTIO|1080P|HEVC' },
            },
            {
                url: 'https://cdn.example/ep2-1080p-exact.mkv',
                behaviorHints: { bingeGroup: 'torrentio|1080p|hevc' },
            },
        ];

        const matched = matchBingeStream(streams, 'torrentio|1080p|hevc');
        assert.equal(matched, streams[2]);
    });

    it('falls back to case-insensitive trimmed bingeGroup match', () => {
        const streams: BingeStream[] = [
            {
                infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                fileIdx: 1,
                behaviorHints: { bingeGroup: '  Torrentio|1080p|HEVC  ' },
            },
            {
                infoHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                fileIdx: 2,
                behaviorHints: { bingeGroup: 'mediafusion|4k' },
            },
        ];

        const matched = matchBingeStream(streams, 'torrentio|1080p|hevc');
        assert.equal(matched, streams[0]);

        const matchedWithSpaces = matchBingeStream(streams, '  MEDIAFUSION|4K  ');
        assert.equal(matchedWithSpaces, streams[1]);
    });

    it('returns null when targetBingeGroup is missing, empty, or unmatched', () => {
        const streams: BingeStream[] = [
            {
                url: 'https://cdn.example/ep2.mkv',
                behaviorHints: { bingeGroup: 'torrentio|1080p' },
            },
        ];

        assert.equal(matchBingeStream(streams, null), null);
        assert.equal(matchBingeStream(streams, undefined), null);
        assert.equal(matchBingeStream(streams, ''), null);
        assert.equal(matchBingeStream(streams, '   '), null);
        assert.equal(matchBingeStream(streams, 'comet|2160p'), null);
        assert.equal(matchBingeStream([], 'torrentio|1080p'), null);
        assert.equal(matchBingeStream(null as unknown as BingeStream[], 'torrentio|1080p'), null);
    });

    it('extractBingeGroup returns bingeGroup or null', () => {
        assert.equal(
            extractBingeGroup({
                url: 'https://cdn.example/ep1.mkv',
                behaviorHints: { bingeGroup: 'enhanced|1080p|webdl' },
            }),
            'enhanced|1080p|webdl'
        );
        assert.equal(extractBingeGroup({ url: 'https://cdn.example/ep1.mkv' }), null);
        assert.equal(extractBingeGroup({ behaviorHints: {} }), null);
        assert.equal(extractBingeGroup({ behaviorHints: { bingeGroup: '' } }), null);
        assert.equal(extractBingeGroup(null), null);
        assert.equal(extractBingeGroup(undefined), null);
    });

    it('builds addon stream URLs and full /player/ binge routes safely', () => {
        assert.equal(
            buildAddonStreamUrl('https://torrentio.strem.fun/qualityfilter=cam/manifest.json', 'series', 'tt0944947:1:2'),
            'https://torrentio.strem.fun/qualityfilter=cam/stream/series/tt0944947%3A1%3A2.json'
        );
        assert.equal(buildAddonStreamUrl('', 'series', 'tt0944947:1:2'), null);

        assert.equal(
            buildPlayerRoutePath({
                encodedStream: 'eAE/abc==',
                streamTransportUrl: 'https://addon.example/manifest.json',
                metaTransportUrl: 'https://v3-cinemeta.strem.io/manifest.json',
                type: 'series',
                id: 'tt0944947',
                videoId: 'tt0944947:1:2',
            }),
            '/player/eAE%2Fabc%3D%3D/https%3A%2F%2Faddon.example%2Fmanifest.json/https%3A%2F%2Fv3-cinemeta.strem.io%2Fmanifest.json/series/tt0944947/tt0944947%3A1%3A2'
        );

        assert.equal(
            buildPlayerRoutePath({ encodedStream: 'eAEabc==' }),
            '/player/eAEabc%3D%3D'
        );
    });

    describe('resolveBingeRoute and resolveContinueWatchingRoute', () => {
        const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

        beforeEach(() => {
            const store = new Map<string, string>();
            Object.defineProperty(globalThis, 'localStorage', {
                configurable: true,
                writable: true,
                value: {
                    getItem: (key: string) => store.get(key) ?? null,
                    setItem: (key: string, val: string) => { store.set(key, String(val)); },
                    removeItem: (key: string) => { store.delete(key); },
                },
            });
        });

        afterEach(() => {
            if (originalLocalStorage) {
                Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
            } else {
                delete (globalThis as { localStorage?: unknown }).localStorage;
            }
        });

        it('resolves matched binge route and handles misses/HTTP errors gracefully', async () => {
            const streams: BingeStream[] = [
                { url: 'https://cdn.example/ep2-720p.mkv', behaviorHints: { bingeGroup: 'torrentio|720p' } },
                { url: 'https://cdn.example/ep2-1080p.mkv', behaviorHints: { bingeGroup: 'torrentio|1080p' } },
            ];
            const route = await resolveBingeRoute({
                streamTransportUrl: 'https://addon.example/manifest.json',
                metaTransportUrl: 'https://meta.example/manifest.json',
                type: 'series',
                id: 'tt0944947',
                videoId: 'tt0944947:1:2',
                matchStreams: (list) => matchBingeStream(list, 'torrentio|1080p'),
                encodeStream: async (s) => `encoded:${s.behaviorHints?.bingeGroup}`,
                fetchImpl: (async () => new Response(JSON.stringify({ streams }), { status: 200 })) as unknown as typeof fetch,
            });
            assert.equal(
                route,
                '/player/encoded%3Atorrentio%7C1080p/https%3A%2F%2Faddon.example%2Fmanifest.json/https%3A%2F%2Fmeta.example%2Fmanifest.json/series/tt0944947/tt0944947%3A1%3A2'
            );

            const failed = await resolveBingeRoute({
                streamTransportUrl: 'https://addon.example/manifest.json',
                metaTransportUrl: 'https://meta.example/manifest.json',
                type: 'series',
                id: 'tt0944947',
                videoId: 'tt0944947:1:2',
                matchStreams: (list) => matchBingeStream(list, 'torrentio|1080p'),
                encodeStream: async () => 'x',
                fetchImpl: (async () => new Response('err', { status: 500 })) as unknown as typeof fetch,
            });
            assert.equal(failed, null);
        });

        it('resolveContinueWatchingRoute appends ?resume=1 on match and falls back to details path on miss', async () => {
            const addons = [
                { manifest: { id: 'torrentio' }, transportUrl: 'https://torrentio.example/manifest.json' },
                { manifest: { id: 'cinemeta' }, transportUrl: 'https://cinemeta.example/manifest.json' },
            ];
            rememberSource('u1', 'tt0944947', 'torrentio', 'cinemeta', {
                behaviorHints: { bingeGroup: 'torrentio|1080p' },
            });

            const resumed = await resolveContinueWatchingRoute({
                detailsDeepLink: '#/detail/series/tt0944947/tt0944947%3A1%3A3',
                seriesId: 'tt0944947',
                profileId: 'u1',
                bingeWatching: true,
                addons,
                encodeStream: async () => 'streamToken',
                toPath: (link) => link.replace(/^#/, ''),
                fetchImpl: (async () => new Response(JSON.stringify({
                    streams: [{ url: 'https://cdn.example/ep3.mkv', behaviorHints: { bingeGroup: 'torrentio|1080p' } }],
                }), { status: 200 })) as unknown as typeof fetch,
            });
            assert.equal(
                resumed,
                '/player/streamToken/https%3A%2F%2Ftorrentio.example%2Fmanifest.json/https%3A%2F%2Fcinemeta.example%2Fmanifest.json/series/tt0944947/tt0944947%3A1%3A3?resume=1'
            );

            const fallback = await resolveContinueWatchingRoute({
                detailsDeepLink: '#/detail/series/tt0944947/tt0944947%3A1%3A3',
                seriesId: 'tt0944947',
                profileId: 'u1',
                bingeWatching: true,
                addons,
                encodeStream: async () => 'streamToken',
                toPath: (link) => link.replace(/^#/, ''),
                fetchImpl: (async () => { throw new Error('network'); }) as unknown as typeof fetch,
            });
            assert.equal(fallback, '/detail/series/tt0944947/tt0944947%3A1%3A3');

            const disabled = await resolveContinueWatchingRoute({
                detailsDeepLink: '#/detail/series/tt0944947/tt0944947%3A1%3A3',
                seriesId: 'tt0944947',
                profileId: 'u1',
                bingeWatching: false,
                addons,
                encodeStream: async () => 'streamToken',
                toPath: (link) => link.replace(/^#/, ''),
            });
            assert.equal(disabled, null);
        });

        it('resumes the saved group using the saved episode id when the card only has a series link', async () => {
            rememberSource('u1', 'tt0944947', 'preferred', 'com.linvo.cinemeta', {
                behaviorHints: { bingeGroup: 'preferred|1080p' },
            });
            const route = await resolveContinueWatchingRoute({
                detailsDeepLink: '#/metadetails/series/tt0944947',
                seriesId: 'tt0944947',
                videoId: 'tt0944947:2:4',
                profileId: 'u1',
                bingeWatching: true,
                addons: [{ manifest: { id: 'preferred' }, transportUrl: 'https://addon.example/manifest.json' }],
                toPath: (link) => link.replace(/^#/, ''),
                fetchImpl: (async (url) => {
                    assert.equal(url, 'https://addon.example/stream/series/tt0944947%3A2%3A4.json');
                    return Response.json({ streams: [
                        { url: 'https://cdn.example/720p.mkv', behaviorHints: { bingeGroup: 'preferred|720p' } },
                        { url: 'https://cdn.example/1080p.mkv', behaviorHints: { bingeGroup: 'preferred|1080p' } },
                    ] });
                }) as typeof fetch,
                encodeStream: async (stream) => stream.url?.endsWith('/1080p.mkv') ? 'preferredStream' : null,
            });
            assert.equal(route,
                '/player/preferredStream/https%3A%2F%2Faddon.example%2Fmanifest.json/https%3A%2F%2Fv3-cinemeta.strem.io%2Fmanifest.json/series/tt0944947/tt0944947%3A2%3A4?resume=1');
        });
    });
});
