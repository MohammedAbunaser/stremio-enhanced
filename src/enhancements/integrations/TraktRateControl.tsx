// Copyright (C) 2017-2026 Smart code 203358507

import React, { useCallback, useEffect, useRef, useState } from 'react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import Button from 'stremio/components/Button';
import { Tooltip } from 'stremio/common/Tooltips';
import { useProfile, useToast } from 'stremio/common';
import { getTraktAccessToken } from '../traktSync/traktLibrarySync';
import {
    fetchTraktUserRating,
    removeTraktUserRating,
    setTraktUserRating,
    type TraktMediaKind,
} from './integrationsApi';
import styles from './TraktRateControl.less';

const STAR_ICON = '\u2605';

const RATING_LABELS: Record<number, string> = {
    1: 'Weak Sauce',
    2: 'Terrible',
    3: 'Bad',
    4: 'Poor',
    5: 'Meh',
    6: 'Fair',
    7: 'Good',
    8: 'Great',
    9: 'Superb',
    10: 'Totally Ninja!',
};

type Props = {
    className?: string;
    imdbId?: string | null;
    mediaType: TraktMediaKind;
    season?: number | null;
    episode?: number | null;
};

const TraktRateControl = ({ className, imdbId, mediaType, season = null, episode = null }: Props) => {
    const { t } = useTranslation();
    const profile = useProfile();
    const toast = useToast();
    const containerRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [rating, setRating] = useState<number | null>(null);
    const [hoverValue, setHoverValue] = useState<number | null>(null);
    const [saving, setSaving] = useState(false);

    const cleanId = typeof imdbId === 'string' && /^tt\d{5,12}$/.test(imdbId.trim()) ? imdbId.trim() : null;
    const isTraktConnected = Boolean(getTraktAccessToken(profile));

    useEffect(() => {
        if (!cleanId || !isTraktConnected) {
            setRating(null);
            return;
        }
        let cancelled = false;
        void fetchTraktUserRating({ profile, imdbId: cleanId, mediaType, season, episode }).then((score) => {
            if (!cancelled) setRating(score);
        });
        return () => {
            cancelled = true;
        };
    }, [cleanId, isTraktConnected, profile, mediaType, season, episode]);

    useEffect(() => {
        if (!open) return;
        const onPointerDown = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setOpen(false);
            }
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('mousedown', onPointerDown);
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('mousedown', onPointerDown);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open]);

    const onSelectScore = useCallback(async (score: number) => {
        if (!cleanId || saving) return;
        if (!isTraktConnected) {
            toast.show({
                type: 'info',
                title: 'Connect Trakt in Settings → Integrations to submit 1–10 ratings',
                timeout: 4000,
            });
            setOpen(false);
            return;
        }
        setSaving(true);
        const ok = await setTraktUserRating({ profile, imdbId: cleanId, mediaType, rating: score, season, episode });
        setSaving(false);
        if (ok) {
            setRating(score);
            setOpen(false);
            toast.show({
                type: 'success',
                title: `Rated ${score}/10 on Trakt (${RATING_LABELS[score]})`,
                timeout: 3000,
            });
        } else {
            toast.show({
                type: 'error',
                title: 'Failed to save rating to Trakt',
                timeout: 3500,
            });
        }
    }, [cleanId, saving, isTraktConnected, profile, mediaType, season, episode, toast]);

    const onClearRating = useCallback(async () => {
        if (!cleanId || saving || !isTraktConnected) return;
        setSaving(true);
        const ok = await removeTraktUserRating({ profile, imdbId: cleanId, mediaType, season, episode });
        setSaving(false);
        if (ok) {
            setRating(null);
            setOpen(false);
            toast.show({
                type: 'success',
                title: 'Removed Trakt rating',
                timeout: 2500,
            });
        }
    }, [cleanId, saving, isTraktConnected, profile, mediaType, season, episode, toast]);

    if (!cleanId) {
        return null;
    }

    const activePreview = hoverValue ?? rating;
    const tooltipLabel = rating ? `Your Trakt rating: ${rating}/10` : 'Rate 1–10 on Trakt';

    return (
        <div ref={containerRef} className={classNames(className, styles['trakt-rate-wrap'])}>
            <Button
                className={classNames(styles['trigger'], { [styles['rated']]: rating !== null })}
                aria-label={tooltipLabel}
                aria-expanded={open}
                onClick={() => setOpen((prev) => !prev)}
            >
                <Tooltip label={tooltipLabel} position={'top'} />
                <span className={styles['star']}>{STAR_ICON}</span>
                <span className={styles['score']}>{rating !== null ? `${rating}` : t('ENHANCED_RATE', { defaultValue: 'Rate' })}</span>
            </Button>
            {open ? (
                <div className={styles['popover']} role={'dialog'} aria-label={t('ENHANCED_RATE_ON_TRAKT', { defaultValue: 'Rate 1 to 10 on Trakt' })}>
                    <div className={styles['popover-header']}>
                        <span className={styles['popover-title']}>
                            {activePreview ? `${activePreview}/10 — ${RATING_LABELS[activePreview]}` : t('ENHANCED_RATE_TRAKT_PROMPT', { defaultValue: 'Rate on Trakt (1–10)' })}
                        </span>
                        {rating !== null ? (
                            <button
                                type={'button'}
                                className={styles['clear-btn']}
                                disabled={saving}
                                onClick={onClearRating}
                            >
                                {t('ENHANCED_CLEAR', { defaultValue: 'Clear' })}
                            </button>
                        ) : null}
                    </div>
                    <div className={styles['scores-row']} onMouseLeave={() => setHoverValue(null)}>
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => (
                            <button
                                key={num}
                                type={'button'}
                                disabled={saving}
                                className={classNames(styles['score-btn'], {
                                    [styles['active']]: activePreview !== null && num <= activePreview,
                                    [styles['selected']]: rating === num,
                                })}
                                onMouseEnter={() => setHoverValue(num)}
                                onClick={() => onSelectScore(num)}
                            >
                                {num}
                            </button>
                        ))}
                    </div>
                    {!isTraktConnected ? (
                        <div className={styles['hint']}>{t('ENHANCED_TRAKT_CONNECT_RATE_HINT', { defaultValue: 'Connect Trakt in Settings → Integrations to save ratings.' })}</div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
};

export default TraktRateControl;
