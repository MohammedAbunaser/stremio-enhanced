// Copyright (C) 2017-2026 Smart code 203358507

import { getSettings } from '../config.ts';
import { getTraktAccessToken } from '../traktSync/traktLibrarySync.ts';
import {
    getCachedPosterScores,
    parseMdblistScores,
    setCachedPosterScores,
    type MultiSourceScores,
} from './posterRatings.ts';

export type ReviewItem = {
    id: string;
    author: string;
    rating: number | null;
    comment: string;
    spoiler: boolean;
    likes: number;
    replies: number;
    createdAt: string | null;
    source: 'trakt' | 'tmdb';
};

export type TraktMediaKind = 'movie' | 'show' | 'episode';

const getHelperUrl = (): string | null => {
    const raw = getSettings().autoSyncHelperUrl || 'http://127.0.0.1:11471';
    const trimmed = raw.trim().replace(/\/+$/, '');
    return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(trimmed) ? trimmed : null;
};

export const buildTraktRatingPayload = (args: {
    imdbId: string;
    mediaType: TraktMediaKind;
    rating?: number;
    season?: number | null;
    episode?: number | null;
}): Record<string, unknown> => {
    const { imdbId, mediaType, rating, season, episode } = args;
    const withRating = typeof rating === 'number' && Number.isFinite(rating)
        ? { rating: Math.min(10, Math.max(1, Math.round(rating))) }
        : {};

    if (mediaType === 'movie') {
        return {
            movies: [{ ...withRating, ids: { imdb: imdbId } }],
        };
    }
    if (
        mediaType === 'episode' &&
        typeof season === 'number' && Number.isFinite(season) &&
        typeof episode === 'number' && Number.isFinite(episode)
    ) {
        return {
            shows: [{
                ids: { imdb: imdbId },
                seasons: [{
                    number: Math.trunc(season),
                    episodes: [{ number: Math.trunc(episode), ...withRating }],
                }],
            }],
        };
    }
    return {
        shows: [{ ...withRating, ids: { imdb: imdbId } }],
    };
};

export const normalizeTraktComment = (raw: unknown): ReviewItem | null => {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const comment = typeof obj.comment === 'string' ? obj.comment.trim() : '';
    if (!comment) return null;
    const user = obj.user && typeof obj.user === 'object' ? (obj.user as Record<string, unknown>) : {};
    const author = String(user.name || user.username || 'Trakt User').trim();
    const rating = typeof obj.user_rating === 'number' && Number.isFinite(obj.user_rating)
        ? obj.user_rating
        : (typeof obj.user_stats === 'object' && obj.user_stats !== null && typeof (obj.user_stats as Record<string, unknown>).rating === 'number'
            ? ((obj.user_stats as Record<string, unknown>).rating as number)
            : null);

    return {
        id: String(obj.id ?? `${author}:${comment.slice(0, 16)}`),
        author,
        rating,
        comment,
        spoiler: obj.spoiler === true,
        likes: typeof obj.likes === 'number' && Number.isFinite(obj.likes) ? obj.likes : 0,
        replies: typeof obj.replies === 'number' && Number.isFinite(obj.replies) ? obj.replies : 0,
        createdAt: typeof obj.created_at === 'string' ? obj.created_at : null,
        source: 'trakt',
    };
};

export const normalizeTmdbReview = (raw: unknown): ReviewItem | null => {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const comment = typeof obj.content === 'string' ? obj.content.trim() : '';
    if (!comment) return null;
    const details = obj.author_details && typeof obj.author_details === 'object'
        ? (obj.author_details as Record<string, unknown>)
        : {};
    const author = String(obj.author || details.username || 'TMDB User').trim();
    const rating = typeof details.rating === 'number' && Number.isFinite(details.rating)
        ? details.rating
        : null;

    return {
        id: String(obj.id ?? `${author}:${comment.slice(0, 16)}`),
        author,
        rating,
        comment,
        spoiler: false,
        likes: 0,
        replies: 0,
        createdAt: typeof obj.created_at === 'string' ? obj.created_at : null,
        source: 'tmdb',
    };
};

