import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
// @ts-expect-error: plain .mjs helper without type declarations
import {
    alignCues,
    createSubtitleSyncService,
    decodeSubtitleBytes,
    parseSubtitleCues,
} from '../../tools/subtitleSync.mjs';

type Cue = { startMs: number; endMs: number };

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

    it('parses ASS Dialogue timestamps alongside SRT and VTT', () => {
        const ass = [
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:12.34,0:00:15.67,Default,,0,0,0,,Line one',
            'Dialogue: 1,0:01:02.5,0:01:04.00,Signs,,0,0,0,,Line two',
        ].join('\n');

        assert.deepEqual(parseSubtitleCues(ass), [
            { startMs: 12340, endMs: 15670 },
            { startMs: 62500, endMs: 64000 },
        ]);
    });

    it('repairs Windows-1256 and double-encoded Arabic UTF-8 mojibake', () => {
        // UTF-8 bytes of "مرحبا" interpreted as Latin-1/Windows-1252 and re-encoded as UTF-8
        const arabic = 'مرحبا بالعالم';
        const utf8Bytes = Buffer.from(arabic, 'utf8');
        const mojibake = Array.from(utf8Bytes, (b) => String.fromCharCode(b)).join('');
        const repaired = decodeSubtitleBytes(Buffer.from(mojibake, 'utf8'));
        assert.equal(repaired, arabic);

        // Windows-1256 encoded Arabic bytes
        // 0xE3 0xD1 0xCD 0xC8 0xC7 = مرحبا in windows-1256
        const win1256 = Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]);
        assert.equal(decodeSubtitleBytes(win1256), 'مرحبا');
    });

    it('createSubtitleSyncService aligns target cues against embedded ffprobe/ffmpeg cues', async () => {
        const reference = buildSyntheticCues(60, 0, 1);
        const refSrt = reference.map((cue, idx) => {
            const fmt = (ms: number) => {
                const h = String(Math.floor(ms / 3_600_000)).padStart(2, '0');
                const m = String(Math.floor(ms / 60_000) % 60).padStart(2, '0');
                const s = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
                const r = String(ms % 1000).padStart(3, '0');
                return `${h}:${m}:${s},${r}`;
            };
            return `${idx + 1}\n${fmt(cue.startMs)} --> ${fmt(cue.endMs)}\nLine ${idx + 1}\n`;
        }).join('\n');
        const targetSrt = reference.map((cue, idx) => {
            const fmt = (ms: number) => {
                const h = String(Math.floor(ms / 3_600_000)).padStart(2, '0');
                const m = String(Math.floor(ms / 60_000) % 60).padStart(2, '0');
                const s = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
                const r = String(ms % 1000).padStart(3, '0');
                return `${h}:${m}:${s},${r}`;
            };
            return `${idx + 1}\n${fmt(cue.startMs - 1500)} --> ${fmt(cue.endMs - 1500)}\nTarget ${idx + 1}\n`;
        }).join('\n');

        const spawnImpl = (cmd: string) => {
            const child = new EventEmitter() as EventEmitter & {
                stdout: EventEmitter;
                stderr: EventEmitter;
                kill: () => void;
            };
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            child.kill = () => {};
            queueMicrotask(() => {
                if (cmd.includes('ffprobe')) {
                    child.stdout.emit('data', Buffer.from(JSON.stringify({
                        streams: [{ index: 2, codec_name: 'subrip', tags: { language: 'eng' } }],
                    })));
                } else {
                    child.stdout.emit('data', Buffer.from(refSrt, 'utf8'));
                }
                child.emit('close', 0);
            });
            return child;
        };

        const service = createSubtitleSyncService({
            ffmpegPath: 'ffmpeg',
            ffprobePath: 'ffprobe',
            fetchImpl: async () => new Response(targetSrt, { status: 200 }),
            spawnImpl: spawnImpl as unknown as typeof import('node:child_process').spawn,
        });

        const synced = await service.syncSubtitle({
            streamUrl: 'http://127.0.0.1:11470/video.mkv',
            subtitleUrl: 'http://subs.example/sub.srt',
        });

        assert.equal(synced.ok, true);
        assert.equal(synced.source, 'embedded');
        assert.ok(Math.abs(synced.offsetMs - 1500) <= 50, `expected +1500ms offset, got ${synced.offsetMs}`);
    });
});
