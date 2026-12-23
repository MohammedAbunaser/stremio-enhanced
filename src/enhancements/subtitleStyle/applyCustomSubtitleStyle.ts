// Copyright (C) 2017-2026 Smart code 203358507

import type { CSSProperties } from 'react';
import { DEFAULT_SETTINGS, getSetting, type SubtitleStyleSettings } from '../config.ts';
import { loadImportedSubtitleFont } from './subtitleFonts.ts';

const DEFAULT_SUBTITLE_SHADOW = '0 2px 6px rgba(0, 0, 0, 0.85), 0 0 2px rgba(0, 0, 0, 0.9)';
const SHADOW_OUTLINE_COLOR = '#000000CC';
const TRANSPARENT_OUTLINE_COLOR = '#00000000';

export const subtitleFontForLanguage = (style: SubtitleStyleSettings, language?: string | null) =>
    /^(?:ar|ara|arb|arabic)(?:$|[-_])/i.test(language ?? '') ? style.arabicFontFamily || style.fontFamily : style.fontFamily;

export type SubtitleVideoTargets = {
    assSubtitlesStylingActive?: boolean;
    state?: {
        assSubtitlesStylingActive?: boolean;
    } | null;
    setSubtitlesSize?: (size: number) => void;
    setSubtitlesOffset?: (offset: number) => void;
    setSubtitlesTextColor?: (color: string) => void;
    setSubtitlesBackgroundColor?: (color: string) => void;
    setSubtitlesOutlineColor?: (color: string) => void;
} | null | undefined;

const normalizeColor = (color: string): string => {
    const normalized = color.trim().toLowerCase().replace(/\s+/g, '');
    if (normalized === 'transparent' || normalized === 'rgba(0,0,0,0)') {
        return '#00000000';
    }
    return normalized;
};

const normalizeOptionalColor = (color?: string): string => (
    typeof color === 'string' && color.trim().length > 0 ? normalizeColor(color) : ''
);

export const areSubtitleStylesEqual = (
    a: SubtitleStyleSettings,
    b: SubtitleStyleSettings
): boolean => (
    a.fontFamily === b.fontFamily &&
    (a.arabicFontFamily || '') === (b.arabicFontFamily || '') &&
    a.fontSize === b.fontSize &&
    normalizeColor(a.textColor) === normalizeColor(b.textColor) &&
    a.shadowEnabled === b.shadowEnabled &&
    (a.shadowBlur ?? undefined) === (b.shadowBlur ?? undefined) &&
    (a.shadowOffset ?? undefined) === (b.shadowOffset ?? undefined) &&
    normalizeOptionalColor(a.shadowColor) === normalizeOptionalColor(b.shadowColor) &&
    a.outlineEnabled === b.outlineEnabled &&
    a.outlineWidth === b.outlineWidth &&
    normalizeColor(a.outlineColor) === normalizeColor(b.outlineColor) &&
    normalizeColor(a.backgroundColor) === normalizeColor(b.backgroundColor) &&
    a.bottomOffset === b.bottomOffset
);

export const isDefaultSubtitleStyle = (style: SubtitleStyleSettings): boolean => (
    areSubtitleStylesEqual(style, DEFAULT_SETTINGS.subtitleStyle)
);

export const buildSubtitleCssVars = (style: SubtitleStyleSettings): Record<string, string> => ({
    '--enhanced-sub-font': style.fontFamily,
    '--enhanced-sub-font-ar': subtitleFontForLanguage(style, 'ara'),
    '--enhanced-sub-color': style.textColor,
    '--enhanced-sub-bg': style.backgroundColor,
    '--enhanced-sub-shadow': style.shadowEnabled ? (style.shadowBlur !== undefined || style.shadowOffset !== undefined || style.shadowColor
        ? `0 ${style.shadowOffset ?? 2}px ${style.shadowBlur ?? 6}px ${style.shadowColor ?? '#000000d9'}`
        : DEFAULT_SUBTITLE_SHADOW) : 'none',
    '--enhanced-sub-outline': style.outlineEnabled ? `${style.outlineWidth}px ${style.outlineColor}` : 'none',
});

export type PreviewStremioSettings = {
    subtitlesSize: number;
    subtitlesOutlineColor: string;
    subtitlesTextColor: string;
    subtitlesBackgroundColor: string;
    subtitlesBold: boolean;
};

