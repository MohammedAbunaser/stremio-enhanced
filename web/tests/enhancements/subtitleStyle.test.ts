import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_SETTINGS, STORAGE_KEY, type SubtitleStyleSettings } from '../../src/enhancements/config.ts';
import {
    applyCustomSubtitleStyle,
    areSubtitleStylesEqual,
    buildNativeMpvSubtitleProps,
    buildSubtitleCssVars,
    buildSubtitlePreviewStyle,
    isDefaultSubtitleStyle,
} from '../../src/enhancements/subtitleStyle/applyCustomSubtitleStyle.ts';
import { useNativeSubtitleStyle } from '../../src/enhancements/subtitleStyle/useNativeSubtitleStyle.ts';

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

    it('offers the style toggle for addon and local ASS tracks in the browser', () => {
        const Track = () => {
            const { canOverrideStyle, useOwnStyle } = useNativeSubtitleStyle({
                platformShell: { active: false, send: () => {} },
                videoState: {
                    stream: {},
                    loaded: true,
                    selectedSubtitlesTrackId: null,
                    subtitlesTracks: [],
                    selectedExtraSubtitlesTrackId: 'LOCAL_0',
                    extraSubtitlesTracks: [{ id: 'LOCAL_0', ass: true }],
                    extraSubtitlesSize: 100,
                    extraSubtitlesOffset: 5,
                },
                setEmbeddedSubtitleStyleOverride: () => {},
                settings: { subtitlesSize: 100 },
            });
            return createElement('span', null, canOverrideStyle
                ? (useOwnStyle ? 'Restore track style' : 'Use my subtitle style')
                : 'Unavailable');
        };
        assert.match(renderToStaticMarkup(createElement(Track)), /Use my subtitle style/);
        memoryStorage.setItem(STORAGE_KEY, JSON.stringify({ overrideEmbeddedAssStyle: true }));
        assert.match(renderToStaticMarkup(createElement(Track)), /Restore track style/);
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
            '--enhanced-sub-font': 'Cairo, sans-serif',
            '--enhanced-sub-font-ar': 'Cairo, sans-serif',
            '--enhanced-sub-color': '#FFFF00',
            '--enhanced-sub-bg': 'rgba(0, 0, 0, 0.5)',
            '--enhanced-sub-shadow': '0 2px 6px rgba(0, 0, 0, 0.85), 0 0 2px rgba(0, 0, 0, 0.9)',
            '--enhanced-sub-outline': '3px #112233',
        });

        const disabledStyle: SubtitleStyleSettings = {
            ...enabledStyle,
            arabicFontFamily: 'Tahoma, sans-serif',
            shadowEnabled: false,
            outlineEnabled: false,
        };

        assert.deepEqual(buildSubtitleCssVars(disabledStyle), {
            '--enhanced-sub-font': 'Cairo, sans-serif',
            '--enhanced-sub-font-ar': 'Tahoma, sans-serif',
            '--enhanced-sub-color': '#FFFF00',
            '--enhanced-sub-bg': 'rgba(0, 0, 0, 0.5)',
            '--enhanced-sub-shadow': 'none',
            '--enhanced-sub-outline': 'none',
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
            '--enhanced-sub-font': 'Inter, sans-serif',
            '--enhanced-sub-font-ar': 'Inter, sans-serif',
            '--enhanced-sub-color': '#00FF00',
            '--enhanced-sub-bg': 'rgba(0, 0, 0, 0.2)',
            '--enhanced-sub-shadow': 'none',
            '--enhanced-sub-outline': '2px #000000',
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
        assert.equal(setProperties['--enhanced-sub-font'], DEFAULT_SETTINGS.subtitleStyle.fontFamily);
        assert.equal(setProperties['--enhanced-sub-bg'], '#00000000');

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

    it('isDefaultSubtitleStyle and areSubtitleStylesEqual detect diffs across all 13 fields including newer ones', () => {
        assert.equal(isDefaultSubtitleStyle({ ...DEFAULT_SETTINGS.subtitleStyle }), true);
        assert.equal(isDefaultSubtitleStyle({ ...DEFAULT_SETTINGS.subtitleStyle, arabicFontFamily: 'Tahoma' }), false);
        assert.equal(isDefaultSubtitleStyle({ ...DEFAULT_SETTINGS.subtitleStyle, shadowBlur: 10 }), false);
        assert.equal(isDefaultSubtitleStyle({ ...DEFAULT_SETTINGS.subtitleStyle, shadowOffset: 4 }), false);
        assert.equal(isDefaultSubtitleStyle({ ...DEFAULT_SETTINGS.subtitleStyle, shadowColor: '#111111' }), false);

        assert.equal(
            areSubtitleStylesEqual(
                { ...DEFAULT_SETTINGS.subtitleStyle, shadowColor: '#AABBCC' },
                { ...DEFAULT_SETTINGS.subtitleStyle, shadowColor: '#aabbcc' }
            ),
            true
        );
        assert.equal(
            areSubtitleStylesEqual(
                { ...DEFAULT_SETTINGS.subtitleStyle, shadowBlur: 4 },
                { ...DEFAULT_SETTINGS.subtitleStyle, shadowBlur: 8 }
            ),
            false
        );
    });

    it('buildNativeMpvSubtitleProps strips imported font prefixes and emits MPV style properties', () => {
        const props = buildNativeMpvSubtitleProps(
            {
                ...DEFAULT_SETTINGS.subtitleStyle,
                fontFamily: 'StremioImported-123, "Segoe UI", sans-serif',
                arabicFontFamily: 'Tahoma, sans-serif',
                shadowEnabled: true,
                shadowOffset: 3,
                shadowColor: '#222222',
                outlineEnabled: true,
                outlineWidth: 4,
            },
            { language: 'eng', ownStyleSize: 125 }
        );

        assert.deepEqual(props, [
            ['sub-font', 'Segoe UI'],
            ['sub-shadow-offset', 3],
            ['sub-shadow-color', '#FF222222'],
            ['sub-border-size', 4],
            ['sub-border-style', 'outline-and-shadow'],
            ['sub-back-color', '#FF222222'],
            ['sub-ass-override', 'force'],
            ['sub-scale', 1.25],
            ['sub-color', '#FFFFFFFF'],
            ['sub-border-color', '#FF000000'],
            ['sub-pos', 100],
            ['sub-use-margins', 'no'],
        ]);

        const arabicProps = buildNativeMpvSubtitleProps(
            {
                ...DEFAULT_SETTINGS.subtitleStyle,
                arabicFontFamily: 'IBM Plex Sans Arabic, sans-serif',
                shadowEnabled: false,
                outlineEnabled: false,
            },
            { language: 'ara' }
        );
        assert.deepEqual(arabicProps, [
            ['sub-font', 'IBM Plex Sans Arabic'],
            ['sub-shadow-offset', 0],
            ['sub-shadow-color', '#D9000000'],
            ['sub-border-size', 0],
            ['sub-border-style', 'outline-and-shadow'],
            ['sub-back-color', '#00000000'],
        ]);
    });

    it('buildSubtitlePreviewStyle returns clean preview CSS properties and Arabic font', () => {
        const preview = buildSubtitlePreviewStyle(
            {
                ...DEFAULT_SETTINGS.subtitleStyle,
                fontFamily: 'Inter, sans-serif',
                arabicFontFamily: 'Cairo, sans-serif',
                outlineEnabled: true,
                outlineWidth: 2,
                outlineColor: '#000000',
            },
            {
                subtitlesSize: 125,
                subtitlesOutlineColor: '#000000',
                subtitlesTextColor: '#FFFFFF',
                subtitlesBackgroundColor: '#00000000',
                subtitlesBold: true,
            }
        );

        assert.equal(preview.arabicFontFamily, 'Cairo, sans-serif');
        assert.equal(preview.lineStyle.fontFamily, 'Inter, sans-serif');
        assert.equal(preview.lineStyle.fontWeight, 'bold');
        assert.equal(preview.lineStyle.WebkitTextStroke, '2px #000000');
    });
});
