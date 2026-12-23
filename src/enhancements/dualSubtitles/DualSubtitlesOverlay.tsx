// Copyright (C) 2017-2026 Smart code 203358507

import React, { memo } from 'react';
import type { SubtitleCue } from './parseSubtitleCues';
import styles from './DualSubtitlesOverlay.less';

const RTL_CHAR_RE = /[\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const ARABIC_LANG_RE = /^(ar|ara|arb|arabic)(?:$|[-_])/i;

type Props = {
    cues: readonly SubtitleCue[];
    lang?: string | null;
    fontSizePercent?: number | null;
    sizeScalePercent?: number | null;
    topOffsetPercent?: number | null;
    textColor?: string | null;
    backgroundColor?: string | null;
};

const isTransparentColor = (color: string | null | undefined): boolean => {
    if (!color) return true;
    const trimmed = color.trim().toLowerCase();
    if (trimmed === 'transparent' || trimmed === 'rgba(0,0,0,0)' || trimmed === 'rgba(0, 0, 0, 0)') {
        return true;
    }
    return /^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/i.test(trimmed);
};

const DualSubtitlesOverlay = memo(({
    cues,
    lang,
    fontSizePercent,
    sizeScalePercent,
    topOffsetPercent,
    textColor,
    backgroundColor,
}: Props) => {
    if (!cues || cues.length === 0) {
        return null;
    }

    const screen720pMultiplier = typeof window !== 'undefined' && (window as unknown as { screen720p?: boolean }).screen720p ? 1.538 : 1;
    const primarySizeVmin = Math.max(2, Math.floor(((fontSizePercent ?? 100) / 25) * screen720pMultiplier));
    const scaleRatio = typeof sizeScalePercent === 'number' && Number.isFinite(sizeScalePercent)
        ? Math.max(0.5, Math.min(1.5, sizeScalePercent / 100))
        : 0.88;
    const fontSize = `${(primarySizeVmin * scaleRatio).toFixed(2)}vmin`;
    const topPercent = typeof topOffsetPercent === 'number' && Number.isFinite(topOffsetPercent)
        ? Math.max(1, Math.min(40, topOffsetPercent))
        : 4;
    const isArabicTrack = typeof lang === 'string' && ARABIC_LANG_RE.test(lang.trim());
    const segBg = isTransparentColor(backgroundColor) ? 'rgba(8, 8, 8, 0.72)' : backgroundColor!;
    const color = textColor && textColor.trim() ? textColor : '#f3f6ff';

    return (
        <div
            className={styles['dual-subtitles-overlay']}
            style={{ top: `calc(${topPercent}% + var(--safe-area-inset-top))` }}
            aria-live={'off'}
        >
            {cues.map((cue) => {
                const isRtl = isArabicTrack || RTL_CHAR_RE.test(cue.text);
                return (
                    <div
                        key={`${cue.startMs}-${cue.text}`}
                        dir={isRtl ? 'rtl' : 'ltr'}
                        className={`${styles['cue']} stremio-sub-cue-animated`}
                        style={{
                            fontSize,
                            color,
                            direction: isRtl ? 'rtl' : 'ltr',
                            unicodeBidi: 'isolate',
                            fontFamily: isRtl
                                ? 'var(--enhanced-sub-font-ar, var(--enhanced-sub-font))'
                                : 'var(--enhanced-sub-font)',
                        }}
                    >
                        {cue.text.split('\n').filter((line) => line.length > 0).map((line, idx) => (
                            <span key={idx} className={'stremio-sub-cue-line'}>
                                <span
                                    className={isRtl ? 'stremio-sub-cue-segment stremio-sub-cue-segment-rtl' : 'stremio-sub-cue-segment'}
                                    style={{ backgroundColor: segBg }}
                                >
                                    {line}
                                </span>
                            </span>
                        ))}
                    </div>
                );
            })}
        </div>
    );
});

DualSubtitlesOverlay.displayName = 'DualSubtitlesOverlay';

export default DualSubtitlesOverlay;
