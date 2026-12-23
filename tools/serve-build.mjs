import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lookupFillers } from './animeFillerList.mjs';
import { lookupContentAdvisory } from './contentAdvisory.mjs';
import { createSkipRefineService } from './skipRefine.mjs';
import { createHttpDiskCache } from './httpDiskCache.mjs';
import { createSubtitleSyncService, isValidHttpUrl, resolveFfmpegPath } from './subtitleSync.mjs';

let createNativeMedia = () => ({
    register: () => null,
    serve: async (_id, _req, res, headers) => {
        res.writeHead(404, headers).end();
    },
    release: () => {},
});
if (fs.existsSync(new URL('./nativeMedia.mjs', import.meta.url))) {
    ({ createNativeMedia } = await import('./nativeMedia.mjs'));
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BUILD_DIR = fs.existsSync(path.resolve(__dirname, '..', 'build'))
    ? path.resolve(__dirname, '..', 'build')
    : path.resolve(__dirname, '..', 'build-linux');
const BUILD_DIR = process.env.SE_BUILD_DIR || DEFAULT_BUILD_DIR;
const PORT = Number(process.env.PORT || 8080);
const PROXY_PORT = Number(process.env.PROXY_PORT || 11471);
const execute = promisify(execFile);
const STREMIO_SERVER_HOST = '127.0.0.1';
const STREMIO_SERVER_PORT = Number(process.env.STREMIO_ENHANCED_STREAMING_PORT || 11470);
const MAX_SYNC_BODY_BYTES = 64 * 1024;
const MAX_FONT_BODY_BYTES = 20 * 1024 * 1024;
const MPV_FONTS_DIR = path.join(os.tmpdir(), 'stremio-mpv-fonts');
const TRAKT_CLIENT_ID = '0e861f52c7365efe6da5ea3e2e6641b8d25d87aca3133e8d4f7dc8487368d14b';
const TRAKT_SYNC_ENDPOINTS = new Set([
    'sync/watchlist/movies',
    'sync/watchlist/shows',
    'sync/watched/movies',
    'sync/watched/shows',
    'sync/playback/movies',
    'sync/playback/episodes',
    'sync/watchlist',
    'sync/watchlist/remove',
    'sync/history',
    'sync/history/remove',
    'sync/ratings',
    'sync/ratings/remove',
    'sync/ratings/movies',
    'sync/ratings/shows',
    'sync/ratings/episodes',
]);
const IMDB_ID_RE = /^tt\d{5,12}$/;
const API_MEM_CACHE = new Map();
const API_CACHE_TTL_MS = 30 * 60 * 1000;
const API_CACHE_MAX_ENTRIES = 500;

const getApiCache = (key) => {
    const hit = API_MEM_CACHE.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > API_CACHE_TTL_MS) {
        API_MEM_CACHE.delete(key);
        return undefined;
    }
    return hit.value;
};

const setApiCache = (key, value) => {
    if (API_MEM_CACHE.size >= API_CACHE_MAX_ENTRIES) {
        const oldestKey = API_MEM_CACHE.keys().next().value;
        if (oldestKey !== undefined) API_MEM_CACHE.delete(oldestKey);
    }
    API_MEM_CACHE.set(key, { at: Date.now(), value });
};

const isAllowedLocalOrigin = (req) => {
    const reqOrigin = req.headers.origin;
    const webPort = webServer.address()?.port ?? PORT;
    return !reqOrigin || reqOrigin === `http://localhost:${webPort}` || reqOrigin === `http://127.0.0.1:${webPort}`;
};

const normalizeAnimeSkipName = (value) =>
    String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const mapAnimeSkipType = (rawName) => {
    const name = String(rawName || '').toLowerCase().trim();
    if (name === 'intro' || name === 'new intro' || name === 'mixed intro') return 'intro';
    if (name === 'recap') return 'recap';
    if (name === 'credits' || name === 'new credits' || name === 'mixed credits' || name === 'outro') return 'outro';
    if (name === 'preview') return 'postCredits';
    return null;
};

const convertAnimeSkipTimestamps = (timestamps, durationSec) => {
    if (!Array.isArray(timestamps) || timestamps.length === 0) return [];
    const sorted = timestamps
        .filter((item) => item && typeof item.at === 'number' && Number.isFinite(item.at) && item.at >= 0)
        .slice()
        .sort((a, b) => a.at - b.at);
    const segments = [];
    for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i];
        const segType = mapAnimeSkipType(cur.type?.name ?? cur.typeName);
        if (!segType) continue;
        const start = cur.at;
        const nextAt = i + 1 < sorted.length
            ? sorted[i + 1].at
            : (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > start ? durationSec : null);
        if (nextAt === null || nextAt - start < 5) continue;
        segments.push({ type: segType, start, end: nextAt });
    }
    return segments;
};

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.map': 'application/json',
};

const subtitleSync = createSubtitleSyncService();
const skipRefine = createSkipRefineService();
const proxyAgent = new http.Agent({ keepAlive: true, maxSockets: 32, keepAliveMsecs: 15000 });
const nativeMedia = createNativeMedia();
const httpDiskCache = createHttpDiskCache({
    getSettings: async () => {
        const response = await fetch(`http://${STREMIO_SERVER_HOST}:${STREMIO_SERVER_PORT}/settings`, { signal: AbortSignal.timeout(1500) });
        return response.ok ? (await response.json()).values : null;
    },
});
let ffmpegQueue = Promise.resolve();

const runSerializedFfmpeg = (task, signal) => {
    const queued = ffmpegQueue.then(async () => {
        if (signal?.aborted) {
            return { ok: false, reason: 'aborted' };
        }
        return task();
    });
    ffmpegQueue = queued.catch(() => undefined);
    return queued;
};

const getProxyCorsHeaders = (req) => {
    const origin = req.headers.origin || '*';
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'Content-Type',
        'Access-Control-Allow-Private-Network': 'true',
        'Vary': 'Origin',
    };
};

const sendJson = (req, res, statusCode, payload) => {
    if (res.writableEnded || res.destroyed || res.headersSent) return;
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        ...getProxyCorsHeaders(req),
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
};

