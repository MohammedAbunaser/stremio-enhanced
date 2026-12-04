import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_SETTINGS,
    STORAGE_KEY,
    getSetting,
    getSettings,
    setSetting,
    subscribeSettings,
} from '../../src/enhancements/config.ts';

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

describe('enhancements/config', () => {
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

    it('returns DEFAULT_SETTINGS when localStorage is empty', () => {
        const settings = getSettings();
        assert.deepEqual(settings, DEFAULT_SETTINGS);
        assert.equal(getSetting('preferOriginalAudio'), true);
        assert.equal(getSetting('showAnimeFillerBadges'), true);
        assert.equal(getSetting('showContentAdvisory'), true);
        assert.equal(getSetting('playerAccentColor'), '#ffffff');
        assert.equal(getSetting('autoSyncHelperUrl'), 'http://127.0.0.1:11471');
        assert.deepEqual(getSetting('allowedSubtitleLanguages'), ['eng', 'en', 'ara', 'ar']);
    });

    it('persists changes via setSetting, notifies subscribers, and stops after unsubscribe', () => {
        const received: ReturnType<typeof getSettings>[] = [];
        const unsubscribe = subscribeSettings((next) => {
            received.push(next);
        });

        setSetting('preferOriginalAudio', false);

        assert.equal(getSetting('preferOriginalAudio'), false);
        const persisted = JSON.parse(memoryStorage.getItem(STORAGE_KEY)!);
        assert.equal(persisted.preferOriginalAudio, false);
        assert.equal(received.length, 1);
        assert.equal(received[0].preferOriginalAudio, false);

        setSetting('playerAccentColor', '#a855f7');
        assert.equal(getSetting('playerAccentColor'), '#a855f7');

        unsubscribe();
        setSetting('enableNextEpisodePreload', false);

        assert.equal(getSetting('enableNextEpisodePreload'), false);
        assert.equal(received.length, 2);
    });

    it('falls back cleanly to DEFAULT_SETTINGS when localStorage contains corrupted JSON', () => {
        memoryStorage.setItem(STORAGE_KEY, '{not-valid-json');
        assert.deepEqual(getSettings(), DEFAULT_SETTINGS);

        memoryStorage.setItem(STORAGE_KEY, 'null');
        assert.deepEqual(getSettings(), DEFAULT_SETTINGS);

        memoryStorage.setItem(STORAGE_KEY, '[]');
        assert.deepEqual(getSettings(), DEFAULT_SETTINGS);
    });

    it('merges partial nested objects while preserving other default flags', () => {
        memoryStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                skipSegments: { intro: false },
                subtitleStyle: { fontSize: 125 },
            })
        );

        const settings = getSettings();
        assert.deepEqual(settings.skipSegments, {
            enabled: true,
            intro: false,
            recap: true,
            outro: true,
            postCredits: true,
        });
        assert.deepEqual(settings.subtitleStyle, {
            ...DEFAULT_SETTINGS.subtitleStyle,
            fontSize: 125,
        });
    });

    it('recovers safely when localStorage is unavailable or setItem throws', () => {
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            get() {
                throw new Error('SecurityError');
            },
        });

        assert.deepEqual(getSettings(), DEFAULT_SETTINGS);
        assert.doesNotThrow(() => {
            setSetting('autoSyncSubtitles', false);
        });

        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            writable: true,
            value: {
                ...memoryStorage,
                setItem() {
                    throw new Error('QuotaExceededError');
                },
            },
        });

        let notifiedValue: boolean | undefined;
        const unsubscribe = subscribeSettings((next) => {
            notifiedValue = next.suppressSubtitlesLoadedToast;
        });

        assert.doesNotThrow(() => {
            setSetting('suppressSubtitlesLoadedToast', false);
        });
        assert.equal(notifiedValue, false);
        unsubscribe();
    });
});
