// Copyright (C) 2017-2026 Smart code 203358507

import fs from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { normalizeAssSubtitle, pickTextSubtitleStream } from './assNormalize.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultProjectAudioEngine = path.join(
    __dirname,
    '..',
    '.venv-subsync',
    process.platform === 'win32' ? 'Scripts' : 'bin',
    process.platform === 'win32' ? 'ffsubsync.exe' : 'ffsubsync',
);

const BUNDLED_STREMIO_FFMPEG = 'C:\\Users\\Moham\\AppData\\Local\\Programs\\Stremio\\ffmpeg.exe';
const BUNDLED_STREMIO_FFPROBE = 'C:\\Users\\Moham\\AppData\\Local\\Programs\\Stremio\\ffprobe.exe';

export const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const SUBTITLE_FETCH_TIMEOUT_MS = 5_000;
const FFPROBE_TIMEOUT_MS = 6_000;
const FFMPEG_TIMEOUT_MS = 10_000;
const MIN_SYNC_CONFIDENCE = 0.6;
const AUDIO_SYNC_TIMEOUT_MS = 30_000;
const AUDIO_MAX_OFFSET_SECONDS = 45;
const EMBEDDED_CACHE_LIMIT = 8;
const EMBEDDED_CACHE_TTL_MS = 5 * 60 * 1000;

const MIN_CUES = 5;
const MAX_OFFSET_MS = 60_000;
const BIN_SIZE_MS = 100;
const INLIER_TOLERANCE_MS = 350;
const SCALE_ONE_TIE_MARGIN = 0.02;
const CANDIDATE_SCALES = [
    1,
    23.976 / 25,
    25 / 23.976,
    23.976 / 24,
    24 / 23.976,
];

const TIMESTAMP_LINE_RE =
    /^\s*(\d{1,3}:)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,3}:)?(\d{2}):(\d{2})[.,](\d{1,3})(?:\s.*)?$/;
const NO_EMBEDDED_SUBTITLES_RE = /matches no streams|does not contain any stream/i;

const WINDOWS_1252_REVERSE = new Map([
    [0x20AC, 0x80],
    [0x201A, 0x82],
    [0x0192, 0x83],
    [0x201E, 0x84],
    [0x2026, 0x85],
    [0x2020, 0x86],
    [0x2021, 0x87],
    [0x02C6, 0x88],
    [0x2030, 0x89],
    [0x0160, 0x8A],
    [0x2039, 0x8B],
    [0x0152, 0x8C],
    [0x017D, 0x8E],
    [0x2018, 0x91],
    [0x2019, 0x92],
    [0x201C, 0x93],
    [0x201D, 0x94],
    [0x2022, 0x95],
    [0x2013, 0x96],
    [0x2014, 0x97],
    [0x02DC, 0x98],
    [0x2122, 0x99],
    [0x0161, 0x9A],
    [0x203A, 0x9B],
    [0x0153, 0x9C],
    [0x017E, 0x9E],
    [0x0178, 0x9F],
]);

const ARABIC_MOJIBAKE_RE =
    /[ØÙ](?:[\u0080-\u00BF]|[\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178])/;
const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;

const resolveToolPath = (envVar, bundledPath, localExeName, fallback, existsSyncImpl) => {
    const envValue = process.env[envVar];
    if (envValue && existsSyncImpl(envValue)) {
        return envValue;
    }
    if (existsSyncImpl(bundledPath)) {
        return bundledPath;
    }
    const localAppDataTool = process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Stremio', localExeName)
        : '';
    if (localAppDataTool && existsSyncImpl(localAppDataTool)) {
        return localAppDataTool;
    }
    return fallback;
};

export const resolveFfmpegPath = (existsSyncImpl = fs.existsSync) =>
    resolveToolPath('FFMPEG_PATH', BUNDLED_STREMIO_FFMPEG, 'ffmpeg.exe', 'ffmpeg', existsSyncImpl);

