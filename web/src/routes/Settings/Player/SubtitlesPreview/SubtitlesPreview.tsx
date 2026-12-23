// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getSetting, subscribeSettings } from 'stremio/enhancements/config';
import { buildSubtitlePreviewStyle } from 'stremio/enhancements/subtitleStyle/applyCustomSubtitleStyle';
import styles from './SubtitlesPreview.less';

type Props = {
    settings: Settings,
};

const SubtitlesPreview = ({ settings }: Props) => {
    const { t } = useTranslation();
    const [style, setStyle] = useState(() => getSetting('subtitleStyle'));

    useEffect(() => subscribeSettings((next) => setStyle(next.subtitleStyle)), []);

    const { lineStyle, arabicFontFamily } = useMemo(
        () => buildSubtitlePreviewStyle(style, settings),
        [style, settings.subtitlesSize, settings.subtitlesOutlineColor, settings.subtitlesTextColor, settings.subtitlesBackgroundColor, settings.subtitlesBold]
    );

    return (
        <div className={styles['subtitles-preview']} role={'img'} aria-label={t('SETTINGS_SUBTITLES_PREVIEW')}>
            <img
                className={styles['image']}
                src={require('/assets/images/subtitles_preview.jpg')}
                alt={''}
                width={1280}
                height={720}
                decoding={'async'}
                loading={'lazy'}
            />
            <div className={styles['layer']} style={{ bottom: `${settings.subtitlesOffset}%` }}>
                <span className={styles['line']} style={lineStyle}>
                    {t('SETTINGS_SUBTITLES_PREVIEW_TEXT')}<br />
                    <bdi lang="ar" dir="rtl" style={{ fontFamily: arabicFontFamily }}>{t('ENHANCED_ARABIC_SUBTITLE_PREVIEW', { defaultValue: 'هذه معاينة للترجمة' })}</bdi>
                </span>
            </div>
        </div>
    );
};

export default SubtitlesPreview;
