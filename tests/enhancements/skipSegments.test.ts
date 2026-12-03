import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SkipSegmentsSettings } from '../../src/enhancements/config.ts';
import type { Cue } from '../../src/enhancements/subtitleSync/cueAlign.ts';
import {
    fetchEpisodeSkipSegments,
    getActiveSkipAction,
    mergeSkipSegments,
    type SkipSegment,
} from '../../src/enhancements/skipSegments/segmentMatcher.ts';

const ALL_ENABLED: SkipSegmentsSettings = {
    enabled: true,
    intro: true,
    recap: true,
    outro: true,
    postCredits: true,
};

describe('enhancements/skipSegments/segmentMatcher', () => {
    it('returns recap and intro actions with exact targetSec inside their windows', () => {
        const segments: SkipSegment[] = [
            { type: 'recap', start: 5, end: 42 },
            { type: 'intro', start: 85, end: 175 },
        ];

        assert.equal(getActiveSkipAction(4.9, segments, [], ALL_ENABLED), null);

        assert.deepEqual(getActiveSkipAction(5, segments, [], ALL_ENABLED), {
            type: 'recap',
            label: 'Skip Recap',
            targetSec: 42,
        });
        assert.deepEqual(getActiveSkipAction(25, segments, [], ALL_ENABLED), {
            type: 'recap',
            label: 'Skip Recap',
            targetSec: 42,
        });
        assert.equal(getActiveSkipAction(42, segments, [], ALL_ENABLED), null);

        assert.deepEqual(getActiveSkipAction(85, segments, [], ALL_ENABLED), {
            type: 'intro',
            label: 'Skip Intro',
            targetSec: 175,
        });
        assert.deepEqual(getActiveSkipAction(120, segments, [], ALL_ENABLED), {
            type: 'intro',
            label: 'Skip Intro',
            targetSec: 175,
        });
        assert.equal(getActiveSkipAction(175, segments, [], ALL_ENABLED), null);
    });

    it('returns postCredits during outro when subtitle dialogue exists past outro.end + 2s', () => {
        const segments: SkipSegment[] = [
            { type: 'outro', start: 1320, end: 1410 },
        ];
        const cues: Cue[] = [
            { startMs: 1310000, endMs: 1315000 },
            { startMs: 1425000, endMs: 1429000 },
        ];

        assert.deepEqual(getActiveSkipAction(1330, segments, cues, ALL_ENABLED, 1460), {
            type: 'postCredits',
            label: 'Skip to Post-Credits',
            targetSec: 1424,
        });
    });

    it('returns postCredits during outro when an explicit postCredits segment exists', () => {
        const segments: SkipSegment[] = [
            { type: 'outro', start: 1320, end: 1410 },
            { type: 'postCredits', start: 1430, end: 1470 },
        ];

        assert.deepEqual(getActiveSkipAction(1350, segments, [], ALL_ENABLED, 1480), {
            type: 'postCredits',
            label: 'Skip to Post-Credits',
            targetSec: 1429,
        });
    });

    it('returns outro when no post-credit dialogue exists or cue is within final 3s', () => {
        const segments: SkipSegment[] = [
            { type: 'outro', start: 1320, end: 1410 },
        ];

        assert.deepEqual(getActiveSkipAction(1350, segments, [], ALL_ENABLED, 1450), {
            type: 'outro',
            label: 'Skip Outro',
            targetSec: 1410,
        });

        // Cue at 1411.5s is < outro.end + 2s (1412s), and cue at 1448s is >= durationSec - 3 (1447s)
        const nonPostCreditCues: Cue[] = [
            { startMs: 1411500, endMs: 1412000 },
            { startMs: 1448000, endMs: 1449500 },
        ];
        assert.deepEqual(getActiveSkipAction(1350, segments, nonPostCreditCues, ALL_ENABLED, 1450), {
            type: 'outro',
            label: 'Skip Outro',
            targetSec: 1410,
        });
    });

    it('respects individual toggles (enabled, intro, recap, outro, postCredits)', () => {
        const segments: SkipSegment[] = [
            { type: 'recap', start: 0, end: 30 },
            { type: 'intro', start: 60, end: 150 },
            { type: 'outro', start: 1320, end: 1410 },
        ];
        const postCreditCues: Cue[] = [
            { startMs: 1425000, endMs: 1429000 },
        ];

        assert.equal(getActiveSkipAction(10, segments, postCreditCues, { ...ALL_ENABLED, enabled: false }), null);
        assert.equal(getActiveSkipAction(90, segments, postCreditCues, { ...ALL_ENABLED, enabled: false }), null);
        assert.equal(getActiveSkipAction(1350, segments, postCreditCues, { ...ALL_ENABLED, enabled: false }), null);

        assert.equal(getActiveSkipAction(10, segments, postCreditCues, { ...ALL_ENABLED, recap: false }), null);
        assert.equal(getActiveSkipAction(90, segments, postCreditCues, { ...ALL_ENABLED, intro: false }), null);

        // When postCredits is disabled, outro still works if outro is enabled
        assert.deepEqual(
            getActiveSkipAction(1350, segments, postCreditCues, { ...ALL_ENABLED, postCredits: false }, 1460),
            {
                type: 'outro',
                label: 'Skip Outro',
                targetSec: 1410,
            }
        );

        // When both outro and postCredits are disabled, returns null
        assert.equal(
            getActiveSkipAction(1350, segments, postCreditCues, { ...ALL_ENABLED, outro: false, postCredits: false }, 1460),
            null
        );

        // When outro is disabled but postCredits is enabled and dialogue exists, postCredits still triggers
        assert.deepEqual(
            getActiveSkipAction(1350, segments, postCreditCues, { ...ALL_ENABLED, outro: false }, 1460),
            {
                type: 'postCredits',
                label: 'Skip to Post-Credits',
                targetSec: 1424,
            }
        );

        // When outro is disabled and no post-credits exist, returns null
        assert.equal(
            getActiveSkipAction(1350, segments, [], { ...ALL_ENABLED, outro: false }, 1460),
            null
        );
    });

    it('fetchEpisodeSkipSegments fails silently on network errors and returns []', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () => {
            throw new Error('Network offline');
        }) as typeof fetch;

        try {
            const segments = await fetchEpisodeSkipSegments('tt0944947', 1, 1);
            assert.deepEqual(segments, []);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('mergeSkipSegments avoids adding coarse secondary outro when external outro already exists', () => {
        const external: SkipSegment[] = [
            { type: 'intro', start: 80, end: 170 },
            { type: 'outro', start: 1320, end: 1410 },
        ];
        const builtinFallback: SkipSegment[] = [
            { type: 'intro', start: 80, end: 170 },
            { type: 'outro', start: 1320, end: 1460 },
        ];

        const merged = mergeSkipSegments(external, builtinFallback);
        assert.deepEqual(merged, [
            { type: 'intro', start: 80, end: 170 },
            { type: 'outro', start: 1320, end: 1410 },
        ]);

        // After skipping to post-credits at 1424s, no spurious "Skip Outro" should appear.
        const postCreditCues: Cue[] = [{ startMs: 1425000, endMs: 1430000 }];
        assert.equal(getActiveSkipAction(1424, merged, postCreditCues, ALL_ENABLED, 1460), null);

        // When external segments have no outro, secondary outro fallback is still kept.
        const mergedWithoutExternalOutro = mergeSkipSegments(
            [{ type: 'intro', start: 80, end: 170 }],
            builtinFallback
        );
        assert.deepEqual(mergedWithoutExternalOutro, [
            { type: 'intro', start: 80, end: 170 },
            { type: 'outro', start: 1320, end: 1460 },
        ]);
    });
});
