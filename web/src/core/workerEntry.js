const { createStreamStatisticsCache, isStreamEndpointUrl, normalizeStreamResponsePayload } = require('./normalizeStreamResponse');

const statistics = createStreamStatisticsCache();

if (typeof self !== 'undefined' && typeof self.fetch === 'function') {
    const nativeFetch = self.fetch.bind(self);
    self.fetch = async (input, init) => {
        const response = await nativeFetch(input, init);
        if (!isStreamEndpointUrl(input)) {
            return response;
        }
        if (!response?.ok) {
            statistics.remember(input);
            return response;
        }
        try {
            const clone = response.clone();
            const parsed = await clone.json();
            const { payload, changed } = normalizeStreamResponsePayload(parsed);
            statistics.remember(input, payload?.streams);
            if (!changed) {
                return response;
            }
            const headers = new Headers(response.headers);
            headers.delete('content-length');
            headers.set('content-type', 'application/json; charset=utf-8');
            return new Response(JSON.stringify(payload), {
                status: response.status,
                statusText: response.statusText,
                headers,
            });
        } catch {
            statistics.remember(input);
            return response;
        }
    };
}

require('@stremio/stremio-core-web/worker.js');

const initCore = self.init;
self.init = async (...args) => {
    await initCore(...args);
    const getCoreState = self.getState;
    self.getState = (model) => {
        const state = getCoreState(model);
        return model === 'meta_details' ? statistics.restore(state) : state;
    };
};
