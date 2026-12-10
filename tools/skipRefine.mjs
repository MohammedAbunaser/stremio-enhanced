// Copyright (C) 2017-2026 Smart code 203358507

import { spawn } from 'node:child_process';
import { resolveFfmpegPath, resolveFfprobePath } from './subtitleSync.mjs';

const FFPROBE_CHAPTERS_TIMEOUT_MS = 5_000;
const FFMPEG_BLACKDETECT_TIMEOUT_MS = 7_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const CACHE_LIMIT = 16;
const CACHE_TTL_MS = 10 * 60 * 1000;

const CHAPTER_RECAP_RE = /\b(recap|previously|last time)\b/i;
const CHAPTER_INTRO_RE = /^(op|opening|intro|theme|main title|title sequence|credits?\s*\(op\))(?:\b|\s|\d)|(?:\bopening(?:\s+theme)?\b)/i;
const CHAPTER_OUTRO_RE = /^(ed|ending|outro|end credits|closing|credits)(?:\b|\s|\d)|(?:\bending(?:\s+theme)?\b)/i;
const CHAPTER_POST_CREDITS_RE = /\b(post[- ]?credits?|epilogue|c[- ]?part|after[- ]?credits?|stinger|preview|next episode|teaser)\b/i;

export const parseBlackDetectOutput = (stderrText, windowStartSec = 0) => {
    if (typeof stderrText !== 'string' || stderrText.length === 0) {
        return [];
    }

    const base = Number.isFinite(windowStartSec) && windowStartSec >= 0 ? windowStartSec : 0;
    const intervals = [];
    const re = /black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)\s+black_duration:\s*([\d.]+)/g;
    let match;
    while ((match = re.exec(stderrText)) !== null) {
        const startRel = Number.parseFloat(match[1]);
        const endRel = Number.parseFloat(match[2]);
        const duration = Number.parseFloat(match[3]);
        if (
            Number.isFinite(startRel) &&
            Number.isFinite(endRel) &&
            Number.isFinite(duration) &&
            endRel > startRel
        ) {
            intervals.push({
                start: Number((base + startRel).toFixed(3)),
                end: Number((base + endRel).toFixed(3)),
                duration: Number(duration.toFixed(3)),
            });
        }
    }
    return intervals;
};

export const parseChaptersFromFfprobe = (jsonText) => {
    if (typeof jsonText !== 'string' || jsonText.length === 0) {
        return [];
    }
    let parsed;
    try {
        parsed = JSON.parse(jsonText);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed?.chapters)) {
        return [];
    }
    const chapters = [];
    for (const item of parsed.chapters) {
        const time = Number.parseFloat(String(item?.start_time ?? ''));
        if (!Number.isFinite(time) || time < 0) {
            continue;
        }
        const title = typeof item?.tags?.title === 'string' ? item.tags.title.trim() : '';
        chapters.push({ title, time: Number(time.toFixed(3)) });
    }
    return chapters.sort((a, b) => a.time - b.time);
};

const parseNamedChapterSegments = (chapters, durationSec) => {
    if (!Array.isArray(chapters) || chapters.length === 0) {
        return [];
    }
    const sorted = chapters
        .filter((chapter) => chapter && typeof chapter.time === 'number' && Number.isFinite(chapter.time) && chapter.time >= 0)
        .slice()
        .sort((a, b) => a.time - b.time);

    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
    const segments = [];
    let sawOutro = false;

    for (let i = 0; i < sorted.length; i++) {
        const current = sorted[i];
        const title = typeof current.title === 'string' ? current.title.trim() : '';
        if (!title) continue;

        const start = current.time;
        const end = i + 1 < sorted.length ? sorted[i + 1].time : (hasDuration ? durationSec : null);
        if (end === null || !Number.isFinite(end) || end <= start) continue;

        const dur = end - start;
        if (CHAPTER_RECAP_RE.test(title)) {
            if (dur >= 10 && dur <= 300) segments.push({ type: 'recap', start, end });
        } else if (CHAPTER_INTRO_RE.test(title)) {
            if (dur >= 15 && dur <= 300 && (!hasDuration || start <= durationSec * 0.55)) {
                segments.push({ type: 'intro', start, end });
            }
        } else if (CHAPTER_OUTRO_RE.test(title)) {
            if (dur >= 15 && dur <= 300 && (!hasDuration || start >= durationSec * 0.5)) {
                segments.push({ type: 'outro', start, end });
                sawOutro = true;
            }
        } else if (CHAPTER_POST_CREDITS_RE.test(title)) {
            if (dur >= 5 && (sawOutro || (hasDuration && start >= durationSec * 0.75))) {
                segments.push({ type: 'postCredits', start, end });
            }
        }
    }

    return segments;
};

