import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildSubtitleCandidates,
    canonicalizeLanguage,
    filterSubtitles,
    groupAndSortMenuSubtitles,
    isArabicTrack,
    prepareEmbeddedCatalog,
    prepareExternalCatalog,
    proxySubtitleUrl,
    resolveBestSubtitleCandidate,
} from '../../src/enhancements/subtitleFilter/subtitleCatalog.ts';
import { STORAGE_KEY } from '../../src/enhancements/config.ts';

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

describe('enhancements/subtitleFilter', () => {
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

    it('keeps only English and Arabic tracks and removes other languages', () => {
        const tracks = [
            { id: '1', lang: 'eng', label: 'English' },
            { id: '2', lang: 'ara', label: 'Arabic' },
            { id: '3', lang: 'ar', label: 'Arabic (ar)' },
            { id: '4', lang: 'en-US', label: 'English (US)' },
            { id: '5', lang: 'العربية', label: 'العربية' },
            { id: '6', lang: 'en_GB', label: 'English (UK)' },
            { id: '7', lang: 'ar-SA', label: 'Arabic (SA)' },
            { id: '8', lang: 'arb', label: 'Standard Arabic' },
            { id: '9', lang: 'english', label: 'English lower' },
            { id: '10', lang: 'عربي', label: 'عربي' },
            { id: '11', lang: 'fre', label: 'French' },
            { id: '12', lang: 'spa', label: 'Spanish' },
            { id: '13', lang: 'jpn', label: 'Japanese' },
            { id: '14', lang: 'ger', label: 'German' },
        ];

        const filtered = filterSubtitles(tracks);
        assert.deepEqual(
            filtered.map((t) => t.id),
            ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']
        );
    });

    it('preserves local dropped tracks even when lang is unknown', () => {
        const tracks = [
            { id: '1', lang: 'fre', label: 'French' },
            { id: '2', lang: 'unknown', label: 'custom.srt', local: true },
            { id: '3', lang: 'jpn', label: 'dropped.ass', local: true },
        ];

        const filtered = filterSubtitles(tracks);
        assert.deepEqual(
            filtered.map((t) => t.id),
            ['2', '3']
        );
    });

    it('matches display label fallback when lang is missing or generic', () => {
        const tracks = [
            { id: '1', lang: 'und', label: 'English (SDH)' },
            { id: '2', lang: 'unknown', label: 'Arabic [Forced]' },
            { id: '3', lang: null, label: 'English CC' },
            { id: '4', lang: '', label: 'الترجمة العربية' },
            { id: '5', lang: 'und', label: 'Spanish (SDH)' },
            { id: '6', lang: 'fre', label: 'French (with English notes)' },
            { id: '7', lang: 'ar-eg', label: 'Egyptian Arabic' },
            { id: '8', lang: 'en-gb', label: 'UK English' },
            { id: '9', lang: 'undetermined', label: 'English' },
            { id: '10', lang: 'und', label: '[AR] Subtitles' },
            { id: '11', lang: 'und', label: '[EN] Subtitles' },
            { id: '12', lang: 'English (US)', label: 'English (US)' },
            { id: '13', lang: 'und', label: 'The Green Knight' },
        ];

        const filtered = filterSubtitles(tracks);
        assert.deepEqual(
            filtered.map((t) => t.id),
            ['1', '2', '3', '4', '7', '8', '9', '10', '11', '12']
        );
    });

    it('returns all tracks unchanged when allowed is empty', () => {
        const tracks = [
            { id: '1', lang: 'fre', label: 'French' },
            { id: '2', lang: 'spa', label: 'Spanish' },
            { id: '3', lang: 'eng', label: 'English' },
        ];

        assert.equal(filterSubtitles(tracks, []), tracks);

        memoryStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({ allowedSubtitleLanguages: [] })
        );
        assert.equal(filterSubtitles(tracks), tracks);
    });

    it('does not hide every track when an addon provides no usable language metadata', () => {
        const tracks = [
            { id: '1', lang: 'und', label: 'release-12345' },
            { id: '2', lang: 'unknown', label: 'subtitle-file' },
        ];

        assert.equal(filterSubtitles(tracks), tracks);
    });

    it('proxySubtitleUrl wraps Arabic and ASS URLs through local /sub-utf8 helper without double-proxying', () => {
        const arabic = proxySubtitleUrl(
            { id: '1', lang: 'ara', url: 'https://subs.example/ar.srt' },
            'http://127.0.0.1:11471',
        );
        assert.equal(arabic.fallbackUrl, 'https://subs.example/ar.srt');
        assert.equal(arabic.url, 'http://127.0.0.1:11471/sub-utf8?url=https%3A%2F%2Fsubs.example%2Far.srt');
        assert.equal(proxySubtitleUrl(arabic, 'http://127.0.0.1:11471'), arabic);

        const ass = proxySubtitleUrl(
            { id: '2', lang: 'eng', url: 'https://subs.example/track.ass' },
            'http://127.0.0.1:11471',
        );
        assert.equal(ass.ass, true);
        assert.equal(ass.format, 'ass');

        const englishSrt = { id: '3', lang: 'eng', url: 'https://subs.example/en.srt' };
        assert.equal(proxySubtitleUrl(englishSrt, 'http://127.0.0.1:11471'), englishSrt);
    });

    it('prepareEmbeddedCatalog demotes forced/signs tracks below full dialogue tracks', () => {
        const ordered = prepareEmbeddedCatalog([
            { id: '1', lang: 'eng', label: 'English (Signs & Songs)' },
            { id: '2', lang: 'eng', label: 'English (Forced)' },
            { id: '3', lang: 'eng', label: 'English [Full]' },
        ], ['eng']);
        assert.deepEqual(ordered.map((t) => t.id), ['3', '1', '2']);
    });

    it('prepareEmbeddedCatalog keeps untagged embedded tracks alongside matching languages while hiding clearly unrelated ones', () => {
        assert.equal(canonicalizeLanguage('Track 1'), null);
        assert.equal(canonicalizeLanguage('Track1'), null);
        assert.equal(isArabicTrack({ lang: 'Track 1', label: 'العربية' }), true);

        const catalog = prepareEmbeddedCatalog([
            { id: 'EMBEDDED_1', lang: 'Track 1', label: '', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_2', lang: 'und', label: '', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_3', lang: '', label: 'Full Subtitles', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_4', lang: 'eng', label: 'English (Signs & Songs)', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_5', lang: 'ara', label: 'Arabic', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_6', lang: 'fre', label: 'French', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_7', lang: 'und', label: 'Spanish (SDH)', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_8', lang: 'Track 2', label: 'Japanese', origin: 'EMBEDDED', embedded: true },
        ], ['eng', 'en', 'ara', 'ar']);

        assert.deepEqual(
            catalog.map((t) => t.id),
            ['EMBEDDED_1', 'EMBEDDED_2', 'EMBEDDED_3', 'EMBEDDED_5', 'EMBEDDED_4']
        );

        const withFrenchAllowed = prepareEmbeddedCatalog([
            { id: 'EMBEDDED_1', lang: 'und', label: 'French (SDH)', origin: 'EMBEDDED', embedded: true },
            { id: 'EMBEDDED_2', lang: 'spa', label: 'Spanish', origin: 'EMBEDDED', embedded: true },
        ], ['fre']);
        assert.deepEqual(withFrenchAllowed.map((t) => t.id), ['EMBEDDED_1']);
    });

    it('groupAndSortMenuSubtitles preserves Track 1 instead of collapsing it to "track"', () => {
        const grouped = groupAndSortMenuSubtitles({
            subtitlesTracks: [{ id: 'EMBEDDED_1', lang: 'Track 1', label: '', origin: 'EMBEDDED', embedded: true }],
            defaultLanguage: 'eng',
            localLanguage: 'local',
        });
        assert.deepEqual(grouped.languages, ['Track 1']);
        assert.equal(grouped.allSubtitles[0].lang, 'Track 1');
    });

    it('prepareExternalCatalog ranks exclusive/hash matches higher and flags unverified tracks', () => {
        const addonMap = new Map([
            ['a1', { url: 'https://subs.example/unknown.srt', rank: 0 }],
            ['a2', { url: 'https://subs.example/hash.srt', rank: 3 }],
        ]);
        const catalog = prepareExternalCatalog({
            tracks: [
                { id: 'a1', lang: 'eng', label: 'Release Subtitle', url: 'https://subs.example/unknown.srt' },
                { id: 'a2', lang: 'eng', label: 'Exact Hash Match', url: 'https://subs.example/hash.srt' },
                { id: 'a3', lang: 'ara', label: 'Exclusive Track', exclusive: true },
            ],
            currentAddonTracks: addonMap,
            identity: { season: 1, episode: 5 },
            allowedLanguages: ['eng', 'ara'],
        });
        assert.deepEqual(catalog.map((t) => t.id), ['a2', 'a3', 'a1']);
        assert.equal(catalog.find((t) => t.id === 'a1')?.unverifiedEpisode, true);
        assert.equal(catalog.find((t) => t.id === 'a2')?.unverifiedEpisode, false);
        assert.equal(catalog.find((t) => t.id === 'a3')?.unverifiedEpisode, false);
    });

    it('buildSubtitleCandidates & resolveBestSubtitleCandidate prefer saved language across sources and skip unverified tracks', () => {
        const candidates = buildSubtitleCandidates(
            { id: 'missing', embedded: false, language: 'ara' },
            true,
            'eng',
            'eng',
        );
        const resolved = resolveBestSubtitleCandidate(
            candidates,
            [{ id: 'emb-ar', lang: 'ara', label: 'Arabic' }],
            [{ id: 'ext-unverified', lang: 'ara', label: 'Arabic', unverifiedEpisode: true }],
        );
        assert.equal(resolved?.source, 'embedded');
        assert.equal(resolved?.track.id, 'emb-ar');
    });

    it('groupAndSortMenuSubtitles orders priority languages and puts verified LOCAL/EMBEDDED/EXCLUSIVE first', () => {
        const grouped = groupAndSortMenuSubtitles({
            subtitlesTracks: [{ id: 'e1', lang: 'eng', origin: 'EMBEDDED' }],
            extraSubtitlesTracks: [
                { id: 'x1', lang: 'ara', origin: 'ADDON', unverifiedEpisode: true },
                { id: 'x2', lang: 'ara', origin: 'LOCAL' },
                { id: 'x3', lang: 'fre', origin: 'ADDON' },
            ],
            selectedExtraSubtitlesTrackId: 'x2',
            subtitlesLanguage: 'eng',
            interfaceLanguage: 'eng',
            defaultLanguage: 'eng',
            localLanguage: 'local',
        });
        assert.deepEqual(grouped.languages, ['eng', 'ara', 'fre']);
        assert.equal(grouped.selectedLanguage, 'ara');
        assert.deepEqual(grouped.tracksForLanguage.map((t) => t.id), ['x2', 'x1']);
    });
});
