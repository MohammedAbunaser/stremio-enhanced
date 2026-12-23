import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
// @ts-expect-error: plain .mjs helper without type declarations
import {
    alignCues,
    createSubtitleSyncService,
    decodeSubtitleBytes,
    parseSubtitleCues,
    verifyCrossEpisodeAlignment,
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

    it('verifyCrossEpisodeAlignment accepts 10-minute embedded reference for a 24-minute episode', () => {
        const fullEpisode = buildSyntheticCues(320, 0, 1).filter((cue) => cue.startMs <= 1_440_000);
        // Ensure we actually span a full ~24-minute episode
        const maxStart = fullEpisode.at(-1)!.startMs;
        const scaledEpisode = fullEpisode.map((cue) => ({
            startMs: Math.round((cue.startMs / maxStart) * 1_440_000),
            endMs: Math.round((cue.endMs / maxStart) * 1_440_000),
        }));
        const reference = scaledEpisode.filter((cue) => cue.startMs <= 595_000);
        const offsetMs = 2500;
        const target = scaledEpisode.map((cue) => ({
            startMs: cue.startMs - offsetMs,
            endMs: cue.endMs - offsetMs,
        }));

        const result = alignCues(reference, target);
        assert.ok(Math.abs(result.offsetMs - offsetMs) <= 100, `expected ~${offsetMs}ms, got ${result.offsetMs}`);
        assert.equal(verifyCrossEpisodeAlignment(reference, target, result), true);
    });

    it('verifyCrossEpisodeAlignment rejects opening-only match on different episodes', () => {
        const opening = buildSyntheticCues(30, 0, 1).map((cue, idx) => ({
            startMs: 5_000 + idx * 2_800,
            endMs: 6_500 + idx * 2_800,
        }));
        const episodeA = [
            ...opening,
            ...Array.from({ length: 120 }, (_, idx) => ({
                startMs: 95_000 + idx * 4_100,
                endMs: 96_500 + idx * 4_100,
            })),
        ];
        const episodeB = [
            ...opening,
            ...Array.from({ length: 120 }, (_, idx) => ({
                startMs: 96_700 + idx * 5_300,
                endMs: 98_000 + idx * 5_300,
            })),
        ];

        assert.equal(verifyCrossEpisodeAlignment(episodeA, episodeB, { offsetMs: 0, scale: 1, confidence: 0.9 }), false);
        assert.equal(verifyCrossEpisodeAlignment(opening, episodeB, { offsetMs: 0, scale: 1, confidence: 1 }), false);
    });

    it('verifyCrossEpisodeAlignment handles unsorted cues like ASS files with OP/ED lines at the end', () => {
        const ordered = buildSyntheticCues(120, 0, 1);
        const offsetMs = 1200;
        const orderedTarget = ordered.map((cue) => ({
            startMs: cue.startMs - offsetMs,
            endMs: cue.endMs - offsetMs,
        }));
        // Move early OP cues to the end to simulate unsorted ASS Dialogue order
        const unsortedRef = [...ordered.slice(15), ...ordered.slice(0, 15)];
        const unsortedTarget = [...orderedTarget.slice(25), ...orderedTarget.slice(0, 25)];

        const result = alignCues(unsortedRef, unsortedTarget);
        assert.equal(verifyCrossEpisodeAlignment(unsortedRef, unsortedTarget, result), true);
    });

    it('verifyCrossEpisodeAlignment tolerates 1 mismatched window (e.g. OP/signs) while still rejecting opening-only', () => {
        const ref = buildSyntheticCues(90, 0, 1);
        const start = ref[0].startMs;
        const span = ref.at(-1)!.startMs - start;
        const firstThirdEnd = start + span / 3;
        // Scramble only window 0 (simulating OP/signs present in only one language),
        // keeping windows 1 and 2 tightly matched.
        const target = ref.map((cue, idx) => (
            cue.startMs <= firstThirdEnd
                ? { startMs: cue.startMs + 2500 + (idx % 2 === 0 ? 1200 : -1100), endMs: cue.endMs + 2500 }
                : { startMs: cue.startMs - 800, endMs: cue.endMs - 800 }
        ));
        const res = alignCues(ref, target);
        assert.ok(Math.abs(res.offsetMs - 800) <= 100);
        assert.equal(verifyCrossEpisodeAlignment(ref, target, res), true);

        // Opening-only match (only window 0 matches) must still be rejected.
        const onlyOpeningTarget = ref.map((cue, idx) => (
            cue.startMs <= firstThirdEnd
                ? { startMs: cue.startMs, endMs: cue.endMs }
                : { startMs: cue.startMs + 4000 + idx * 17, endMs: cue.endMs + 4000 + idx * 17 }
        ));
        assert.equal(
            verifyCrossEpisodeAlignment(ref, onlyOpeningTarget, { offsetMs: 0, scale: 1, confidence: 0.8 }),
            false
        );
    });

    it('syncWithAudio handles negative offsets from ffsubsync logs and passes --skip-infer-framerate-ratio', async () => {
        const calls: Array<{ cmd: string; args: string[] }> = [];
        const cues: Cue[] = Array.from({ length: 16 }, (_, i) => ({
            startMs: 2000 + i * 5000,
            endMs: 3500 + i * 5000,
        }));
        const execFileImpl = async (cmd: string, args: string[]) => {
            calls.push({ cmd, args });
            if (args.includes('--help')) {
                return { stdout: '--skip-sync-on-low-quality --max-duration-seconds', stderr: '' };
            }
            if (cmd.includes('ffmpeg')) {
                return { stdout: '', stderr: '' };
            }
            // Simulate ffsubsync logging a negative offset (-8.000s) where early cues get dropped in out.srt
            return {
                stdout: '',
                stderr: 'INFO offset seconds: -8.000\nINFO framerate scale factor: 1.000\n',
            };
        };

        const service = createSubtitleSyncService({
            ffmpegPath: '/usr/bin/ffmpeg',
            ffprobePath: '/usr/bin/ffprobe',
            execFileImpl: execFileImpl as unknown as typeof import('node:child_process').execFile,
            existsSyncImpl: () => true,
        });

        const res = await service.syncWithAudio('http://127.0.0.1:11470/ep.mkv', cues);
        assert.equal(res.ok, true);
        assert.equal(res.source, 'audio');
        assert.equal(res.offsetMs, -8000);
        assert.equal(res.scale, 1);

        const syncCall = calls.find((c) => !c.args.includes('--help') && !c.cmd.includes('ffmpeg'));
        assert.ok(syncCall, 'expected ffsubsync call');
        assert.ok(syncCall.args.includes('--no-fix-framerate'), 'expected --no-fix-framerate flag');
        assert.ok(syncCall.args.includes('--skip-infer-framerate-ratio'), 'expected --skip-infer-framerate-ratio flag');
        assert.ok(syncCall.args.includes('--max-offset-seconds'));
        assert.equal(syncCall.args[syncCall.args.indexOf('--max-offset-seconds') + 1], '60');
    });

    it('syncWithAudio skips the first 3 minutes on long episodes (>= 15 min) and locks framerate', async () => {
        const calls: Array<{ cmd: string; args: string[] }> = [];
        const cues: Cue[] = Array.from({ length: 120 }, (_, i) => ({
            startMs: 5000 + i * 12_000,
            endMs: 7500 + i * 12_000,
        }));
        const execFileImpl = async (cmd: string, args: string[]) => {
            calls.push({ cmd, args });
            if (args.includes('--help')) {
                return { stdout: '--skip-sync-on-low-quality --max-duration-seconds', stderr: '' };
            }
            if (cmd.includes('ffmpeg')) {
                return { stdout: '', stderr: '' };
            }
            return {
                stdout: '',
                stderr: 'INFO score: 19644.000\nINFO offset seconds: 5.970\nINFO framerate scale factor: 1.000\n',
            };
        };

        const service = createSubtitleSyncService({
            ffmpegPath: '/usr/bin/ffmpeg',
            ffprobePath: '/usr/bin/ffprobe',
            execFileImpl: execFileImpl as unknown as typeof import('node:child_process').execFile,
            existsSyncImpl: () => true,
        });

        const res = await service.syncWithAudio('http://127.0.0.1:11470/conan.mkv', cues);
        assert.equal(res.ok, true);
        assert.equal(res.source, 'audio');
        assert.equal(res.offsetMs, 5970);
        assert.equal(res.scale, 1);

        const ffmpegCall = calls.find((c) => c.cmd.includes('ffmpeg'));
        assert.ok(ffmpegCall, 'expected ffmpeg call');
        const ssIdx = ffmpegCall.args.indexOf('-ss');
        const iIdx = ffmpegCall.args.indexOf('-i');
        assert.ok(ssIdx >= 0 && ssIdx < iIdx, 'expected -ss before -i for fast HTTP range seek');
        assert.equal(ffmpegCall.args[ssIdx + 1], '180');
        assert.equal(ffmpegCall.args[ffmpegCall.args.indexOf('-t') + 1], '360');

        const syncCall = calls.find((c) => !c.args.includes('--help') && !c.cmd.includes('ffmpeg'));
        assert.ok(syncCall, 'expected ffsubsync call');
        assert.equal(syncCall.args[syncCall.args.indexOf('--max-duration-seconds') + 1], '360');
        assert.ok(syncCall.args.includes('--no-fix-framerate'), 'expected --no-fix-framerate flag');
    });

    it('syncWithAudio rejects wrong-episode subtitle when split-half offsets disagree', async () => {
        const cues: Cue[] = Array.from({ length: 120 }, (_, i) => ({
            startMs: 5000 + i * 12_000,
            endMs: 7500 + i * 12_000,
        }));
        const execFileImpl = async (cmd: string, args: string[]) => {
            if (args.includes('--help')) {
                return { stdout: '--skip-sync-on-low-quality --max-duration-seconds', stderr: '' };
            }
            if (cmd.includes('ffmpeg')) {
                return { stdout: '', stderr: '' };
            }
            const wavArg = args[0] ?? '';
            if (wavArg.endsWith('h1.wav')) {
                return { stdout: '', stderr: 'INFO score: 10242.000\nINFO offset seconds: -50.120\nINFO framerate scale factor: 1.000\n' };
            }
            if (wavArg.endsWith('h2.wav')) {
                return { stdout: '', stderr: 'INFO score: 7462.000\nINFO offset seconds: -4.430\nINFO framerate scale factor: 1.000\n' };
            }
            return { stdout: '', stderr: 'INFO score: 15958.000\nINFO offset seconds: -45.370\nINFO framerate scale factor: 1.000\n' };
        };

        const service = createSubtitleSyncService({
            ffmpegPath: '/usr/bin/ffmpeg',
            ffprobePath: '/usr/bin/ffprobe',
            execFileImpl: execFileImpl as unknown as typeof import('node:child_process').execFile,
            existsSyncImpl: () => true,
        });

        const res = await service.syncWithAudio('http://127.0.0.1:11470/conan-416.mkv', cues);
        assert.equal(res.ok, false);
        assert.equal(res.reason, 'low_confidence');
        assert.match(String(res.detail), /split_mismatch/);
    });

    it('syncWithAudio retries once with --vad auditok on low-quality alignment', async () => {
        const syncArgs: string[][] = [];
        const cues: Cue[] = Array.from({ length: 16 }, (_, i) => ({
            startMs: 10_000 + i * 5000,
            endMs: 11_500 + i * 5000,
        }));
        const execFileImpl = async (cmd: string, args: string[]) => {
            if (args.includes('--help')) {
                return { stdout: '--skip-sync-on-low-quality --max-duration-seconds', stderr: '' };
            }
            if (cmd.includes('ffmpeg')) {
                return { stdout: '', stderr: '' };
            }
            syncArgs.push(args);
            if (syncArgs.length === 1) {
                return {
                    stdout: '',
                    stderr: 'WARNING low-quality alignment (score -12.3 < 0.0); leaving subtitles unmodified\n',
                };
            }
            return {
                stdout: '',
                stderr: 'INFO offset seconds: 4.250\nINFO framerate scale factor: 1.000\n',
            };
        };

        const service = createSubtitleSyncService({
            ffmpegPath: '/usr/bin/ffmpeg',
            ffprobePath: '/usr/bin/ffprobe',
            execFileImpl: execFileImpl as unknown as typeof import('node:child_process').execFile,
            existsSyncImpl: () => true,
        });

        const res = await service.syncWithAudio('http://127.0.0.1:11470/ep.mkv', cues);
        assert.equal(res.ok, true);
        assert.equal(res.source, 'audio');
        assert.equal(res.offsetMs, 4250);
        assert.equal(res.scale, 1);
        assert.equal(syncArgs.length, 2);
        assert.equal(syncArgs[0].includes('--vad'), false);
        assert.equal(syncArgs[1].includes('--vad'), true);
        assert.equal(syncArgs[1][syncArgs[1].indexOf('--vad') + 1], 'auditok');
    });
});
