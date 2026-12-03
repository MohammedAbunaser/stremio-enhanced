import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildAddonStreamUrl,
    buildPlayerRoutePath,
    extractBingeGroup,
    matchBingeStream,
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
                behaviorHints: { bingeGroup: 'nuvio|1080p|webdl' },
            }),
            'nuvio|1080p|webdl'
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
});
