// Copyright (C) 2017-2026 Smart code 203358507

import React from 'react';
import styles from './ProgressPill.less';

type Props = {
    visible: boolean;
    time: number | null;
    duration: number | null;
};

const formatTime = (ms: number): string => {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
};

const ProgressPill = ({ visible, time, duration }: Props) => {
    if (!visible || time === null || !Number.isFinite(time)) {
        return null;
    }

    const hasDuration = duration !== null && Number.isFinite(duration) && duration > 0;
    const clampedTime = hasDuration ? Math.min(Math.max(0, time), duration) : Math.max(0, time);
    const ratio = hasDuration ? clampedTime / duration : 0;
    const remainingMs = hasDuration ? Math.max(0, duration - clampedTime) : null;

    return (
        <div className={styles['progress-pill']} role="status" aria-live="polite">
            <div className={styles['row']}>
                <span className={styles['elapsed']}>{formatTime(clampedTime)}</span>
                {hasDuration ? (
                    <>
                        <span className={styles['sep']}>/</span>
                        <span className={styles['duration']}>{formatTime(duration)}</span>
                        <span className={styles['dot']} aria-hidden="true">·</span>
                        <span className={styles['remaining']}>-{formatTime(remainingMs!)}</span>
                    </>
                ) : null}
            </div>
            {hasDuration ? (
                <div className={styles['track']} aria-hidden="true">
                    <div
                        className={styles['fill']}
                        style={{ transform: `scaleX(${ratio.toFixed(4)})` }}
                    />
                </div>
            ) : null}
        </div>
    );
};

export default ProgressPill;
