// Copyright (C) 2017-2026 Smart code 203358507

import { useEffect, useRef } from 'react';
import { useRouteActive } from 'stremio/common/useRouteFocused';
import { emitGamepadFeedback } from 'stremio/enhancements/gamepadFeedback/gamepadFeedback';
import { useGamepad } from '../GamepadContext';
import { scrollWithRightStick } from './rightStickScroll';
import { computeSteppedSliderValue, findBestCandidateIndex, type Direction } from './spatialNavMath';

const SKIPPED = '[data-gamepad-skip]';
const FOCUSABLE = [
    `[tabindex]:not([tabindex="-1"]):not([data-focus-guard]):not([aria-disabled="true"]):not(.disabled):not(${SKIPPED})`,
    `button:not([disabled]):not([tabindex="-1"]):not([data-focus-guard]):not([aria-disabled="true"]):not(.disabled):not(${SKIPPED})`,
    `input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]):not([data-focus-guard]):not(${SKIPPED})`,
    `select:not([disabled]):not([tabindex="-1"]):not([data-focus-guard]):not(${SKIPPED})`,
    `textarea:not([disabled]):not([tabindex="-1"]):not([data-focus-guard]):not(${SKIPPED})`,
    `a[href]:not([tabindex="-1"]):not([data-focus-guard]):not(${SKIPPED})`,
].join(', ');
const OPEN_DROPDOWN = '[class*="dropdown"][class*="open"]';

const isVisible = (element: HTMLElement) => {
    if (element.closest('[aria-hidden="true"]')) return false;
    return element.checkVisibility?.({ visibilityProperty: true }) ?? true;
};

const hasVisibleSize = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
};

const isElementInViewport = (el: HTMLElement): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
        return false;
    }
    let parent = el.parentElement;
    while (parent && parent !== document.body) {
        const style = getComputedStyle(parent);
        if (
            style.overflowY === 'auto' ||
            style.overflowY === 'scroll' ||
            style.overflowY === 'overlay'
        ) {
            const pr = parent.getBoundingClientRect();
            if (rect.bottom <= pr.top || rect.top >= pr.bottom) return false;
        }
        if (
            style.overflowX === 'auto' ||
            style.overflowX === 'scroll' ||
            style.overflowX === 'overlay'
        ) {
            const pr = parent.getBoundingClientRect();
            if (rect.right <= pr.left || rect.left >= pr.right) return false;
        }
        parent = parent.parentElement;
    }
    return true;
};

const findClosestVisibleElement = (elements: HTMLElement[]): HTMLElement | null => {
    const targetX = window.innerWidth / 2;
    const targetY = window.innerHeight * 0.45;
    let best: HTMLElement | null = null;
    let bestDist = Infinity;

    for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (!isElementInViewport(el)) continue;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dist = Math.hypot(cx - targetX, cy - targetY);
        if (dist < bestDist) {
            bestDist = dist;
            best = el;
        }
    }
    return best;
};

const toRovingStop = (element: HTMLElement, activeElement: HTMLElement) => {
    const group = element.closest<HTMLElement>('[role="radiogroup"]');
    if (!group || group.contains(activeElement) || element.getAttribute('tabindex') !== '-1') return element;
    return group.querySelector<HTMLElement>('[role="radio"][tabindex="0"]') ?? element;
};

const getActiveScope = (fallback: HTMLDivElement | null): HTMLElement | null => {
    if (document.querySelector('[data-gamepad-modal]')) return null;

    const openDialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
    if (openDialogs.length > 0) return openDialogs[openDialogs.length - 1];

    const modals = document.querySelectorAll<HTMLElement>('.modals-container');
    for (const modal of modals) {
        if (modal.children.length > 0) return modal;
    }

    const popups = Array.from(document.querySelectorAll<HTMLElement>('[data-gamepad-popup="true"]'));
    for (let i = popups.length - 1; i >= 0; i--) {
        const popup = popups[i];
        if (!isVisible(popup) || !hasVisibleSize(popup)) continue;
        if (Array.from(popup.querySelectorAll<HTMLElement>(FOCUSABLE)).some((el) => isVisible(el) && hasVisibleSize(el))) {
            return popup;
        }
    }

    const menuOverlays = Array.from(
        fallback?.querySelectorAll<HTMLElement>('[class*="menu-layer"], [class*="side-drawer-layer"], [role="dialog"]') || []
    );
    for (let i = menuOverlays.length - 1; i >= 0; i--) {
        const overlay = menuOverlays[i];
        if (!isVisible(overlay) || !hasVisibleSize(overlay)) continue;
        const hasFocusable = Array.from(overlay.querySelectorAll<HTMLElement>(FOCUSABLE)).some((el) => isVisible(el) && hasVisibleSize(el));
        if (hasFocusable) return overlay;
    }

    const portalDropdown = fallback?.closest('.route-container')?.querySelector<HTMLElement>(`[class*="portal-layer"] ${OPEN_DROPDOWN}`);
    if (portalDropdown) return portalDropdown;

    const dropdown = fallback?.querySelector<HTMLElement>(OPEN_DROPDOWN);
    if (dropdown) return dropdown;

    return fallback;
};

