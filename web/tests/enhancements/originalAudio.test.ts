import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    fetchOriginalLanguageFromCinemeta,
    getSeriesAudioOverride,
    ORIG_LANG_CACHE_KEY,
    resolveOriginalLanguage,
    setSeriesAudioOverride,
} from '../../src/enhancements/originalAudio/resolveOriginalLanguage.ts';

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

describe('enhancements/originalAudio', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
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
        if (originalDescriptor) {
            Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
        } else {
            delete (globalThis as { localStorage?: unknown }).localStorage;
        }
    });

    it('resolves jpn from Japan country or "Japanese, English" language', () => {
        assert.equal(resolveOriginalLanguage({ country: 'Japan' }), 'jpn');
        assert.equal(resolveOriginalLanguage({ language: 'Japanese, English' }), 'jpn');
        assert.equal(resolveOriginalLanguage({ language: 'ja' }), 'jpn');
        assert.equal(resolveOriginalLanguage({ language: 'jpn' }), 'jpn');
    });

    it('resolves fre, fin, spa, kor, and eng from country or language', () => {
        assert.equal(resolveOriginalLanguage({ country: 'France' }), 'fre');
        assert.equal(resolveOriginalLanguage({ language: 'French, English' }), 'fre');
        assert.equal(resolveOriginalLanguage({ language: 'fr' }), 'fre');
        assert.equal(resolveOriginalLanguage({ language: 'fra' }), 'fre');

        assert.equal(resolveOriginalLanguage({ country: 'Finland' }), 'fin');
        assert.equal(resolveOriginalLanguage({ language: 'fi' }), 'fin');

        assert.equal(resolveOriginalLanguage({ country: 'Spain' }), 'spa');
        assert.equal(resolveOriginalLanguage({ country: 'Mexico, United States' }), 'spa');
        assert.equal(resolveOriginalLanguage({ country: 'Argentina' }), 'spa');
        assert.equal(resolveOriginalLanguage({ language: 'es' }), 'spa');

        assert.equal(resolveOriginalLanguage({ country: 'South Korea' }), 'kor');
        assert.equal(resolveOriginalLanguage({ country: 'Korea' }), 'kor');
        assert.equal(resolveOriginalLanguage({ language: 'ko' }), 'kor');

        assert.equal(resolveOriginalLanguage({ country: 'United States' }), 'eng');
        assert.equal(resolveOriginalLanguage({ country: 'USA' }), 'eng');
        assert.equal(resolveOriginalLanguage({ country: 'United Kingdom' }), 'eng');
        assert.equal(resolveOriginalLanguage({ country: 'UK' }), 'eng');
        assert.equal(resolveOriginalLanguage({ country: 'Canada' }), 'eng');
        assert.equal(resolveOriginalLanguage({ country: 'Australia' }), 'eng');
        assert.equal(resolveOriginalLanguage({ country: 'New Zealand' }), 'eng');
        assert.equal(resolveOriginalLanguage({ language: 'en' }), 'eng');
    });

    it('resolves additional mapped countries and ISO language codes', () => {
        assert.equal(resolveOriginalLanguage({ country: 'Germany' }), 'ger');
        assert.equal(resolveOriginalLanguage({ country: 'Austria' }), 'ger');
        assert.equal(resolveOriginalLanguage({ language: 'deu' }), 'ger');
        assert.equal(resolveOriginalLanguage({ country: 'Italy' }), 'ita');
        assert.equal(resolveOriginalLanguage({ country: 'Sweden' }), 'swe');
        assert.equal(resolveOriginalLanguage({ country: 'Norway' }), 'nor');
        assert.equal(resolveOriginalLanguage({ country: 'Denmark' }), 'dan');
        assert.equal(resolveOriginalLanguage({ country: 'Turkey' }), 'tur');
        assert.equal(resolveOriginalLanguage({ country: 'Brazil' }), 'por');
        assert.equal(resolveOriginalLanguage({ country: 'Portugal' }), 'por');
        assert.equal(resolveOriginalLanguage({ country: 'China' }), 'chi');
        assert.equal(resolveOriginalLanguage({ country: 'Taiwan' }), 'chi');
        assert.equal(resolveOriginalLanguage({ country: 'Hong Kong' }), 'chi');
        assert.equal(resolveOriginalLanguage({ country: 'Russia' }), 'rus');
        assert.equal(resolveOriginalLanguage({ country: 'India' }), 'hin');
        assert.equal(resolveOriginalLanguage({ country: 'Thailand' }), 'tha');
        assert.equal(resolveOriginalLanguage({ country: 'Egypt' }), 'ara');
        assert.equal(resolveOriginalLanguage({ country: 'Saudi Arabia' }), 'ara');
        assert.equal(resolveOriginalLanguage({ country: 'Lebanon' }), 'ara');
        assert.equal(resolveOriginalLanguage({ country: 'Arabic' }), 'ara');
        assert.equal(resolveOriginalLanguage(null), null);
    });

    it('caches resolved language by meta.id and returns it for { id } lookups', () => {
        const resolved = resolveOriginalLanguage({
            id: 'tt0944947',
            country: 'Japan',
            language: 'Japanese, English',
        });
        assert.equal(resolved, 'jpn');

        const cached = resolveOriginalLanguage({ id: 'tt0944947' });
        assert.equal(cached, 'jpn');
    });

    it('stores and retrieves manual per-series audio overrides and tolerates corrupted storage', () => {
        assert.equal(getSeriesAudioOverride('tt1234567'), null);
        assert.equal(getSeriesAudioOverride(null), null);

        setSeriesAudioOverride('tt1234567', 'eng');
        assert.equal(getSeriesAudioOverride('tt1234567'), 'eng');

        memoryStorage.setItem('stremio_enhanced_orig_lang_cache_v1', '{broken-json');
        memoryStorage.setItem('stremio_enhanced_series_audio_v1', '{broken-json');
        assert.equal(getSeriesAudioOverride('tt1234567'), null);
        assert.equal(resolveOriginalLanguage({ id: 'tt999', country: 'France' }), 'fre');
    });

    it('fetchOriginalLanguageFromCinemeta resolves, caches, and fails silently on errors', async () => {
        const originalFetch = globalThis.fetch;
        const requestedUrls: string[] = [];

        globalThis.fetch = (async (input: RequestInfo | URL) => {
            requestedUrls.push(String(input));
            return new Response(
                JSON.stringify({
                    meta: {
                        id: 'tt0944947',
                        language: 'Japanese, English',
                        country: 'Japan',
                    },
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
        }) as typeof fetch;

        try {
            const first = await fetchOriginalLanguageFromCinemeta('series', 'tt0944947');
            assert.equal(first, 'jpn');
            assert.deepEqual(requestedUrls, [
                'https://v3-cinemeta.strem.io/meta/series/tt0944947.json',
            ]);
            const cachedMap = JSON.parse(memoryStorage.getItem(ORIG_LANG_CACHE_KEY) ?? '{}');
            assert.equal(cachedMap.tt0944947, 'jpn');

            // Second lookup hits localStorage cache without triggering another network call.
            const second = await fetchOriginalLanguageFromCinemeta('series', 'tt0944947');
            assert.equal(second, 'jpn');
            assert.equal(requestedUrls.length, 1);

            // HTTP errors fail silently with null.
            globalThis.fetch = (async () => new Response('Not found', { status: 404 })) as typeof fetch;
            assert.equal(await fetchOriginalLanguageFromCinemeta('movie', 'tt0000001'), null);

            // Network exceptions fail silently with null.
            globalThis.fetch = (async () => {
                throw new Error('Network failure');
            }) as typeof fetch;
            assert.equal(await fetchOriginalLanguageFromCinemeta('movie', 'tt0000002'), null);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});
