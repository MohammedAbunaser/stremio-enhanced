// Copyright (C) 2017-2026 Smart code 203358507

import React, { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ContextMenu } from 'stremio/components';
import { languages, useToast } from 'stremio/common';
import { formatSubtitleName } from 'stremio/enhancements/subtitleFilter/subtitleCatalog';
import classNames from 'classnames';
import Icon from '@stremio/stremio-icons/react';
import styles from './SubtitleVariant.less';

type SubtitlesTrack = {
    id: string,
    addonSubtitleId?: string,
    lang: string,
    origin: string,
    label?: string,
    url?: string,
    fallbackUrl?: string,
    embedded?: boolean,
    local?: boolean,
    exclusive?: boolean,
    ass?: boolean,
};

type Props = {
    track: SubtitlesTrack,
    selected: boolean,
    dualMode?: boolean,
    primaryBadge?: boolean,
    secondarySelected?: boolean,
    canSelectSecondary?: boolean,
    loading?: boolean,
    autoSyncStatus?: string | null,
    onSelect: (track: SubtitlesTrack) => void,
    onSelectSecondary?: (track: SubtitlesTrack) => void,
};

const hasValidLabel = (label?: string) => label && label.length > 0 && !label.startsWith('http');
const ASS_BADGE = 'ASS';

