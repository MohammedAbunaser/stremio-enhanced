import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterSubtitles } from '../../src/enhancements/subtitleFilter/filterSubtitles.ts';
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
});
