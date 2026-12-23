import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    ADVISORY_CACHE_STORAGE_KEY,
    fetchContentAdvisory,
    formatRatingLabel,
} from '../../src/enhancements/contentAdvisory/fetchContentAdvisory.ts';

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

function jsonResponse(body: unknown, status = 200): Response {
    return {
        ok: status >= 200 && status < 300,
        status,
        async json() {
            return body;
        },
    } as unknown as Response;
}

describe('enhancements/contentAdvisory', () => {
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

    it('extracts rating and concise lowercase descriptors from Cinemeta certification and genres', async () => {
        const calls: string[] = [];
        globalThis.fetch = (async (input: string | URL | Request) => {
            calls.push(String(input));
            return jsonResponse({
                meta: {
                    id: 'tt0903747',
                    type: 'series',
                    certification: 'TV-MA',
                    genres: ['Crime', 'Drama', 'Thriller', 'Action', 'Mystery'],
                },
            });
        }) as typeof globalThis.fetch;

        const result = await fetchContentAdvisory('series', 'tt0903747');
        assert.deepEqual(calls, ['https://v3-cinemeta.strem.io/meta/series/tt0903747.json']);
        assert.ok(result);
        assert.equal(result.rating, 'TV-MA');

        assert.deepEqual(result.descriptors, []);
        for (const descriptor of result.descriptors) {
            assert.equal(descriptor, descriptor.toLowerCase());
            assert.ok(descriptor.length > 0);
        }
    });

    it('supports age ratings and normalizes official TV sub-ratings and film rating reasons', async () => {
        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = String(input);
            if (url.includes('tt1111111')) {
                return jsonResponse({
                    meta: {
                        ageRating: 16,
                    },
                });
            }
            if (url.includes('tt2222222')) {
                return jsonResponse({
                    meta: {
                        Rated: 'PG-13',
                        ratingReason: 'Rated PG-13 for brief nudity & graphic violence, strong language and thematic material',
                    },
                });
            }
            return jsonResponse({
                meta: {
                    content_ratings: {
                        results: [
                            { iso_3166_1: 'DE', rating: '16' },
                            { iso_3166_1: 'US', rating: 'TV-14-DLV' },
                        ],
                    },
                    genres: [],
                },
            });
        }) as typeof globalThis.fetch;

        const fromAge = await fetchContentAdvisory('movie', 'tt1111111');
        assert.deepEqual(fromAge, {
            rating: '16+',
            descriptors: [],
        });

        const fromExplicit = await fetchContentAdvisory('movie', 'tt2222222');
        assert.deepEqual(fromExplicit, {
            rating: 'PG-13',
            descriptors: ['language', 'mature themes', 'nudity', 'violence'],
        });

        const fromTmdb = await fetchContentAdvisory('series', 'tt3333333');
        assert.ok(fromTmdb);
        assert.equal(fromTmdb.rating, 'TV-14');
        assert.deepEqual(fromTmdb.descriptors, ['language', 'suggestive content', 'violence']);
    });

    it('uses a generic advisory when no official rating is available', async () => {
        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = String(input);
            if (url.includes('tt4444444')) {
                return jsonResponse({
                    meta: {
                        certification: 'N/A',
                        imdbRating: '8.5',
                        genres: ['Drama'],
                    },
                });
            }
            return jsonResponse({
                meta: {
                    Rated: 'Not Rated',
                    genres: ['Comedy'],
                },
            });
        }) as typeof globalThis.fetch;

        assert.deepEqual(await fetchContentAdvisory('movie', 'tt4444444'), null);
        assert.deepEqual(await fetchContentAdvisory('movie', 'tt5555555'), null);
        assert.equal(formatRatingLabel('8.5'), null);
        assert.equal(formatRatingLabel('US:R'), 'R');
        assert.equal(formatRatingLabel('Rated pg 13'), 'PG-13');
    });

    it('caches results in localStorage, respects 30-day TTL, and recovers from corrupted JSON', async () => {
        let fetchCount = 0;
        globalThis.fetch = (async () => {
            fetchCount += 1;
            return jsonResponse({
                meta: {
                    certification: 'R',
                    genres: ['Action', 'Horror'],
                },
            });
        }) as typeof globalThis.fetch;

        const first = await fetchContentAdvisory('movie', 'tt6666666');
        assert.equal(fetchCount, 1);
        assert.ok(first);
        assert.equal(first.rating, 'R');

        const second = await fetchContentAdvisory('movie', 'tt6666666');
        assert.equal(fetchCount, 1);
        assert.deepEqual(second, first);

        const rawCache = memoryStorage.getItem(ADVISORY_CACHE_STORAGE_KEY);
        assert.ok(rawCache);
        const parsed = JSON.parse(rawCache);
        assert.equal(parsed['movie|tt6666666|US'].data.rating, 'R');

        // Expired cache entry triggers fresh fetch.
        parsed['movie|tt6666666|US'].timestamp = Date.now() - 31 * 24 * 60 * 60 * 1000;
        memoryStorage.setItem(ADVISORY_CACHE_STORAGE_KEY, JSON.stringify(parsed));

        const third = await fetchContentAdvisory('movie', 'tt6666666');
        assert.equal(fetchCount, 2);
        assert.deepEqual(third, first);

        // Corrupted JSON recovers cleanly without throwing.
        memoryStorage.setItem(ADVISORY_CACHE_STORAGE_KEY, '{corrupted-json');
        const fourth = await fetchContentAdvisory('movie', 'tt7777777');
        assert.equal(fetchCount, 3);
        assert.ok(fourth);
    });

    it('fails silently on network errors, HTTP errors, and aborted signals without poisoning cache', async () => {
        let mode: 'throw' | 'http500' | 'ok' = 'throw';
        globalThis.fetch = (async () => {
            if (mode === 'throw') {
                throw new Error('Network unreachable');
            }
            if (mode === 'http500') {
                return jsonResponse({ error: 'Server error' }, 500);
            }
            return jsonResponse({
                meta: {
                    certification: 'PG',
                    genres: ['Adventure'],
                },
            });
        }) as typeof globalThis.fetch;

        const failedNetwork = await fetchContentAdvisory('movie', 'tt8888888');
        assert.equal(failedNetwork, null);
        assert.equal(memoryStorage.getItem(ADVISORY_CACHE_STORAGE_KEY), null);

        mode = 'http500';
        const failedHttp = await fetchContentAdvisory('movie', 'tt8888888');
        assert.equal(failedHttp, null);
        assert.equal(memoryStorage.getItem(ADVISORY_CACHE_STORAGE_KEY), null);

        const controller = new AbortController();
        controller.abort();
        mode = 'ok';
        const aborted = await fetchContentAdvisory('movie', 'tt8888888', controller.signal);
        assert.equal(aborted, null);

        const recovered = await fetchContentAdvisory('movie', 'tt8888888');
        assert.deepEqual(recovered, {
            rating: 'PG',
            descriptors: [],
        });
    });
});

