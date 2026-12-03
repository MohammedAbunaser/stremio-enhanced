// Copyright (C) 2017-2026 Smart code 203358507

import { DEFAULT_SETTINGS, getSetting, type SubtitleStyleSettings } from '../config.ts';

const DEFAULT_SUBTITLE_SHADOW = '0 2px 6px rgba(0, 0, 0, 0.85), 0 0 2px rgba(0, 0, 0, 0.9)';
const SHADOW_OUTLINE_COLOR = '#000000CC';
const TRANSPARENT_OUTLINE_COLOR = '#00000000';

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

const isDefaultSubtitleStyle = (style: SubtitleStyleSettings): boolean => {
    const def = DEFAULT_SETTINGS.subtitleStyle;
    return (
        style.fontFamily === def.fontFamily &&
        style.fontSize === def.fontSize &&
        normalizeColor(style.textColor) === normalizeColor(def.textColor) &&
        style.shadowEnabled === def.shadowEnabled &&
        style.outlineEnabled === def.outlineEnabled &&
        style.outlineWidth === def.outlineWidth &&
        normalizeColor(style.outlineColor) === normalizeColor(def.outlineColor) &&
        normalizeColor(style.backgroundColor) === normalizeColor(def.backgroundColor) &&
        style.bottomOffset === def.bottomOffset
    );
};

export const buildSubtitleCssVars = (style: SubtitleStyleSettings): Record<string, string> => ({
    '--nuvio-sub-font': style.fontFamily,
    '--nuvio-sub-color': style.textColor,
    '--nuvio-sub-bg': style.backgroundColor,
    '--nuvio-sub-shadow': style.shadowEnabled ? DEFAULT_SUBTITLE_SHADOW : 'none',
    '--nuvio-sub-outline': style.outlineEnabled ? `${style.outlineWidth}px ${style.outlineColor}` : 'none',
});

export const applyCustomSubtitleStyle = (
    video: SubtitleVideoTargets,
    style?: SubtitleStyleSettings
): void => {
    const resolvedStyle = style ?? getSetting('subtitleStyle');
    const cssVars = buildSubtitleCssVars(resolvedStyle);

    if (typeof document !== 'undefined' && document.documentElement?.style?.setProperty) {
        for (const [name, value] of Object.entries(cssVars)) {
            document.documentElement.style.setProperty(name, value);
        }
    }

    const def = DEFAULT_SETTINGS.subtitleStyle;
    const isCustomized = !isDefaultSubtitleStyle(resolvedStyle);
    if (!video || !isCustomized) {
        return;
    }

    const assActive = Boolean(video.assSubtitlesStylingActive || video.state?.assSubtitlesStylingActive);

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
        normalizeColor(resolvedStyle.outlineColor) !== normalizeColor(def.outlineColor);
    if (outlineCustomized && typeof video.setSubtitlesOutlineColor === 'function') {
        const outlineColor = resolvedStyle.outlineEnabled
            ? resolvedStyle.outlineColor
            : resolvedStyle.shadowEnabled
                ? SHADOW_OUTLINE_COLOR
                : TRANSPARENT_OUTLINE_COLOR;
        video.setSubtitlesOutlineColor(outlineColor);
    }
};
