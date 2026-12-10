// Copyright (C) 2017-2026 Smart code 203358507

import { createSharedRequest } from './sharedRequest.ts';

const requestMetadata = createSharedRequest<Record<string, unknown> | null>();
export const fetchCinemeta = (type: string, id: string, signal?: AbortSignal) => {
    const url = `https://v3-cinemeta.strem.io/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
    return requestMetadata(url, async (requestSignal) => {
        const response = await fetch(url, {
            signal: AbortSignal.any([requestSignal, AbortSignal.timeout(4000)]),
        });
        if (!response.ok) return null;
        const { meta } = await response.json() ?? {};
        return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : null;
    }, signal).catch(() => null);
};