export const fetchMdblistDetails = async (imdbId: string): Promise<MultiSourceScores | null> => {
    const cleanId = imdbId.trim();
    if (!/^tt\d{5,12}$/.test(cleanId)) return null;
    const cached = getCachedPosterScores(cleanId);
    if (cached && Object.keys(cached).length > 0) return cached;

    const apiKey = getSettings().integrations.mdblistApiKey.trim();
    const helperUrl = getHelperUrl();
    if (!apiKey || !helperUrl || typeof globalThis.fetch !== 'function') return null;

    try {
        const res = await globalThis.fetch(`${helperUrl}/mdblist/ratings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey, mode: 'single', imdbId: cleanId }),
        });
        if (!res.ok) return null;
        const payload = await res.json().catch(() => null);
        if (!payload?.ok || !payload.data) return null;
        const scores = parseMdblistScores(payload.data);
        setCachedPosterScores(cleanId, scores);
        return scores;
    } catch {
        return null;
    }
};

export const fetchTraktUserRating = async (args: {
    profile: Parameters<typeof getTraktAccessToken>[0];
    imdbId: string;
    mediaType: TraktMediaKind;
    season?: number | null;
    episode?: number | null;
}): Promise<number | null> => {
    const token = getTraktAccessToken(args.profile);
    const helperUrl = getHelperUrl();
    if (!token || !helperUrl || !/^tt\d{5,12}$/.test(args.imdbId) || typeof globalThis.fetch !== 'function') {
        return null;
    }
    const endpoint = args.mediaType === 'movie'
        ? 'sync/ratings/movies'
        : (args.mediaType === 'episode' ? 'sync/ratings/episodes' : 'sync/ratings/shows');
    try {
        const res = await globalThis.fetch(`${helperUrl}/trakt/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint, method: 'GET', token }),
        });
        if (!res.ok) return null;
        const payload = await res.json().catch(() => null);
        const list = Array.isArray(payload?.data) ? payload.data : [];
        for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            if (args.mediaType === 'movie' && item.movie?.ids?.imdb === args.imdbId) {
                return typeof item.rating === 'number' ? item.rating : null;
            }
            if (args.mediaType === 'show' && item.show?.ids?.imdb === args.imdbId) {
                return typeof item.rating === 'number' ? item.rating : null;
            }
            if (
                args.mediaType === 'episode' &&
                item.show?.ids?.imdb === args.imdbId &&
                item.episode?.season === args.season &&
                item.episode?.number === args.episode
            ) {
                return typeof item.rating === 'number' ? item.rating : null;
            }
        }
        return null;
    } catch {
        return null;
    }
};

export const setTraktUserRating = async (args: {
    profile: Parameters<typeof getTraktAccessToken>[0];
    imdbId: string;
    mediaType: TraktMediaKind;
    rating: number;
    season?: number | null;
    episode?: number | null;
}): Promise<boolean> => {
    const token = getTraktAccessToken(args.profile);
    const helperUrl = getHelperUrl();
    if (!token || !helperUrl || !/^tt\d{5,12}$/.test(args.imdbId) || typeof globalThis.fetch !== 'function') {
        return false;
    }
    try {
        const res = await globalThis.fetch(`${helperUrl}/trakt/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                endpoint: 'sync/ratings',
                method: 'POST',
                token,
                payload: buildTraktRatingPayload(args),
            }),
        });
        return res.ok;
    } catch {
        return false;
    }
};

export const removeTraktUserRating = async (args: {
    profile: Parameters<typeof getTraktAccessToken>[0];
    imdbId: string;
    mediaType: TraktMediaKind;
    season?: number | null;
    episode?: number | null;
}): Promise<boolean> => {
    const token = getTraktAccessToken(args.profile);
    const helperUrl = getHelperUrl();
    if (!token || !helperUrl || !/^tt\d{5,12}$/.test(args.imdbId) || typeof globalThis.fetch !== 'function') {
        return false;
    }
    try {
        const res = await globalThis.fetch(`${helperUrl}/trakt/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                endpoint: 'sync/ratings/remove',
                method: 'POST',
                token,
                payload: buildTraktRatingPayload(args),
            }),
        });
        return res.ok;
    } catch {
        return false;
    }
};