export const buildSubtitlePreviewStyle = (
    enhancedStyle: SubtitleStyleSettings,
    stremioSettings: PreviewStremioSettings
): { lineStyle: CSSProperties; arabicFontFamily: string } => {
    const cssVars = buildSubtitleCssVars(enhancedStyle);
    return {
        lineStyle: {
            fontFamily: cssVars['--enhanced-sub-font'],
            textShadow: cssVars['--enhanced-sub-shadow'],
            WebkitTextStroke: cssVars['--enhanced-sub-outline'],
            paintOrder: 'stroke fill',
            '--size': Math.floor(stremioSettings.subtitlesSize / 25),
            '--outline': stremioSettings.subtitlesOutlineColor,
            color: stremioSettings.subtitlesTextColor,
            backgroundColor: stremioSettings.subtitlesBackgroundColor,
            fontWeight: stremioSettings.subtitlesBold ? 'bold' : 'normal',
        } as CSSProperties,
        arabicFontFamily: cssVars['--enhanced-sub-font-ar'],
    };
};

export const cssColorToMpvColor = (color?: string | null): string | null => {
    if (typeof color !== 'string') return null;
    const trimmed = color.trim().toLowerCase();
    if (!trimmed) return null;
    if (trimmed === 'transparent' || trimmed === 'rgba(0,0,0,0)') return '#00000000';
    const hex6 = /^#([0-9a-f]{6})$/.exec(trimmed);
    if (hex6) return `#FF${hex6[1].toUpperCase()}`;
    const hex8 = /^#([0-9a-f]{6})([0-9a-f]{2})$/.exec(trimmed);
    if (hex8) return `#${hex8[2].toUpperCase()}${hex8[1].toUpperCase()}`;
    const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(trimmed);
    if (hex3) return `#FF${(hex3[1] + hex3[1] + hex3[2] + hex3[2] + hex3[3] + hex3[3]).toUpperCase()}`;
    return color.trim();
};

export type NativeMpvStremioSettings = {
    subtitlesSize?: number;
    subtitlesOffset?: number;
    subtitlesTextColor?: string;
    subtitlesBackgroundColor?: string;
    subtitlesOutlineColor?: string;
    subtitlesBold?: boolean;
};

