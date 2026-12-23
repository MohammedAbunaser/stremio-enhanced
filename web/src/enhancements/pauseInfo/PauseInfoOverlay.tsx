// Copyright (C) 2017-2026 Smart code 203358507

import React, { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './PauseInfoOverlay.less';

const PAUSE_IDLE_DELAY_MS = 6000;

type MetaLike = {
    name?: string | null;
    logo?: string | null;
    description?: string | null;
    releaseInfo?: string | null;
    released?: Date | string | null;
};

type VideoLike = {
    title?: string | null;
    name?: string | null;
    overview?: string | null;
    description?: string | null;
    season?: number | null;
    episode?: number | null;
};

type SeriesInfoLike = {
    season?: number | null;
    episode?: number | null;
};

type Props = {
    paused: boolean | null;
    disabled: boolean;
    metaItem: MetaLike | null;
    video: VideoLike | null;
    seriesInfo: SeriesInfoLike | null;
    title: string | null;
    timeMs: number | null;
    durationMs: number | null;
};

const extractYear = (metaItem: MetaLike | null): string | null => {
    if (!metaItem) return null;
    if (typeof metaItem.releaseInfo === 'string') {
        const m = /\b(19|20)\d{2}\b/.exec(metaItem.releaseInfo);
        if (m) return m[0];
    }
    if (metaItem.released instanceof Date && !Number.isNaN(metaItem.released.getTime())) {
        return String(metaItem.released.getUTCFullYear());
    }
    if (typeof metaItem.released === 'string') {
        const m = /\b(19|20)\d{2}\b/.exec(metaItem.released);
        if (m) return m[0];
    }
    return null;
};

const formatRemaining = (timeMs: number | null, durationMs: number | null): string | null => {
    if (typeof timeMs !== 'number' || typeof durationMs !== 'number' || durationMs <= 0) {
        return null;
    }
    const leftMin = Math.max(1, Math.ceil((durationMs - timeMs) / 60000));
    if (leftMin >= 60) {
        const h = Math.floor(leftMin / 60);
        const m = leftMin % 60;
        return m > 0 ? `${h}h ${m}m left` : `${h}h left`;
    }
    return `${leftMin}m left`;
};

const PauseInfoOverlay = memo(({
    paused,
    disabled,
    metaItem,
    video,
    seriesInfo,
    title,
    timeMs,
    durationMs,
}: Props) => {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(false);
    const [failedLogo, setFailedLogo] = useState<string | null>(null);

    useEffect(() => {
        if (paused !== true || disabled) {
            setVisible(false);
            return;
        }

        let timerId: ReturnType<typeof setTimeout> | null = null;
        const schedule = () => {
            setVisible(false);
            if (timerId !== null) clearTimeout(timerId);
            timerId = setTimeout(() => {
                timerId = null;
                setVisible(true);
            }, PAUSE_IDLE_DELAY_MS);
        };

        schedule();
        window.addEventListener('pointermove', schedule, { passive: true });
        window.addEventListener('pointerdown', schedule, { passive: true });
        window.addEventListener('keydown', schedule, { passive: true });

        return () => {
            if (timerId !== null) clearTimeout(timerId);
            window.removeEventListener('pointermove', schedule);
            window.removeEventListener('pointerdown', schedule);
            window.removeEventListener('keydown', schedule);
        };
    }, [paused, disabled]);

    if (!visible) {
        return null;
    }

    const showTitle = (metaItem?.name || title || '').trim();
    if (!showTitle) {
        return null;
    }
    const logo = metaItem?.logo?.trim();

    const season = typeof video?.season === 'number' ? video.season : (typeof seriesInfo?.season === 'number' ? seriesInfo.season : null);
    const episode = typeof video?.episode === 'number' ? video.episode : (typeof seriesInfo?.episode === 'number' ? seriesInfo.episode : null);
    const episodeTitle = (video?.title || video?.name || '').trim();
    const year = extractYear(metaItem);
    const remaining = formatRemaining(timeMs, durationMs);
    const synopsis = (video?.overview || video?.description || metaItem?.description || '').trim();

    const metaSegments: string[] = [];
    if (season !== null && episode !== null) {
        metaSegments.push(`S${season} E${episode}`);
    } else if (episode !== null) {
        metaSegments.push(`E${episode}`);
    }
    if (episodeTitle && episodeTitle.toLowerCase() !== showTitle.toLowerCase()) {
        metaSegments.push(episodeTitle);
    }
    if (year) {
        metaSegments.push(year);
    }
    if (remaining) {
        metaSegments.push(remaining);
    }

    return (
        <aside className={styles['pause-info-overlay']} aria-live="polite">
            <div className={styles['content']}>
                <h2 className={styles['show-title']}>
                    {logo && logo !== failedLogo ? (
                        <img
                            className={styles['title-logo']}
                            src={logo}
                            alt={showTitle}
                            onError={() => setFailedLogo(logo)}
                        />
                    ) : showTitle}
                </h2>
                {metaSegments.length > 0 && (
                    <div className={styles['episode-meta']}>{metaSegments.join(' · ')}</div>
                )}
                {synopsis && (
                    <p className={styles['synopsis']}>{synopsis}</p>
                )}
                <div className={styles['status']}>
                    {t('ENHANCED_PAUSED_LABEL', { defaultValue: 'Paused' })}
                </div>
            </div>
        </aside>
    );
});

PauseInfoOverlay.displayName = 'PauseInfoOverlay';

export default PauseInfoOverlay;
