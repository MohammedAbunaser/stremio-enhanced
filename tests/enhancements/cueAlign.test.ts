import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    alignCues,
    parseSubtitleCues,
    type Cue,
} from '../../src/enhancements/subtitleSync/cueAlign.ts';

const buildSyntheticCues = (count: number, startOffsetMs = 0, scale = 1): Cue[] => {
    const cues: Cue[] = [];
    let cursor = 5000;
    for (let i = 0; i < count; i++) {
        const gap = 1400 + ((i * 373) % 2700);
        const duration = 1200 + ((i * 197) % 1800);
        cursor += gap;
        const startMs = Math.round(cursor * scale + startOffsetMs);
        const endMs = Math.round((cursor + duration) * scale + startOffsetMs);
        cues.push({ startMs, endMs });
        cursor += duration;
    }
    return cues;
};

describe('enhancements/subtitleSync/cueAlign', () => {
    it('parses SRT and WebVTT timestamps and ignores malformed lines cleanly', () => {
        const srt = [
            '1',
            '00:00:01,250 --> 00:00:03,500',
            'Hello world',
            '',
            '2',
            '01:02:03,005 --> 01:02:05,999',
            'Second line',
            '',
            '3',
            'not a timestamp --> 00:00:10,000',
            'Malformed cue',
            '',
            '4',
            '00:01:10,000 --> 00:01:05,000',
            'Reversed cue should be ignored',
        ].join('\n');

        const srtCues = parseSubtitleCues(srt);
        assert.deepEqual(srtCues, [
            { startMs: 1250, endMs: 3500 },
            { startMs: 3723005, endMs: 3725999 },
        ]);

        const vtt = [
            'WEBVTT',
            '',
            'NOTE this is a comment',
            '',
            '00:01.500 --> 00:04.250 align:start position:0%',
            'Short MM:SS.mmm format',
            '',
            'cue-id-2',
            '00:02:15.100 --> 00:02:18.000',
            'Long HH:MM:SS.mmm format',
            '',
            'garbage line without arrow',
        ].join('\r\n');

        const vttCues = parseSubtitleCues(vtt);
        assert.deepEqual(vttCues, [
            { startMs: 1500, endMs: 4250 },
            { startMs: 135100, endMs: 138000 },
        ]);
    });

    it('detects constant positive (+1800ms) and negative (-2400ms) offsets accurately', () => {
        const reference = buildSyntheticCues(80);

        // target is 1800ms earlier than reference -> needs +1800ms offset to match reference
        const targetEarly = reference.map((cue, idx) => ({
            startMs: cue.startMs - 1800 + ((idx % 5) - 2) * 15,
            endMs: cue.endMs - 1800 + ((idx % 5) - 2) * 15,
        }));
        const positiveRes = alignCues(reference, targetEarly);
        assert.ok(
            Math.abs(positiveRes.offsetMs - 1800) <= 120,
            `expected offset near +1800ms, got ${positiveRes.offsetMs}`
        );
        assert.equal(positiveRes.scale, 1);
        assert.ok(positiveRes.confidence > 0.7, `expected confidence > 0.7, got ${positiveRes.confidence}`);

        // target is 2400ms later than reference -> needs -2400ms offset to match reference
        const targetLate = reference.map((cue, idx) => ({
            startMs: cue.startMs + 2400 + ((idx % 5) - 2) * 15,
            endMs: cue.endMs + 2400 + ((idx % 5) - 2) * 15,
        }));
        const negativeRes = alignCues(reference, targetLate);
        assert.ok(
            Math.abs(negativeRes.offsetMs - (-2400)) <= 120,
            `expected offset near -2400ms, got ${negativeRes.offsetMs}`
        );
        assert.equal(negativeRes.scale, 1);
        assert.ok(negativeRes.confidence > 0.7, `expected confidence > 0.7, got ${negativeRes.confidence}`);
    });

    it('detects 23.976 vs 25.0 FPS drift', () => {
        // Reference is at 23.976 fps; target is authored for 25.0 fps (so target times are stretched by 25 / 23.976,
        // meaning target * (23.976 / 25) aligns with reference)
        const reference = buildSyntheticCues(250);
        const trueScale = 23.976 / 25;
        const target = reference.map((cue) => ({
            startMs: Math.round((cue.startMs - 500) / trueScale),
            endMs: Math.round((cue.endMs - 500) / trueScale),
        }));

        const res = alignCues(reference, target);
        assert.ok(
            Math.abs(res.scale - trueScale) < 0.01,
            `expected scale near ${trueScale}, got ${res.scale}`
        );
        assert.ok(
            Math.abs(res.offsetMs - 500) <= 120,
            `expected offset near +500ms, got ${res.offsetMs}`
        );
        assert.ok(res.confidence > 0.7, `expected confidence > 0.7, got ${res.confidence}`);
    });

    it('handles noisy/extra cues gracefully and returns zero result for < 5 cues', () => {
        const small = buildSyntheticCues(4);
        assert.deepEqual(alignCues(small, buildSyntheticCues(20)), {
            offsetMs: 0,
            scale: 1,
            confidence: 0,
        });
        assert.deepEqual(alignCues(buildSyntheticCues(20), small), {
            offsetMs: 0,
            scale: 1,
            confidence: 0,
        });

        const reference = buildSyntheticCues(100);
        // Drop 20% of cues, add noisy extra cues, shift by +950ms
        const noisyTarget: Cue[] = [];
        for (let i = 0; i < reference.length; i++) {
            if (i % 5 !== 0) {
                noisyTarget.push({
                    startMs: reference[i].startMs - 950 + ((i % 7) - 3) * 20,
                    endMs: reference[i].endMs - 950 + ((i % 7) - 3) * 20,
                });
            }
            if (i % 4 === 0) {
                noisyTarget.push({
                    startMs: reference[i].startMs + 12345,
                    endMs: reference[i].endMs + 13345,
                });
            }
        }
        noisyTarget.sort((a, b) => a.startMs - b.startMs);

        const res = alignCues(reference, noisyTarget);
        assert.ok(
            Math.abs(res.offsetMs - 950) <= 120,
            `expected offset near +950ms, got ${res.offsetMs}`
        );
        assert.ok(res.confidence > 0.5, `expected confidence > 0.5, got ${res.confidence}`);
    });
});