const isToggleControl = (el: HTMLElement): boolean => {
    if (el.getAttribute('role') === 'switch' || el.hasAttribute('aria-checked')) return true;
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return true;
    return false;
};

const stepRangeInput = (input: HTMLInputElement, delta: -1 | 1): boolean => {
    const min = input.min !== '' ? Number(input.min) : 0;
    const max = input.max !== '' ? Number(input.max) : 100;
    const step = input.step !== '' && input.step !== 'any' ? Number(input.step) : 1;
    const current = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : Number(input.value);
    const result = computeSteppedSliderValue(current, min, max, step, delta);
    if (!result.changed) {
        emitGamepadFeedback('boundary');
        return false;
    }
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) {
        nativeSetter.call(input, String(result.nextValue));
    } else {
        input.value = String(result.nextValue);
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    emitGamepadFeedback('slider', { ratio: result.ratio });
    return true;
};

const stepNativeSelect = (select: HTMLSelectElement, delta: -1 | 1): boolean => {
    if (select.options.length === 0) {
        emitGamepadFeedback('boundary');
        return false;
    }
    let nextIdx = select.selectedIndex + delta;
    while (nextIdx >= 0 && nextIdx < select.options.length && select.options[nextIdx].disabled) {
        nextIdx += delta;
    }
    if (nextIdx < 0 || nextIdx >= select.options.length) {
        emitGamepadFeedback('boundary');
        return false;
    }
    select.selectedIndex = nextIdx;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const ratio = select.options.length > 1 ? nextIdx / (select.options.length - 1) : 0.5;
    emitGamepadFeedback('slider', { ratio });
    return true;
};

