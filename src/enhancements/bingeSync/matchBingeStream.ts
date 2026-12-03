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