export const buildNativeMpvSubtitleProps = (
    style: SubtitleStyleSettings,
    {
        language = null,
        ownStyleSize = null,
        overrideFontName = null,
        fontsDir = null,
        stremioSettings = null,
    }: {
        language?: string | null;
        ownStyleSize?: number | null;
        overrideFontName?: string | null;
        fontsDir?: string | null;
        stremioSettings?: NativeMpvStremioSettings | null;
    } = {}
): [string, string | number][] => {
    const selectedFont = subtitleFontForLanguage(style, language);
    const family = selectedFont
        .split(',')
        .find((name) => !name.trim().startsWith('StremioImported-'));
    const fontName = (typeof overrideFontName === 'string' && overrideFontName.trim())
        ? overrideFontName.trim()
        : (family?.trim().replace(/^['"]|['"]$/g, '') || 'sans-serif');

    const props: [string, string | number][] = [];
    if (typeof fontsDir === 'string' && fontsDir.trim()) {
        props.push(['sub-fonts-dir', fontsDir.trim()]);
    }

    const effectiveBg = cssColorToMpvColor(stremioSettings?.subtitlesBackgroundColor ?? style.backgroundColor) ?? '#00000000';
    const hasVisibleBg = effectiveBg !== '#00000000';
    const shadowMpvColor = cssColorToMpvColor(style.shadowColor ?? '#000000d9') ?? '#D9000000';

    props.push(
        ['sub-font', fontName],
        ['sub-shadow-offset', style.shadowEnabled ? (style.shadowOffset ?? 2) : 0],
        ['sub-shadow-color', shadowMpvColor],
        ['sub-border-size', style.outlineEnabled ? style.outlineWidth : 0],
    );

    if (typeof stremioSettings?.subtitlesBold === 'boolean') {
        props.push(['sub-bold', stremioSettings.subtitlesBold ? 'yes' : 'no']);
    }

    if (hasVisibleBg) {
        props.push(['sub-border-style', 'background-box']);
        props.push(['sub-back-color', effectiveBg]);
    } else if (style.shadowEnabled) {
        props.push(['sub-border-style', 'outline-and-shadow']);
        props.push(['sub-back-color', shadowMpvColor]);
    } else {
        props.push(['sub-border-style', 'outline-and-shadow']);
        props.push(['sub-back-color', '#00000000']);
    }

    if (typeof ownStyleSize === 'number' && Number.isFinite(ownStyleSize)) {
        props.push(['sub-ass-override', 'force']);
        props.push(['sub-scale', ownStyleSize / 100]);
        const textColor = cssColorToMpvColor(stremioSettings?.subtitlesTextColor ?? style.textColor) ?? '#FFFFFFFF';
        props.push(['sub-color', textColor]);
        const borderColor = cssColorToMpvColor(stremioSettings?.subtitlesOutlineColor ?? style.outlineColor) ?? '#FF000000';
        props.push(['sub-border-color', borderColor]);
        const offset = typeof stremioSettings?.subtitlesOffset === 'number'
            ? stremioSettings.subtitlesOffset
            : (typeof style.bottomOffset === 'number' ? style.bottomOffset : 5);
        props.push(['sub-pos', Math.max(50, Math.min(100, 100 - offset))]);
        props.push(['sub-use-margins', 'no']);
    }

    return props;
};

export const applyCustomSubtitleStyle = (
    video: SubtitleVideoTargets,
    style?: SubtitleStyleSettings
): void => {
    const resolvedStyle = style ?? getSetting('subtitleStyle');
    const cssVars = buildSubtitleCssVars(resolvedStyle);

    if (typeof document !== 'undefined' && document.documentElement?.style?.setProperty) {
        void loadImportedSubtitleFont(resolvedStyle.fontFamily).catch(() => undefined);
        const arabicFont = cssVars['--enhanced-sub-font-ar'];
        if (arabicFont !== resolvedStyle.fontFamily) void loadImportedSubtitleFont(arabicFont).catch(() => undefined);
        for (const [name, value] of Object.entries(cssVars)) {
            document.documentElement.style.setProperty(name, value);
        }
    }

    const def = DEFAULT_SETTINGS.subtitleStyle;
    const isCustomized = !isDefaultSubtitleStyle(resolvedStyle);
    if (!video || !isCustomized) {
        return;
    }

    const overrideEmbeddedAss = getSetting('overrideEmbeddedAssStyle');
    const assActive = !overrideEmbeddedAss && Boolean(video.assSubtitlesStylingActive || video.state?.assSubtitlesStylingActive);

    if (!assActive && resolvedStyle.fontSize !== def.fontSize && typeof video.setSubtitlesSize === 'function') {
        video.setSubtitlesSize(resolvedStyle.fontSize);
    }
    if (!assActive && resolvedStyle.bottomOffset !== def.bottomOffset && typeof video.setSubtitlesOffset === 'function') {
        video.setSubtitlesOffset(resolvedStyle.bottomOffset);
    }
    if (normalizeColor(resolvedStyle.textColor) !== normalizeColor(def.textColor) && typeof video.setSubtitlesTextColor === 'function') {
        video.setSubtitlesTextColor(resolvedStyle.textColor);
    }
    if (normalizeColor(resolvedStyle.backgroundColor) !== normalizeColor(def.backgroundColor) && typeof video.setSubtitlesBackgroundColor === 'function') {
        video.setSubtitlesBackgroundColor(resolvedStyle.backgroundColor);
    }
    const outlineCustomized =
        resolvedStyle.outlineEnabled !== def.outlineEnabled ||
        resolvedStyle.shadowEnabled !== def.shadowEnabled ||
        normalizeColor(resolvedStyle.outlineColor) !== normalizeColor(def.outlineColor) ||
        resolvedStyle.outlineWidth !== def.outlineWidth ||
        (resolvedStyle.shadowOffset ?? undefined) !== (def.shadowOffset ?? undefined) ||
        normalizeOptionalColor(resolvedStyle.shadowColor) !== normalizeOptionalColor(def.shadowColor);
    if (outlineCustomized && typeof video.setSubtitlesOutlineColor === 'function') {
        const outlineColor = resolvedStyle.outlineEnabled
            ? resolvedStyle.outlineColor
            : resolvedStyle.shadowEnabled
                ? SHADOW_OUTLINE_COLOR
                : TRANSPARENT_OUTLINE_COLOR;
        video.setSubtitlesOutlineColor(outlineColor);
    }
};
