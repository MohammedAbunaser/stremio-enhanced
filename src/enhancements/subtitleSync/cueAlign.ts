// Copyright (C) 2017-2026 Smart code 203358507

export type Cue = {
    startMs: number;
    endMs: number;
};

export type AlignResult = {
    offsetMs: number;
    scale: number;
    confidence: number;
};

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

const parseTimestampMs = (
    hoursPart: string | undefined,
    minutesPart: string,
    secondsPart: string,
    millisPart: string
): number | null => {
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

export const parseSubtitleCues = (text: string): Cue[] => {
    if (typeof text !== 'string' || text.length === 0) {
        return [];
    }

    const cues: Cue[] = [];
    const lines = text.split(/\r?\n/);

    for (const line of lines) {
        if (!line.includes('-->')) {
            continue;
        }

        const match = TIMESTAMP_LINE_RE.exec(line);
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

const computeMedian = (values: number[]): number => {
    if (values.length === 0) {
        return 0;
    }

    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);

    return sorted.length % 2 === 1
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
};

const collectInlierDeltas = (
    refStarts: number[],
    scaledTargetStarts: number[],
    centerOffsetMs: number
): number[] => {
    const inliers: number[] = [];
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

const evaluateScale = (
    refStarts: number[],
    targetStarts: number[],
    scale: number,
    denom: number
): AlignResult => {
    const scaledTargets = new Array<number>(targetStarts.length);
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

export const alignCues = (reference: Cue[], target: Cue[]): AlignResult => {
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
    let best: AlignResult = evaluateScale(refStarts, targetStarts, CANDIDATE_SCALES[0], denom);

    for (let i = 1; i < CANDIDATE_SCALES.length; i++) {
        const candidate = evaluateScale(refStarts, targetStarts, CANDIDATE_SCALES[i], denom);
        const threshold = best.scale === 1 ? best.confidence + SCALE_ONE_TIE_MARGIN : best.confidence;
        if (candidate.confidence > threshold) {
            best = candidate;
        }
    }

    return best;
};
