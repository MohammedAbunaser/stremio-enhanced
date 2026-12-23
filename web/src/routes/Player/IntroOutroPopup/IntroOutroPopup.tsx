// Copyright (C) 2017-2026 Smart code 203358507

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Icon from '@stremio/stremio-icons/react';
import { Button } from 'stremio/components';
import classNames from 'classnames';
import styles from './IntroOutroPopup.less';

type IntroOutro = 'intro' | 'recap' | 'outro' | 'postCredits';

const AUTO_HIDE_MS = 6500;
const REHIDE_AFTER_LEAVE_MS = 3500;

type Props = {
    onClick: () => void,
    onDismiss?: () => void,
    className?: string,
    type: IntroOutro,
    label?: string,
    segmentKey?: string | null,
    overlayHidden?: boolean,
};

const IntroOutroPopup = ({
    className,
    onClick,
    onDismiss,
    type,
    label,
    segmentKey = null,
    overlayHidden = true,
}: Props) => {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(true);
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [timerKey, setTimerKey] = useState(0);
    const interactedRef = useRef(false);

    useEffect(() => {
        interactedRef.current = false;
        setVisible(true);
        setTimerKey((prev) => prev + 1);
    }, [segmentKey]);

    useEffect(() => {
        if (!overlayHidden || hovered || focused) {
            setVisible(true);
            return;
        }
        if (!visible) {
            return;
        }
        const delayMs = interactedRef.current ? REHIDE_AFTER_LEAVE_MS : AUTO_HIDE_MS;
        const timer = globalThis.setTimeout(() => {
            setVisible(false);
        }, delayMs);
        return () => globalThis.clearTimeout(timer);
    }, [overlayHidden, hovered, focused, visible, timerKey]);

    const onMouseEnter = useCallback(() => {
        setHovered(true);
        setVisible(true);
    }, []);

    const onMouseLeave = useCallback(() => {
        interactedRef.current = true;
        setHovered(false);
        setTimerKey((prev) => prev + 1);
    }, []);

    const onKeyDown = useCallback((event: React.KeyboardEvent) => {
        if (event.key === 'Escape' && visible && onDismiss) {
            event.preventDefault();
            event.stopPropagation();
            onDismiss();
        }
    }, [visible, onDismiss]);

    const buttonLabel = useMemo(() => {
        if (label) {
            return label;
        }
        switch (type) {
            case 'intro':
                return t('PLAYER_SKIP_INTRO');
            case 'recap':
                return t('PLAYER_SKIP_RECAP', { defaultValue: 'Skip Recap' });
            case 'postCredits':
                return t('PLAYER_SKIP_POST_CREDITS', { defaultValue: 'Skip to Post-Credits' });
            case 'outro':
            default:
                return t('PLAYER_SKIP_OUTRO');
        }
    }, [label, type, t]);

    const timerDurationMs = interactedRef.current ? REHIDE_AFTER_LEAVE_MS : AUTO_HIDE_MS;
    const timerPaused = !overlayHidden || hovered || focused || !visible;

    return (
        <div
            className={classNames(
                className,
                styles['intro-outro-zone'],
                { [styles['controls-visible']]: !overlayHidden }
            )}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            <Button
                className={classNames(styles['intro-outro-button'], { [styles['hidden']]: !visible })}
                tabIndex={visible ? 0 : -1}
                aria-hidden={!visible}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onKeyDown={onKeyDown}
                onClick={onClick}
            >
                <Icon className={styles['icon']} name={'skip-forward'} />
                <span className={styles['label']}>{buttonLabel}</span>
                {visible && (
                    <span
                        key={timerKey}
                        className={classNames(styles['timer-bar'], { [styles['paused']]: timerPaused })}
                        style={{ animationDuration: `${timerDurationMs}ms` }}
                        aria-hidden={'true'}
                    />
                )}
            </Button>
        </div>
    );
};

export default IntroOutroPopup;
