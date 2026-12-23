import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SkipSegmentsSettings } from '../../src/enhancements/config.ts';
import {
    MAL_CACHE_STORAGE_KEY,
    fetchEpisodeSkipSegments,
    getActiveSkipAction,
    mergeSkipSegments,
    parseAniSkipPayload,
    parseChaptersToSkipSegments,
    parseIntroDbAppPayload,
    parseIntroDbPayload,
    resolveMalId,
    snapSegmentsToChapters,
    type Cue,
    type SkipSegment,
} from '../../src/enhancements/skipSegments/segmentMatcher.ts';
import {
    getSegmentKeyForAction,
    reconcileDismissedKeys,
} from '../../src/enhancements/skipSegments/useSkipSegments.ts';

function createMemoryStorage() {
    const store = new Map<string, string>();
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.has(key) ? store.get(key)! : null;
        },
        key(index: number) {
            return Array.from(store.keys())[index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(key, String(value));
        },
    };
}

const ALL_ENABLED: SkipSegmentsSettings = {
    enabled: true,
    intro: true,
    recap: true,
    outro: true,
    postCredits: true,
};

describe('enhancements/skipSegments/segmentMatcher', () => {
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalFetch = globalThis.fetch;
    let memoryStorage: ReturnType<typeof createMemoryStorage>;

    beforeEach(() => {
        memoryStorage = createMemoryStorage();
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            writable: true,
            value: memoryStorage,
        });
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        if (originalLocalStorage) {
            Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
        } else {
            delete (globalThis as { localStorage?: unknown }).localStorage;
        }
    });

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

        // Cue at 1413s is < outro.end + 5s (1415s), and cue at 1446s is >= durationSec - 5 (1445s)
        const nonPostCreditCues: Cue[] = [
            { startMs: 1413000, endMs: 1414000 },
            { startMs: 1446000, endMs: 1449500 },
        ];
        assert.deepEqual(getActiveSkipAction(1350, segments, nonPostCreditCues, ALL_ENABLED, 1450), {
            type: 'outro',
            label: 'Skip Outro',
            targetSec: 1410,
        });

        // Short outro (< 30s) never triggers postCredits even with later dialogue
        const shortOutro: SkipSegment[] = [
            { type: 'outro', start: 1390, end: 1410 },
        ];
        const postCreditCues: Cue[] = [
            { startMs: 1425000, endMs: 1429000 },
        ];
        assert.deepEqual(getActiveSkipAction(1395, shortOutro, postCreditCues, ALL_ENABLED, 1460), {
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

    it('uses TheIntroDB v4 duration matching and preserves subsecond endpoints', async () => {
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            const url = new URL(String(input));
            if (url.hostname !== 'api.theintrodb.org') return new Response(null, { status: 404 });
            assert.equal(url.pathname, '/v4/media');
            assert.equal(url.searchParams.get('duration_ms'), '3480000');
            return Response.json({
                season: 1,
                episode: 1,
                group_duration_ms: 3500000,
                intro: [{ start_ms: null, end_ms: 246506 }],
                credits: [{ start_ms: 3432904, end_ms: null }],
            });
        }) as typeof fetch;
        assert.deepEqual(await fetchEpisodeSkipSegments('tt0903747', 1, 1, undefined, null, 3480), [
            { type: 'intro', start: 0, end: 246.506 },
            { type: 'outro', start: 3432.904, end: 3480 },
        ]);
        assert.deepEqual(parseIntroDbPayload({ season: 1, episode: 2, intro: [{ start_ms: 0, end_ms: 90000 }] }, 1400, 1, 1), []);
        assert.deepEqual(parseIntroDbPayload({ group_duration_ms: 3000000, intro: [{ start_ms: 0, end_ms: 90000 }] }, 1400, 1, 1), []);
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

    it('resolveMalId resolves IMDb multi-season arrays and Kitsu IDs and caches in localStorage with 30-day TTL', async () => {
        const requestedUrls: string[] = [];
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            const url = String(input);
            requestedUrls.push(url);
            if (url === 'https://arm.haglund.dev/api/v2/imdb?id=tt2560140') {
                return new Response(
                    JSON.stringify([
                        { myanimelist: 16498 },
                        { myanimelist: 25777 },
                        { myanimelist: 35760 },
                    ]),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url === 'https://arm.haglund.dev/api/v2/kitsu?id=7442') {
                return new Response(
                    JSON.stringify({ myanimelist: 16498 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return new Response('Not found', { status: 404 });
        }) as typeof fetch;

        const season2MalId = await resolveMalId('tt2560140', 2);
        assert.equal(season2MalId, 25777);
        assert.equal(requestedUrls.length, 1);

        // Cached hit does not invoke fetch again.
        const season2Cached = await resolveMalId('tt2560140', 2);
        assert.equal(season2Cached, 25777);
        assert.equal(requestedUrls.length, 1);

        // Season past array length falls back to entries[0].
        const season99MalId = await resolveMalId('tt2560140', 99);
        assert.equal(season99MalId, 16498);

        // Kitsu prefix strips "kitsu:" and resolves single object payload.
        const kitsuMalId = await resolveMalId('kitsu:7442');
        assert.equal(kitsuMalId, 16498);
        assert.equal(requestedUrls[2], 'https://arm.haglund.dev/api/v2/kitsu?id=7442');

        // Expired entry (> 30 days) triggers a fresh lookup.
        const cache = JSON.parse(memoryStorage.getItem(MAL_CACHE_STORAGE_KEY) ?? '{}');
        cache['kitsu:7442|'].timestamp = Date.now() - (31 * 24 * 60 * 60 * 1000);
        memoryStorage.setItem(MAL_CACHE_STORAGE_KEY, JSON.stringify(cache));

        const refreshedKitsu = await resolveMalId('kitsu:7442');
        assert.equal(refreshedKitsu, 16498);
        assert.equal(requestedUrls.length, 4);
    });

    it('resolveMalId prioritizes TV entries over SPECIAL/OVA entries before indexing by season', async () => {
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url === 'https://arm.haglund.dev/api/v2/imdb?id=tt22248376') {
                return new Response(
                    JSON.stringify([
                        { myanimelist: 99999, media: 'SPECIAL' },
                        { myanimelist: 52991, media: 'TV' },
                        { myanimelist: 88888, media: 'OVA' },
                        { myanimelist: 59978, media: 'TV' },
                    ]),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url === 'https://arm.haglund.dev/api/v2/imdb?id=tt0000001') {
                return new Response(
                    JSON.stringify([
                        { myanimelist: 77777, media: 'OVA' },
                    ]),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return new Response('Not found', { status: 404 });
        }) as typeof fetch;

        assert.equal(await resolveMalId('tt22248376', 1), 52991);
        assert.equal(await resolveMalId('tt22248376', 2), 59978);
        // Falls back to non-TV entries when no TV entries exist
        assert.equal(await resolveMalId('tt0000001', 1), 77777);
    });

    it('fetchEpisodeSkipSegments passes rounded episodeLength to AniSkip when > 60s', async () => {
        const requestedUrls: string[] = [];
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            const url = String(input);
            requestedUrls.push(url);
            if (url === 'https://api.aniskip.com/v2/skip-times/52991/1?types=op&types=ed&types=recap&episodeLength=1561') {
                return new Response(
                    JSON.stringify({
                        found: true,
                        results: [
                            { skipType: 'op', interval: { startTime: 100, endTime: 190 } },
                        ],
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return new Response('Not found', { status: 404 });
        }) as typeof fetch;

        const segments = await fetchEpisodeSkipSegments('mal:52991', 1, 1, undefined, null, 1560.6);
        assert.deepEqual(segments, [{ type: 'intro', start: 100, end: 190 }]);
        assert.ok(
            requestedUrls.includes(
                'https://api.aniskip.com/v2/skip-times/52991/1?types=op&types=ed&types=recap&episodeLength=1561'
            )
        );
    });

    it('fetchEpisodeSkipSegments resolves IMDb and Kitsu IDs via arm.haglund.dev and queries AniSkip', async () => {
        const requestedUrls: string[] = [];
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            const url = String(input);
            requestedUrls.push(url);
            if (url.startsWith('https://api.theintrodb.dev/')) {
                return new Response('Not found', { status: 404 });
            }
            if (url === 'https://arm.haglund.dev/api/v2/imdb?id=tt0409591') {
                return new Response(
                    JSON.stringify([{ myanimelist: 20 }]),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url === 'https://arm.haglund.dev/api/v2/kitsu?id=7442') {
                return new Response(
                    JSON.stringify({ myanimelist: 16498 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url === 'https://api.aniskip.com/v2/skip-times/20/5?types=op&types=ed&types=recap&episodeLength=0') {
                return new Response(
                    JSON.stringify({
                        found: true,
                        results: [
                            { skipType: 'recap', interval: { startTime: 0, endTime: 45 } },
                            { skipType: 'op', interval: { startTime: 90, endTime: 180 } },
                            { skipType: 'ed', interval: { startTime: 1290, endTime: 1380 } },
                        ],
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url === 'https://api.aniskip.com/v2/skip-times/16498/1?types=op&types=ed&types=recap&episodeLength=0') {
                return new Response(
                    JSON.stringify({
                        found: true,
                        results: [
                            { skipType: 'op', interval: { startTime: 85, endTime: 175 } },
                            { skipType: 'ed', interval: { startTime: 1310, endTime: 1400 } },
                        ],
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return new Response('Not found', { status: 404 });
        }) as typeof fetch;

        const imdbSegments = await fetchEpisodeSkipSegments('tt0409591', 1, 5);
        assert.deepEqual(imdbSegments, [
            { type: 'recap', start: 0, end: 45 },
            { type: 'intro', start: 90, end: 180 },
            { type: 'outro', start: 1290, end: 1380 },
        ]);
        assert.ok(requestedUrls.includes('https://arm.haglund.dev/api/v2/imdb?id=tt0409591'));
        assert.ok(requestedUrls.includes('https://api.aniskip.com/v2/skip-times/20/5?types=op&types=ed&types=recap&episodeLength=0'));

        const kitsuSegments = await fetchEpisodeSkipSegments('kitsu:7442', 1, 1);
        assert.deepEqual(kitsuSegments, [
            { type: 'intro', start: 85, end: 175 },
            { type: 'outro', start: 1310, end: 1400 },
        ]);
        assert.ok(requestedUrls.includes('https://arm.haglund.dev/api/v2/kitsu?id=7442'));
        assert.ok(requestedUrls.includes('https://api.aniskip.com/v2/skip-times/16498/1?types=op&types=ed&types=recap&episodeLength=0'));
    });

    it('keeps dismissed segments suppressed inside their window and clears dismissal once left', () => {
        const segments: SkipSegment[] = [
            { type: 'intro', start: 85, end: 175 },
            { type: 'outro', start: 1320, end: 1410 },
        ];

        const introAction = getActiveSkipAction(95, segments, [], ALL_ENABLED);
        assert.ok(introAction);
        const introKey = getSegmentKeyForAction(introAction, 95, segments);
        assert.equal(introKey, 'intro:85');

        // Explicit dismissal stays active while currentTimeSec remains inside the intro window.
        let dismissedKeys = [introKey];
        const stillInsideAction = getActiveSkipAction(140, segments, [], ALL_ENABLED);
        assert.ok(stillInsideAction);
        const stillInsideKey = getSegmentKeyForAction(stillInsideAction, 140, segments);
        dismissedKeys = reconcileDismissedKeys(dismissedKeys, stillInsideKey);
        assert.deepEqual(dismissedKeys, ['intro:85']);

        // Leaving the segment window (past end or rewound before start) clears the dismissal.
        assert.equal(getActiveSkipAction(175, segments, [], ALL_ENABLED), null);
        dismissedKeys = reconcileDismissedKeys(dismissedKeys, null);
        assert.deepEqual(dismissedKeys, []);

        // Rewinding back into the intro window makes the skip action visible again.
        const rewoundAction = getActiveSkipAction(100, segments, [], ALL_ENABLED);
        assert.ok(rewoundAction);
        const rewoundKey = getSegmentKeyForAction(rewoundAction, 100, segments);
        assert.equal(dismissedKeys.includes(rewoundKey), false);
    });

    it('parseChaptersToSkipSegments extracts frame-accurate chapters and drops invalid/mid-episode timings', () => {
        const chapters = [
            { title: 'Recap', time: 0 },
            { title: 'OP', time: 30 },
            { title: 'Part A', time: 120 },
            { title: 'Ending', time: 600 }, // false mid-episode outro before 50% of 1440s
            { title: 'ED', time: 1320 },
            { title: 'Preview', time: 1410 },
        ];

        assert.deepEqual(parseChaptersToSkipSegments(chapters, 1440), [
            { type: 'recap', start: 0, end: 30 },
            { type: 'intro', start: 30, end: 120 },
            { type: 'outro', start: 1320, end: 1410 },
            { type: 'postCredits', start: 1410, end: 1440 },
        ]);
    });

    it('parseAniSkipPayload picks closest episodeLength match and rejects mismatched lengths', () => {
        const payload = {
            found: true,
            results: [
                { skipType: 'op', episodeLength: 1650, interval: { startTime: 40, endTime: 130 } },
                { skipType: 'op', episodeLength: 1440, interval: { startTime: 85, endTime: 175 } },
                { skipType: 'op', episodeLength: 1450, interval: { startTime: 70, endTime: 160 } },
                { skipType: 'ed', episodeLength: 1200, interval: { startTime: 1100, endTime: 1190 } },
            ],
        };

        assert.deepEqual(parseAniSkipPayload(payload, 1441), [
            { type: 'intro', start: 85, end: 175 },
        ]);
    });

    it('parseIntroDbPayload enforces tighter 15s / 1.5% duration tolerance and rejects early-episode outro', () => {
        // 20s mismatch on 1000s (15s threshold) is rejected
        assert.deepEqual(
            parseIntroDbPayload({ group_duration_ms: 1020000, intro: [{ start_ms: 0, end_ms: 90000 }] }, 1000, 1, 1),
            []
        );
        // Outro starting before 50% of episode is rejected
        assert.deepEqual(
            parseIntroDbPayload({ group_duration_ms: 1440000, credits: [{ start_ms: 500000, end_ms: 590000 }] }, 1440, 1, 1),
            []
        );
    });

    it('getActiveSkipAction ignores single short stray post-credit cue and early outro postCredits', () => {
        const segments: SkipSegment[] = [
            { type: 'outro', start: 1320, end: 1410 },
        ];
        const shortStrayCue: Cue[] = [
            { startMs: 1420000, endMs: 1420800 },
        ];
        assert.deepEqual(getActiveSkipAction(1350, segments, shortStrayCue, ALL_ENABLED, 1460), {
            type: 'outro',
            label: 'Skip Outro',
            targetSec: 1410,
        });
    });

    it('parseIntroDbAppPayload and parseIntroDbPayload support introdb.app and preview segments', () => {
        const bcsApp = parseIntroDbAppPayload({
            imdb_id: 'tt3032476',
            season: 6,
            episode: 10,
            intro: { start_ms: 247000, end_ms: 264000 },
            outro: { start_ms: 3022000, end_ms: 3065000 },
        }, 3068);
        assert.deepEqual(bcsApp, [
            { type: 'intro', start: 247, end: 264 },
            { type: 'outro', start: 3022, end: 3065 },
        ]);

        const frierenOrg = parseIntroDbPayload({
            season: 1,
            episode: 1,
            group_duration_ms: 1560000,
            intro: [{ start_ms: null, end_ms: 90033 }],
            credits: [{ start_ms: 1460087, end_ms: 1549958 }],
            preview: [{ start_ms: 1550294, end_ms: null }],
        }, 1560, 1, 1);
        // preview has end_ms: null without explicit outro clamp when null, only parsed if end resolved; check range handling:
        const frierenWithEnd = parseIntroDbPayload({
            season: 1,
            episode: 1,
            group_duration_ms: 1560000,
            preview: [{ start_ms: 1550000, end_ms: 1559000 }],
        }, 1560, 1, 1);
        assert.deepEqual(frierenWithEnd, [{ type: 'postCredits', start: 1550, end: 1559 }]);
        assert.ok(frierenOrg.some((s) => s.type === 'outro' && s.start === 1460.087));
    });

    it('fetchEpisodeSkipSegments prefers closer-duration source between theintrodb.org and introdb.app', async () => {
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes('api.theintrodb.org')) {
                return Response.json({
                    season: 6,
                    episode: 10,
                    group_duration_ms: 3097000,
                    intro: [{ start_ms: 251980, end_ms: 266206 }],
                    credits: [{ start_ms: 3036228, end_ms: null }],
                });
            }
            if (url.includes('api.introdb.app')) {
                return Response.json({
                    intro: { start_ms: 247000, end_ms: 264000 },
                    outro: { start_ms: 3022000, end_ms: 3065000 },
                });
            }
            return new Response(null, { status: 404 });
        }) as typeof fetch;

        // Release duration is 3066s -> 31s away from 3097s vs 1s away from 3065s -> introdb.app wins!
        const segments = await fetchEpisodeSkipSegments('tt3032476', 6, 10, undefined, null, 3066);
        assert.deepEqual(segments, [
            { type: 'intro', start: 247, end: 264 },
            { type: 'outro', start: 3022, end: 3065 },
        ]);
    });

    it('snapSegmentsToChapters snaps remote outro to unnamed Chapter 08 keyframe at 50:19', () => {
        const chapters = [
            { title: 'Chapter 01', time: 0 },
            { title: 'Chapter 02', time: 247.2 },
            { title: 'Chapter 08', time: 3019.012 },
        ];
        const remote: SkipSegment[] = [
            { type: 'outro', start: 3036.228, end: 3066 },
        ];
        const snapped = snapSegmentsToChapters(remote, chapters, 3066);
        assert.deepEqual(snapped, [
            { type: 'outro', start: 3019.012, end: 3066 },
        ]);
    });
});