export const resolveFfprobePath = (existsSyncImpl = fs.existsSync) =>
    resolveToolPath('FFPROBE_PATH', BUNDLED_STREMIO_FFPROBE, 'ffprobe.exe', 'ffprobe', existsSyncImpl);

export const isValidHttpUrl = (value) => {
    if (typeof value !== 'string') {
        return false;
    }
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
};

export const formatSrtTimestamp = (time) => {
    const hours = String(Math.floor(time / 3_600_000)).padStart(2, '0');
    const minutes = String(Math.floor(time / 60_000) % 60).padStart(2, '0');
    const seconds = String(Math.floor(time / 1000) % 60).padStart(2, '0');
    return `${hours}:${minutes}:${seconds},${String(time % 1000).padStart(3, '0')}`;
};

const parseTimestampMs = (hoursPart, minutesPart, secondsPart, millisPart) => {
    const hours = hoursPart ? Number.parseInt(hoursPart.slice(0, -1), 10) : 0;
    const minutes = Number.parseInt(minutesPart, 10);
    const seconds = Number.parseInt(secondsPart, 10);
    const paddedMillis = millisPart.padEnd(3, '0');
    const millis = Number.parseInt(paddedMillis, 10);

    if (
        !Number.isFinite(hours) ||
        !Number.isFinite(minutes) ||
        !Number.isFinite(seconds) ||
        !Number.isFinite(millis) ||
        minutes >= 60 ||
        seconds >= 60
    ) {
        return null;
    }

    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
};

export const parseSubtitleCues = (text) => {
    if (typeof text !== 'string' || text.length === 0) {
        return [];
    }

    const cues = [];
    const lines = text.split(/\r?\n/);

    for (const line of lines) {
        const ass = /^Dialogue:\s*[^,]*,(\d+:\d{2}:\d{2}\.\d{1,3}),(\d+:\d{2}:\d{2}\.\d{1,3}),/i.exec(line);
        if (!ass && !line.includes('-->')) {
            continue;
        }

        const match = TIMESTAMP_LINE_RE.exec(ass ? `${ass[1]} --> ${ass[2]}` : line);
        if (!match) {
            continue;
        }

        const startMs = parseTimestampMs(match[1], match[2], match[3], match[4]);
        const endMs = parseTimestampMs(match[5], match[6], match[7], match[8]);

        if (startMs === null || endMs === null || endMs <= startMs) {
            continue;
        }

        cues.push({ startMs, endMs });
    }

    return cues;
};

const computeMedian = (values) => {
    if (values.length === 0) {
        return 0;
    }

    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);

    return sorted.length % 2 === 1
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
};

export const collectInlierDeltas = (refStarts, scaledTargetStarts, centerOffsetMs) => {
    const inliers = [];
    let i = 0;
    let j = 0;

    while (i < refStarts.length && j < scaledTargetStarts.length) {
        const delta = refStarts[i] - scaledTargetStarts[j];
        const err = delta - centerOffsetMs;

        if (Math.abs(err) <= INLIER_TOLERANCE_MS) {
            inliers.push(delta);
            i += 1;
            j += 1;
        } else if (err < -INLIER_TOLERANCE_MS) {
            i += 1;
        } else {
            j += 1;
        }
    }

    return inliers;
};

