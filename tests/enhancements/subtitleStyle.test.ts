import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, STORAGE_KEY, type SubtitleStyleSettings } from '../../src/enhancements/config.ts';
import {
    applyCustomSubtitleStyle,
    buildSubtitleCssVars,
} from '../../src/enhancements/subtitleStyle/applyCustomSubtitleStyle.ts';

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

describe('enhancements/subtitleStyle', () => {
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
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
        if (originalLocalStorage) {
            Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
        } else {
            delete (globalThis as { localStorage?: unknown }).localStorage;
        }

        if (originalDocument) {
            Object.defineProperty(globalThis, 'document', originalDocument);
        } else {
            delete (globalThis as { document?: unknown }).document;
        }
    });

    it('buildSubtitleCssVars produces expected font, shadow, and outline variables when enabled vs disabled', () => {
        const enabledStyle: SubtitleStyleSettings = {
            fontFamily: 'Cairo, sans-serif',
            fontSize: 120,
            textColor: '#FFFF00',
            shadowEnabled: true,
            outlineEnabled: true,
            outlineWidth: 3,
            outlineColor: '#112233',
            backgroundColor: 'rgba(0, 0, 0, 0.5)',
            bottomOffset: 10,
        };

        assert.deepEqual(buildSubtitleCssVars(enabledStyle), {
            '--nuvio-sub-font': 'Cairo, sans-serif',
            '--nuvio-sub-color': '#FFFF00',
            '--nuvio-sub-bg': 'rgba(0, 0, 0, 0.5)',
            '--nuvio-sub-shadow': '0 2px 6px rgba(0, 0, 0, 0.85), 0 0 2px rgba(0, 0, 0, 0.9)',
            '--nuvio-sub-outline': '3px #112233',
        });

        const disabledStyle: SubtitleStyleSettings = {
            ...enabledStyle,
            shadowEnabled: false,
            outlineEnabled: false,
        };

        assert.deepEqual(buildSubtitleCssVars(disabledStyle), {
            '--nuvio-sub-font': 'Cairo, sans-serif',
            '--nuvio-sub-color': '#FFFF00',
            '--nuvio-sub-bg': 'rgba(0, 0, 0, 0.5)',
            '--nuvio-sub-shadow': 'none',
            '--nuvio-sub-outline': 'none',
        });
    });

    it('applyCustomSubtitleStyle forwards size/offset/colors when customized and maps shadowEnabled to #000000CC when outlineEnabled is false', () => {
        const calls: Record<string, unknown[]> = {
            size: [],
            offset: [],
            textColor: [],
            backgroundColor: [],
            outlineColor: [],
        };

        const mockVideo = {
            setSubtitlesSize: (size: number) => calls.size.push(size),
            setSubtitlesOffset: (offset: number) => calls.offset.push(offset),
            setSubtitlesTextColor: (color: string) => calls.textColor.push(color),
            setSubtitlesBackgroundColor: (color: string) => calls.backgroundColor.push(color),
            setSubtitlesOutlineColor: (color: string) => calls.outlineColor.push(color),
        };

        const outlineDisabledStyle: SubtitleStyleSettings = {
            ...DEFAULT_SETTINGS.subtitleStyle,
            fontSize: 115,
            bottomOffset: 8,
            textColor: '#EEEEEE',
            backgroundColor: '#0A0A0A66',
            shadowEnabled: true,
            outlineEnabled: false,
            outlineColor: '#FF0000',
        };

        applyCustomSubtitleStyle(mockVideo, outlineDisabledStyle);

        assert.deepEqual(calls.size, [115]);
        assert.deepEqual(calls.offset, [8]);
        assert.deepEqual(calls.textColor, ['#EEEEEE']);
        assert.deepEqual(calls.backgroundColor, ['#0A0A0A66']);
        assert.deepEqual(calls.outlineColor, ['#000000CC']);

        applyCustomSubtitleStyle(mockVideo, {
            ...outlineDisabledStyle,
            shadowEnabled: false,
            outlineEnabled: false,
        });

        applyCustomSubtitleStyle(mockVideo, {
            ...outlineDisabledStyle,
            outlineEnabled: true,
            outlineColor: '#123456',
        });

        assert.deepEqual(calls.outlineColor, ['#000000CC', '#00000000', '#123456']);
    });

    it('applyCustomSubtitleStyle writes CSS custom properties onto document.documentElement.style and reads stored settings when style is omitted', () => {
        const setProperties: Record<string, string> = {};
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            writable: true,
            value: {
                documentElement: {
                    style: {
                        setProperty(name: string, value: string) {
                            setProperties[name] = value;
                        },
                    },
                },
            },
        });

        memoryStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                subtitleStyle: {
                    fontFamily: 'Inter, sans-serif',
                    fontSize: 130,
                    textColor: '#00FF00',
                    shadowEnabled: false,
                    outlineEnabled: true,
                    outlineWidth: 2,
                    outlineColor: '#000000',
                    backgroundColor: 'rgba(0, 0, 0, 0.2)',
                    bottomOffset: 5,
                },
            })
        );

        const recordedSize: number[] = [];
        applyCustomSubtitleStyle({
            setSubtitlesSize: (size: number) => recordedSize.push(size),
        });

        assert.deepEqual(recordedSize, [130]);
        assert.deepEqual(setProperties, {
            '--nuvio-sub-font': 'Inter, sans-serif',
            '--nuvio-sub-color': '#00FF00',
            '--nuvio-sub-bg': 'rgba(0, 0, 0, 0.2)',
            '--nuvio-sub-shadow': 'none',
            '--nuvio-sub-outline': '2px #000000',
        });

        assert.doesNotThrow(() => {
            applyCustomSubtitleStyle(null);
        });
    });

    it('applyCustomSubtitleStyle initializes CSS vars without clobbering video setters when style is default and uncustomized', () => {
        const setProperties: Record<string, string> = {};
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            writable: true,
            value: {
                documentElement: {
                    style: {
                        setProperty(name: string, value: string) {
                            setProperties[name] = value;
                        },
                    },
                },
            },
        });

        let videoSetterCalled = false;
        const mockVideo = {
            setSubtitlesSize: () => {
                videoSetterCalled = true;
            },
            setSubtitlesOffset: () => {
                videoSetterCalled = true;
            },
            setSubtitlesTextColor: () => {
                videoSetterCalled = true;
            },
            setSubtitlesBackgroundColor: () => {
                videoSetterCalled = true;
            },
            setSubtitlesOutlineColor: () => {
                videoSetterCalled = true;
            },
        };

        applyCustomSubtitleStyle(mockVideo);

        assert.equal(videoSetterCalled, false);
        assert.equal(setProperties['--nuvio-sub-font'], DEFAULT_SETTINGS.subtitleStyle.fontFamily);
        assert.equal(setProperties['--nuvio-sub-bg'], '#00000000');

        // Explicit default style copy or legacy rgba(0, 0, 0, 0) also does not clobber Stremio setters.
        applyCustomSubtitleStyle(mockVideo, { ...DEFAULT_SETTINGS.subtitleStyle });
        applyCustomSubtitleStyle(mockVideo, {
            ...DEFAULT_SETTINGS.subtitleStyle,
            backgroundColor: 'rgba(0, 0, 0, 0)',
        });
        assert.equal(videoSetterCalled, false);
    });

    it('applyCustomSubtitleStyle preserves ASS size and offset when assSubtitlesStylingActive is true', () => {
        const calls: string[] = [];
        const mockAssVideo = {
            state: { assSubtitlesStylingActive: true },
            setSubtitlesSize: () => calls.push('size'),
            setSubtitlesOffset: () => calls.push('offset'),
            setSubtitlesTextColor: () => calls.push('textColor'),
            setSubtitlesBackgroundColor: () => calls.push('backgroundColor'),
            setSubtitlesOutlineColor: () => calls.push('outlineColor'),
        };

        applyCustomSubtitleStyle(mockAssVideo, {
            ...DEFAULT_SETTINGS.subtitleStyle,
            fontSize: 135,
            bottomOffset: 12,
            textColor: '#FFFF00',
        });

        assert.deepEqual(calls, ['textColor']);
    });
});
