// Copyright (C) 2017-2026 Smart code 203358507

import React from 'react';
import { useTranslation } from 'react-i18next';
import classNames from 'classnames';
import Icon from '@stremio/stremio-icons/react';
import Button from 'stremio/components/Button';
import ModalDialog from 'stremio/components/ModalDialog';
import SharePrompt from 'stremio/components/SharePrompt';
import { Tooltip } from 'stremio/common/Tooltips';
import useBinaryState from 'stremio/common/useBinaryState';
import PlayButton from './PlayButton';
import Groups from './Groups';
import type { GroupsProps } from './Groups';
import TraktRateControl from 'stremio/enhancements/integrations/TraktRateControl';
import CommentsModal from 'stremio/enhancements/integrations/CommentsModal';
import { useIntegrationsSettings } from 'stremio/enhancements/integrations/usePosterRatings';
import type { TraktMediaKind } from 'stremio/enhancements/integrations/integrationsApi';
import styles from './Actions.less';

export type PrimaryAction = {
    icon?: string,
    label: string,
    sublabel?: string | null,
    href?: string | null,
    target?: '_blank',
    download?: string,
    disabled?: boolean,
    onClick?: () => void,
};

type Props = GroupsProps & {
    className?: string,
    primary: PrimaryAction | null,
    trailerHref?: string | null,
    shareUrl?: string | null,
    toggles?: boolean,
    imdbId?: string | null,
    mediaType?: string | null,
    season?: number | null,
    episode?: number | null,
    title?: string | null,
};

const Actions = ({ className, primary, trailerHref = null, inLibrary, onToggleLibrary, watched, onToggleWatched, ratingInfo = null, shareUrl = null, toggles = true, imdbId = null, mediaType = null, season = null, episode = null, title = null }: Props) => {
    const { t } = useTranslation();
    const [shareOpen, openShare, closeShare] = useBinaryState(false);
    const [commentsOpen, openComments, closeComments] = useBinaryState(false);
    const integrations = useIntegrationsSettings();
    const cleanImdbId = typeof imdbId === 'string' && /^tt\d{5,12}$/.test(imdbId.trim()) ? imdbId.trim() : null;
    const traktKind: TraktMediaKind = mediaType === 'movie'
        ? 'movie'
        : (typeof season === 'number' && typeof episode === 'number' ? 'episode' : 'show');
    const canShowComments = Boolean(cleanImdbId && integrations.showCommentsOnDetails);
    const hasSecondary = typeof trailerHref === 'string' || toggles || typeof shareUrl === 'string' || Boolean(cleanImdbId);

    return (
        <div className={classNames(className, styles['actions'])}>
            {
                primary !== null ?
                    <PlayButton
                        className={styles['primary']}
                        icon={primary.icon}
                        label={primary.label}
                        sublabel={primary.sublabel}
                        href={primary.href}
                        target={primary.target}
                        download={primary.download}
                        disabled={primary.disabled}
                        onClick={primary.onClick}
                    />
                    :
                    null
            }
            {
                hasSecondary ?
                    <div className={styles['secondary']}>
                        {
                            typeof trailerHref === 'string' ?
                                <Button className={styles['button']} title={t('TRAILER')} aria-label={t('TRAILER')} href={trailerHref}>
                                    <Icon className={styles['icon']} name={'trailer'} />
                                    <div className={styles['label']}>{t('TRAILER')}</div>
                                </Button>
                                :
                                null
                        }
                        {
                            toggles ?
                                <Groups
                                    className={styles['group']}
                                    inLibrary={inLibrary}
                                    onToggleLibrary={onToggleLibrary}
                                    watched={watched}
                                    onToggleWatched={onToggleWatched}
                                    ratingInfo={ratingInfo}
                                />
                                :
                                null
                        }
                        {
                            cleanImdbId !== null ?
                                <TraktRateControl
                                    imdbId={cleanImdbId}
                                    mediaType={traktKind}
                                    season={season}
                                    episode={episode}
                                />
                                :
                                null
                        }
                        {
                            canShowComments ?
                                <Button className={styles['button']} aria-label={t('ENHANCED_COMMENTS_REVIEWS', { defaultValue: 'Comments & Reviews' })} onClick={openComments}>
                                    <Tooltip label={t('ENHANCED_COMMENTS_REVIEWS', { defaultValue: 'Comments & Reviews' })} position={'top'} />
                                    <Icon className={styles['icon']} name={'subtitles'} />
                                    <div className={styles['label']}>{t('ENHANCED_COMMENTS', { defaultValue: 'Comments' })}</div>
                                </Button>
                                :
                                null
                        }
                        {
                            typeof shareUrl === 'string' ?
                                <Button className={classNames(styles['button'], styles['round'])} aria-label={t('CTX_SHARE')} onClick={openShare}>
                                    <Tooltip label={t('CTX_SHARE')} position={'top'} />
                                    <Icon className={styles['icon']} name={'share'} />
                                    <div className={styles['label']}>{t('CTX_SHARE')}</div>
                                </Button>
                                :
                                null
                        }
                    </div>
                    :
                    null
            }
            {
                shareOpen && typeof shareUrl === 'string' ?
                    <ModalDialog title={t('CTX_SHARE')} onCloseRequest={closeShare}>
                        <SharePrompt className={styles['share-prompt']} url={shareUrl} />
                    </ModalDialog>
                    :
                    null
            }
            {
                commentsOpen && cleanImdbId !== null ?
                    <CommentsModal
                        imdbId={cleanImdbId}
                        mediaType={traktKind}
                        season={season}
                        episode={episode}
                        title={title || 'Title'}
                        onCloseRequest={closeComments}
                    />
                    :
                    null
            }
        </div>
    );
};

export default Actions;
