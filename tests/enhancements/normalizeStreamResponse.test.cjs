const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const {
    INFO_PLACEHOLDER_URL,
    isStreamEndpointUrl,
    normalizeStreamResponsePayload,
    createStreamStatisticsCache,
} = require('../../src/core/normalizeStreamResponse');

describe('core/normalizeStreamResponse', () => {
    it('detects Stremio addon stream endpoints', () => {
        assert.equal(isStreamEndpointUrl('https://aiostreams.example/abc/stream/series/tt0877057%3A1%3A1.json'), true);
        assert.equal(isStreamEndpointUrl('https://aiostreams.example/abc/stream/movie/tt1234567.json?foo=1'), true);
        assert.equal(isStreamEndpointUrl('https://aiostreams.example/abc/manifest.json'), false);
        assert.equal(isStreamEndpointUrl('https://aiostreams.example/abc/meta/series/tt0877057.json'), false);
    });

    it('injects placeholder externalUrl for sourceless AIOStreams statistics rows so stremio-core keeps them', () => {
        const input = {
            streams: [
                {
                    name: 'HD',
                    description: 'Death Note S01 E01',
                    url: 'https://cdn.example/video.mkv',
                },
                {
                    name: '🟢 [MediaFusion TB] Scrape Summary',
                    description: '✓ Status : SUCCESS\n📦 Streams : 100',
                },
                {
                    name: '⏱️ Pipeline Timing',
                    description: 'Fetch: 935ms\nTotal: ~941ms',
                    url: '',
                    externalUrl: '',
                },
                {
                    name: '🔍 Filter Breakdown',
                    description: 'Total: 6ms',
                    externalUrl: 'https://github.com/Viren070/AIOStreams',
                },
            ],
        };

        const { payload, changed } = normalizeStreamResponsePayload(input);
        assert.equal(changed, true);
        assert.equal(payload.streams.length, 4);
        assert.equal(payload.streams[0].url, 'https://cdn.example/video.mkv');
        assert.equal(payload.streams[0].externalUrl, undefined);
        assert.equal(payload.streams[1].externalUrl, INFO_PLACEHOLDER_URL);
        assert.equal(payload.streams[2].externalUrl, INFO_PLACEHOLDER_URL);
        assert.equal(payload.streams[2].url, undefined);
        assert.equal(payload.streams[3].externalUrl, 'https://github.com/Viren070/AIOStreams');
    });

    it('returns changed=false when all streams already have valid sources', () => {
        const input = {
            streams: [
                { name: '1080p', infoHash: 'abcdef1234567890' },
                { name: 'YouTube', ytId: 'dQw4w9WgXcQ' },
            ],
        };
        const result = normalizeStreamResponsePayload(input);
        assert.equal(result.changed, false);
        assert.equal(result.payload, input);
    });

    it('keeps the add-on statistics even when core filters out informational rows', () => {
        const cache = createStreamStatisticsCache();
        const transportUrl = 'https://addon.example/config/manifest.json';
        const requestUrl = 'https://addon.example/config/stream/series/tt1234567%3A1%3A2.json';
        const stats = { name: 'Pipeline Timing', description: 'Fetch: 80ms\nTotal: 100ms', externalUrl: 'https://github.com/Viren070/AIOStreams' };
        const breakdown = { ...stats, name: 'Filter Breakdown' };
        const playable = { name: 'HD', description: 'S01E02', infoHash: 'abcdef1234567890' };
        cache.remember(requestUrl, [stats, playable, breakdown]);
        const state = {
            selected: { streamPath: { type: 'series', id: 'tt1234567:1:2', extra: [] } },
            streams: [{ addon: { transportUrl }, content: { type: 'Ready', content: [playable, breakdown] } }],
        };
        assert.deepEqual(cache.restore(state).streams[0].content.content, [stats, playable, breakdown]);
        assert.deepEqual(state.streams[0].content.content, [playable, breakdown]);
        const otherEpisode = { ...state, selected: { streamPath: { type: 'series', id: 'tt1234567:1:3', extra: [] } } };
        assert.equal(cache.restore(otherEpisode), otherEpisode);
        const otherAddon = { ...state, streams: [{ ...state.streams[0], addon: { transportUrl: 'https://addon.example/other-config/manifest.json' } }] };
        assert.equal(cache.restore(otherAddon), otherAddon);
        cache.remember(requestUrl, [playable]);
        assert.equal(cache.restore(state), state);
    });

    it('passes playable rows through the worker and restores statistics in an empty filtered group', async () => {
        const stream = { name: '720p', description: 'A different episode label', url: 'https://cdn.example/episode.mkv' };
        const row = { name: 'Scrape Summary', description: 'Found 18 streams.\nTotal: 450ms', externalUrl: 'https://github.com/Viren070/AIOStreams' };
        const original = [row, stream];
        const state = {
            selected: { streamPath: { type: 'series', id: 'tt1234567:1:2', extra: [] } },
            streams: [{ addon: { transportUrl: 'https://addon.example/manifest.json' }, content: { type: 'Ready', content: [] } }],
        };
        const self = { fetch: async () => new Response(JSON.stringify({ streams: original })) };
        const worker = readFileSync(require.resolve('../../src/core/workerEntry'), 'utf8');
        new Function('require', 'self', worker)((id) => {
            if (id === '@stremio/stremio-core-web/worker.js') {
                self.init = async () => { self.getState = () => state; };
            } else {
                return require('../../src/core/normalizeStreamResponse');
            }
        }, self);
        await self.init();
        const response = await self.fetch(new Request('https://addon.example/stream/series/tt1234567:1:2.json'));
        assert.deepEqual((await response.json()).streams, original);
        assert.deepEqual(self.getState('meta_details').streams[0].content.content, [row]);
        assert.equal(self.getState('player'), state);
    });
});
