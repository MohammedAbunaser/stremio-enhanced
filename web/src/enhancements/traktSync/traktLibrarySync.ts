import { getSettings } from '../config.ts';

const SYNC_COOLDOWN_MS = 10 * 60 * 1000;
const LAST_SYNC_STORAGE_KEY = 'stremio_enhanced_trakt_sync_v1';
const MAX_ADD_PER_SYNC = 120;
const CINEMETA_CONCURRENCY = 6;

type TraktIds = {
    imdb?: string | null;
};

type TraktMediaRef = {
    title?: string;
    ids?: TraktIds;
};

type TraktListEntry = {
    movie?: TraktMediaRef;
    show?: TraktMediaRef;
};

export type TraktSyncCandidate = {
    id: string;
    type: 'movie' | 'series';
    name: string;
    watched: boolean;
    inWatchlist: boolean;
};

type CoreLike = {
    transport: {
        getState: (model: string) => Promise<unknown>;
        dispatch: (action: unknown, model?: string) => Promise<void> | void;
    };
};

type ProfileLike = {
    auth?: {
        user?: {
            _id?: string;
            trakt?: {
                access_token?: string;
                created_at?: number;
                expires_in?: number;
            } | null;
        } | null;
    } | null;
} | null | undefined;

const normalizeHelperBaseUrl = (helperBaseUrl?: string | null): string => {
    const raw = typeof helperBaseUrl === 'string' && helperBaseUrl.trim()
        ? helperBaseUrl
        : (getSettings().autoSyncHelperUrl || 'http://127.0.0.1:11471');
    const trimmed = raw.trim().replace(/\/+$/, '');
    return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(trimmed) ? trimmed : '';
};

export const getTraktAccessToken = (profile: ProfileLike): string | null => {
    const trakt = profile?.auth?.user?.trakt;
    if (!trakt || typeof trakt.access_token !== 'string' || !trakt.access_token.trim()) {
        return null;
    }
    const createdAt = typeof trakt.created_at === 'number' ? trakt.created_at : 0;
    const expiresIn = typeof trakt.expires_in === 'number' ? trakt.expires_in : 0;
    if (createdAt > 0 && expiresIn > 0 && (Date.now() / 1000) >= (createdAt + expiresIn)) {
        return null;
    }
    return trakt.access_token.trim();
};

