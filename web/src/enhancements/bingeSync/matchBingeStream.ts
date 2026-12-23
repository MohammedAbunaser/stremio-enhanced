// Copyright (C) 2017-2026 Smart code 203358507

export type BingeStream = {
    url?: string;
    infoHash?: string;
    fileIdx?: number;
    behaviorHints?: {
        bingeGroup?: string;
        filename?: string;
    };
};

export type SourcePreference = {
    addon: string;
    metaAddon: string | null;
    group: string | null;
    release: string | null;
};

export const extractBingeGroup = (stream?: BingeStream | null): string | null => {
    const bingeGroup = stream?.behaviorHints?.bingeGroup;
    if (typeof bingeGroup !== 'string' || bingeGroup.length === 0) {
        return null;
    }
    return bingeGroup;
};

export const matchBingeStream = <T extends BingeStream>(
    streams: T[],
    targetBingeGroup?: string | null
): T | null => {
    if (!targetBingeGroup || !Array.isArray(streams) || streams.length === 0) {
        return null;
    }

    const normalizedTarget = targetBingeGroup.trim().toLowerCase();
    if (normalizedTarget.length === 0) {
        return null;
    }

    for (const stream of streams) {
        if (stream?.behaviorHints?.bingeGroup === targetBingeGroup) {
            return stream;
        }
    }

    for (const stream of streams) {
        const candidate = stream?.behaviorHints?.bingeGroup;
        if (typeof candidate === 'string' && candidate.trim().toLowerCase() === normalizedTarget) {
            return stream;
        }
    }

    return null;
};

const releaseIdentity = (stream?: BingeStream | null) => {
    const name = stream?.behaviorHints?.filename ?? '';
    const group = /^\[([^\]]+)\]/.exec(name)?.[1] ??
        /-([a-z][a-z0-9]+)\.(?:mkv|mp4|avi)$/i.exec(name)?.[1];
    const quality = /(?:^|[^\d])(480|576|720|1080|2160)p/i.exec(name)?.[1];
    return group && quality ? group.toLowerCase() + '|' + quality : null;
};

const preferenceKey = (profile: string, series: string) => 'stremio:source:' + JSON.stringify([profile, series]);

export const rememberSource = (profile: string, series: string, addon: string, metaAddon: string | null, stream: BingeStream) => {
    if (!profile || !series || !addon) return;
    const preference: SourcePreference = { addon, metaAddon, group: extractBingeGroup(stream), release: releaseIdentity(stream) };
    try { localStorage.setItem(preferenceKey(profile, series), JSON.stringify(preference)); } catch { /* storage unavailable */ }
};

export const readSource = (profile: string, series: string): SourcePreference | null => {
    try { return JSON.parse(localStorage.getItem(preferenceKey(profile, series)) ?? 'null'); } catch { return null; }
};

export const matchSavedSource = <T extends BingeStream>(streams: T[], pref: SourcePreference) => {
    const matched = matchBingeStream(streams, pref.group);
    if (matched) return matched;
    const candidates = pref.release ? streams.filter((item) => releaseIdentity(item) === pref.release) : [];
    return candidates.length === 1 ? candidates[0] : null;
};

export const matchPreferredStream = <T extends BingeStream>(streams: T[], current?: BingeStream | null) => {
    return matchSavedSource(streams, { group: extractBingeGroup(current), release: releaseIdentity(current), addon: '', metaAddon: '' });
};

export const buildAddonStreamUrl = (
    streamTransportUrl?: string | null,
    type?: string | null,
    videoId?: string | null
): string | null => {
    if (
        typeof streamTransportUrl !== 'string' ||
        typeof type !== 'string' ||
        typeof videoId !== 'string'
    ) {
        return null;
    }

    const trimmedTransport = streamTransportUrl.trim();
    const trimmedType = type.trim();
    const trimmedVideoId = videoId.trim();
    if (!trimmedTransport || !trimmedType || !trimmedVideoId) {
        return null;
    }

    const baseUrl = trimmedTransport
        .replace(/\/manifest\.json(?:\?.*)?$/i, '')
        .replace(/\/+$/, '');
    if (!baseUrl) {
        return null;
    }

    return `${baseUrl}/stream/${encodeURIComponent(trimmedType)}/${encodeURIComponent(trimmedVideoId)}.json`;
};

export type PlayerRouteParams = {
    encodedStream: string;
    streamTransportUrl?: string | null;
    metaTransportUrl?: string | null;
    type?: string | null;
    id?: string | null;
    videoId?: string | null;
};

