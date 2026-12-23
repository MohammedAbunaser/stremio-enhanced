import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    findActiveCues,
    isDualSubtitleTrackSupported,
    mergeSubtitleCues,
    parseSubtitleCues,
} from '../../src/enhancements/dualSubtitles/parseSubtitleCues.ts';

describe('enhancements/dualSubtitles/parseSubtitleCues', () => {
    it('parses SRT cues, strips HTML tags, and preserves line breaks', () => {
        const srt = [
            '1',
            '00:00:01,500 --> 00:00:04,000',
            '<i>First line</i>',
            'Second &amp; final',
            '',
            '2',
            '00:00:05,200 --> 00:00:07,000',
            'Hello world',
        ].join('\n');

        const cues = parseSubtitleCues(srt);
        assert.deepEqual(cues, [
            { startMs: 1500, endMs: 4000, text: 'First line\nSecond & final' },
            { startMs: 5200, endMs: 7000, text: 'Hello world' },
        ]);
    });

    it('parses VTT cues with styling tags and sorts out-of-order ASS dialogues', () => {
        const vtt = [
            'WEBVTT',
            '',
            '00:10.000 --> 00:13.500 align:center',
            '<v.Default>مرحبا بالعالم</v>',
            '',
        ].join('\n');
        assert.deepEqual(parseSubtitleCues(vtt), [
            { startMs: 10000, endMs: 13500, text: 'مرحبا بالعالم' },
        ]);

        const ass = [
            '[Events]',
            'Dialogue: 0,0:00:20.00,0:00:22.50,Default,,0,0,0,,{\\pos(100,200)}Later\\Nline',
            'Dialogue: 0,0:00:05.00,0:00:08.00,Default,,0,0,0,,{\\b1}Earlier',
        ].join('\n');
        assert.deepEqual(parseSubtitleCues(ass), [
            { startMs: 5000, endMs: 8000, text: 'Earlier' },
            { startMs: 20000, endMs: 22500, text: 'Later\nline' },
        ]);
    });

    it('findActiveCues returns overlapping cues at timeMs and empty outside ranges', () => {
        const cues = [
            { startMs: 1000, endMs: 5000, text: 'A' },
            { startMs: 3000, endMs: 6000, text: 'B' },
            { startMs: 8000, endMs: 10000, text: 'C' },
        ];
        assert.deepEqual(findActiveCues(cues, 500), []);
        assert.deepEqual(findActiveCues(cues, 1500).map((c) => c.text), ['A']);
        assert.deepEqual(findActiveCues(cues, 4000).map((c) => c.text), ['A', 'B']);
        assert.deepEqual(findActiveCues(cues, 6500), []);
        assert.deepEqual(findActiveCues(cues, 8000).map((c) => c.text), ['C']);
    });

    it('mergeSubtitleCues deduplicates overlapping windows and preserves sorted order', () => {
        const win1 = [
            { startMs: 1000, endMs: 3000, text: 'First' },
            { startMs: 28000, endMs: 32000, text: 'Boundary' },
        ];
        const win2 = [
            { startMs: 28000, endMs: 32000, text: 'Boundary' },
            { startMs: 35000, endMs: 38000, text: 'Next' },
            { startMs: 500, endMs: 900, text: 'Earlier' },
        ];
        assert.deepEqual(mergeSubtitleCues(win1, win2).map((c) => c.text), [
            'Earlier',
            'First',
            'Boundary',
            'Next',
        ]);
    });

    it('isDualSubtitleTrackSupported allows embedded text tracks and external tracks, rejects bitmap codecs', () => {
        assert.equal(isDualSubtitleTrackSupported({ id: 'EMBEDDED_1', embedded: true, subtitleIndex: 0, ffIndex: 2, codec: 'ass' }), true);
        assert.equal(isDualSubtitleTrackSupported({ id: 'EMBEDDED_1', embedded: true, subtitleIndex: 0, codec: 'subrip' }), true);
        assert.equal(isDualSubtitleTrackSupported({ id: 'EMBEDDED_1', embedded: true }), true);
        assert.equal(isDualSubtitleTrackSupported({ id: 'EMBEDDED_2', embedded: true, subtitleIndex: 1, codec: 'hdmv_pgs_subtitle' }), false);
        assert.equal(isDualSubtitleTrackSupported({ id: 'EMBEDDED_3', embedded: true, subtitleIndex: 2, codec: 'dvd_subtitle' }), false);
        assert.equal(isDualSubtitleTrackSupported({ id: 'ext-1', url: 'https://example.com/sub.srt' }), true);
        assert.equal(isDualSubtitleTrackSupported({ id: 'ext-2' }), false);
    });
});