const SubtitleVariant = ({
    track,
    selected,
    dualMode = false,
    primaryBadge = false,
    secondarySelected = false,
    canSelectSecondary = false,
    loading = false,
    autoSyncStatus = null,
    onSelect,
    onSelectSecondary,
}: Props) => {
    const { t } = useTranslation();
    const toast = useToast();
    const buttonRef = useRef<HTMLElement>(null);
    const triggers = useMemo(() => [buttonRef], []);

    const downloadUrl = track.fallbackUrl || track.url;
    const rawVariantLabel = hasValidLabel(track.label) ? track.label! : languages.label(track.lang);
    const formatted = useMemo(
        () => hasValidLabel(track.label) ? formatSubtitleName(rawVariantLabel) : { primary: rawVariantLabel, tags: [] },
        [track.label, rawVariantLabel]
    );
    const variantLabel = formatted.primary || rawVariantLabel;
    const metaParts = useMemo(() => {
        const parts: string[] = [];
        const originLabel = t(track.origin);
        if (originLabel) parts.push(originLabel);
        for (const tag of formatted.tags) {
            parts.push(tag);
        }
        if (track.ass) parts.push(ASS_BADGE);
        return parts.join(' · ');
    }, [t, track.origin, track.ass, formatted.tags]);
    const downloadFileName = hasValidLabel(track.label) ? track.label : `subtitle-${track.lang || 'unknown'}`;
    const canCopyUrl = typeof downloadUrl === 'string' && !downloadUrl.startsWith('blob:');
    const hoverTitle = hasValidLabel(track.label)
        ? track.label
        : downloadUrl?.split('/').pop()?.split('?')[0] || variantLabel;

    const onSelectClick = useCallback(() => {
        onSelect(track);
    }, [onSelect, track]);

    const onQuickDualClick = useCallback((event: React.MouseEvent | React.KeyboardEvent) => {
        event.stopPropagation();
        event.preventDefault();
        if (onSelectSecondary) {
            onSelectSecondary(track);
        }
    }, [onSelectSecondary, track]);

    const onQuickDualKeyDown = useCallback((event: React.KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
            onQuickDualClick(event);
        }
    }, [onQuickDualClick]);

    const copyToClipboard = useCallback((value: string, successKey: string, errorKey: string) => {
        navigator.clipboard.writeText(value)
            .then(() => toast.show({ type: 'success', title: t(successKey), timeout: 4000 }))
            .catch(() => toast.show({ type: 'error', title: t(errorKey), timeout: 4000 }));
    }, [toast, t]);

    const onCopyUrlClick = useCallback(() => {
        if (downloadUrl) {
            copyToClipboard(downloadUrl, 'PLAYER_COPY_SUBTITLE_URL_SUCCESS', 'PLAYER_COPY_SUBTITLE_URL_ERROR');
        }
    }, [downloadUrl, copyToClipboard]);

    const onCopyIdClick = useCallback(() => {
        if (track.addonSubtitleId) {
            copyToClipboard(track.addonSubtitleId, 'PLAYER_COPY_SUBTITLE_ID_SUCCESS', 'PLAYER_COPY_SUBTITLE_ID_ERROR');
        }
    }, [track.addonSubtitleId, copyToClipboard]);

    return (
        <Button
            ref={buttonRef}
            title={hoverTitle}
            onClick={onSelectClick}
            className={classNames(styles['variant-option'], {
                'selected': selected,
                [styles['dual-selected']]: dualMode && selected,
            })}
        >
            <div className={styles['info']}>
                <div className={styles['variant-title']}>
                    <div className={styles['variant-label']}>
                        {variantLabel}
                    </div>
                </div>
                <div className={styles['variant-origin']}>
                    {metaParts}
                </div>
                {autoSyncStatus?.startsWith('Auto-synced') &&
                    <span className={styles['auto-sync-badge']} title={autoSyncStatus} role="status">{autoSyncStatus}</span>}
            </div>
            <div className={styles['trailing']}>
                {primaryBadge && (
                    <span className={styles['slot-pill-primary']} title={t('ENHANCED_PRIMARY_SUBTITLE', { defaultValue: 'Primary subtitle' })}>
                        1st
                    </span>
                )}
                {!dualMode && canSelectSecondary && onSelectSecondary && (
                    <span
                        role={'button'}
                        tabIndex={0}
                        className={classNames(styles['quick-dual-pill'], {
                            [styles['active']]: secondarySelected,
                        })}
                        title={secondarySelected
                            ? t('ENHANCED_REMOVE_DUAL_SUBTITLE', { defaultValue: 'Remove as Dual subtitle' })
                            : t('ENHANCED_SET_DUAL_SUBTITLE', { defaultValue: 'Set as Dual subtitle (top)' })}
                        onClick={onQuickDualClick}
                        onKeyDown={onQuickDualKeyDown}
                    >
                        {secondarySelected ? '2nd' : '+2'}
                    </span>
                )}
                {loading ? (
                    <div className={classNames(styles['loading-spinner'], { [styles['dual-spinner']]: dualMode })} aria-hidden={'true'} />
                ) : selected ? (
                    <div className={classNames(styles['icon'], { [styles['dual-icon']]: dualMode })} />
                ) : null}
            </div>
            {!track.embedded &&
                <ContextMenu on={triggers} autoClose={true} lock={'bottom'}>
                    {downloadUrl ?
                        <Button
                            className={styles['context-menu-option']}
                            title={t('CTX_DOWNLOAD_SUBTITLE')}
                            href={downloadUrl}
                            target={'_blank'}
                            download={downloadFileName}
                        >
                            <Icon className={styles['menu-icon']} name={'download'} />
                            <div className={styles['context-menu-option-label']}>
                                {t('CTX_DOWNLOAD_SUBTITLE')}
                            </div>
                        </Button>
                        :
                        null
                    }
                    {canCopyUrl ?
                        <Button
                            className={styles['context-menu-option']}
                            title={t('CTX_COPY_SUBTITLE_URL')}
                            onClick={onCopyUrlClick}
                        >
                            <Icon className={styles['menu-icon']} name={'link'} />
                            <div className={styles['context-menu-option-label']}>
                                {t('CTX_COPY_SUBTITLE_URL')}
                            </div>
                        </Button>
                        :
                        null
                    }
                    {track.addonSubtitleId ?
                        <Button
                            className={styles['context-menu-option']}
                            title={t('CTX_COPY_SUBTITLE_ID')}
                            onClick={onCopyIdClick}
                        >
                            <Icon className={styles['menu-icon']} name={'share'} />
                            <div className={styles['context-menu-option-label']}>
                                {t('CTX_COPY_SUBTITLE_ID')}
                            </div>
                        </Button>
                        :
                        null
                    }
                </ContextMenu>
            }
        </Button>
    );
};

export default SubtitleVariant;