export const refineSegmentsWithChapters = (segments, chapters, durationSec) => {
    const input = Array.isArray(segments) ? segments.map((s) => ({ ...s })) : [];
    const snappedTypes = new Set();
    if (!Array.isArray(chapters) || chapters.length === 0) {
        return { segments: input, snappedTypes };
    }

    const named = parseNamedChapterSegments(chapters, durationSec);
    const byType = new Map();
    for (const seg of input) {
        if (seg && typeof seg.start === 'number' && typeof seg.end === 'number' && !byType.has(seg.type)) {
            byType.set(seg.type, { ...seg });
        }
    }
    for (const seg of named) {
        byType.set(seg.type, seg);
        snappedTypes.add(seg.type);
    }

    const sortedTimes = chapters
        .map((c) => c?.time)
        .filter((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0)
        .sort((a, b) => a - b);

    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;

    if (sortedTimes.length > 0) {
        for (const [type, seg] of byType.entries()) {
            if (snappedTypes.has(type)) continue;

            if (type === 'outro') {
                let bestTime = null;
                let bestDist = Infinity;
                for (const time of sortedTimes) {
                    if (hasDuration && time < durationSec * 0.55) continue;
                    const dist = Math.abs(time - seg.start);
                    if (dist <= 28 && dist < bestDist) {
                        bestDist = dist;
                        bestTime = time;
                    }
                }
                if (bestTime !== null) {
                    const nextChapterTime = sortedTimes.find((time) => time > bestTime + 10);
                    const end = seg.end > bestTime + 10
                        ? seg.end
                        : (nextChapterTime ?? (hasDuration ? durationSec : seg.end));
                    byType.set('outro', { type: 'outro', start: bestTime, end });
                    snappedTypes.add('outro');
                }
            } else if (type === 'intro' || type === 'recap') {
                const segDuration = seg.end - seg.start;
                let bestStart = null;
                let bestStartDist = Infinity;
                for (const time of sortedTimes) {
                    const dist = Math.abs(time - seg.start);
                    if (dist <= 25 && dist < bestStartDist) {
                        bestStartDist = dist;
                        bestStart = time;
                    }
                }
                if (bestStart !== null) {
                    let bestEnd = null;
                    let bestEndDist = Infinity;
                    for (const time of sortedTimes) {
                        if (time <= bestStart + 10) continue;
                        const dist = Math.abs(time - seg.end);
                        if (dist <= 25 && Math.abs((time - bestStart) - segDuration) <= 12 && dist < bestEndDist) {
                            bestEndDist = dist;
                            bestEnd = time;
                        }
                    }
                    if (bestEnd !== null) {
                        byType.set(type, { type, start: bestStart, end: bestEnd });
                        snappedTypes.add(type);
                    }
                }
            }
        }
    }

    return {
        segments: Array.from(byType.values()),
        snappedTypes,
    };
};

export const refineOutroWithBlackFrames = (outroSeg, blackIntervals, durationSec) => {
    if (!outroSeg || !Array.isArray(blackIntervals) || blackIntervals.length === 0) {
        return outroSeg;
    }

    const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
    const minStart = hasDuration ? Math.max(outroSeg.start - 28, durationSec * 0.6) : Math.max(0, outroSeg.start - 28);
    const maxStart = outroSeg.start + 15;

    const candidates = blackIntervals.filter(
        (interval) =>
            interval &&
            interval.duration >= 0.15 &&
            interval.start >= minStart &&
            interval.start <= maxStart
    );

    if (candidates.length === 0) {
        return outroSeg;
    }

    // Remote crowdsourced outro guesses often lag behind the actual cut-to-credits by 5-25s;
    // prefer transitions inside [outroSeg.start - 25, outroSeg.start + 2] before falling back later.
    const earlierOrAtEstimate = candidates.filter(
        (interval) => interval.start >= outroSeg.start - 25 && interval.start <= outroSeg.start + 2
    );
    const pool = earlierOrAtEstimate.length > 0 ? earlierOrAtEstimate : candidates;

    let best = pool[0];
    let bestDist = Math.abs(best.start - outroSeg.start);
    for (let i = 1; i < pool.length; i++) {
        const dist = Math.abs(pool[i].start - outroSeg.start);
        if (dist < bestDist) {
            bestDist = dist;
            best = pool[i];
        }
    }

    const snappedStart = Number(best.start.toFixed(3));
    if (outroSeg.end <= snappedStart + 5) {
        return outroSeg;
    }

    return {
        ...outroSeg,
        start: snappedStart,
    };
};

const runCommandCapture = (spawnImpl, bin, args, timeoutMs, signal) => new Promise((resolve, reject) => {
    const child = spawnImpl(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        signal,
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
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
        finishReject(new Error(`${bin} timed out`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
        if (stdoutBytes >= MAX_OUTPUT_BYTES) return;
        const remaining = MAX_OUTPUT_BYTES - stdoutBytes;
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        stdoutChunks.push(slice);
        stdoutBytes += slice.length;
    });

    child.stderr?.on('data', (chunk) => {
        if (stderrBytes >= MAX_OUTPUT_BYTES) return;
        const remaining = MAX_OUTPUT_BYTES - stderrBytes;
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        stderrChunks.push(slice);
        stderrBytes += slice.length;
    });

    child.on('error', (err) => finishReject(err));
    child.on('close', (code) => {
        if (settled) return;
        finishResolve({
            code,
            stdout: Buffer.concat(stdoutChunks).toString('utf8'),
            stderr: Buffer.concat(stderrChunks).toString('utf8'),
        });
    });
});

const getCache = (cache, key) => {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
        cache.delete(key);
        return undefined;
    }
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
};

const setCache = (cache, key, value) => {
    cache.delete(key);
    cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    if (cache.size > CACHE_LIMIT) {
        cache.delete(cache.keys().next().value);
    }
};

export const createSkipRefineService = ({
    spawnImpl = spawn,
    ffmpegPath = resolveFfmpegPath(),
    ffprobePath = resolveFfprobePath(),
} = {}) => {
    const chapterCache = new Map();
    const refineCache = new Map();

    const probeChapters = async (streamUrl, signal) => {
        const cached = getCache(chapterCache, streamUrl);
        if (cached !== undefined) return cached;

        try {
            const { code, stdout } = await runCommandCapture(
                spawnImpl,
                ffprobePath,
                ['-v', 'error', '-show_chapters', '-of', 'json', streamUrl],
                FFPROBE_CHAPTERS_TIMEOUT_MS,
                signal,
            );
            const chapters = code === 0 ? parseChaptersFromFfprobe(stdout) : [];
            if (!signal?.aborted) {
                setCache(chapterCache, streamUrl, chapters);
            }
            return chapters;
        } catch {
            return [];
        }
    };

    const detectBlackIntervals = async (streamUrl, windowStartSec, windowDurationSec, signal) => {
        try {
            const { stderr } = await runCommandCapture(
                spawnImpl,
                ffmpegPath,
                [
                    '-nostdin',
                    '-v', 'info',
                    '-ss', String(windowStartSec),
                    '-t', String(windowDurationSec),
                    '-i', streamUrl,
                    '-vf', 'scale=160:-2,blackdetect=d=0.15:pix_th=0.08',
                    '-an',
                    '-sn',
                    '-f', 'null',
                    '-',
                ],
                FFMPEG_BLACKDETECT_TIMEOUT_MS,
                signal,
            );
            return parseBlackDetectOutput(stderr, windowStartSec);
        } catch {
            return [];
        }
    };

    const refineSkipSegments = async ({ streamUrl, durationSec = null, segments = [], signal } = {}) => {
        const cacheKey = JSON.stringify([streamUrl, durationSec, segments]);
        const cached = getCache(refineCache, cacheKey);
        if (cached !== undefined) return cached;

        const chapters = await probeChapters(streamUrl, signal);
        if (signal?.aborted) {
            return { ok: false, chapters: [], segments, method: 'aborted' };
        }

        const { segments: chapterRefined, snappedTypes } = refineSegmentsWithChapters(segments, chapters, durationSec);
        let finalSegments = chapterRefined;
        let method = snappedTypes.size > 0 ? 'chapters' : 'none';

        const outroIndex = finalSegments.findIndex((seg) => seg.type === 'outro');
        if (outroIndex !== -1 && !snappedTypes.has('outro')) {
            const outroSeg = finalSegments[outroIndex];
            const windowStartSec = Math.max(0, outroSeg.start - 28);
            const blackIntervals = await detectBlackIntervals(streamUrl, windowStartSec, 44, signal);
            if (!signal?.aborted && blackIntervals.length > 0) {
                const refinedOutro = refineOutroWithBlackFrames(outroSeg, blackIntervals, durationSec);
                if (refinedOutro.start !== outroSeg.start) {
                    finalSegments = finalSegments.map((seg, idx) => (idx === outroIndex ? refinedOutro : seg));
                    method = method === 'chapters' ? 'chapters+blackdetect' : 'blackdetect';
                }
            }
        }

        const result = {
            ok: true,
            chapters,
            segments: finalSegments,
            method,
        };
        if (!signal?.aborted) {
            setCache(refineCache, cacheKey, result);
        }
        return result;
    };

    return {
        probeChapters,
        detectBlackIntervals,
        refineSkipSegments,
    };
};
