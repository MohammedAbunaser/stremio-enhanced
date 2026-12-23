const INFO_PLACEHOLDER_URL = 'https://info.aiostreams.local/';
const STREAM_ENDPOINT_RE = /\/stream\/.+\.json(?:$|\?)/i;
const STATISTICS_URL_RE = /^https:\/\/(?:info\.aiostreams\.local|github\.com\/Viren070\/AIOStreams)\/?$/i;

const hasValidSource = (stream) => {
    if (!stream || typeof stream !== 'object') return false;
    if (typeof stream.url === 'string' && stream.url.trim().length > 0) return true;
    if (typeof stream.infoHash === 'string' && stream.infoHash.trim().length > 0) return true;
    if (typeof stream.ytId === 'string' && stream.ytId.trim().length > 0) return true;
    if (typeof stream.externalUrl === 'string' && /^https?:\/\//i.test(stream.externalUrl.trim())) return true;
    if (typeof stream.playerFrameUrl === 'string' && /^https?:\/\//i.test(stream.playerFrameUrl.trim())) return true;
    if (typeof stream.nzbUrl === 'string' && /^https?:\/\//i.test(stream.nzbUrl.trim())) return true;
    if (Array.isArray(stream.rarUrls) && stream.rarUrls.length > 0) return true;
    if (Array.isArray(stream.zipUrls) && stream.zipUrls.length > 0) return true;
    if (Array.isArray(stream.tarUrls) && stream.tarUrls.length > 0) return true;
    return false;
};

const isInformationalStream = (stream) => {
    if (!stream || typeof stream !== 'object') return false;
    const hasText = (typeof stream.name === 'string' && stream.name.trim().length > 0) ||
        (typeof stream.description === 'string' && stream.description.trim().length > 0) ||
        (typeof stream.title === 'string' && stream.title.trim().length > 0);
    return hasText && !hasValidSource(stream);
};

const normalizeStreamResponsePayload = (payload) => {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.streams)) {
        return { payload, changed: false };
    }

    let changed = false;
    const streams = payload.streams.map((stream) => {
        if (!isInformationalStream(stream)) {
            return stream;
        }
        changed = true;
        const normalized = { ...stream };
        for (const key of ['url', 'infoHash', 'ytId', 'playerFrameUrl', 'nzbUrl', 'externalUrl']) {
            if (key in normalized) {
                delete normalized[key];
            }
        }
        normalized.externalUrl = INFO_PLACEHOLDER_URL;
        return normalized;
    });

    return changed ? { payload: { ...payload, streams }, changed: true } : { payload, changed: false };
};

const isStreamEndpointUrl = (input) => {
    const url = typeof input === 'string'
        ? input
        : (input && typeof input.url === 'string' ? input.url : '');
    return STREAM_ENDPOINT_RE.test(url);
};

const isStatisticsRow = (stream) => !stream?.url && !stream?.infoHash && !stream?.ytId &&
    STATISTICS_URL_RE.test(stream?.externalUrl ?? stream?.deepLinks?.externalPlayer?.web ?? '');

const streamRequestKey = (input, streamPath) => {
    try {
        const url = new URL(typeof input === 'string' ? input : input.url);
        if (streamPath) {
            if (!url.pathname.endsWith('/manifest.json') || streamPath.extra?.length) return null;
            const resource = `/stream/${encodeURIComponent(streamPath.type)}/${encodeURIComponent(streamPath.id)}.json`;
            url.pathname = url.pathname.slice(0, -'/manifest.json'.length) + resource;
        }
        const path = url.pathname.split('/').map((segment) => encodeURIComponent(decodeURIComponent(segment))).join('/');
        return url.origin + path + url.search;
    } catch {
        return null;
    }
};

const createStreamStatisticsCache = () => {
    const responses = new Map();
    return {
        remember(input, streams) {
            const key = streamRequestKey(input);
            if (!key) return;
            responses.delete(key);
            if (!Array.isArray(streams)) return;

            const leading = [];
            const trailing = [];
            let seenSource = false;
            for (const stream of streams) {
                if (isStatisticsRow(stream)) {
                    (seenSource ? trailing : leading).push({
                        name: stream.name || stream.title || '',
                        description: stream.description || '',
                        externalUrl: stream.externalUrl,
                    });
                } else {
                    seenSource = true;
                }
            }
            if (leading.length || trailing.length) {
                responses.set(key, { leading, trailing });
                if (responses.size > 32) responses.delete(responses.keys().next().value);
            }
        },
        restore(state) {
            const path = state?.selected?.streamPath;
            if (!path || !Array.isArray(state.streams) || !responses.size) return state;

            let changed = false;
            const streams = state.streams.map((group) => {
                if (group.content?.type !== 'Ready') return group;
                const stats = responses.get(streamRequestKey(group.addon?.transportUrl, path));
                if (!stats) return group;

                // Use the add-on's original rows because core can remove them with a stream preset.
                const playable = group.content.content.filter((stream) => !isStatisticsRow(stream));
                changed = true;
                return { ...group, content: { ...group.content, content: [...stats.leading, ...playable, ...stats.trailing] } };
            });
            return changed ? { ...state, streams } : state;
        },
    };
};

module.exports = {
    INFO_PLACEHOLDER_URL,
    isStreamEndpointUrl,
    isStatisticsRow,
    normalizeStreamResponsePayload,
    createStreamStatisticsCache,
};