export const fetchTraktComments = async (args: {
    profile: Parameters<typeof getTraktAccessToken>[0];
    imdbId: string;
    mediaType: TraktMediaKind;
    season?: number | null;
    episode?: number | null;
    sort?: 'likes' | 'newest' | 'highest';
}): Promise<ReviewItem[]> => {
    const helperUrl = getHelperUrl();
    if (!helperUrl || !/^tt\d{5,12}$/.test(args.imdbId) || typeof globalThis.fetch !== 'function') {
        return [];
    }
    const token = getTraktAccessToken(args.profile);
    try {
        const res = await globalThis.fetch(`${helperUrl}/trakt/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'list',
                imdbId: args.imdbId,
                mediaType: args.mediaType,
                season: args.season ?? undefined,
                episode: args.episode ?? undefined,
                sort: args.sort ?? 'likes',
                token: token ?? undefined,
            }),
        });
        if (!res.ok) return [];
        const payload = await res.json().catch(() => null);
        const list = Array.isArray(payload?.comments) ? payload.comments : [];
        return list.map(normalizeTraktComment).filter((item): item is ReviewItem => item !== null);
    } catch {
        return [];
    }
};

export const postTraktComment = async (args: {
    profile: Parameters<typeof getTraktAccessToken>[0];
    imdbId: string;
    mediaType: TraktMediaKind;
    season?: number | null;
    episode?: number | null;
    comment: string;
    spoiler: boolean;
}): Promise<{ ok: boolean; error?: string; review?: ReviewItem | null }> => {
    const token = getTraktAccessToken(args.profile);
    const helperUrl = getHelperUrl();
    if (!token) return { ok: false, error: 'Connect Trakt in Settings → Integrations first.' };
    if (!helperUrl || !/^tt\d{5,12}$/.test(args.imdbId) || typeof globalThis.fetch !== 'function') {
        return { ok: false, error: 'Local helper is unavailable.' };
    }
    const words = args.comment.trim().split(/\s+/).filter(Boolean);
    if (words.length < 5) {
        return { ok: false, error: 'Trakt requires at least 5 words per comment.' };
    }
    try {
        const res = await globalThis.fetch(`${helperUrl}/trakt/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'post',
                imdbId: args.imdbId,
                mediaType: args.mediaType,
                season: args.season ?? undefined,
                episode: args.episode ?? undefined,
                comment: args.comment.trim(),
                spoiler: args.spoiler,
                token,
            }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.ok) {
            return { ok: false, error: 'Could not post comment to Trakt.' };
        }
        return { ok: true, review: normalizeTraktComment(payload.data) };
    } catch {
        return { ok: false, error: 'Network error posting comment.' };
    }
};

export const likeTraktComment = async (args: {
    profile: Parameters<typeof getTraktAccessToken>[0];
    commentId: string;
}): Promise<boolean> => {
    const token = getTraktAccessToken(args.profile);
    const helperUrl = getHelperUrl();
    const numericId = Number(args.commentId);
    if (!token || !helperUrl || !Number.isInteger(numericId) || numericId <= 0 || typeof globalThis.fetch !== 'function') {
        return false;
    }
    try {
        const res = await globalThis.fetch(`${helperUrl}/trakt/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'like', commentId: numericId, token }),
        });
        return res.ok;
    } catch {
        return false;
    }
};

export const fetchTmdbReviews = async (args: {
    imdbId: string;
    mediaType: 'movie' | 'series';
}): Promise<{ voteAverage: number | null; reviews: ReviewItem[] }> => {
    const apiKey = getSettings().integrations.tmdbApiKey.trim();
    const helperUrl = getHelperUrl();
    if (!apiKey || !helperUrl || !/^tt\d{5,12}$/.test(args.imdbId) || typeof globalThis.fetch !== 'function') {
        return { voteAverage: null, reviews: [] };
    }
    try {
        const res = await globalThis.fetch(`${helperUrl}/tmdb/reviews`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey, imdbId: args.imdbId, mediaType: args.mediaType }),
        });
        if (!res.ok) return { voteAverage: null, reviews: [] };
        const payload = await res.json().catch(() => null);
        const rawList = Array.isArray(payload?.reviews) ? payload.reviews : [];
        return {
            voteAverage: typeof payload?.voteAverage === 'number' ? payload.voteAverage : null,
            reviews: rawList.map(normalizeTmdbReview).filter((item): item is ReviewItem => item !== null),
        };
    } catch {
        return { voteAverage: null, reviews: [] };
    }
};