it('preserves supplied series warnings when the episode has no descriptors', async () => {
    const result = await fetchContentAdvisory('series', 'tt123456789', undefined, {
        certification: 'TV-14',
        contentDescriptors: ['nudity', 'violence'],
        videos: [{ id: 'tt123456789:1:1', season: 1, episode: 1, certification: 'TV-14' }],
    }, 'tt123456789:1:1');
    assert.ok(result?.descriptors.includes('nudity'));
    assert.ok(result?.descriptors.includes('violence'));
});

it('uses an exact episode match for a US store rating', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse({ results: [
        { artistName: 'Better Call Saul', trackName: 'Season 5, Episode 10: Nippy', contentAdvisoryRating: 'TV-PG' },
        { artistName: 'Better Call Saul', trackName: 'Season 6, Episode 10: Nippy', contentAdvisoryRating: 'TV-MA' },
    ] });
    try {
        assert.deepEqual(await fetchContentAdvisory('series', 'tt3032476', undefined, {
            name: 'Better Call Saul', videos: [{ id: 'tt3032476:6:10', title: 'Nippy', episode: 10, season: 6, ratingReason: 'Rated TV-MA for language' }],
        }, 'tt3032476:6:10'), { rating: 'TV-MA', descriptors: ['language'] });
    } finally {
        globalThis.fetch = originalFetch;
    }
});

it('resolves the real IMDb guide from addon metadata with a different title ID and forwards title/year/genres', async () => {
    const originalFetch = globalThis.fetch;
    const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { hostname: 'localhost' } });
    try {
        globalThis.fetch = async (input) => {
            const url = String(input);
            assert.match(url, /imdbId=tt22248376/);
            assert.match(url, /title=Frieren/);
            assert.match(url, /year=2023/);
            assert.match(url, /genre=Adventure/);
            return jsonResponse({
                rating: 'TV-14',
                descriptors: ['violence'],
                items: [{ category: 'violence', label: 'Violence', severity: 'moderate' }],
                source: 'imdb-cache',
            });
        };
        assert.deepEqual(await fetchContentAdvisory('series', 'kitsu:fixture', undefined, {
            name: 'Frieren',
            releaseInfo: '2023–',
            genres: ['Adventure', 'Fantasy'],
            certification: 'TV-14',
            links: [{ url: 'https://www.imdb.com/title/tt22248376/' }],
        }), {
            rating: 'TV-14',
            descriptors: ['violence'],
            items: [{ category: 'violence', label: 'Violence', severity: 'moderate' }],
        });
    } finally {
        globalThis.fetch = originalFetch;
        if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
        else Reflect.deleteProperty(globalThis, 'location');
    }
});
