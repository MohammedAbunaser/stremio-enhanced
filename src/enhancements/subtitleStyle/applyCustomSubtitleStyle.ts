// Copyright (C) 2017-2026 Smart code 203358507

import { getSetting, type SubtitleStyleSettings } from '../config.ts';

const DEFAULT_SUBTITLE_SHADOW = '0 2px 6px rgba(0, 0, 0, 0.85), 0 0 2px rgba(0, 0, 0, 0.9)';
const TRANSPARENT_OUTLINE_COLOR = '#00000000';

export type SubtitleVideoTargets = {
    setSubtitlesSize?: (size: number) => void;
    setSubtitlesOffset?: (offset: number) => void;
    setSubtitlesTextColor?: (color: string) => void;
    setSubtitlesBackgroundColor?: (color: string) => void;
    setSubtitlesOutlineColor?: (color: string) => void;
} | null | undefined;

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

    if (!video) {
        return;
    }

    if (typeof video.setSubtitlesSize === 'function') {
        video.setSubtitlesSize(resolvedStyle.fontSize);
    }
    if (typeof video.setSubtitlesOffset === 'function') {
        video.setSubtitlesOffset(resolvedStyle.bottomOffset);
    }
    if (typeof video.setSubtitlesTextColor === 'function') {
        video.setSubtitlesTextColor(resolvedStyle.textColor);
    }
    if (typeof video.setSubtitlesBackgroundColor === 'function') {
        video.setSubtitlesBackgroundColor(resolvedStyle.backgroundColor);
    }
    if (typeof video.setSubtitlesOutlineColor === 'function') {
        video.setSubtitlesOutlineColor(
            resolvedStyle.outlineEnabled ? resolvedStyle.outlineColor : TRANSPARENT_OUTLINE_COLOR
        );
    }
};
