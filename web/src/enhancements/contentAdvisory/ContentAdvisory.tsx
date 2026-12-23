// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import classNames from 'classnames';
import { hasAllAgesRating, isMatureRating, isTeenRating, itemsFromDescriptors } from './advisoryTags.mjs';
import type { AdvisorySeverity, ContentAdvisoryData, ContentAdvisoryItem } from './fetchContentAdvisory.ts';
import styles from './ContentAdvisory.less';

export type ContentAdvisoryProps = {
    data: ContentAdvisoryData | null;
    onExited?: () => void;
};

const DISPLAY_DURATION_MS = 6200;
const FADE_OUT_DURATION_MS = 650;

const SEVERITY_I18N: Record<AdvisorySeverity, { key: string; defaultValue: string }> = {
    severe: { key: 'ENHANCED_ADVISORY_SEVERITY_SEVERE', defaultValue: 'Severe' },
    moderate: { key: 'ENHANCED_ADVISORY_SEVERITY_MODERATE', defaultValue: 'Moderate' },
    mild: { key: 'ENHANCED_ADVISORY_SEVERITY_MILD', defaultValue: 'Mild' },
};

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

    const displayItems = useMemo<ContentAdvisoryItem[]>(() => {
        if (!data || hasAllAgesRating(data.rating)) {
            return [];
        }
        if (Array.isArray(data.items) && data.items.length > 0) {
            return data.items.slice(0, 5);
        }
        if (data.descriptors.length > 0) {
            return itemsFromDescriptors(data.descriptors, data.rating) as ContentAdvisoryItem[];
        }
        return [];
    }, [data]);

    const headerTone = useMemo<'severe' | 'moderate' | 'neutral'>(() => {
        if (displayItems.some((item) => item.severity === 'severe') || isMatureRating(data?.rating)) {
            return 'severe';
        }
        if (displayItems.some((item) => item.severity === 'moderate') || isTeenRating(data?.rating)) {
            return 'moderate';
        }
        return 'neutral';
    }, [displayItems, data?.rating]);

    if (!data || phase === 'unmounted') {
        return null;
    }

    const ratingLabel = data.rating
        ? t('ENHANCED_ADVISORY_RATED', { defaultValue: 'Rated {{rating}}', rating: data.rating })
        : null;

    return (
        <div
            className={classNames(
                styles['content-advisory'],
                styles[`tone-${headerTone}`],
                {
                    [styles['exiting']]: phase === 'exiting',
                    [styles['compact']]: displayItems.length === 0,
                }
            )}
            role="status"
            aria-live="polite"
        >
            {ratingLabel && (
                <div className={styles['header']}>
                    <span className={styles['header-bar']} aria-hidden="true" />
                    <span className={styles['rating']}>{ratingLabel}</span>
                </div>
            )}
            {displayItems.length > 0 && (
                <div className={styles['items-list']}>
                    {displayItems.map((item, index) => {
                        const sev = SEVERITY_I18N[item.severity];
                        const severityText = t(sev.key, { defaultValue: sev.defaultValue });
                        return (
                            <div
                                key={`${item.category}-${item.severity}`}
                                className={classNames(styles['advisory-row'], styles[`severity-${item.severity}`])}
                                style={{ '--row-index': index } as React.CSSProperties}
                            >
                                <span className={styles['severity-bar']} aria-hidden="true" />
                                <span className={styles['item-label']}>{item.label}</span>
                                <span className={styles['severity-badge']}>{severityText}</span>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default ContentAdvisory;