const readJsonBody = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_SYNC_BODY_BYTES) {
            reject(new Error('Request body too large'));
            req.destroy();
            return;
        }
        chunks.push(chunk);
    });

    req.on('end', () => {
        try {
            const raw = Buffer.concat(chunks).toString('utf8');
            resolve(raw ? JSON.parse(raw) : {});
        } catch {
            reject(new Error('Invalid JSON body'));
        }
    });

    req.on('error', reject);
});

const statFile = async (filename) => {
    const entry = await fs.promises.stat(filename, { throwIfNoEntry: false }).catch(() => null);
    return entry?.isFile() ? entry : null;
};

const STATIC_MEM_CACHE = new Map();
const STATIC_MEM_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const STATIC_MEM_CACHE_MAX_FILE = 4 * 1024 * 1024;
let staticMemCacheBytes = 0;

const getCachedStaticBuffer = async (filePath, stat) => {
    if (stat.size > STATIC_MEM_CACHE_MAX_FILE) return null;
    const existing = STATIC_MEM_CACHE.get(filePath);
    if (existing && existing.mtimeMs === stat.mtimeMs && existing.size === stat.size) {
        return existing.buffer;
    }
    const buffer = await fs.promises.readFile(filePath);
    if (existing) {
        staticMemCacheBytes -= existing.buffer.length;
        STATIC_MEM_CACHE.delete(filePath);
    }
    while (staticMemCacheBytes + buffer.length > STATIC_MEM_CACHE_MAX_BYTES && STATIC_MEM_CACHE.size > 0) {
        const oldestKey = STATIC_MEM_CACHE.keys().next().value;
        const oldest = STATIC_MEM_CACHE.get(oldestKey);
        STATIC_MEM_CACHE.delete(oldestKey);
        if (oldest) staticMemCacheBytes -= oldest.buffer.length;
    }
    STATIC_MEM_CACHE.set(filePath, { buffer, mtimeMs: stat.mtimeMs, size: stat.size });
    staticMemCacheBytes += buffer.length;
    return buffer;
};

const webServer = http.createServer(async (req, res) => {
    try {
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
        if (reqPath === '/service-worker.js' && (req.method === 'GET' || req.method === 'HEAD')) {
            const killSw = [
                'self.addEventListener("install", () => self.skipWaiting());',
                'self.addEventListener("activate", (event) => {',
                '  event.waitUntil((async () => {',
                '    const keys = await caches.keys();',
                '    await Promise.all(keys.map((key) => caches.delete(key)));',
                '    await self.registration.unregister();',
                '    const clients = await self.clients.matchAll({ type: "window" });',
                '    clients.forEach((client) => client.navigate(client.url));',
                '  })());',
                '});',
            ].join('\n');
            res.writeHead(200, {
                'Content-Type': 'application/javascript; charset=utf-8',
                'Cache-Control': 'no-store, no-cache, must-revalidate',
                'Content-Length': Buffer.byteLength(killSw),
            });
            res.end(req.method === 'HEAD' ? undefined : killSw);
            return;
        }
        if (reqPath === '/ratings/advisory' && req.method === 'GET') {
            const params = new URL(req.url, 'http://localhost').searchParams;
            const data = await lookupContentAdvisory({
                imdbId: params.get('imdbId'),
                type: params.get('type'),
                episodeImdbId: params.get('episodeImdbId'),
                episodeRating: params.get('episodeRating'),
                rating: params.get('rating'),
                officialDescriptors: params.getAll('descriptor'),
                title: params.get('title'),
                year: params.get('year'),
                genres: params.getAll('genre'),
                tmdbApiKey: typeof req.headers['x-tmdb-key'] === 'string' ? req.headers['x-tmdb-key'] : '',
            });
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=60' });
            res.end(JSON.stringify(data));
            return;
        }
        if (reqPath === '/ratings/search' && req.method === 'GET') {
            const params = new URL(req.url, 'http://localhost').searchParams;
            const entity = params.get('entity');
            const term = params.get('term') || '';
            if (!['tvEpisode', 'movie'].includes(entity) || !term.trim() || term.length > 300) {
                res.writeHead(400).end();
                return;
            }
            const query = new URLSearchParams({ country: 'US', limit: '10', entity, term });
            const upstream = await fetch('https://itunes.apple.com/search?' + query, { signal: AbortSignal.timeout(3200) });
            if (!upstream.ok) { res.writeHead(502).end(); return; }
            const data = await upstream.json();
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=86400' });
            res.end(JSON.stringify({ results: data.results ?? [] }));
            return;
        }

        let filePath = path.resolve(BUILD_DIR, `.${reqPath}`);
        const relative = path.relative(BUILD_DIR, filePath);
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
            res.writeHead(403).end();
            return;
        }

        let stat = await statFile(filePath);
        if (!stat && !path.extname(relative)) {
            filePath = path.join(BUILD_DIR, 'index.html');
            stat = await statFile(filePath);
        }
        if (!stat) {
            res.writeHead(404).end();
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const isImmutableAsset =
            /^linux-\d+\//.test(relative) ||
            /\.[0-9a-f]{8,}\.(js|css|wasm)$/.test(relative) ||
            /^fonts\//.test(relative);
        const headers = {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            'Cache-Control': isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
        };
        if (/^\.(js|css|wasm)$/.test(ext) && stat.size >= 65536) {
            headers.Vary = 'Accept-Encoding';
            const accepted = new Map(String(req.headers['accept-encoding'] ?? '').toLowerCase().split(',').map((part) => {
                const [encoding, weight] = part.trim().split(';');
                return [encoding, weight ? Number(weight.trim().replace(/^q=/, '')) : 1];
            }));
            const variants = [['br', 'br'], ['gzip', 'gz']]
                .map(([encoding, extension]) => ({ encoding, extension, weight: accepted.get(encoding) ?? accepted.get('*') ?? 0 }))
                .sort((a, b) => b.weight - a.weight);
            for (const { encoding, extension, weight } of variants) {
                if (weight <= 0) continue;
                const compressed = await statFile(`${filePath}.${extension}`);
                if (!compressed) continue;
                filePath += `.${extension}`;
                stat = compressed;
                headers['Content-Encoding'] = encoding;
                break;
            }
        }

        headers['Content-Length'] = stat.size;
        const etag = `W/"${stat.size}-${stat.mtimeMs}-${headers['Content-Encoding'] ?? 'identity'}"`;
        headers.ETag = etag;
        if (req.headers['if-none-match'] === etag) {
            delete headers['Content-Length'];
            res.writeHead(304, headers).end();
            return;
        }
        res.writeHead(200, headers);
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        if (/^\.(html|js|css|wasm|br|gz|json|svg)$/.test(path.extname(filePath).toLowerCase())) {
            const cachedBuf = await getCachedStaticBuffer(filePath, stat);
            if (cachedBuf) {
                res.end(cachedBuf);
                return;
            }
        }
        const file = fs.createReadStream(filePath);
        file.on('error', () => res.destroy());
        res.once('close', () => file.destroy());
        file.pipe(res);
    } catch {
        if (res.headersSent) res.destroy();
        else res.writeHead(400).end();
    }
});

