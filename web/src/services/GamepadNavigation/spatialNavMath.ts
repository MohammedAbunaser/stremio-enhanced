// Copyright (C) 2017-2026 Smart code 203358507

export type Direction = 'left' | 'right' | 'up' | 'down';

export type RectLike = {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
};

export type SteppedSliderResult = {
    nextValue: number;
    ratio: number;
    changed: boolean;
};

const edgeGap = (aStart: number, aEnd: number, bStart: number, bEnd: number): number => {
    if (aEnd < bStart) return bStart - aEnd;
    if (bEnd < aStart) return aStart - bEnd;
    return 0;
};

const decimalsForStep = (step: number): number => {
    if (!Number.isFinite(step) || step <= 0) return 0;
    const text = String(step);
    const dot = text.indexOf('.');
    return dot === -1 ? 0 : Math.min(6, text.length - dot - 1);
};

export const findBestCandidateIndex = (
    currentRect: RectLike,
    candidateRects: readonly RectLike[],
    direction: Direction,
): number => {
    const cx = currentRect.left + currentRect.width / 2;
    const cy = currentRect.top + currentRect.height / 2;
    const isHorizontal = direction === 'left' || direction === 'right';

    let bestIndex = -1;
    let bestScore = Infinity;

    for (let i = 0; i < candidateRects.length; i++) {
        const r = candidateRects[i];
        const ex = r.left + r.width / 2;
        const ey = r.top + r.height / 2;

        const inDirection =
            (direction === 'left' && ex < cx - 2) ||
            (direction === 'right' && ex > cx + 2) ||
            (direction === 'up' && ey < cy - 2) ||
            (direction === 'down' && ey > cy + 2);

        if (!inDirection) continue;

        let primary: number;
        let secondary: number;
        let overlapsPrimary: boolean;

        if (isHorizontal) {
            const gap = edgeGap(currentRect.left, currentRect.right, r.left, r.right);
            overlapsPrimary = gap === 0;
            primary = gap > 0 ? gap : Math.abs(ex - cx);
            secondary = edgeGap(currentRect.top, currentRect.bottom, r.top, r.bottom);
        } else {
            const gap = edgeGap(currentRect.top, currentRect.bottom, r.top, r.bottom);
            overlapsPrimary = gap === 0;
            primary = gap > 0 ? gap : Math.abs(ey - cy);
            secondary = edgeGap(currentRect.left, currentRect.right, r.left, r.right);
        }

        const score = primary + secondary * 4 + (overlapsPrimary && secondary > 0 ? 1000 : 0);
        if (score < bestScore) {
            bestScore = score;
            bestIndex = i;
        }
    }

    return bestIndex;
};

export const computeSteppedSliderValue = (
    value: number,
    min: number,
    max: number,
    step: number,
    delta: -1 | 1,
): SteppedSliderResult => {
    const safeMin = Number.isFinite(min) ? min : 0;
    const safeMax = Number.isFinite(max) ? max : 100;
    const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
    const safeValue = Number.isFinite(value) ? value : safeMin;

    const decimals = decimalsForStep(safeStep);
    const factor = Math.pow(10, decimals);
    const rawNext = safeValue + delta * safeStep;
    const rounded = Math.round(rawNext * factor) / factor;
    const clamped = Math.max(safeMin, Math.min(safeMax, rounded));
    const span = Math.max(1e-9, safeMax - safeMin);
    const ratio = Math.max(0, Math.min(1, (clamped - safeMin) / span));

    return {
        nextValue: clamped,
        ratio,
        changed: Math.abs(clamped - safeValue) > 1e-9,
    };
};
