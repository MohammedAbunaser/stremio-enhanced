// Copyright (C) 2017-2025 Smart code 203358507

import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import Icon from '@stremio/stremio-icons/react';
import { Button } from 'stremio/components';
import classNames from 'classnames';
import styles from './IntroOutroPopup.less';

type IntroOutro = 'intro' | 'recap' | 'outro' | 'postCredits';

type Props = {
    onClick: () => void,
    onDismiss: () => void,
    className?: string,
    type: IntroOutro,
    label?: string,
};

const IntroOutroPopup = ({ className, onClick, onDismiss, type, label }: Props) => {
    const { t } = useTranslation();

    const buttonLabel = useMemo(() => {
        if (label) {
            return label;
        }
        switch (type) {
            case 'intro':
                return t('PLAYER_SKIP_INTRO');
            case 'recap':
                return 'Skip Recap';
            case 'postCredits':
                return 'Skip to Post-Credits';
            case 'outro':
            default:
                return t('PLAYER_SKIP_OUTRO');
        }
    }, [label, type, t]);

    return (
        <div className={classNames(className, styles['intro-outro-popup'])}>
            <Button className={styles['intro-outro-button']} tabIndex={-1} onClick={onDismiss}>
                <div className={styles['label']}>{ t('PLAYER_NEXT_VIDEO_BUTTON_DISMISS') }</div>
            </Button>
            <Button className={styles['intro-outro-button']} tabIndex={-1} onClick={onClick}>
                <Icon className={styles['icon']} name={'skip-forward'} />
                <div className={styles['label']}>
                    {buttonLabel}
                </div>
            </Button>
        </div>
    );
};

export default IntroOutroPopup;
