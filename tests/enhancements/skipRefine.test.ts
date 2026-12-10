// Copyright (C) 2017-2026 Smart code 203358507

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
// @ts-expect-error: plain .mjs helper without type declarations
import {
    createSkipRefineService,
    parseBlackDetectOutput,
    parseChaptersFromFfprobe,
    refineOutroWithBlackFrames,
    refineSegmentsWithChapters,
} from '../../tools/skipRefine.mjs';

const execFileAsync = promisify(execFile);

describe('tools/skipRefine', () => {
    it('parseBlackDetectOutput offsets windowStartSec cleanly', () => {
        const stderr = [
            '[blackdetect @ 000001] black_start:4.125 black_end:4.650 black_duration:0.525',
            '[blackdetect @ 000001] black_start:12.000 black_end:12.100 black_duration:0.100',
        ].join('\n');
        assert.deepEqual(parseBlackDetectOutput(stderr, 3000), [
            { start: 3004.125, end: 3004.65, duration: 0.525 },
            { start: 3012, end: 3012.1, duration: 0.1 },
        ]);
    });

    it('parseChaptersFromFfprobe extracts sorted chapter start times and titles', () => {
        const json = JSON.stringify({
            chapters: [
                { start_time: '3019.012', tags: { title: 'Chapter 08' } },
                { start_time: '0.000', tags: { title: 'Chapter 01' } },
                { start_time: '247.500', tags: {} },
            ],
        });
        assert.deepEqual(parseChaptersFromFfprobe(json), [
            { title: 'Chapter 01', time: 0 },
            { title: '', time: 247.5 },
            { title: 'Chapter 08', time: 3019.012 },
        ]);
    });

    it('refineSegmentsWithChapters snaps outro to unnamed chapter keyframe within +-28s', () => {
        const result = refineSegmentsWithChapters(
            [{ type: 'outro', start: 3036.228, end: 3070 }],
            [
                { title: 'Chapter 01', time: 0 },
                { title: 'Chapter 08', time: 3019.012 },
            ],
            3070
        );
        assert.deepEqual(result.segments, [
            { type: 'outro', start: 3019.012, end: 3070 },
        ]);
        assert.equal(result.snappedTypes.has('outro'), true);
    });

    it('refineOutroWithBlackFrames snaps lagging outro estimate to cut-to-black frame', () => {
        const refined = refineOutroWithBlackFrames(
            { type: 'outro', start: 3036.228, end: 3066 },
            [
                { start: 2990, end: 2991, duration: 1 },
                { start: 3019.04, end: 3019.64, duration: 0.6 },
                { start: 3045, end: 3045.4, duration: 0.4 },
            ],
            3066
        );
        assert.equal(refined.start, 3019.04);
    });

    it('createSkipRefineService skips blackdetect when chapter snap succeeds and falls back otherwise', async () => {
        const spawnedBins: string[] = [];
        const makeSpawn = (chaptersJson: string, blackStderr: string) => (bin: string) => {
            spawnedBins.push(bin);
            const child = new EventEmitter() as EventEmitter & {
                stdout: EventEmitter;
                stderr: EventEmitter;
                kill: () => void;
            };
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            child.kill = () => {};
            queueMicrotask(() => {
                if (bin.includes('ffprobe')) {
                    child.stdout.emit('data', Buffer.from(chaptersJson));
                } else {
                    child.stderr.emit('data', Buffer.from(blackStderr));
                }
                child.emit('close', 0);
            });
            return child;
        };

        const chapterService = createSkipRefineService({
            ffprobePath: 'ffprobe',
            ffmpegPath: 'ffmpeg',
            spawnImpl: makeSpawn(
                JSON.stringify({ chapters: [{ start_time: '3019.012', tags: { title: 'Chapter 08' } }] }),
                '',
            ) as unknown as typeof import('node:child_process').spawn,
        });
        const chapRes = await chapterService.refineSkipSegments({
            streamUrl: 'http://127.0.0.1:11470/bcs.mkv',
            durationSec: 3066,
            segments: [{ type: 'outro', start: 3036.228, end: 3066 }],
        });
        assert.equal(chapRes.method, 'chapters');
        assert.equal(chapRes.segments[0].start, 3019.012);
        assert.deepEqual(spawnedBins, ['ffprobe']);

        spawnedBins.length = 0;
        const blackService = createSkipRefineService({
            ffprobePath: 'ffprobe',
            ffmpegPath: 'ffmpeg',
            spawnImpl: makeSpawn(
                JSON.stringify({ chapters: [] }),
                '[blackdetect] black_start:10.05 black_end:10.55 black_duration:0.50\n',
            ) as unknown as typeof import('node:child_process').spawn,
        });
        // outro.start = 3036 -> windowStartSec = 3008 -> 3008 + 10.05 = 3018.05
        const blackRes = await blackService.refineSkipSegments({
            streamUrl: 'http://127.0.0.1:11470/bcs.mp4',
            durationSec: 3066,
            segments: [{ type: 'outro', start: 3036, end: 3066 }],
        });
        assert.equal(blackRes.method, 'blackdetect');
        assert.equal(blackRes.segments[0].start, 3018.05);
        assert.deepEqual(spawnedBins, ['ffprobe', 'ffmpeg']);
    });

    it('refines a real ffmpeg fixture video cut-to-black at t=9.0s', async () => {
        const tempDir = await mkdtemp(path.join(os.tmpdir(), 'skip-refine-test-'));
        const videoFile = path.join(tempDir, 'fixture.mp4');
        try {
            // 0-9s gray, 9.0-9.6s pure black cut, 9.6-15s gray credits
            await execFileAsync('C:\\Users\\Moham\\AppData\\Local\\Programs\\Stremio\\ffmpeg.exe', [
                '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:size=160x90:rate=10:duration=15',
                '-vf', "drawbox=enable='between(t,9.0,9.6)':t=fill:color=black",
                '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-y', videoFile,
            ], { timeout: 10_000 });

            const service = createSkipRefineService();
            const res = await service.refineSkipSegments({
                streamUrl: videoFile,
                durationSec: 15,
                segments: [{ type: 'outro', start: 12.0, end: 15 }],
            });
            assert.equal(res.ok, true);
            assert.equal(res.method, 'blackdetect');
            assert.ok(
                Math.abs(res.segments[0].start - 9.0) <= 0.25,
                `expected blackdetect outro start near 9.0s, got ${res.segments[0].start}`
            );
        } finally {
            await rm(tempDir, { recursive: true, force: true }).catch(() => {});
        }
    });
});
