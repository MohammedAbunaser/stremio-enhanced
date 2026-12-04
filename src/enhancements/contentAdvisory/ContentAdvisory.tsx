// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect, useState } from 'react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ContentAdvisoryData } from './fetchContentAdvisory.ts';
import styles from './ContentAdvisory.less';

export type ContentAdvisoryProps = {
    data: ContentAdvisoryData | null;
    onExited?: () => void;
};

const DISPLAY_DURATION_MS = 6000;
const FADE_OUT_DURATION_MS = 700;

const ContentAdvisory = ({ data, onExited }: ContentAdvisoryProps) => {
    const { t } = useTranslation();
    const [phase, setPhase] = useState<'visible' | 'exiting' | 'unmounted'>('visible');

    useEffect(() => {
        if (!data) {
            return;
        }

        setPhase('visible');

        const fadeTimer = globalThis.setTimeout(() => {
            setPhase('exiting');
        }, DISPLAY_DURATION_MS);

        const unmountTimer = globalThis.setTimeout(() => {
            setPhase('unmounted');
            onExited?.();
        }, DISPLAY_DURATION_MS + FADE_OUT_DURATION_MS);

        return () => {
            globalThis.clearTimeout(fadeTimer);
            globalThis.clearTimeout(unmountTimer);
        };
    }, [data, onExited]);

    if (!data || phase === 'unmounted') {
        return null;
    }

    return (
        <div
            className={classNames(styles['content-advisory'], {
                [styles['exiting']]: phase === 'exiting',
            })}
            role="status"
            aria-live="polite"
        >
            <div className={styles['accent-bar']} aria-hidden="true" />
            <div className={styles['text']}>
                <div className={styles['rating']}>
                    {t('NUVIO_RATED', { defaultValue: 'Rated {{rating}}', rating: data.rating })}
                </div>
                {data.descriptors.length > 0 && (
                    <div className={styles['descriptors']}>
                        {data.descriptors.join(', ')}
                    </div>
                )}
            </div>
        </div>
    );
};

export default ContentAdvisory;
