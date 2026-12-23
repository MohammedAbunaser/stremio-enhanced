// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './ActionHud.less';

export type ActionHudEventType = 'muted' | 'unmuted' | 'captions-on' | 'captions-off' | 'paused' | 'playing';

export type ActionHudEvent = {
    id: number;
    type: ActionHudEventType;
};

type Props = {
    event: ActionHudEvent | null;
};

const AUTO_DISMISS_MS = 900;
const PLAYBACK_DISMISS_MS = 1020;

const renderIcon = (type: ActionHudEventType) => {
    switch (type) {
        case 'paused':
        case 'playing':
            return (
                <svg className={styles['icon']} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path className={`${styles['playback-shape']} ${styles[type === 'paused' ? 'to-play' : 'to-pause']}`} />
                </svg>
            );
        case 'captions-on':
            return (
                <svg
                    className={styles['icon']}
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                >
                    <rect x="2" y="4" width="20" height="16" rx="3" fill="#ffffff" />
                    <path
                        d="M10.5 9.8A2.2 2.4 0 1 0 10.5 14.2"
                        stroke="#101014"
                        strokeWidth="1.95"
                        strokeLinecap="round"
                    />
                    <path
                        d="M17.7 9.8A2.2 2.4 0 1 0 17.7 14.2"
                        stroke="#101014"
                        strokeWidth="1.95"
                        strokeLinecap="round"
                    />
                </svg>
            );
        case 'captions-off':
            return (
                <svg
                    className={styles['icon']}
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                >
                    <g opacity="0.46">
                        <rect x="2" y="4" width="20" height="16" rx="3" fill="#ffffff" />
                        <path
                            d="M10.5 9.8A2.2 2.4 0 1 0 10.5 14.2"
                            stroke="#101014"
                            strokeWidth="1.95"
                            strokeLinecap="round"
                        />
                        <path
                            d="M17.7 9.8A2.2 2.4 0 1 0 17.7 14.2"
                            stroke="#101014"
                            strokeWidth="1.95"
                            strokeLinecap="round"
                        />
                    </g>
                    <line
                        x1="3.5"
                        y1="20.5"
                        x2="20.5"
                        y2="3.5"
                        stroke="#101014"
                        strokeWidth="4.2"
                        strokeLinecap="round"
                    />
                    <line
                        x1="3.5"
                        y1="20.5"
                        x2="20.5"
                        y2="3.5"
                        stroke="#ffffff"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                    />
                </svg>
            );
        case 'muted':
            return (
                <svg
                    className={styles['icon']}
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                >
                    <path
                        d="M11 5L6 9H2v6h4l5 4V5z"
                        fill="#ffffff"
                        stroke="#ffffff"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <line
                        x1="22"
                        y1="9"
                        x2="16"
                        y2="15"
                        stroke="#ffffff"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                    />
                    <line
                        x1="16"
                        y1="9"
                        x2="22"
                        y2="15"
                        stroke="#ffffff"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                    />
                </svg>
            );
        case 'unmuted':
            return (
                <svg
                    className={styles['icon']}
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                >
                    <path
                        d="M11 5L6 9H2v6h4l5 4V5z"
                        fill="#ffffff"
                        stroke="#ffffff"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <path
                        d="M15.54 8.46a5 5 0 0 1 0 7.07"
                        stroke="#ffffff"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                    />
                    <path
                        d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6"
                        stroke="#ffffff"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                    />
                </svg>
            );
    }
};

const ActionHud = ({ event }: Props) => {
    const { t } = useTranslation();
    const [dismissedId, setDismissedId] = useState<number | null>(null);
    const eventId = event?.id ?? null;
    const isPlayback = event?.type === 'paused' || event?.type === 'playing';

    useEffect(() => {
        if (eventId === null) {
            return;
        }

        const timerId = globalThis.setTimeout(() => {
            setDismissedId(eventId);
        }, isPlayback ? PLAYBACK_DISMISS_MS : AUTO_DISMISS_MS);

        return () => {
            globalThis.clearTimeout(timerId);
        };
    }, [eventId, isPlayback]);

    if (!event || dismissedId === event.id) {
        return null;
    }

    const label = (() => {
        switch (event.type) {
            case 'paused':
                return t('ENHANCED_PAUSED_LABEL', { defaultValue: 'Paused' });
            case 'playing':
                return t('ENHANCED_PLAYING_LABEL', { defaultValue: 'Playing' });
            case 'captions-on':
                return t('ENHANCED_HUD_SUBTITLES_ON', { defaultValue: 'Subtitles On' });
            case 'captions-off':
                return t('ENHANCED_HUD_SUBTITLES_OFF', { defaultValue: 'Subtitles Off' });
            case 'muted':
                return t('ENHANCED_HUD_MUTED', { defaultValue: 'Muted' });
            case 'unmuted':
                return t('ENHANCED_HUD_UNMUTED', { defaultValue: 'Unmuted' });
        }
    })();

    return (
        <div key={event.id} className={isPlayback ? styles['action-hud'] + ' ' + styles['playback'] : styles['action-hud']} role="status" aria-live="polite">
            <div className={styles['circle']}>
                {renderIcon(event.type)}
            </div>
            <span className={styles['label']}>{label}</span>
        </div>
    );
};

export default ActionHud;