const evaluateScale = (refStarts, targetStarts, scale, denom) => {
    const scaledTargets = new Array(targetStarts.length);
    for (let i = 0; i < targetStarts.length; i++) {
        scaledTargets[i] = targetStarts[i] * scale;
    }

    const halfBins = Math.floor(MAX_OFFSET_MS / BIN_SIZE_MS);
    const binCount = halfBins * 2 + 1;
    const histogram = new Int32Array(binCount);

    let lo = 0;
    let hi = 0;
    const targetLen = scaledTargets.length;

    for (const refStart of refStarts) {
        const minTarget = refStart - MAX_OFFSET_MS;
        const maxTarget = refStart + MAX_OFFSET_MS;

        while (lo < targetLen && scaledTargets[lo] < minTarget) {
            lo += 1;
        }
        if (hi < lo) {
            hi = lo;
        }
        while (hi < targetLen && scaledTargets[hi] <= maxTarget) {
            hi += 1;
        }

        for (let j = lo; j < hi; j++) {
            const delta = refStart - scaledTargets[j];
            const bin = Math.round(delta / BIN_SIZE_MS) + halfBins;
            if (bin >= 0 && bin < binCount) {
                histogram[bin] += 1;
            }
        }
    }

    let bestBin = halfBins;
    let bestScore = -1;
    for (let b = 0; b < binCount; b++) {
        const score =
            histogram[b] +
            (b > 0 ? histogram[b - 1] : 0) +
            (b + 1 < binCount ? histogram[b + 1] : 0);
        if (score > bestScore) {
            bestScore = score;
            bestBin = b;
        }
    }

    if (bestScore <= 0) {
        return { offsetMs: 0, scale, confidence: 0 };
    }

    const coarseOffsetMs = (bestBin - halfBins) * BIN_SIZE_MS;
    const coarseInliers = collectInlierDeltas(refStarts, scaledTargets, coarseOffsetMs);
    if (coarseInliers.length === 0) {
        return { offsetMs: 0, scale, confidence: 0 };
    }

    const refinedOffsetMs = computeMedian(coarseInliers);
    const refinedInliers = collectInlierDeltas(refStarts, scaledTargets, refinedOffsetMs);
    const finalOffsetMs = refinedInliers.length > 0 ? computeMedian(refinedInliers) : refinedOffsetMs;
    const inlierCount = refinedInliers.length > 0 ? refinedInliers.length : coarseInliers.length;
    const confidence = Math.max(0, Math.min(1, inlierCount / denom));

    return {
        offsetMs: Math.round(finalOffsetMs),
        scale,
        confidence,
    };
};

export const alignCues = (reference, target) => {
    if (!Array.isArray(reference) || !Array.isArray(target) || reference.length < MIN_CUES || target.length < MIN_CUES) {
        return { offsetMs: 0, scale: 1, confidence: 0 };
    }

    const refStarts = reference
        .map((cue) => cue.startMs)
        .filter((ms) => Number.isFinite(ms))
        .sort((a, b) => a - b);
    const targetStarts = target
        .map((cue) => cue.startMs)
        .filter((ms) => Number.isFinite(ms))
        .sort((a, b) => a - b);

    if (refStarts.length < MIN_CUES || targetStarts.length < MIN_CUES) {
        return { offsetMs: 0, scale: 1, confidence: 0 };
    }

    const denom = Math.min(refStarts.length, targetStarts.length);
    let best = evaluateScale(refStarts, targetStarts, CANDIDATE_SCALES[0], denom);

    for (let i = 1; i < CANDIDATE_SCALES.length; i++) {
        const candidate = evaluateScale(refStarts, targetStarts, CANDIDATE_SCALES[i], denom);
        const threshold = best.scale === 1 ? best.confidence + SCALE_ONE_TIE_MARGIN : best.confidence;
        if (candidate.confidence > threshold) {
            best = candidate;
        }
    }

    return best;
};

