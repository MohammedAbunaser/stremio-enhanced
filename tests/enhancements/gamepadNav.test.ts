import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    computeSteppedSliderValue,
    findBestCandidateIndex,
    type RectLike,
} from '../../src/services/GamepadNavigation/spatialNavMath.ts';
import { computeRightStickScrollDelta } from '../../src/services/GamepadNavigation/rightStickScroll.ts';

const rect = (left: number, top: number, width: number, height: number): RectLike => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
});

describe('services/GamepadNavigation/spatialNavMath', () => {
    it('selects a wide slider directly below a narrow toggle instead of skipping to the next narrow toggle', () => {
        // Simulates a Settings page column:
        // Row 1: narrow toggle on the right (x=900..960, y=100..130)
        // Row 2: wide slider spanning the control column (x=600..960, y=170..200) -> center x=780
        // Row 3: narrow toggle on the right (x=900..960, y=240..270) -> center x=930
        const currentToggle = rect(900, 100, 60, 30);
        const wideSlider = rect(600, 170, 360, 30);
        const lowerToggle = rect(900, 240, 60, 30);

        const idx = findBestCandidateIndex(currentToggle, [wideSlider, lowerToggle], 'down');
        assert.equal(idx, 0);
    });

    it('hops left and right cleanly between Settings sidebar and Settings pane', () => {
        const sidebarPlayer = rect(24, 220, 220, 44);
        const paneToggle = rect(680, 210, 60, 30);
        const paneLowerSlider = rect(520, 320, 320, 30);
        const sidebarIntegrations = rect(24, 272, 220, 44);

        const toRight = findBestCandidateIndex(sidebarPlayer, [paneToggle, paneLowerSlider, sidebarIntegrations], 'right');
        assert.equal(toRight, 0);

        const toLeft = findBestCandidateIndex(paneToggle, [sidebarPlayer, paneLowerSlider, sidebarIntegrations], 'left');
        assert.equal(toLeft, 0);
    });

    it('returns -1 when no candidate lies in the requested direction', () => {
        const current = rect(100, 100, 80, 40);
        assert.equal(findBestCandidateIndex(current, [rect(100, 180, 80, 40)], 'up'), -1);
        assert.equal(findBestCandidateIndex(current, [rect(250, 100, 80, 40)], 'left'), -1);
    });

    it('steps integer and decimal slider values with accurate clamping and ratios', () => {
        assert.deepEqual(computeSteppedSliderValue(60, 0, 100, 5, 1), {
            nextValue: 65,
            ratio: 0.65,
            changed: true,
        });
        assert.deepEqual(computeSteppedSliderValue(1536, 128, 8192, 128, -1), {
            nextValue: 1408,
            ratio: (1408 - 128) / (8192 - 128),
            changed: true,
        });
        assert.deepEqual(computeSteppedSliderValue(0.3, 0.1, 3, 0.1, -1), {
            nextValue: 0.2,
            ratio: (0.2 - 0.1) / (3 - 0.1),
            changed: true,
        });
        assert.deepEqual(computeSteppedSliderValue(3, 0.1, 3, 0.1, 1), {
            nextValue: 3,
            ratio: 1,
            changed: false,
        });
        assert.deepEqual(computeSteppedSliderValue(0.1, 0.1, 3, 0.1, -1), {
            nextValue: 0.1,
            ratio: 0,
            changed: false,
        });
    });

    it('computeRightStickScrollDelta respects deadzone, smooth curve, sign, and dtMs clamping', () => {
        assert.equal(computeRightStickScrollDelta(0.12, 16), 0);
        assert.equal(computeRightStickScrollDelta(-0.18, 16), 0);
        const gentle = computeRightStickScrollDelta(0.35, 16);
        const full = computeRightStickScrollDelta(1.0, 16);
        assert.ok(gentle > 0 && gentle < 2);
        assert.ok(full > 25 && full < 32);
        assert.ok(full > gentle * 10);
        assert.equal(computeRightStickScrollDelta(-1.0, 16), -full);
        assert.equal(computeRightStickScrollDelta(1.0, 500), computeRightStickScrollDelta(1.0, 50));
    });
});
