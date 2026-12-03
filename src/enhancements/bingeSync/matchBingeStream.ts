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