export const verifyCrossEpisodeAlignment = (referenceCues, targetCues, result) => {
    if (!Array.isArray(referenceCues) || !Array.isArray(targetCues) || referenceCues.length < MIN_CUES || targetCues.length < MIN_CUES) {
        return false;
    }
    const span = referenceCues.at(-1).startMs - referenceCues[0].startMs;
    // Check dialogue across the episode. A shared opening can align perfectly on its own.
    const start = referenceCues[0].startMs;
    const validWindows = [0, 1, 2].filter((windowIndex) => {
        const from = start + (span * windowIndex) / 3;
        const to = start + (span * (windowIndex + 1)) / 3;
        const ref = referenceCues
            .filter((cue) => cue.startMs >= from && cue.startMs <= to)
            .map((cue) => cue.startMs);
        const target = targetCues
            .map((cue) => cue.startMs * result.scale + result.offsetMs)
            .filter((time) => time >= from && time <= to);
        return Math.min(ref.length, target.length) >= 3 &&
            collectInlierDeltas(ref, target, 0).length >= 0.6 * Math.min(ref.length, target.length);
    });

    return result.confidence >= MIN_SYNC_CONFIDENCE &&
        span >= 45_000 &&
        validWindows.length === 3 &&
        span >= 0.6 * (targetCues.at(-1).startMs - targetCues[0].startMs);
};

const redecodeDoubleEncodedUtf8 = (text) => {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code <= 0xFF) {
            bytes[i] = code;
        } else {
            const mapped = WINDOWS_1252_REVERSE.get(code);
            if (mapped === undefined) {
                return null;
            }
            bytes[i] = mapped;
        }
    }
    try {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return ARABIC_SCRIPT_RE.test(decoded) ? decoded : null;
    } catch {
        return null;
    }
};

export const decodeSubtitleBytes = (rawBytes) => {
    const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
    let text;
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1256').decode(bytes).replace(/^\uFEFF/, '');
    }

    text = text.replace(/^\uFEFF/, '');

    if (ARABIC_MOJIBAKE_RE.test(text)) {
        const fullFixed = redecodeDoubleEncodedUtf8(text);
        if (fullFixed !== null) {
            return fullFixed.replace(/^\uFEFF/, '');
        }
        return text
            .split('\n')
            .map((line) => (ARABIC_MOJIBAKE_RE.test(line) ? (redecodeDoubleEncodedUtf8(line) ?? line) : line))
            .join('\n');
    }

    return text;
};