const useContentGamepadNavigation = (
    sectionRef: React.RefObject<HTMLDivElement>,
    gamepadHandlerId: string,
    enabled = true
) => {
    const gamepad = useGamepad();
    const routeActive = useRouteActive();
    const lastFocused = useRef<HTMLElement | null>(null);
    const wasInOverlay = useRef(false);

    useEffect(() => {
        if (!routeActive || !enabled) return;

        const handleGamepadNavigation = (direction: Direction) => {
            const scope = getActiveScope(sectionRef.current);
            const inOverlay = scope !== sectionRef.current;

            if (inOverlay && !wasInOverlay.current) {
                const focused = sectionRef.current?.querySelector<HTMLElement>(':focus');
                if (focused) lastFocused.current = focused;
            }
            wasInOverlay.current = inOverlay;

            const activeElement = (scope ?? document)?.querySelector<HTMLElement>(':focus');

            if (activeElement && (direction === 'left' || direction === 'right')) {
                const delta: -1 | 1 = direction === 'right' ? 1 : -1;
                if (activeElement instanceof HTMLInputElement && activeElement.type === 'range' && !activeElement.disabled) {
                    stepRangeInput(activeElement, delta);
                    return;
                }
                if (activeElement instanceof HTMLSelectElement && !activeElement.disabled) {
                    stepNativeSelect(activeElement, delta);
                    return;
                }
            }

            const elements = Array.from(
                scope?.querySelectorAll<HTMLElement>(FOCUSABLE) || []
            ).filter((el) => isVisible(el) && hasVisibleSize(el));
            if (elements.length === 0) return;

            if (!activeElement || activeElement.matches(SKIPPED) || !isElementInViewport(activeElement)) {
                const target = findClosestVisibleElement(elements) ?? elements[0];
                target.focus({ focusVisible: true, preventScroll: true });
                emitGamepadFeedback('move');
                return;
            }

            const candidates = elements.filter((el) => el !== activeElement);
            const rects = candidates.map((el) => el.getBoundingClientRect());
            const bestIdx = findBestCandidateIndex(activeElement.getBoundingClientRect(), rects, direction);

            if (bestIdx === -1) {
                emitGamepadFeedback('boundary');
                return;
            }

            const focusTarget = toRovingStop(candidates[bestIdx], activeElement);
            focusTarget.focus({ focusVisible: true });
            const isVertical = direction === 'up' || direction === 'down';
            focusTarget.scrollIntoView({
                block: isVertical ? 'center' : 'nearest',
                inline: 'nearest',
                behavior: 'smooth',
            });
            emitGamepadFeedback('move');
        };

        const onSelect = () => {
            const scope = getActiveScope(sectionRef.current);
            const inOverlay = scope !== sectionRef.current;

            if (inOverlay && !wasInOverlay.current) {
                const focused = sectionRef.current?.querySelector<HTMLElement>(':focus');
                if (focused) lastFocused.current = focused;
            }
            wasInOverlay.current = inOverlay;

            const elements = Array.from(
                scope?.querySelectorAll<HTMLElement>(FOCUSABLE) || []
            ).filter((el) => isVisible(el) && hasVisibleSize(el));
            if (elements.length === 0) {
                if (lastFocused.current) {
                    lastFocused.current.focus({ focusVisible: true });
                    wasInOverlay.current = false;
                }
                return;
            }

            const activeElement = (scope ?? document)?.querySelector<HTMLElement>(':focus');

            if (!activeElement || activeElement.matches(SKIPPED) || !isElementInViewport(activeElement)) {
                const target = findClosestVisibleElement(elements) ?? elements[0];
                target.focus({ focusVisible: true, preventScroll: true });
                emitGamepadFeedback('move');
                return;
            }

            if (activeElement instanceof HTMLSelectElement && !activeElement.disabled) {
                const next = activeElement.selectedIndex + 1 < activeElement.options.length
                    ? activeElement.selectedIndex + 1
                    : 0;
                activeElement.selectedIndex = next;
                activeElement.dispatchEvent(new Event('change', { bubbles: true }));
                emitGamepadFeedback('confirm');
                return;
            }

            const isSelect = Array.from(activeElement.classList).some((cls) => cls.startsWith('select-input'));
            if (!isSelect) {
                emitGamepadFeedback(isToggleControl(activeElement) ? 'toggle' : 'confirm');
                activeElement.click();

                requestAnimationFrame(() => {
                    const nextScope = getActiveScope(sectionRef.current);
                    const stillInOverlay = nextScope !== sectionRef.current;
                    if (!stillInOverlay && wasInOverlay.current && lastFocused.current) {
                        lastFocused.current.focus({ focusVisible: true });
                        wasInOverlay.current = false;
                    } else if (stillInOverlay && nextScope && nextScope !== scope) {
                        const overlayFocusables = Array.from(
                            nextScope.querySelectorAll<HTMLElement>(FOCUSABLE)
                        ).filter((el) => isVisible(el) && hasVisibleSize(el));
                        const preferred = overlayFocusables.find((el) =>
                            el.matches('.selected, [aria-selected="true"], [data-autofocus="true"]')
                        ) ?? overlayFocusables[0];
                        preferred?.focus({ focusVisible: true });
                        preferred?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                    }
                });
            }
        };

        const onOpenMenu = () => {
            const scope = getActiveScope(sectionRef.current);
            if (!scope || scope !== sectionRef.current) return;
            const activeElement = scope.querySelector<HTMLElement>(':focus');
            if (!activeElement) return;
            const trigger = activeElement.closest<HTMLElement>('[class*="meta-item-container"]')
                ?.querySelector<HTMLElement>('[class*="menu-label-container"]');
            if (trigger) {
                emitGamepadFeedback('confirm');
                trigger.click();
            }
        };

        const onRightStickScroll = (data?: string) => {
            if (!data) return;
            const parts = data.split(',');
            if (parts.length !== 3) return;
            const rx = Number(parts[0]);
            const ry = Number(parts[1]);
            const dtMs = Number(parts[2]);
            const scope = getActiveScope(sectionRef.current);
            scrollWithRightStick(scope, rx, ry, dtMs);
        };

        const onAnalog = handleGamepadNavigation as (data?: string) => void;
        gamepad?.on('analog', gamepadHandlerId, onAnalog);
        gamepad?.on('analogRightScroll', gamepadHandlerId, onRightStickScroll);
        gamepad?.on('buttonA', gamepadHandlerId, onSelect);
        gamepad?.on('buttonStart', gamepadHandlerId, onOpenMenu);

        return () => {
            gamepad?.off('analog', gamepadHandlerId, onAnalog);
            gamepad?.off('analogRightScroll', gamepadHandlerId, onRightStickScroll);
            gamepad?.off('buttonA', gamepadHandlerId, onSelect);
            gamepad?.off('buttonStart', gamepadHandlerId, onOpenMenu);
        };
    }, [gamepad, gamepadHandlerId, sectionRef, routeActive, enabled]);
};

export default useContentGamepadNavigation;