export const buildPlayerRoutePath = ({
    encodedStream,
    streamTransportUrl,
    metaTransportUrl,
    type,
    id,
    videoId,
}: PlayerRouteParams): string => {
    const encoded = encodeURIComponent(encodedStream);
    if (streamTransportUrl && metaTransportUrl && type && id && videoId) {
        return `/player/${encoded}/${encodeURIComponent(streamTransportUrl)}/${encodeURIComponent(metaTransportUrl)}/${encodeURIComponent(type)}/${encodeURIComponent(id)}/${encodeURIComponent(videoId)}`;
    }
    return `/player/${encoded}`;
};

export type ResolveBingeRouteArgs = {
    streamTransportUrl?: string | null;
    metaTransportUrl?: string | null;
    type?: string | null;
    id?: string | null;
    videoId?: string | null;
    matchStreams: (streams: BingeStream[]) => BingeStream | null;
    encodeStream: (stream: BingeStream) => Promise<string | null | undefined>;
    fetchImpl?: typeof globalThis.fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
};

export const resolveBingeRoute = async ({
    streamTransportUrl,
    metaTransportUrl,
    type,
    id,
    videoId,
    matchStreams,
    encodeStream,
    fetchImpl = globalThis.fetch,
    signal,
    timeoutMs = 4000,
}: ResolveBingeRouteArgs): Promise<string | null> => {
    const streamUrl = buildAddonStreamUrl(streamTransportUrl, type, videoId);
    if (!streamUrl || typeof fetchImpl !== 'function') {
        return null;
    }

    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) {
            return null;
        }
        signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const timeoutId = globalThis.setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetchImpl(streamUrl, {
            method: 'GET',
            signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) {
            return null;
        }
        const data = (await response.json()) as { streams?: unknown } | null;
        if (controller.signal.aborted) {
            return null;
        }
        const streams = Array.isArray(data?.streams) ? (data.streams as BingeStream[]) : [];
        const matched = matchStreams(streams);
        if (!matched) {
            return null;
        }
        const encodedStream = await encodeStream(matched);
        if (typeof encodedStream !== 'string' || encodedStream.length === 0 || controller.signal.aborted) {
            return null;
        }
        return buildPlayerRoutePath({
            encodedStream,
            streamTransportUrl,
            metaTransportUrl,
            type,
            id,
            videoId,
        });
    } catch {
        return null;
    } finally {
        globalThis.clearTimeout(timeoutId);
        if (signal) {
            signal.removeEventListener('abort', onOuterAbort);
        }
    }
};

export type ContinueWatchingAddon = {
    manifest: { id: string };
    transportUrl: string;
};

export type ResolveContinueWatchingRouteArgs = {
    detailsDeepLink?: string | null;
    seriesId?: string | null;
    videoId?: string | null;
    profileId?: string | null;
    bingeWatching?: boolean;
    addons?: ContinueWatchingAddon[];
    encodeStream: (stream: BingeStream) => Promise<string | null | undefined>;
    toPath: (deepLink: string) => string;
    fetchImpl?: typeof globalThis.fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
};

export const resolveContinueWatchingRoute = async ({
    detailsDeepLink,
    seriesId,
    videoId: savedVideoId,
    profileId,
    bingeWatching,
    addons = [],
    encodeStream,
    toPath,
    fetchImpl = globalThis.fetch,
    signal,
    timeoutMs = 4000,
}: ResolveContinueWatchingRouteArgs): Promise<string | null> => {
    if (!detailsDeepLink || !seriesId || !bingeWatching) {
        return null;
    }
    const detailsPath = toPath(detailsDeepLink);
    const match = /^\/(?:detail|metadetails)\/series\/([^/?#]+)(?:\/([^/?#]+))?/.exec(detailsPath);
    if (!match) return null;

    let videoId: string | null | undefined;
    try {
        if (decodeURIComponent(match[1]) !== seriesId) return null;
        videoId = match[2] ? decodeURIComponent(match[2]) : savedVideoId;
    } catch {
        return null;
    }
    if (!videoId) return null;

    const pref = readSource(profileId || 'guest', seriesId);
    if (!pref) {
        return null;
    }

    const source = addons.find((item) => item.manifest.id === pref.addon);
    const metaTransportUrl = addons.find((item) => item.manifest.id === pref.metaAddon)?.transportUrl ??
        (/^tt\d+$/.test(seriesId) ? 'https://v3-cinemeta.strem.io/manifest.json' : null);
    if (source && metaTransportUrl) {
        const resolved = await resolveBingeRoute({
            streamTransportUrl: source.transportUrl,
            metaTransportUrl,
            type: 'series',
            id: seriesId,
            videoId,
            matchStreams: (streams) => matchSavedSource(streams, pref),
            encodeStream,
            fetchImpl,
            signal,
            timeoutMs,
        });
        if (resolved) return `${resolved}?resume=1`;
    }

    return detailsPath;
};