webServer.listen(PORT, '127.0.0.1', () => {
    console.log(`Stremio Enhanced Edition UI serving at http://localhost:${webServer.address().port}/`);
    const indexPath = path.join(BUILD_DIR, 'index.html');
    statFile(indexPath)
        .then((stat) => (stat ? getCachedStaticBuffer(indexPath, stat) : null))
        .catch(() => {});
});

// Zero-copy CORS proxy for local Stremio streaming server (11471 -> 11470) + helper routes
const proxyServer = http.createServer(async (req, res) => {
    if (!isAllowedLocalOrigin(req)) return res.writeHead(403).end();
    const origin = req.headers.origin || '*';
    if (req.method === 'OPTIONS') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || '*',
            'Access-Control-Allow-Private-Network': 'true',
        });
        res.end();
        return;
    }

    let parsedUrl = null;
    try {
        parsedUrl = new URL(req.url || '/', `http://${STREMIO_SERVER_HOST}:${PROXY_PORT}`);
    } catch {
        parsedUrl = null;
    }

    if (parsedUrl && req.method === 'GET' && parsedUrl.pathname === '/health') {
        sendJson(req, res, 200, { ok: true, engine: 'ffmpeg-cuealign' });
        return;
    }

    if (parsedUrl && req.method === 'POST' && ['/disk-media', '/native-media'].includes(parsedUrl.pathname)) {
        const webPort = webServer.address()?.port;
        if (![ `http://localhost:${webPort}`, `http://127.0.0.1:${webPort}` ].includes(req.headers.origin)) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            let body = '';
            for await (const chunk of req) {
                body += chunk;
                if (body.length > 16384) throw new Error('Media URL too long');
            }
            const { url } = JSON.parse(body);
            if (parsedUrl.pathname === '/native-media') {
                const id = nativeMedia.register(url);
                sendJson(req, res, 200, {url: id ? 'http://127.0.0.1:' + proxyServer.address().port + '/native-media/' + id : null});
                return;
            }
            const abort = new AbortController(); res.once("close", () => abort.abort());
            const token = typeof url === 'string' && await httpDiskCache.register(url, AbortSignal.any([abort.signal, AbortSignal.timeout(850)]));
            sendJson(req, res, 200, {
                url: token ? `http://127.0.0.1:${proxyServer.address().port}/disk-media/${token}` : null,
                filename: token ? httpDiskCache.filename(token) : undefined,
            });
        } catch {
            if (!res.destroyed) sendJson(req, res, 200, { url: null });
        }
        return;
    }

    const media = parsedUrl && /^\/native-media\/([0-9a-f-]{36})$/.exec(parsedUrl.pathname);
    if (media && ['GET', 'HEAD'].includes(req.method)) {
        await nativeMedia.serve(media[1], req, res, getProxyCorsHeaders(req));
        return;
    }
    if (media && req.method === 'DELETE') {
        nativeMedia.release(media[1]);
        res.writeHead(204, getProxyCorsHeaders(req)).end();
        return;
    }
    const diskMedia = parsedUrl && /^\/disk-media\/([0-9a-f-]{36})$/.exec(parsedUrl.pathname);
    if (diskMedia && ['GET', 'HEAD'].includes(req.method)) {
        await httpDiskCache.serve(diskMedia[1], req, res, getProxyCorsHeaders(req));
        return;
    }

    if (parsedUrl && req.method === 'GET' && parsedUrl.pathname === '/fillers') {
        const title = parsedUrl.searchParams.get('title') || '';
        try {
            sendJson(req, res, 200, await lookupFillers(title));
        } catch {
            sendJson(req, res, 200, { ok: false, filler: [], mixed: [] });
        }
        return;
    }

    if (parsedUrl && req.method === 'GET' && parsedUrl.pathname === '/sub-utf8') {
        const targetUrl = parsedUrl.searchParams.get('url');
        if (!isValidHttpUrl(targetUrl)) {
            sendJson(req, res, 400, { ok: false, error: 'Valid http(s) url query parameter is required' });
            return;
        }

        const controller = new AbortController();
        res.once('close', () => controller.abort());
        try {
            const cleanText = await subtitleSync.fetchNormalizedSubtitle(targetUrl, controller.signal);
            if (controller.signal.aborted || res.destroyed || res.headersSent) return;
            const body = Buffer.from(`\uFEFF${cleanText}`, 'utf8');
            res.writeHead(200, {
                ...getProxyCorsHeaders(req),
                'Content-Type': 'text/plain; charset=utf-8',
                'Content-Length': body.length,
                'Cache-Control': 'public, max-age=300',
            });
            res.end(body);
        } catch (error) {
            if (!controller.signal.aborted) {
                sendJson(req, res, 502, {
                    ok: false,
                    error: error instanceof Error ? error.message : 'Failed to fetch subtitle',
                });
            }
        }
        return;
    }

    if (parsedUrl && req.method === 'GET' && parsedUrl.pathname === '/embedded-subtitle-style') {
        const origin = req.headers.origin;
        const webPort = webServer.address()?.port ?? PORT;
        if (origin !== `http://localhost:${webPort}` && origin !== `http://127.0.0.1:${webPort}`) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        const { searchParams } = parsedUrl;
        const input = searchParams.get('url');
        const index = searchParams.get('index') ?? '';
        const ordinal = searchParams.get('ordinal');
        const from = Number(searchParams.get('from'));
        if (!isValidHttpUrl(input) || !/^(?:s:)?\d{1,5}$/.test(index) ||
            (ordinal !== null && !/^s:\d{1,5}$/.test(ordinal)) ||
            !Number.isSafeInteger(from) || from < 0 || from > 21_600_000) {
            sendJson(req, res, 400, { ok: false });
            return;
        }
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        // Keep cues that begin shortly before the window and preserve their media timestamps.
        const seekSeconds = Math.max(0, from / 1000 - 10);
        const endSeconds = from / 1000 + 60;
        const extract = (streamIndex) => execute(resolveFfmpegPath(), [
            '-nostdin', '-v', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto',
            '-copyts', '-start_at_zero', '-ss', String(seekSeconds), '-i', input, '-to', String(endSeconds),
            '-map', `0:${streamIndex}`, '-c:s', 'srt', '-f', 'srt', 'pipe:1',
        ], { timeout: 12000, signal: controller.signal, maxBuffer: 512 * 1024, windowsHide: true });
        try {
            const { stdout } = await extract(index).catch((error) => {
                const wrongStream = /matches no streams|does not contain any stream|subtitle encoding currently only possible/i.test(error.stderr ?? '');
                if (wrongStream && ordinal && ordinal !== index && !controller.signal.aborted) {
                    return extract(ordinal);
                }
                throw error;
            });
            res.writeHead(200, { ...getProxyCorsHeaders(req), 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, max-age=300' });
            res.end(stdout);
        } catch {
            if (!controller.signal.aborted) sendJson(req, res, 502, { ok: false });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/subtitle-font') {
        const reqOrigin = req.headers.origin;
        const webPort = webServer.address()?.port ?? PORT;
        if (reqOrigin && reqOrigin !== `http://localhost:${webPort}` && reqOrigin !== `http://127.0.0.1:${webPort}`) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const rawName = String(req.headers['x-font-name'] || 'CustomFont').trim();
            const safeBase = rawName.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 80) || 'CustomFont';
            const chunks = [];
            let total = 0;
            await new Promise((resolve, reject) => {
                req.on('data', (chunk) => {
                    total += chunk.length;
                    if (total > MAX_FONT_BODY_BYTES) {
                        reject(new Error('Font too large'));
                        req.destroy();
                        return;
                    }
                    chunks.push(chunk);
                });
                req.on('end', resolve);
                req.on('error', reject);
            });
            const bytes = Buffer.concat(chunks);
            if (bytes.length < 16) {
                sendJson(req, res, 400, { ok: false, error: 'Empty font payload' });
                return;
            }
            const ext = bytes.subarray(0, 4).toString('ascii') === 'OTTO' ? '.otf' : '.ttf';
            await fs.promises.mkdir(MPV_FONTS_DIR, { recursive: true });
            const fileName = safeBase.endsWith(ext) ? safeBase : `${safeBase}${ext}`;
            const filePath = path.join(MPV_FONTS_DIR, fileName);
            await fs.promises.writeFile(filePath, bytes);
            // Derive a readable font family name (e.g. "IBMPlexSansArabic-Medium" -> "IBM Plex Sans Arabic")
            const fontName = rawName
                .replace(/\.[^.]+$/, '')
                .replace(/[-_](?:Thin|ExtraLight|Light|Regular|Medium|SemiBold|Bold|ExtraBold|Black|Italic|VariableFont.*)$/i, '')
                .replace(/([a-z])([A-Z])/g, '$1 $2')
                .replace(/[_-]+/g, ' ')
                .trim() || safeBase;
            sendJson(req, res, 200, { ok: true, dir: MPV_FONTS_DIR, fontName, filePath });
        } catch {
            sendJson(req, res, 502, { ok: false });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/trakt/sync') {
        const reqOrigin = req.headers.origin;
        const webPort = webServer.address()?.port ?? PORT;
        if (reqOrigin && reqOrigin !== `http://localhost:${webPort}` && reqOrigin !== `http://127.0.0.1:${webPort}`) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { endpoint, method = 'GET', token, payload } = body ?? {};
            const cleanEndpoint = typeof endpoint === 'string' ? endpoint.trim().replace(/^\/+/, '') : '';
            const upperMethod = typeof method === 'string' ? method.toUpperCase() : 'GET';
            if (!TRAKT_SYNC_ENDPOINTS.has(cleanEndpoint) || !['GET', 'POST'].includes(upperMethod) || typeof token !== 'string' || !token.trim()) {
                sendJson(req, res, 400, { ok: false, error: 'Invalid Trakt sync request' });
                return;
            }
            const query = upperMethod === 'GET' && cleanEndpoint.startsWith('sync/playback/') ? '?limit=100' : '';
            const headers = {
                'Authorization': `Bearer ${token.trim()}`,
                'trakt-api-version': '2',
                'trakt-api-key': TRAKT_CLIENT_ID,
                'User-Agent': 'Stremio/5.0.0',
            };
            const fetchInit = {
                method: upperMethod,
                headers,
                signal: AbortSignal.timeout(10000),
            };
            if (upperMethod === 'POST') {
                headers['Content-Type'] = 'application/json';
                fetchInit.body = JSON.stringify(payload ?? {});
            }
            const upstream = await fetch(`https://api.trakt.tv/${cleanEndpoint}${query}`, fetchInit);
            if (!upstream.ok) {
                sendJson(req, res, upstream.status, { ok: false, status: upstream.status, data: null });
                return;
            }
            const data = await upstream.json().catch(() => null);
            sendJson(req, res, 200, { ok: true, status: upstream.status, data });
        } catch {
            sendJson(req, res, 502, { ok: false, data: null });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/trakt/scrobble') {
        const reqOrigin = req.headers.origin;
        const webPort = webServer.address()?.port ?? PORT;
        if (reqOrigin && reqOrigin !== `http://localhost:${webPort}` && reqOrigin !== `http://127.0.0.1:${webPort}`) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { action, token, payload } = body ?? {};
            if (!['start', 'pause', 'stop'].includes(action) || typeof token !== 'string' || !token.trim() || !payload || typeof payload !== 'object') {
                sendJson(req, res, 400, { ok: false, error: 'Invalid Trakt scrobble request' });
                return;
            }
            const upstream = await fetch(`https://api.trakt.tv/scrobble/${action}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token.trim()}`,
                    'trakt-api-version': '2',
                    'trakt-api-key': TRAKT_CLIENT_ID,
                    'User-Agent': 'Stremio/5.0.0',
                },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(8000),
            });
            sendJson(req, res, upstream.ok ? 200 : upstream.status, { ok: upstream.ok, status: upstream.status });
        } catch {
            sendJson(req, res, 502, { ok: false, reason: 'trakt_scrobble_failed' });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/trakt/playback') {
        const reqOrigin = req.headers.origin;
        const webPort = webServer.address()?.port ?? PORT;
        if (reqOrigin && reqOrigin !== `http://localhost:${webPort}` && reqOrigin !== `http://127.0.0.1:${webPort}`) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { resource, token } = body ?? {};
            if (!['movies', 'episodes'].includes(resource) || typeof token !== 'string' || !token.trim()) {
                sendJson(req, res, 400, { ok: false, error: 'Invalid Trakt playback request' });
                return;
            }
            const upstream = await fetch(`https://api.trakt.tv/sync/playback/${resource}?limit=100`, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token.trim()}`,
                    'trakt-api-version': '2',
                    'trakt-api-key': TRAKT_CLIENT_ID,
                    'User-Agent': 'Stremio/5.0.0',
                },
                signal: AbortSignal.timeout(8000),
            });
            if (!upstream.ok) {
                sendJson(req, res, upstream.status, { ok: false, items: [] });
                return;
            }
            const items = await upstream.json();
            sendJson(req, res, 200, { ok: true, items: Array.isArray(items) ? items : [] });
        } catch {
            sendJson(req, res, 502, { ok: false, items: [] });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/trakt/comments') {
        if (!isAllowedLocalOrigin(req)) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { action = 'list', mediaType = 'movie', imdbId, season, episode, sort = 'likes', token, comment, spoiler = false, commentId } = body ?? {};
            const baseHeaders = {
                'trakt-api-version': '2',
                'trakt-api-key': TRAKT_CLIENT_ID,
                'User-Agent': 'Stremio/5.0.0',
            };
            if (typeof token === 'string' && token.trim()) {
                baseHeaders['Authorization'] = `Bearer ${token.trim()}`;
            }

            if (action === 'list') {
                const cleanId = typeof imdbId === 'string' ? imdbId.trim() : '';
                const safeSort = ['likes', 'newest', 'highest'].includes(sort) ? sort : 'likes';
                if (!IMDB_ID_RE.test(cleanId)) {
                    sendJson(req, res, 400, { ok: false, comments: [], error: 'Valid imdbId required' });
                    return;
                }
                let traktPath = '';
                if (mediaType === 'movie') {
                    traktPath = `movies/${cleanId}/comments/${safeSort}?limit=30&extended=full`;
                } else if (mediaType === 'episode' && Number.isFinite(Number(season)) && Number.isFinite(Number(episode))) {
                    traktPath = `shows/${cleanId}/seasons/${Math.trunc(Number(season))}/episodes/${Math.trunc(Number(episode))}/comments/${safeSort}?limit=30&extended=full`;
                } else {
                    traktPath = `shows/${cleanId}/comments/${safeSort}?limit=30&extended=full`;
                }
                const upstream = await fetch(`https://api.trakt.tv/${traktPath}`, {
                    method: 'GET',
                    headers: baseHeaders,
                    signal: AbortSignal.timeout(10000),
                });
                if (!upstream.ok) {
                    sendJson(req, res, upstream.status, { ok: false, status: upstream.status, comments: [] });
                    return;
                }
                const comments = await upstream.json().catch(() => []);
                sendJson(req, res, 200, { ok: true, comments: Array.isArray(comments) ? comments : [] });
                return;
            }

            if (action === 'post') {
                const cleanId = typeof imdbId === 'string' ? imdbId.trim() : '';
                const cleanComment = typeof comment === 'string' ? comment.trim() : '';
                if (!baseHeaders['Authorization'] || !IMDB_ID_RE.test(cleanId) || cleanComment.length === 0 || cleanComment.length > 4000) {
                    sendJson(req, res, 400, { ok: false, error: 'Valid Trakt auth, imdbId, and comment required' });
                    return;
                }
                let postBody = null;
                if (mediaType === 'movie') {
                    postBody = { movie: { ids: { imdb: cleanId } }, comment: cleanComment, spoiler: Boolean(spoiler) };
                } else if (mediaType === 'episode' && Number.isFinite(Number(season)) && Number.isFinite(Number(episode))) {
                    const epRes = await fetch(
                        `https://api.trakt.tv/shows/${cleanId}/seasons/${Math.trunc(Number(season))}/episodes/${Math.trunc(Number(episode))}`,
                        { method: 'GET', headers: baseHeaders, signal: AbortSignal.timeout(8000) }
                    );
                    const epData = epRes.ok ? await epRes.json().catch(() => null) : null;
                    if (!epData?.ids) {
                        sendJson(req, res, 404, { ok: false, error: 'Episode not found on Trakt' });
                        return;
                    }
                    postBody = { episode: { ids: epData.ids }, comment: cleanComment, spoiler: Boolean(spoiler) };
                } else {
                    postBody = { show: { ids: { imdb: cleanId } }, comment: cleanComment, spoiler: Boolean(spoiler) };
                }
                const upstream = await fetch('https://api.trakt.tv/comments', {
                    method: 'POST',
                    headers: { ...baseHeaders, 'Content-Type': 'application/json' },
                    body: JSON.stringify(postBody),
                    signal: AbortSignal.timeout(10000),
                });
                const data = await upstream.json().catch(() => null);
                sendJson(req, res, upstream.ok ? 200 : upstream.status, { ok: upstream.ok, status: upstream.status, data });
                return;
            }

            if (action === 'like') {
                const numericId = Number(commentId);
                if (!baseHeaders['Authorization'] || !Number.isInteger(numericId) || numericId <= 0) {
                    sendJson(req, res, 400, { ok: false, error: 'Valid Trakt auth and commentId required' });
                    return;
                }
                const upstream = await fetch(`https://api.trakt.tv/comments/${numericId}/like`, {
                    method: 'POST',
                    headers: baseHeaders,
                    signal: AbortSignal.timeout(8000),
                });
                sendJson(req, res, upstream.ok ? 200 : upstream.status, { ok: upstream.ok, status: upstream.status });
                return;
            }

            sendJson(req, res, 400, { ok: false, error: 'Unsupported Trakt comments action' });
        } catch {
            sendJson(req, res, 502, { ok: false, comments: [] });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/mdblist/ratings') {
        if (!isAllowedLocalOrigin(req)) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { apiKey, mode = 'single', mediaType = 'movie', imdbId, imdbIds } = body ?? {};
            const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
            if (!cleanKey) {
                sendJson(req, res, 400, { ok: false, error: 'MDBList apiKey required' });
                return;
            }

            if (mode === 'single') {
                const cleanId = typeof imdbId === 'string' ? imdbId.trim() : '';
                if (!IMDB_ID_RE.test(cleanId)) {
                    sendJson(req, res, 400, { ok: false, error: 'Valid imdbId required' });
                    return;
                }
                const cacheKey = `mdblist:single:${cleanId}`;
                const cached = getApiCache(cacheKey);
                if (cached !== undefined) {
                    sendJson(req, res, 200, { ok: true, data: cached });
                    return;
                }
                const upstream = await fetch(
                    `https://api.mdblist.com/?apikey=${encodeURIComponent(cleanKey)}&i=${encodeURIComponent(cleanId)}`,
                    { method: 'GET', signal: AbortSignal.timeout(9000) }
                );
                if (!upstream.ok) {
                    sendJson(req, res, upstream.status, { ok: false, data: null });
                    return;
                }
                const data = await upstream.json().catch(() => null);
                if (data && data.response !== false) {
                    setApiCache(cacheKey, data);
                }
                sendJson(req, res, 200, { ok: true, data });
                return;
            }

            if (mode === 'batch') {
                const rawList = Array.isArray(imdbIds) ? imdbIds : [];
                const cleanIds = Array.from(new Set(
                    rawList.filter((id) => typeof id === 'string' && IMDB_ID_RE.test(id.trim())).map((id) => id.trim())
                )).slice(0, 200);
                if (cleanIds.length === 0) {
                    sendJson(req, res, 200, { ok: true, items: {} });
                    return;
                }
                const items = {};
                const uncached = [];
                for (const id of cleanIds) {
                    const cached = getApiCache(`mdblist:single:${id}`);
                    if (cached !== undefined) {
                        items[id] = cached;
                    } else {
                        uncached.push(id);
                    }
                }
                if (uncached.length > 0) {
                    const kind = mediaType === 'movie' ? 'movie' : 'show';
                    let batchWorked = false;
                    try {
                        const batchRes = await fetch(
                            `https://api.mdblist.com/imdb/${kind}?apikey=${encodeURIComponent(cleanKey)}`,
                            {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ ids: uncached, append_to_response: ['ratings'] }),
                                signal: AbortSignal.timeout(10000),
                            }
                        );
                        if (batchRes.ok) {
                            const list = await batchRes.json().catch(() => null);
                            if (Array.isArray(list)) {
                                batchWorked = true;
                                for (const entry of list) {
                                    const entryId = entry?.ids?.imdb || entry?.imdbid || entry?.imdb_id;
                                    if (typeof entryId === 'string' && IMDB_ID_RE.test(entryId)) {
                                        setApiCache(`mdblist:single:${entryId}`, entry);
                                        items[entryId] = entry;
                                    }
                                }
                            }
                        }
                    } catch { /* fall back to single lookups */ }

                    if (!batchWorked) {
                        const fallbackIds = uncached.slice(0, 20);
                        const concurrency = 5;
                        let cursor = 0;
                        const worker = async () => {
                            while (cursor < fallbackIds.length) {
                                const id = fallbackIds[cursor++];
                                try {
                                    const singleRes = await fetch(
                                        `https://api.mdblist.com/?apikey=${encodeURIComponent(cleanKey)}&i=${encodeURIComponent(id)}`,
                                        { method: 'GET', signal: AbortSignal.timeout(7000) }
                                    );
                                    if (singleRes.ok) {
                                        const data = await singleRes.json().catch(() => null);
                                        if (data && data.response !== false) {
                                            setApiCache(`mdblist:single:${id}`, data);
                                            items[id] = data;
                                        }
                                    }
                                } catch { /* skip failed item */ }
                            }
                        };
                        await Promise.all(Array.from({ length: Math.min(concurrency, fallbackIds.length) }, worker));
                    }
                }
                sendJson(req, res, 200, { ok: true, items });
                return;
            }

            sendJson(req, res, 400, { ok: false, error: 'Unsupported MDBList mode' });
        } catch {
            sendJson(req, res, 502, { ok: false, items: {} });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/tmdb/reviews') {
        if (!isAllowedLocalOrigin(req)) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { apiKey, imdbId, mediaType = 'movie' } = body ?? {};
            const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
            const cleanId = typeof imdbId === 'string' ? imdbId.trim() : '';
            if (!cleanKey || !IMDB_ID_RE.test(cleanId)) {
                sendJson(req, res, 400, { ok: false, reviews: [], error: 'Valid TMDB apiKey and imdbId required' });
                return;
            }
            const cacheKey = `tmdb:reviews:${cleanId}`;
            const cached = getApiCache(cacheKey);
            if (cached !== undefined) {
                sendJson(req, res, 200, { ok: true, ...cached });
                return;
            }
            const isBearer = cleanKey.length > 50 || cleanKey.startsWith('eyJ');
            const headers = isBearer ? { 'Authorization': `Bearer ${cleanKey}` } : {};
            const authQuery = isBearer ? '' : `&api_key=${encodeURIComponent(cleanKey)}`;
            const findRes = await fetch(
                `https://api.themoviedb.org/3/find/${encodeURIComponent(cleanId)}?external_source=imdb_id${authQuery}`,
                { method: 'GET', headers, signal: AbortSignal.timeout(8000) }
            );
            if (!findRes.ok) {
                sendJson(req, res, findRes.status, { ok: false, reviews: [] });
                return;
            }
            const findData = await findRes.json().catch(() => null);
            const movieHit = Array.isArray(findData?.movie_results) ? findData.movie_results[0] : null;
            const tvHit = Array.isArray(findData?.tv_results) ? findData.tv_results[0] : null;
            const hit = mediaType === 'movie' ? (movieHit || tvHit) : (tvHit || movieHit);
            const kind = hit === movieHit && movieHit ? 'movie' : 'tv';
            if (!hit?.id) {
                const emptyResult = { tmdbId: null, voteAverage: null, voteCount: 0, reviews: [] };
                setApiCache(cacheKey, emptyResult);
                sendJson(req, res, 200, { ok: true, ...emptyResult });
                return;
            }
            const reviewsRes = await fetch(
                `https://api.themoviedb.org/3/${kind}/${hit.id}/reviews?language=en-US&page=1${authQuery}`,
                { method: 'GET', headers, signal: AbortSignal.timeout(8000) }
            );
            const reviewsData = reviewsRes.ok ? await reviewsRes.json().catch(() => null) : null;
            const payload = {
                tmdbId: hit.id,
                voteAverage: typeof hit.vote_average === 'number' ? hit.vote_average : null,
                voteCount: typeof hit.vote_count === 'number' ? hit.vote_count : 0,
                reviews: Array.isArray(reviewsData?.results) ? reviewsData.results : [],
            };
            setApiCache(cacheKey, payload);
            sendJson(req, res, 200, { ok: true, ...payload });
        } catch {
            sendJson(req, res, 502, { ok: false, reviews: [] });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/animeskip/segments') {
        if (!isAllowedLocalOrigin(req)) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { clientId, showTitle, season, episode, absoluteEpisode, durationSec } = body ?? {};
            const cleanClientId = typeof clientId === 'string' ? clientId.trim() : '';
            const cleanTitle = typeof showTitle === 'string' ? showTitle.trim() : '';
            if (!cleanClientId || !cleanTitle) {
                sendJson(req, res, 400, { ok: false, segments: [] });
                return;
            }
            const cacheKey = `animeskip:${normalizeAnimeSkipName(cleanTitle)}|${season ?? ''}|${episode ?? ''}|${absoluteEpisode ?? ''}`;
            const cached = getApiCache(cacheKey);
            if (cached !== undefined) {
                sendJson(req, res, 200, { ok: true, segments: cached });
                return;
            }
            const gqlHeaders = {
                'Content-Type': 'application/json',
                'X-Client-ID': cleanClientId,
            };
            const showRes = await fetch('https://api.anime-skip.com/graphql', {
                method: 'POST',
                headers: gqlHeaders,
                body: JSON.stringify({
                    query: 'query ($search: String!) { searchShows(search: $search, limit: 8) { id name originalName } }',
                    variables: { search: cleanTitle },
                }),
                signal: AbortSignal.timeout(7000),
            });
            if (!showRes.ok) {
                sendJson(req, res, showRes.status, { ok: false, segments: [] });
                return;
            }
            const showJson = await showRes.json().catch(() => null);
            const shows = Array.isArray(showJson?.data?.searchShows) ? showJson.data.searchShows : [];
            const targetNorm = normalizeAnimeSkipName(cleanTitle);
            const bestShow = shows.find((s) =>
                normalizeAnimeSkipName(s?.name) === targetNorm || normalizeAnimeSkipName(s?.originalName) === targetNorm
            ) || shows[0];
            if (!bestShow?.id) {
                setApiCache(cacheKey, []);
                sendJson(req, res, 200, { ok: true, segments: [] });
                return;
            }
            const epRes = await fetch('https://api.anime-skip.com/graphql', {
                method: 'POST',
                headers: gqlHeaders,
                body: JSON.stringify({
                    query: 'query ($showId: ID!) { findEpisodesByShowId(showId: $showId) { season number absoluteNumber name timestamps { at type { name } } } }',
                    variables: { showId: bestShow.id },
                }),
                signal: AbortSignal.timeout(8000),
            });
            if (!epRes.ok) {
                sendJson(req, res, epRes.status, { ok: false, segments: [] });
                return;
            }
            const epJson = await epRes.json().catch(() => null);
            const episodes = Array.isArray(epJson?.data?.findEpisodesByShowId) ? epJson.data.findEpisodesByShowId : [];
            const absStr = Number.isFinite(Number(absoluteEpisode)) ? String(Math.trunc(Number(absoluteEpisode))) : null;
            const seasonStr = Number.isFinite(Number(season)) ? String(Math.trunc(Number(season))) : null;
            const epStr = Number.isFinite(Number(episode)) ? String(Math.trunc(Number(episode))) : null;
            const matchedEpisode =
                (absStr && episodes.find((e) => String(e?.absoluteNumber ?? '') === absStr)) ||
                (seasonStr && epStr && episodes.find((e) => String(e?.season ?? '') === seasonStr && String(e?.number ?? '') === epStr)) ||
                (epStr && episodes.find((e) => String(e?.number ?? '') === epStr)) ||
                null;
            const segments = matchedEpisode
                ? convertAnimeSkipTimestamps(matchedEpisode.timestamps, typeof durationSec === 'number' ? durationSec : null)
                : [];
            setApiCache(cacheKey, segments);
            sendJson(req, res, 200, { ok: true, segments });
        } catch {
            sendJson(req, res, 502, { ok: false, segments: [] });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/introdb/segments') {
        if (!isAllowedLocalOrigin(req)) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        try {
            const body = await readJsonBody(req);
            const { imdbId, season, episode, durationSec, episodeTitle, apiKey } = body ?? {};
            const cleanId = typeof imdbId === 'string' ? imdbId.trim() : '';
            if (!IMDB_ID_RE.test(cleanId)) {
                sendJson(req, res, 400, { ok: false, theIntroDb: null, introDbApp: null });
                return;
            }
            const headers = {};
            const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
            if (cleanKey) {
                headers['X-API-Key'] = cleanKey;
                headers['Authorization'] = `Bearer ${cleanKey}`;
            }
            const v4Params = new URLSearchParams({ imdb_id: cleanId });
            const appParams = new URLSearchParams({ imdb_id: cleanId });
            if (Number.isFinite(Number(season))) {
                v4Params.set('season', String(Math.trunc(Number(season))));
                appParams.set('season', String(Math.trunc(Number(season))));
            }
            if (Number.isFinite(Number(episode))) {
                v4Params.set('episode', String(Math.trunc(Number(episode))));
                appParams.set('episode', String(Math.trunc(Number(episode))));
            }
            if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 60) {
                v4Params.set('duration_ms', String(Math.round(durationSec * 1000)));
                v4Params.set('details', 'true');
            }
            if (typeof episodeTitle === 'string' && episodeTitle.trim() && Number.isFinite(Number(episode))) {
                v4Params.set('episode_title', episodeTitle.trim());
            }
            const [v4Res, appRes] = await Promise.all([
                fetch(`https://api.theintrodb.org/v4/media?${v4Params.toString()}`, { method: 'GET', headers, signal: AbortSignal.timeout(5000) }).catch(() => null),
                fetch(`https://api.introdb.app/segments?${appParams.toString()}`, { method: 'GET', headers, signal: AbortSignal.timeout(5000) }).catch(() => null),
            ]);
            const theIntroDb = v4Res && v4Res.ok ? await v4Res.json().catch(() => null) : null;
            const introDbApp = appRes && appRes.ok ? await appRes.json().catch(() => null) : null;
            sendJson(req, res, 200, { ok: true, theIntroDb, introDbApp });
        } catch {
            sendJson(req, res, 502, { ok: false, theIntroDb: null, introDbApp: null });
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/skip-refine') {
        const reqOrigin = req.headers.origin;
        const webPort = webServer.address()?.port ?? PORT;
        if (reqOrigin && reqOrigin !== `http://localhost:${webPort}` && reqOrigin !== `http://127.0.0.1:${webPort}`) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        try {
            const body = await readJsonBody(req);
            const { streamUrl, durationSec, segments } = body ?? {};
            if (!isValidHttpUrl(streamUrl)) {
                sendJson(req, res, 400, { ok: false, error: 'Valid http(s) streamUrl is required' });
                return;
            }
            const response = await runSerializedFfmpeg(() => skipRefine.refineSkipSegments({
                streamUrl,
                durationSec: typeof durationSec === 'number' && Number.isFinite(durationSec) ? durationSec : null,
                segments: Array.isArray(segments) ? segments : [],
                signal: controller.signal,
            }), controller.signal);
            if (!controller.signal.aborted) sendJson(req, res, 200, response);
        } catch {
            if (!controller.signal.aborted) sendJson(req, res, 502, { ok: false, reason: 'skip_refine_failed' });
        } finally {
            controller.abort();
        }
        return;
    }

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/sync') {
        const reqOrigin = req.headers.origin;
        const webPort = webServer.address()?.port ?? PORT;
        if (reqOrigin && reqOrigin !== `http://localhost:${webPort}` && reqOrigin !== `http://127.0.0.1:${webPort}`) {
            sendJson(req, res, 403, { ok: false });
            return;
        }
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        try {
            const body = await readJsonBody(req);
            const { streamUrl, subtitleUrl } = body ?? {};

            if (!isValidHttpUrl(streamUrl) || !isValidHttpUrl(subtitleUrl)) {
                sendJson(req, res, 400, { ok: false, error: 'Valid http(s) streamUrl and subtitleUrl are required' });
                return;
            }

            const response = await runSerializedFfmpeg(
                () => subtitleSync.syncSubtitle({ streamUrl, subtitleUrl, signal: controller.signal }),
                controller.signal
            );
            if (!controller.signal.aborted) sendJson(req, res, 200, response);
        } catch {
            if (!controller.signal.aborted) sendJson(req, res, 502, { ok: false, reason: 'sync_failed' });
        } finally {
            controller.abort();
        }
        return;
    }

    const headers = { ...req.headers, host: `${STREMIO_SERVER_HOST}:${STREMIO_SERVER_PORT}`, origin: `http://${STREMIO_SERVER_HOST}:${STREMIO_SERVER_PORT}` };
    const upstream = http.request({
        agent: proxyAgent,
        hostname: STREMIO_SERVER_HOST,
        port: STREMIO_SERVER_PORT,
        path: req.url,
        method: req.method,
        headers,
    }, (upRes) => {
        const outHeaders = {
            ...upRes.headers,
            'access-control-allow-origin': origin,
            'access-control-allow-private-network': 'true',
        };
        res.writeHead(upRes.statusCode || 200, outHeaders);
        upRes.pipe(res);
    });

    const abortUpstream = () => {
        if (!res.writableEnded) {
            upstream.destroy();
        }
    };
    req.once('aborted', abortUpstream);
    res.once('close', abortUpstream);

    upstream.on('error', () => {
        if (res.writableEnded || res.destroyed) return;
        if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': origin });
        }
        res.end(`Stremio streaming server unreachable on 127.0.0.1:${STREMIO_SERVER_PORT}`);
    });

    req.pipe(upstream);
});

proxyServer.listen(PROXY_PORT, '127.0.0.1', () => {
    console.log(`Stremio streaming server CORS proxy listening at http://127.0.0.1:${proxyServer.address().port}/ -> :${STREMIO_SERVER_PORT}`);
});