export const createSubtitleSyncService = ({
    fetchImpl = globalThis.fetch,
    spawnImpl = spawn,
    execFileImpl = promisify(execFile),
    existsSyncImpl = fs.existsSync,
    ffmpegPath = resolveFfmpegPath(existsSyncImpl),
    ffprobePath = resolveFfprobePath(existsSyncImpl),
    projectAudioEngine = defaultProjectAudioEngine,
    embeddedCueCacheLimit = EMBEDDED_CACHE_LIMIT,
    embeddedCueCacheTtlMs = EMBEDDED_CACHE_TTL_MS,
} = {}) => {
    const embeddedCueCache = new Map();
    let audioSyncInProgress = false;

    const fetchSubtitleBytes = async (subtitleUrl, signal) => {
        const timeout = AbortSignal.timeout(SUBTITLE_FETCH_TIMEOUT_MS);
        const subRes = await fetchImpl(subtitleUrl, {
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (!subRes.ok) {
            throw new Error(`Failed to fetch subtitle: HTTP ${subRes.status}`);
        }

        const contentLengthHeader = subRes.headers.get('content-length');
        if (contentLengthHeader) {
            const declaredLength = Number.parseInt(contentLengthHeader, 10);
            if (Number.isFinite(declaredLength) && declaredLength > MAX_SUBTITLE_BYTES) {
                throw new Error('Subtitle file exceeds 5 MB limit');
            }
        }

        if (!subRes.body) {
            const buffer = Buffer.from(await subRes.arrayBuffer());
            if (buffer.length > MAX_SUBTITLE_BYTES) {
                throw new Error('Subtitle file exceeds 5 MB limit');
            }
            return buffer;
        }

        const reader = subRes.body.getReader();
        const chunks = [];
        let totalBytes = 0;

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) {
                    break;
                }
                if (value) {
                    totalBytes += value.byteLength;
                    if (totalBytes > MAX_SUBTITLE_BYTES) {
                        await reader.cancel();
                        throw new Error('Subtitle file exceeds 5 MB limit');
                    }
                    chunks.push(Buffer.from(value));
                }
            }
        } finally {
            reader.releaseLock();
        }

        return Buffer.concat(chunks);
    };

    const fetchSubtitleText = async (subtitleUrl, signal) => {
        const bytes = await fetchSubtitleBytes(subtitleUrl, signal);
        return decodeSubtitleBytes(bytes);
    };

    const fetchNormalizedSubtitle = async (subtitleUrl, signal) => {
        const decodedText = await fetchSubtitleText(subtitleUrl, signal);
        return normalizeAssSubtitle(decodedText);
    };

    const probeTextSubtitleMap = (streamUrl, signal) => new Promise((resolve, reject) => {
        const args = [
            '-v', 'error',
            '-select_streams', 's',
            '-show_entries', 'stream=index,codec_name:stream_tags=language',
            '-of', 'json',
            streamUrl,
        ];
        const child = spawnImpl(ffprobePath, args, {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            signal,
        });

        const stdoutChunks = [];
        let stdoutBytes = 0;
        let stderrText = '';
        let settled = false;

        const finishResolve = (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };

        const finishReject = (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
        };

        const timer = setTimeout(() => {
            try { child.kill(); } catch { /* ignore */ }
            finishReject(new Error('ffprobe subtitle probe timed out'));
        }, FFPROBE_TIMEOUT_MS);

        child.stdout.on('data', (chunk) => {
            if (stdoutBytes >= MAX_SUBTITLE_BYTES) return;
            const remaining = MAX_SUBTITLE_BYTES - stdoutBytes;
            const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
            stdoutChunks.push(slice);
            stdoutBytes += slice.length;
        });

        child.stderr.on('data', (chunk) => {
            if (stderrText.length < 16384) {
                stderrText += chunk.toString('utf8');
            }
        });

        child.on('error', (err) => {
            if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) {
                finishResolve('0:s:0');
                return;
            }
            finishReject(err);
        });

        child.on('close', (code) => {
            if (settled) return;
            if (code !== 0) {
                const err = new Error(stderrText.trim() || `ffprobe exited with code ${code}`);
                if (NO_EMBEDDED_SUBTITLES_RE.test(stderrText)) {
                    err.code = 'NO_EMBEDDED_SUBTITLES';
                }
                finishReject(err);
                return;
            }

            let parsed;
            try {
                const rawJson = Buffer.concat(stdoutChunks).toString('utf8');
                parsed = rawJson ? JSON.parse(rawJson) : {};
            } catch {
                finishReject(new Error('Invalid ffprobe JSON output'));
                return;
            }

            const chosenStream = pickTextSubtitleStream(parsed?.streams);
            if (!chosenStream) {
                const err = new Error('Stream contains no text-based subtitle tracks');
                err.code = 'NO_EMBEDDED_SUBTITLES';
                finishReject(err);
                return;
            }

            finishResolve(`0:${chosenStream.index}`);
        });
    });

    const extractEmbeddedSrt = async (streamUrl, signal) => {
        const mapSpec = await probeTextSubtitleMap(streamUrl, signal);
        return new Promise((resolve, reject) => {
            const args = [
                '-nostdin',
                '-v', 'error',
                '-t', '600',
                '-i', streamUrl,
                '-map', mapSpec,
                '-f', 'srt',
                'pipe:1',
            ];
            const child = spawnImpl(ffmpegPath, args, {
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true,
                signal,
            });

            const stdoutChunks = [];
            let stdoutBytes = 0;
            let stderrText = '';
            let timedOut = false;
            let settled = false;

            const finishReject = (err) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(err);
            };

            const finishResolve = (text) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(text);
            };

            const timer = setTimeout(() => {
                timedOut = true;
                try { child.kill(); } catch { /* ignore */ }
                const partial = Buffer.concat(stdoutChunks).toString('utf8');
                if (parseSubtitleCues(partial).length >= MIN_CUES) {
                    finishResolve(partial);
                } else {
                    finishReject(new Error('ffmpeg subtitle extraction timed out'));
                }
            }, FFMPEG_TIMEOUT_MS);

            child.stdout.on('data', (chunk) => {
                if (stdoutBytes >= MAX_SUBTITLE_BYTES) return;
                const remaining = MAX_SUBTITLE_BYTES - stdoutBytes;
                const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
                stdoutChunks.push(slice);
                stdoutBytes += slice.length;
            });

            child.stderr.on('data', (chunk) => {
                if (stderrText.length < 16384) {
                    stderrText += chunk.toString('utf8');
                }
            });

            child.on('error', (err) => {
                finishReject(err);
            });

            child.on('close', (code) => {
                if (settled) return;
                const output = Buffer.concat(stdoutChunks).toString('utf8');
                if (code === 0 || (timedOut && parseSubtitleCues(output).length >= MIN_CUES)) {
                    finishResolve(output);
                } else {
                    const err = new Error(stderrText.trim() || `ffmpeg exited with code ${code}`);
                    if (NO_EMBEDDED_SUBTITLES_RE.test(stderrText)) {
                        err.code = 'NO_EMBEDDED_SUBTITLES';
                    }
                    finishReject(err);
                }
            });
        });
    };

    const getEmbeddedCues = async (streamUrl, signal) => {
        const cached = embeddedCueCache.get(streamUrl);
        const now = Date.now();
        if (cached?.expiresAt > now) return cached.cues;
        let cues;
        try {
            cues = parseSubtitleCues(await extractEmbeddedSrt(streamUrl, signal));
        } catch (error) {
            if (error.code !== 'NO_EMBEDDED_SUBTITLES') throw error;
            cues = [];
        }
        if (!signal?.aborted) {
            embeddedCueCache.delete(streamUrl);
            embeddedCueCache.set(streamUrl, {
                expiresAt: now + (cues.length ? embeddedCueCacheTtlMs : 60_000),
                cues,
            });
            if (embeddedCueCache.size > embeddedCueCacheLimit) {
                embeddedCueCache.delete(embeddedCueCache.keys().next().value);
            }
        }
        return cues;
    };

    const syncWithAudio = async (streamUrl, cues, signal) => {
        if (audioSyncInProgress) return { ok: false, reason: 'audio_busy' };
        audioSyncInProgress = true;
        let directory;
        try {
            const engine = process.env.STREMIO_FFSUBSYNC_PATH ||
                (existsSyncImpl(projectAudioEngine) ? projectAudioEngine : 'ffsubsync');
            const { stdout } = await execFileImpl(engine, ['--help'], { signal, timeout: 2500, windowsHide: true });
            if (!stdout.includes('--skip-sync-on-low-quality') || !stdout.includes('--max-duration-seconds')) {
                return { ok: false, reason: 'no_embedded_subtitles' };
            }
            directory = await mkdtemp(path.join(os.tmpdir(), 'stremio-audio-sync-'));
            const input = path.join(directory, 'in.srt');
            const output = path.join(directory, 'out.srt');
            const audio = path.join(directory, 'audio.wav');
            // Keep early cues so a large offset does not discard useful anchors before alignment.
            const sample = cues.filter(({ startMs }) => startMs < 300_000);
            if (sample.length < 12) return { ok: false, reason: 'low_confidence' };
            const timing = sample.map(({ startMs, endMs }, index) =>
                `${index + 1}\n${formatSrtTimestamp(startMs)} --> ${formatSrtTimestamp(endMs)}\nSpeech\n`
            ).join('\n');
            await writeFile(input, timing, { signal });
            const deadline = signal
                ? AbortSignal.any([signal, AbortSignal.timeout(AUDIO_SYNC_TIMEOUT_MS - 2500)])
                : AbortSignal.timeout(AUDIO_SYNC_TIMEOUT_MS - 2500);
            await execFileImpl(
                ffmpegPath,
                ['-nostdin', '-v', 'error', '-i', streamUrl, '-map', '0:a:0', '-vn',
                    '-t', '300', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', audio],
                { signal: deadline, timeout: 15000, windowsHide: true, maxBuffer: 512 * 1024 }
            );
            const ffmpegDirectory = path.dirname(ffmpegPath);
            const analysis = await execFileImpl(
                engine,
                [
                    audio, '-i', input, '-o', output, '--max-duration-seconds', '300',
                    '--skip-sync-on-low-quality', '--max-offset-seconds', String(AUDIO_MAX_OFFSET_SECONDS),
                    '--quality-max-offset-seconds', String(AUDIO_MAX_OFFSET_SECONDS),
                    ...(ffmpegDirectory === '.' ? [] : ['--ffmpeg-path', ffmpegDirectory]),
                ],
                { signal: deadline, windowsHide: true, maxBuffer: 512 * 1024 }
            );
            if (/low-quality alignment/i.test(analysis.stderr + analysis.stdout)) return { ok: false, reason: 'low_confidence' };
            const aligned = parseSubtitleCues(await readFile(output, { encoding: 'utf8', signal }));
            if (aligned.length !== sample.length) return { ok: false, reason: 'low_confidence' };
            const sampleSpan = sample.at(-1).startMs - sample[0].startMs;
            const alignedSpan = aligned.at(-1).startMs - aligned[0].startMs;
            const measuredScale = alignedSpan / sampleSpan;
            const scale = Math.abs(1 - measuredScale) < 0.0001 ? 1 : measuredScale;
            const offsetMs = Math.round(aligned[0].startMs - sample[0].startMs * scale);
            if (
                !Number.isFinite(scale) ||
                scale < 0.95 ||
                scale > 1.05 ||
                Math.abs(offsetMs) > AUDIO_MAX_OFFSET_SECONDS * 1000 ||
                aligned.some((cue, index) => Math.abs(cue.startMs - sample[index].startMs * scale - offsetMs) > 25)
            ) {
                return { ok: false, reason: 'low_confidence' };
            }
            return { ok: true, source: 'audio', offsetMs, scale };
        } catch (error) {
            return { ok: false, reason: error.code === 'ENOENT' ? 'no_embedded_subtitles' : 'audio_unavailable' };
        } finally {
            audioSyncInProgress = false;
            if (directory) {
                await Promise.allSettled(['in.srt', 'out.srt', 'audio.wav'].map((name) => rm(path.join(directory, name), { force: true })));
                await fs.promises.rmdir(directory).catch(() => {});
            }
        }
    };

    const syncSubtitle = async ({ streamUrl, subtitleUrl, signal }) => {
        const targetCues = parseSubtitleCues(await fetchSubtitleText(subtitleUrl, signal));
        if (targetCues.length < 12) {
            return { ok: false, reason: 'unsupported_subtitle' };
        }

        const referenceCues = await getEmbeddedCues(streamUrl, signal).catch((error) => {
            if (signal?.aborted) throw error;
            return [];
        });
        if (referenceCues.length < 12) {
            return syncWithAudio(streamUrl, targetCues, signal);
        }

        const result = alignCues(referenceCues, targetCues);
        if (verifyCrossEpisodeAlignment(referenceCues, targetCues, result)) {
            return { ok: true, source: 'embedded', ...result };
        }
        return syncWithAudio(streamUrl, targetCues, signal);
    };

    return {
        fetchSubtitleBytes,
        fetchSubtitleText,
        fetchNormalizedSubtitle,
        probeTextSubtitleMap,
        extractEmbeddedSrt,
        getEmbeddedCues,
        syncWithAudio,
        syncSubtitle,
    };
};
