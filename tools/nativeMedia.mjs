// One opaque handle per playback. Keep the upstream URL in process memory only.
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { publicMediaUrl, requestPublicRange } from './httpDiskCache.mjs';

export function createNativeMedia({requestRange = requestPublicRange} = {}) {
    const sessions = new Map();
    function release(token) {
        sessions.get(token)?.abort.abort();
        sessions.delete(token);
    }
    function register(input) {
        if (typeof input !== 'string' || input.length > 16384) return null;
        let url;
        try { url = publicMediaUrl(input); } catch { return null; }
        if (/\.(m3u8?|mpd|pls)$/i.test(url.pathname)) return null;
        while (sessions.size >= 16) release(sessions.keys().next().value);
        const token = randomUUID();
        sessions.set(token, {source: url.href, abort: new AbortController()});
        return token;
    }
    async function open(s, headers, signal) {
        // Concurrent subtitle and video ranges share the first redirect chain.
        while (!s.target && s.pending) await s.pending;
        signal.throwIfAborted();
        if (s.target) {
            const target = s.target;
            const result = await requestRange(target, headers, signal);
            if (target === s.source || ![401,403,404,410].includes(result.response.statusCode)) return result;
            result.response.destroy();
            if (s.target === target) s.target = null;
            return open(s, headers, signal);
        }
        let unlock;
        s.pending = new Promise(done => { unlock = done; });
        try {
            const result = await requestRange(s.source, headers, signal);
            if ([200,206].includes(result.response.statusCode)) s.target = result.url.href;
            return result;
        } finally {
            s.pending = null;
            unlock();
        }
    }
    async function serve(token, req, res, cors) {
        const s = sessions.get(token);
        if (!s) return res.writeHead(404,cors).end();
        const range = req.headers.range;
        if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return res.writeHead(416,cors).end();
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const signal = AbortSignal.any([controller.signal, s.abort.signal]);
        let response;
        try {
            const headers = {'Accept-Encoding':'identity','User-Agent':'libmpv'};
            if (range) headers.Range = range;
            ({response} = await open(s, headers, signal));
            const h = response.headers;
            const status = response.statusCode;
            if (![200,206].includes(status) || (h['content-encoding'] && h['content-encoding'] !== 'identity')) {
                response.destroy();
                return res.writeHead(status === 416 ? 416 : 502,cors).end();
            }
            const size = status === 206 ? h['content-range']?.split('/')[1] : h['content-length'];
            const etag = h.etag;
            if ((s.size && size && s.size !== size) || (s.etag && etag && s.etag !== etag)) throw Error('Changed media');
            s.size ??= size;
            s.etag ??= etag;
            const output = {...cors, 'Cache-Control':'no-store'};
            for (const key of ['content-type','content-range','content-length','accept-ranges','etag','last-modified']) {
                if (h[key]) output[key] = h[key];
            }
            res.writeHead(status,output);
            if (req.method === 'HEAD') {
                response.destroy();
                return res.end();
            }
            await pipeline(response,res,{signal});
        } catch {
            response?.destroy();
            if (!res.headersSent && !res.destroyed) res.writeHead(502,cors).end();
            else res.destroy();
        }
    }
    return {register,release,serve};
}
