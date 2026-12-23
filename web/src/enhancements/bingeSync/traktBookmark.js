const PUBLIC_STREMIO_TRAKT_CLIENT_ID = '0e861f52c7365efe6da5ea3e2e6641b8d25d87aca3133e8d4f7dc8487368d14b';

const normalizeHelperBaseUrl = (helperBaseUrl) => {
    if (typeof helperBaseUrl !== 'string') return '';
    const trimmed = helperBaseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(trimmed)) return '';
    return trimmed;
};

export function buildTraktScrobblePayload(type, id, videoId, progress) {
    if (!/^tt\d+$/.test(id || '') || !['movie', 'series'].includes(type)) return null;
    const clampedProgress = Number.isFinite(progress)
        ? Math.round(Math.max(0, Math.min(100, progress)) * 100) / 100
        : 0;
    if (type === 'movie') {
        return {
            movie: { ids: { imdb: id } },
            progress: clampedProgress,
        };
    }
    const pair = typeof videoId === 'string' ? /:(\d+):(\d+)$/.exec(videoId) : null;
    if (!pair) return null;
    return {
        show: { ids: { imdb: id } },
        episode: { season: Number(pair[1]), number: Number(pair[2]) },
        progress: clampedProgress,
    };
}

export async function scrobbleTrakt({ helperBaseUrl, token, action, type, id, videoId, progress, keepalive = false }) {
    if (!token || !['start', 'pause', 'stop'].includes(action)) return false;
    const base = normalizeHelperBaseUrl(helperBaseUrl);
    if (!base) return false;
    const payload = buildTraktScrobblePayload(type, id, videoId, progress);
    if (!payload) return false;
    try {
        const response = await fetch(`${base}/trakt/scrobble`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, token, payload }),
            keepalive: Boolean(keepalive),
        });
        return response.ok;
    } catch {
        return false;
    }
}

// Stremio's connected Trakt account issues the bearer token for this OAuth client.
export async function readTraktBookmark(token, type, id, videoId, signal, helperBaseUrl) {
    if (!token || !/^tt\d+$/.test(id) || !['movie', 'series'].includes(type)) return null;
    const pair = typeof videoId === 'string' && /:(\d+):(\d+)$/.exec(videoId);
    if (type === 'series' && !pair) return null;
    const resource = type === 'series' ? 'episodes' : 'movies';
    const base = normalizeHelperBaseUrl(helperBaseUrl);
    try {
        let items = null;
        if (base) {
            const response = await fetch(`${base}/trakt/playback`, {
                method: 'POST',
                signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ resource, token }),
            });
            if (response.ok) {
                const data = await response.json();
                items = Array.isArray(data?.items) ? data.items : null;
            }
        }
        if (items === null) {
            const url = 'https://api.trakt.tv/sync/playback/' + resource + '?limit=100';
            const response = await fetch(url, { signal, redirect: 'error', cache: 'no-store', headers: {
                Authorization: 'Bearer ' + token, 'trakt-api-version': '2', 'trakt-api-key': PUBLIC_STREMIO_TRAKT_CLIENT_ID,
            } });
            if (!response.ok) return null;
            items = await response.json();
        }
        if (!Array.isArray(items)) return null;
        return items.filter((item) => (type === 'movie' ? item.movie?.ids?.imdb === id :
            item.show?.ids?.imdb === id && item.episode?.season === Number(pair[1]) &&
            item.episode?.number === Number(pair[2])) && Number.isFinite(item.progress) &&
            item.progress > 0 && item.progress < 100 && Number.isFinite(Date.parse(item.paused_at)))
            .sort((a, b) => Date.parse(b.paused_at) - Date.parse(a.paused_at))[0] ?? null;
    } catch { return null; }
}
