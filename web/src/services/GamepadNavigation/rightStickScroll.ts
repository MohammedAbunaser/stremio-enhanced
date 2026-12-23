// Copyright (C) 2017-2026 Smart code 203358507

export const RIGHT_STICK_DEADZONE = 0.18;

export const computeRightStickScrollDelta = (
    axisValue: number,
    dtMs: number,
    maxPxPerSec = 1800,
): number => {
    if (!Number.isFinite(axisValue) || !Number.isFinite(dtMs) || dtMs <= 0) {
        return 0;
    }
    const abs = Math.abs(axisValue);
    if (abs <= RIGHT_STICK_DEADZONE) {
        return 0;
    }
    const clampedAxis = Math.min(1, abs);
    const normalized = (clampedAxis - RIGHT_STICK_DEADZONE) / (1 - RIGHT_STICK_DEADZONE);
    const curved = Math.pow(normalized, 2.2);
    const clampedDtSec = Math.min(50, dtMs) / 1000;
    const sign = axisValue < 0 ? -1 : 1;
    return sign * curved * maxPxPerSec * clampedDtSec;
};

const isScrollableY = (el: HTMLElement): boolean => {
    if (el.scrollHeight <= el.clientHeight + 2) return false;
    const ov = getComputedStyle(el).overflowY;
    return ov === 'auto' || ov === 'scroll' || ov === 'overlay';
};

const isScrollableX = (el: HTMLElement): boolean => {
    if (el.scrollWidth <= el.clientWidth + 2) return false;
    const ov = getComputedStyle(el).overflowX;
    return ov === 'auto' || ov === 'scroll' || ov === 'overlay';
};

const findScrollTarget = (
    scope: HTMLElement,
    activeElement: HTMLElement | null,
    axis: 'x' | 'y',
): HTMLElement | null => {
    const check = axis === 'y' ? isScrollableY : isScrollableX;

    let cur: HTMLElement | null = activeElement && scope.contains(activeElement) ? activeElement : null;
    while (cur && cur !== document.body) {
        if (check(cur)) return cur;
        if (cur === scope) break;
        cur = cur.parentElement;
    }

    if (check(scope)) return scope;

    let best: HTMLElement | null = null;
    let bestOverflow = 0;
    const candidates = scope.querySelectorAll<HTMLElement>('*');
    for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (!check(el)) continue;
        const overflow = axis === 'y'
            ? el.scrollHeight - el.clientHeight
            : el.scrollWidth - el.clientWidth;
        if (overflow > bestOverflow) {
            bestOverflow = overflow;
            best = el;
        }
    }
    return best;
};

const CACHE_TTL_MS = 250;
let cachedScope: HTMLElement | null = null;
let cachedActive: HTMLElement | null = null;
let cachedTargetY: HTMLElement | null = null;
let cachedTargetX: HTMLElement | null = null;
let cachedAt = 0;

export const scrollWithRightStick = (
    scope: HTMLElement | null,
    rx: number,
    ry: number,
    dtMs: number,
): boolean => {
    if (!scope) return false;
    const dx = computeRightStickScrollDelta(rx, dtMs, 1400);
    const dy = computeRightStickScrollDelta(ry, dtMs, 1800);
    if (dx === 0 && dy === 0) return false;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const activeElement = scope.querySelector<HTMLElement>(':focus');
    const cacheFresh =
        scope === cachedScope &&
        activeElement === cachedActive &&
        now - cachedAt < CACHE_TTL_MS;

    if (!cacheFresh) {
        cachedScope = scope;
        cachedActive = activeElement;
        cachedTargetY = null;
        cachedTargetX = null;
        cachedAt = now;
    }

    let scrolled = false;

    if (dy !== 0) {
        if (!cachedTargetY || !cachedTargetY.isConnected || !isScrollableY(cachedTargetY)) {
            cachedTargetY = findScrollTarget(scope, activeElement, 'y');
        }
        if (cachedTargetY) {
            cachedTargetY.scrollBy({ top: dy, behavior: 'instant' as ScrollBehavior });
            scrolled = true;
        }
    }
    if (dx !== 0) {
        if (!cachedTargetX || !cachedTargetX.isConnected || !isScrollableX(cachedTargetX)) {
            cachedTargetX = findScrollTarget(scope, activeElement, 'x');
        }
        if (cachedTargetX) {
            cachedTargetX.scrollBy({ left: dx, behavior: 'instant' as ScrollBehavior });
            scrolled = true;
        }
    }
    return scrolled;
};
