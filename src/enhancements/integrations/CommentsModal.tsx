// Copyright (C) 2017-2026 Smart code 203358507

import React, { useCallback, useEffect, useState } from 'react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import Icon from '@stremio/stremio-icons/react';
import Modal from 'stremio/router/Modal';
import { useProfile, useToast } from 'stremio/common';
import { getTraktAccessToken } from '../traktSync/traktLibrarySync';
import {
    fetchTmdbReviews,
    fetchTraktComments,
    likeTraktComment,
    postTraktComment,
    type ReviewItem,
    type TraktMediaKind,
} from './integrationsApi';
import { useIntegrationsSettings } from './usePosterRatings';
import styles from './CommentsModal.less';

type Props = {
    imdbId: string;
    mediaType: TraktMediaKind;
    season?: number | null;
    episode?: number | null;
    title: string;
    onCloseRequest: () => void;
};

const STAR_ICON = '\u2605';
const HEART_ICON = '\u2665';
const LONG_COMMENT_CHARS = 420;
const AVATAR_TONES = ['indigo', 'emerald', 'amber', 'rose', 'cyan', 'violet'] as const;

const getAvatarTone = (name: string): string => {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
    }
    return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
};

const getInitials = (name: string): string => {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
};

const formatRelativeDate = (iso: string | null): string => {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

const CommentsModal = ({ imdbId, mediaType, season = null, episode = null, title, onCloseRequest }: Props) => {
    const { t } = useTranslation();
    const profile = useProfile();
    const toast = useToast();
    const integrations = useIntegrationsSettings();
    const hasTmdbKey = Boolean(integrations.tmdbApiKey);
    const isTraktConnected = Boolean(getTraktAccessToken(profile));

    const [sourceTab, setSourceTab] = useState<'trakt' | 'tmdb'>('trakt');
    const [sort, setSort] = useState<'likes' | 'newest' | 'highest'>('likes');
    const [traktComments, setTraktComments] = useState<ReviewItem[]>([]);
    const [tmdbReviews, setTmdbReviews] = useState<ReviewItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [composerOpen, setComposerOpen] = useState(false);
    const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});
    const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
    const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
    const [draft, setDraft] = useState('');
    const [isSpoiler, setIsSpoiler] = useState(false);
    const [posting, setPosting] = useState(false);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                onCloseRequest();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onCloseRequest]);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        if (sourceTab === 'trakt') {
            void fetchTraktComments({ profile, imdbId, mediaType, season, episode, sort }).then((items) => {
                if (!cancelled) {
                    setTraktComments(items);
                    setLoading(false);
                }
            });
        } else {
            void fetchTmdbReviews({ imdbId, mediaType: mediaType === 'movie' ? 'movie' : 'series' }).then((res) => {
                if (!cancelled) {
                    setTmdbReviews(res.reviews);
                    setLoading(false);
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [sourceTab, sort, profile, imdbId, mediaType, season, episode]);

    const wordCount = draft.trim().split(/\s+/).filter(Boolean).length;
    const canSubmit = isTraktConnected && !posting && wordCount >= 5;

    const onPostComment = useCallback(async (event: React.FormEvent) => {
        event.preventDefault();
        if (!canSubmit) return;
        setPosting(true);
        const result = await postTraktComment({
            profile,
            imdbId,
            mediaType,
            season,
            episode,
            comment: draft,
            spoiler: isSpoiler,
        });
        setPosting(false);
        if (result.ok) {
            setDraft('');
            setIsSpoiler(false);
            setComposerOpen(false);
            if (result.review) {
                setTraktComments((prev) => [result.review!, ...prev]);
            }
            toast.show({
                type: 'success',
                title: 'Comment posted to Trakt',
                timeout: 3000,
            });
        } else {
            toast.show({
                type: 'error',
                title: result.error || 'Could not post comment',
                timeout: 4000,
            });
        }
    }, [canSubmit, draft, profile, imdbId, mediaType, season, episode, isSpoiler, toast]);

    const onLikeComment = useCallback(async (item: ReviewItem) => {
        if (!isTraktConnected || likedIds[item.id]) return;
        const ok = await likeTraktComment({ profile, commentId: item.id });
        if (ok) {
            setLikedIds((prev) => ({ ...prev, [item.id]: true }));
            setTraktComments((prev) =>
                prev.map((c) => (c.id === item.id ? { ...c, likes: c.likes + 1 } : c))
            );
        }
    }, [isTraktConnected, likedIds, profile]);

    const items = sourceTab === 'trakt' ? traktComments : tmdbReviews;
    const episodeBadge = mediaType === 'episode' && season !== null && episode !== null
        ? `S${season} E${episode}`
        : null;

    return (
        <Modal
            className={styles['backdrop']}
            onMouseDown={(event: React.MouseEvent<HTMLDivElement>) => {
                if (event.target === event.currentTarget) {
                    onCloseRequest();
                }
            }}
        >
            <div
                className={styles['dialog']}
                role={'dialog'}
                aria-modal={'true'}
                aria-label={title}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <div className={styles['header']}>
                    <div className={styles['title-group']}>
                        <h2 className={styles['title']}>{title}</h2>
                        <div className={styles['subtitle-row']}>
                            {episodeBadge ? (
                                <span className={styles['episode-pill']}>{episodeBadge}</span>
                            ) : null}
                            <span className={styles['subtitle']}>
                                {t('ENHANCED_COMMENTS_REVIEWS', { defaultValue: 'Comments & Reviews' })}
                            </span>
                            {!loading && items.length > 0 ? (
                                <span className={styles['count-pill']}>{items.length}</span>
                            ) : null}
                        </div>
                    </div>
                    <button
                        type={'button'}
                        className={styles['close-btn']}
                        aria-label={t('BUTTON_CLOSE', { defaultValue: 'Close' })}
                        onClick={onCloseRequest}
                    >
                        <Icon className={styles['close-icon']} name={'close'} />
                    </button>
                </div>

                <div className={styles['controls']}>
                    <div className={styles['tabs']} role={'tablist'}>
                        <button
                            type={'button'}
                            role={'tab'}
                            aria-selected={sourceTab === 'trakt'}
                            className={classNames(styles['tab-btn'], { [styles['active']]: sourceTab === 'trakt' })}
                            onClick={() => setSourceTab('trakt')}
                        >
                            {t('ENHANCED_TRAKT_COMMENTS', { defaultValue: 'Trakt Comments' })}
                        </button>
                        {hasTmdbKey ? (
                            <button
                                type={'button'}
                                role={'tab'}
                                aria-selected={sourceTab === 'tmdb'}
                                className={classNames(styles['tab-btn'], { [styles['active']]: sourceTab === 'tmdb' })}
                                onClick={() => setSourceTab('tmdb')}
                            >
                                {t('ENHANCED_TMDB_REVIEWS', { defaultValue: 'TMDB Reviews' })}
                            </button>
                        ) : null}
                    </div>

                    <div className={styles['controls-right']}>
                        {sourceTab === 'trakt' ? (
                            <div className={styles['sort-group']}>
                                {(['likes', 'newest', 'highest'] as const).map((option) => (
                                    <button
                                        key={option}
                                        type={'button'}
                                        className={classNames(styles['sort-pill'], { [styles['active']]: sort === option })}
                                        onClick={() => setSort(option)}
                                    >
                                        {option === 'likes'
                                            ? t('ENHANCED_SORT_TOP_LIKED', { defaultValue: 'Top Liked' })
                                            : (option === 'newest'
                                                ? t('ENHANCED_SORT_NEWEST', { defaultValue: 'Newest' })
                                                : t('ENHANCED_SORT_HIGHEST', { defaultValue: 'Highest Rated' }))}
                                    </button>
                                ))}
                            </div>
                        ) : null}
                        {sourceTab === 'trakt' ? (
                            <button
                                type={'button'}
                                className={classNames(styles['write-toggle'], { [styles['open']]: composerOpen })}
                                onClick={() => setComposerOpen((prev) => !prev)}
                            >
                                {composerOpen
                                    ? t('ENHANCED_CANCEL', { defaultValue: 'Cancel' })
                                    : t('ENHANCED_WRITE_COMMENT', { defaultValue: '+ Write' })}
                            </button>
                        ) : null}
                    </div>
                </div>

                {sourceTab === 'trakt' && composerOpen ? (
                    <form className={styles['composer']} onSubmit={onPostComment}>
                        <textarea
                            className={styles['textarea']}
                            rows={3}
                            maxLength={4000}
                            placeholder={isTraktConnected ? 'Share your thoughts (at least 5 words)...' : 'Connect Trakt in Settings → Integrations to post comments'}
                            disabled={!isTraktConnected || posting}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                        />
                        <div className={styles['composer-footer']}>
                            <div className={styles['composer-meta']}>
                                <button
                                    type={'button'}
                                    role={'switch'}
                                    aria-checked={isSpoiler}
                                    disabled={!isTraktConnected || posting}
                                    className={classNames(styles['spoiler-toggle'], { [styles['on']]: isSpoiler })}
                                    onClick={() => setIsSpoiler((prev) => !prev)}
                                >
                                    <span className={styles['spoiler-dot']} />
                                    <span>{t('ENHANCED_CONTAINS_SPOILERS', { defaultValue: 'Spoiler' })}</span>
                                </button>
                                <span className={classNames(styles['word-count'], { [styles['ready']]: wordCount >= 5 })}>
                                    {`${wordCount}/5`}
                                </span>
                            </div>
                            <button
                                type={'submit'}
                                className={styles['post-btn']}
                                disabled={!canSubmit}
                            >
                                {posting
                                    ? t('ENHANCED_POSTING', { defaultValue: 'Posting...' })
                                    : t('ENHANCED_POST_TO_TRAKT', { defaultValue: 'Post to Trakt' })}
                            </button>
                        </div>
                    </form>
                ) : null}

                <div className={styles['list']}>
                    {loading ? (
                        <div className={styles['skeleton-list']}>
                            {[0, 1, 2].map((idx) => (
                                <div key={idx} className={styles['skeleton-card']}>
                                    <div className={styles['skeleton-header']}>
                                        <div className={styles['skeleton-avatar']} />
                                        <div className={styles['skeleton-line-short']} />
                                    </div>
                                    <div className={styles['skeleton-line']} />
                                    <div className={styles['skeleton-line-mid']} />
                                </div>
                            ))}
                        </div>
                    ) : items.length === 0 ? (
                        <div className={styles['empty']}>
                            {sourceTab === 'trakt'
                                ? t('ENHANCED_NO_TRAKT_COMMENTS', { defaultValue: 'No Trakt comments yet for this title.' })
                                : t('ENHANCED_NO_TMDB_REVIEWS', { defaultValue: 'No TMDB reviews found for this title.' })}
                        </div>
                    ) : (
                        items.map((item, idx) => {
                            const hiddenSpoiler = item.spoiler && !revealedSpoilers[item.id];
                            const isLong = item.comment.length > LONG_COMMENT_CHARS;
                            const isExpanded = Boolean(expandedIds[item.id]);
                            const visibleText = isLong && !isExpanded
                                ? `${item.comment.slice(0, LONG_COMMENT_CHARS).trimEnd()}\u2026`
                                : item.comment;
                            const avatarTone = getAvatarTone(item.author);

                            return (
                                <article
                                    key={item.id}
                                    className={styles['card']}
                                    style={{ animationDelay: `${Math.min(idx, 7) * 32}ms` }}
                                >
                                    <div className={styles['card-header']}>
                                        <div className={styles['author-group']}>
                                            <div className={classNames(styles['avatar'], styles[`tone-${avatarTone}`])}>
                                                {getInitials(item.author)}
                                            </div>
                                            <div className={styles['author-meta']}>
                                                <span className={styles['author']}>{item.author}</span>
                                                <span className={styles['date']}>{formatRelativeDate(item.createdAt)}</span>
                                            </div>
                                        </div>
                                        <div className={styles['badges']}>
                                            {item.spoiler ? (
                                                <span className={styles['spoiler-tag']}>{t('ENHANCED_SPOILER', { defaultValue: 'Spoiler' })}</span>
                                            ) : null}
                                            {item.rating !== null ? (
                                                <span className={styles['user-rating']}>{`${STAR_ICON} ${item.rating}/10`}</span>
                                            ) : null}
                                        </div>
                                    </div>

                                    <div className={styles['comment-wrap']}>
                                        <p className={classNames(styles['comment-text'], { [styles['blurred']]: hiddenSpoiler })}>
                                            {visibleText}
                                        </p>
                                        {hiddenSpoiler ? (
                                            <div className={styles['spoiler-veil']}>
                                                <button
                                                    type={'button'}
                                                    className={styles['reveal-btn']}
                                                    onClick={() => setRevealedSpoilers((prev) => ({ ...prev, [item.id]: true }))}
                                                >
                                                    {t('ENHANCED_REVEAL_SPOILER', { defaultValue: 'Reveal Spoiler' })}
                                                </button>
                                            </div>
                                        ) : null}
                                    </div>

                                    <div className={styles['card-footer']}>
                                        <div className={styles['footer-left']}>
                                            {item.source === 'trakt' ? (
                                                <button
                                                    type={'button'}
                                                    className={classNames(styles['like-btn'], { [styles['liked']]: Boolean(likedIds[item.id]) })}
                                                    disabled={!isTraktConnected || Boolean(likedIds[item.id])}
                                                    onClick={() => onLikeComment(item)}
                                                >
                                                    <span className={styles['heart']}>{HEART_ICON}</span>
                                                    <span>{item.likes}</span>
                                                </button>
                                            ) : null}
                                            {item.replies > 0 ? (
                                                <span className={styles['replies']}>
                                                    {t('ENHANCED_REPLIES_COUNT', { defaultValue: '{{count}} replies', count: item.replies })}
                                                </span>
                                            ) : null}
                                        </div>
                                        {isLong && !hiddenSpoiler ? (
                                            <button
                                                type={'button'}
                                                className={styles['expand-btn']}
                                                onClick={() => setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                                            >
                                                {isExpanded
                                                    ? t('SHOW_LESS', { defaultValue: 'Show less' })
                                                    : t('SHOW_MORE', { defaultValue: 'Read more' })}
                                            </button>
                                        ) : null}
                                    </div>
                                </article>
                            );
                        })
                    )}
                </div>
            </div>
        </Modal>
    );
};

export default CommentsModal;