const callTraktSyncProxy = async <T = unknown>(
    helperBaseUrl: string,
    token: string,
    endpoint: string,
    method: 'GET' | 'POST' = 'GET',
    payload?: unknown
): Promise<{ ok: boolean; data: T | null }> => {
    const base = normalizeHelperBaseUrl(helperBaseUrl);
    if (!base || !token) return { ok: false, data: null };
    try {
        const res = await fetch(`${base}/trakt/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint, method, token, payload }),
        });
        if (!res.ok) return { ok: false, data: null };
        const json = await res.json();
        return { ok: json?.ok === true, data: (json?.data ?? null) as T | null };
    } catch {
        return { ok: false, data: null };
    }
};

export const collectTraktSyncCandidates = ({
    watchlistMovies = [],
    watchlistShows = [],
    watchedMovies = [],
    watchedShows = [],
    playbackMovies = [],
    playbackEpisodes = [],
}: {
    watchlistMovies?: TraktListEntry[];
    watchlistShows?: TraktListEntry[];
    watchedMovies?: TraktListEntry[];
    watchedShows?: TraktListEntry[];
    playbackMovies?: TraktListEntry[];
    playbackEpisodes?: TraktListEntry[];
}): TraktSyncCandidate[] => {
    const byId = new Map<string, TraktSyncCandidate>();

    const upsert = (
        media: TraktMediaRef | undefined,
        type: 'movie' | 'series',
        flags: { watched?: boolean; inWatchlist?: boolean }
    ) => {
        const imdb = typeof media?.ids?.imdb === 'string' ? media.ids.imdb.trim() : '';
        if (!/^tt\d+$/.test(imdb)) return;
        const existing = byId.get(imdb);
        if (existing) {
            if (flags.watched) existing.watched = true;
            if (flags.inWatchlist) existing.inWatchlist = true;
            if (!existing.name && media?.title) existing.name = media.title;
        } else {
            byId.set(imdb, {
                id: imdb,
                type,
                name: media?.title || imdb,
                watched: Boolean(flags.watched),
                inWatchlist: Boolean(flags.inWatchlist),
            });
        }
    };

    for (const entry of Array.isArray(watchlistMovies) ? watchlistMovies : []) {
        upsert(entry?.movie, 'movie', { inWatchlist: true });
    }
    for (const entry of Array.isArray(watchlistShows) ? watchlistShows : []) {
        upsert(entry?.show, 'series', { inWatchlist: true });
    }
    for (const entry of Array.isArray(playbackMovies) ? playbackMovies : []) {
        upsert(entry?.movie, 'movie', { inWatchlist: true });
    }
    for (const entry of Array.isArray(playbackEpisodes) ? playbackEpisodes : []) {
        upsert(entry?.show, 'series', { inWatchlist: true });
    }
    for (const entry of Array.isArray(watchedMovies) ? watchedMovies : []) {
        upsert(entry?.movie, 'movie', { watched: true });
    }
    for (const entry of Array.isArray(watchedShows) ? watchedShows : []) {
        upsert(entry?.show, 'series', { watched: true });
    }

    return Array.from(byId.values());
};

const fetchCinemetaSummary = async (type: 'movie' | 'series', imdbId: string, fallbackName: string) => {
    try {
        const res = await fetch(`https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(imdbId)}.json`, {
            signal: AbortSignal.timeout(4500),
        });
        if (res.ok) {
            const json = await res.json();
            const meta = json?.meta;
            if (meta && typeof meta === 'object') {
                return {
                    id: imdbId,
                    type,
                    name: typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : fallbackName,
                    poster: typeof meta.poster === 'string' ? meta.poster : null,
                    posterShape: typeof meta.posterShape === 'string' ? meta.posterShape : 'poster',
                };
            }
        }
    } catch {
        // Fall back to minimal metadata
    }
    return {
        id: imdbId,
        type,
        name: fallbackName,
        poster: null,
        posterShape: 'poster',
    };
};

const mapWithConcurrency = async <T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> => {
    const results: R[] = new Array(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            results[idx] = await worker(items[idx]);
        }
    });
    await Promise.all(runners);
    return results;
};

let inFlightSync: Promise<{ ok: boolean; added: number; markedWatched: number; totalTraktItems: number }> | null = null;

export const syncTraktLibrary = async ({
    profile,
    core,
    helperBaseUrl,
    force = false,
}: {
    profile: ProfileLike;
    core: CoreLike;
    helperBaseUrl?: string | null;
    force?: boolean;
}): Promise<{ ok: boolean; added: number; markedWatched: number; totalTraktItems: number }> => {
    const token = getTraktAccessToken(profile);
    const base = normalizeHelperBaseUrl(helperBaseUrl);
    if (!token || !base) {
        return { ok: false, added: 0, markedWatched: 0, totalTraktItems: 0 };
    }

    const userId = profile?.auth?.user?._id || 'default';
    if (!force && typeof globalThis.localStorage !== 'undefined') {
        try {
            const raw = globalThis.localStorage.getItem(LAST_SYNC_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && parsed.userId === userId && (Date.now() - Number(parsed.at || 0)) < SYNC_COOLDOWN_MS) {
                return { ok: true, added: 0, markedWatched: 0, totalTraktItems: Number(parsed.total || 0) };
            }
        } catch {
            // ignore storage errors
        }
    }

    if (inFlightSync) {
        return inFlightSync;
    }

    inFlightSync = (async () => {
        const [
            watchlistMoviesRes,
            watchlistShowsRes,
            watchedMoviesRes,
            watchedShowsRes,
            playbackMoviesRes,
            playbackEpisodesRes,
        ] = await Promise.all([
            callTraktSyncProxy<TraktListEntry[]>(base, token, 'sync/watchlist/movies'),
            callTraktSyncProxy<TraktListEntry[]>(base, token, 'sync/watchlist/shows'),
            callTraktSyncProxy<TraktListEntry[]>(base, token, 'sync/watched/movies'),
            callTraktSyncProxy<TraktListEntry[]>(base, token, 'sync/watched/shows'),
            callTraktSyncProxy<TraktListEntry[]>(base, token, 'sync/playback/movies'),
            callTraktSyncProxy<TraktListEntry[]>(base, token, 'sync/playback/episodes'),
        ]);

        const anyOk = [
            watchlistMoviesRes,
            watchlistShowsRes,
            watchedMoviesRes,
            watchedShowsRes,
            playbackMoviesRes,
            playbackEpisodesRes,
        ].some((r) => r.ok);

        if (!anyOk) {
            return { ok: false, added: 0, markedWatched: 0, totalTraktItems: 0 };
        }

        const candidates = collectTraktSyncCandidates({
            watchlistMovies: watchlistMoviesRes.data ?? [],
            watchlistShows: watchlistShowsRes.data ?? [],
            watchedMovies: watchedMoviesRes.data ?? [],
            watchedShows: watchedShowsRes.data ?? [],
            playbackMovies: playbackMoviesRes.data ?? [],
            playbackEpisodes: playbackEpisodesRes.data ?? [],
        });

        const ctxState = (await core.transport.getState('ctx').catch(() => null)) as {
            library?: { items?: Record<string, { removed?: boolean; state?: { timesWatched?: number } }> };
        } | null;
        const existingItems = ctxState?.library?.items ?? {};

        const toAdd = candidates
            .filter((item) => {
                const existing = existingItems[item.id];
                return !existing || existing.removed === true;
            })
            .slice(0, MAX_ADD_PER_SYNC);

        const resolvedMeta = await mapWithConcurrency(toAdd, CINEMETA_CONCURRENCY, (item) =>
            fetchCinemetaSummary(item.type, item.id, item.name)
        );

        let added = 0;
        for (const meta of resolvedMeta) {
            await core.transport.dispatch({
                action: 'Ctx',
                args: {
                    action: 'AddToLibrary',
                    args: meta,
                },
            });
            added++;
        }

        let markedWatched = 0;
        for (const item of candidates) {
            if (item.type !== 'movie' || !item.watched) continue;
            const existing = existingItems[item.id];
            const alreadyWatched = (existing?.state?.timesWatched ?? 0) > 0;
            if (!alreadyWatched) {
                await core.transport.dispatch({
                    action: 'Ctx',
                    args: {
                        action: 'LibraryItemMarkAsWatched',
                        args: { id: item.id, is_watched: true },
                    },
                });
                markedWatched++;
            }
        }

        if (added > 0 || markedWatched > 0) {
            await core.transport.dispatch({
                action: 'Ctx',
                args: { action: 'SyncLibraryWithAPI' },
            });
        }

        if (typeof globalThis.localStorage !== 'undefined') {
            try {
                globalThis.localStorage.setItem(
                    LAST_SYNC_STORAGE_KEY,
                    JSON.stringify({ userId, at: Date.now(), total: candidates.length })
                );
            } catch {
                // ignore storage errors
            }
        }

        return { ok: true, added, markedWatched, totalTraktItems: candidates.length };
    })().finally(() => {
        inFlightSync = null;
    });

    return inFlightSync;
};

export const pushTraktWatchlist = async ({
    profile,
    type,
    id,
    add,
    helperBaseUrl,
}: {
    profile: ProfileLike;
    type: string;
    id: string;
    add: boolean;
    helperBaseUrl?: string | null;
}): Promise<boolean> => {
    const token = getTraktAccessToken(profile);
    if (!token || !/^tt\d+$/.test(id || '')) return false;
    const key = type === 'series' ? 'shows' : type === 'movie' ? 'movies' : null;
    if (!key) return false;
    const endpoint = add ? 'sync/watchlist' : 'sync/watchlist/remove';
    const result = await callTraktSyncProxy(helperBaseUrl ?? '', token, endpoint, 'POST', {
        [key]: [{ ids: { imdb: id } }],
    });
    return result.ok;
};

export const pushTraktWatched = async ({
    profile,
    type,
    id,
    watched,
    videoId,
    season,
    helperBaseUrl,
}: {
    profile: ProfileLike;
    type: string;
    id: string;
    watched: boolean;
    videoId?: string;
    season?: number;
    helperBaseUrl?: string | null;
}): Promise<boolean> => {
    const token = getTraktAccessToken(profile);
    if (!token || !/^tt\d+$/.test(id || '')) return false;
    const endpoint = watched ? 'sync/history' : 'sync/history/remove';

    let payload: Record<string, unknown> | null = null;
    if (type === 'movie') {
        payload = { movies: [{ ids: { imdb: id } }] };
    } else if (type === 'series') {
        const pair = typeof videoId === 'string' ? /:(\d+):(\d+)$/.exec(videoId) : null;
        if (pair) {
            payload = {
                shows: [{
                    ids: { imdb: id },
                    seasons: [{ number: Number(pair[1]), episodes: [{ number: Number(pair[2]) }] }],
                }],
            };
        } else if (typeof season === 'number' && Number.isFinite(season)) {
            payload = {
                shows: [{
                    ids: { imdb: id },
                    seasons: [{ number: season }],
                }],
            };
        } else {
            payload = { shows: [{ ids: { imdb: id } }] };
        }
    }

    if (!payload) return false;
    const result = await callTraktSyncProxy(helperBaseUrl ?? '', token, endpoint, 'POST', payload);
    return result.ok;
};
