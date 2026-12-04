import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    FILLER_CACHE_STORAGE_KEY,
    fetchAnimeFillerEpisodes,
} from '../../src/enhancements/animeFiller/fetchAnimeFillers.ts';
import { parseEpisodeTags } from '../../src/enhancements/animeFiller/parseEpisodeTags.ts';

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

describe('enhancements/animeFiller', () => {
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

    it('resolves MAL ID, paginates Jikan episodes, and extracts only filler === true numbers', async () => {
        const calls: string[] = [];
        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = String(input);
            calls.push(url);

            if (url === 'https://arm.haglund.dev/api/v2/imdb?id=tt0409591') {
                return jsonResponse([{ myanimelist: 20 }]);
            }
            if (url === 'https://api.jikan.moe/v4/anime/20/episodes?page=1') {
                return jsonResponse({
                    pagination: { last_visible_page: 2, has_next_page: true },
                    data: [
                        { mal_id: 1, title: 'Enter: Naruto Uzumaki!', filler: false, recap: false },
                        { mal_id: 26, title: 'Special Report', filler: true, recap: true },
                        { mal_id: 97, title: 'Kidnapped!', filler: true, recap: false },
                    ],
                });
            }
            if (url === 'https://api.jikan.moe/v4/anime/20/episodes?page=2') {
                return jsonResponse({
                    pagination: { last_visible_page: 2, has_next_page: false },
                    data: [
                        { mal_id: 101, title: 'Gotta See! Gotta Know!', filler: true, recap: false },
                        { mal_id: 102, title: 'Mission: Help an Old Friend', filler: false, recap: false },
                    ],
                });
            }

            return jsonResponse({}, 404);
        }) as typeof globalThis.fetch;

        const fillers = await fetchAnimeFillerEpisodes('tt0409591', 1);
        assert.deepEqual(fillers, [26, 97, 101]);
        assert.deepEqual(calls, [
            'https://arm.haglund.dev/api/v2/imdb?id=tt0409591',
            'https://api.jikan.moe/v4/anime/20/episodes?page=1',
            'https://api.jikan.moe/v4/anime/20/episodes?page=2',
        ]);
    });

    it('returns [] cleanly for non-anime without calling Jikan and caches the empty result', async () => {
        const calls: string[] = [];
        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = String(input);
            calls.push(url);

            if (url.startsWith('https://arm.haglund.dev/api/v2/imdb')) {
                return jsonResponse([], 200);
            }

            throw new Error(`Unexpected call to ${url}`);
        }) as typeof globalThis.fetch;

        const first = await fetchAnimeFillerEpisodes('tt0903747', 1);
        assert.deepEqual(first, []);
        assert.equal(calls.length, 1);
        assert.equal(calls.some((url) => url.includes('api.jikan.moe')), false);

        const second = await fetchAnimeFillerEpisodes('tt0903747', 1);
        assert.deepEqual(second, []);
        assert.equal(calls.length, 1);
    });

    it('serves cached filler episodes on repeat calls without hitting fetch', async () => {
        let fetchCount = 0;
        globalThis.fetch = (async (input: string | URL | Request) => {
            fetchCount += 1;
            const url = String(input);
            if (url.includes('arm.haglund.dev')) {
                return jsonResponse([{ myanimelist: 21 }]);
            }
            if (url === 'https://api.jikan.moe/v4/anime/21/episodes?page=1') {
                return jsonResponse({
                    pagination: { last_visible_page: 1, has_next_page: false },
                    data: [
                        { mal_id: 54, filler: true },
                        { mal_id: 55, filler: true },
                        { mal_id: 56, filler: false },
                    ],
                });
            }
            return jsonResponse({}, 404);
        }) as typeof globalThis.fetch;

        const first = await fetchAnimeFillerEpisodes('tt0388629', 1);
        assert.deepEqual(first, [54, 55]);
        assert.equal(fetchCount, 2);

        const second = await fetchAnimeFillerEpisodes('tt0388629', 1);
        assert.deepEqual(second, [54, 55]);
        assert.equal(fetchCount, 2);

        const cachedRaw = memoryStorage.getItem(FILLER_CACHE_STORAGE_KEY);
        assert.ok(cachedRaw);
        const parsed = JSON.parse(cachedRaw);
        assert.deepEqual(parsed['tt0388629|1'].episodes, [54, 55]);
    });

    it('retries once on transient 429 or network error and succeeds without poisoning cache', async () => {
        let attempt = 0;
        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = String(input);
            if (url.includes('arm.haglund.dev')) {
                return jsonResponse([
                    { myanimelist: 9999, media: 'SPECIAL' },
                    { myanimelist: 269, media: 'TV' },
                ]);
            }
            attempt += 1;
            if (attempt <= 2) {
                throw new Error('Network unreachable');
            }
            if (attempt === 3) {
                return jsonResponse({ error: 'Rate limited' }, 429);
            }
            return jsonResponse({
                pagination: { last_visible_page: 1, has_next_page: false },
                data: [{ mal_id: 33, filler: true }],
            });
        }) as typeof globalThis.fetch;

        // First call: attempt 1 throws, retry attempt 2 throws -> fails cleanly without caching []
        const first = await fetchAnimeFillerEpisodes('tt0434665', 1);
        assert.deepEqual(first, []);

        // Second call: attempt 3 returns 429, retry attempt 4 returns 200 -> succeeds!
        const second = await fetchAnimeFillerEpisodes('tt0434665', 1);
        assert.deepEqual(second, [33]);
    });

    it('recovers safely when localStorage contains corrupted JSON', async () => {
        memoryStorage.setItem(FILLER_CACHE_STORAGE_KEY, '{corrupted-json');
        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = String(input);
            if (url === 'https://api.jikan.moe/v4/anime/1735/episodes?page=1') {
                return jsonResponse({
                    pagination: { last_visible_page: 1, has_next_page: false },
                    data: [{ mal_id: 57, filler: true }],
                });
            }
            return jsonResponse({}, 404);
        }) as typeof globalThis.fetch;

        const result = await fetchAnimeFillerEpisodes('mal:1735', 1);
        assert.deepEqual(result, [57]);
    });

    it('parses AIOMetadata [Filler], [Mixed], [Mixed Canon/Filler], and [Recap] tags and strips them cleanly', () => {
        assert.deepEqual(parseEpisodeTags('[Filler] Special Training'), {
            cleanTitle: 'Special Training',
            isFiller: true,
            isMixed: false,
            isRecap: false,
        });

        assert.deepEqual(parseEpisodeTags('[mixed canon/filler] Chunin Exam Preliminaries'), {
            cleanTitle: 'Chunin Exam Preliminaries',
            isFiller: false,
            isMixed: true,
            isRecap: false,
        });

        assert.deepEqual(parseEpisodeTags('The Journey So Far [Recap]'), {
            cleanTitle: 'The Journey So Far',
            isFiller: false,
            isMixed: false,
            isRecap: true,
        });

        assert.deepEqual(parseEpisodeTags('Part One [MIXED] - Showdown [RECAP]'), {
            cleanTitle: 'Part One - Showdown',
            isFiller: false,
            isMixed: true,
            isRecap: true,
        });

        assert.deepEqual(parseEpisodeTags('[Part 1] Regular Episode [Filler]'), {
            cleanTitle: '[Part 1] Regular Episode',
            isFiller: true,
            isMixed: false,
            isRecap: false,
        });

        assert.deepEqual(parseEpisodeTags(null), {
            cleanTitle: '',
            isFiller: false,
            isMixed: false,
            isRecap: false,
        });
    });
});
