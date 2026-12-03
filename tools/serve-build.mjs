import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, '..', 'build');
const PORT = Number(process.env.PORT || 8080);
const PROXY_PORT = Number(process.env.PROXY_PORT || 11471);
const STREMIO_SERVER_HOST = '127.0.0.1';
const STREMIO_SERVER_PORT = 11470;

const MAX_SYNC_BODY_BYTES = 64 * 1024;
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const SUBTITLE_FETCH_TIMEOUT_MS = 5_000;
const FFMPEG_TIMEOUT_MS = 10_000;
const BUNDLED_STREMIO_FFMPEG = 'C:\\Users\\Moham\\AppData\\Local\\Programs\\Stremio\\ffmpeg.exe';

const MIN_CUES = 5;
const MAX_OFFSET_MS = 60_000;
const BIN_SIZE_MS = 100;
const INLIER_TOLERANCE_MS = 350;
const SCALE_ONE_TIE_MARGIN = 0.02;
const CANDIDATE_SCALES = [
    1,
    23.976 / 25,
    25 / 23.976,
    23.976 / 24,
    24 / 23.976,
];

const TIMESTAMP_LINE_RE =
    /^\s*(\d{1,3}:)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,3}:)?(\d{2}):(\d{2})[.,](\d{1,3})(?:\s.*)?$/;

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

const resolveFfmpegPath = () => {
    if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
        return process.env.FFMPEG_PATH;
    }
    if (fs.existsSync(BUNDLED_STREMIO_FFMPEG)) {
        return BUNDLED_STREMIO_FFMPEG;
    }
    const localAppDataFfmpeg = process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Stremio', 'ffmpeg.exe')
        : '';
    if (localAppDataFfmpeg && fs.existsSync(localAppDataFfmpeg)) {
        return localAppDataFfmpeg;
    }
    return 'ffmpeg';
};

const parseTimestampMs = (hoursPart, minutesPart, secondsPart, millisPart) => {
    const hours = hoursPart ? Number.parseInt(hoursPart.slice(0, -1), 10) : 0;
    const minutes = Number.parseInt(minutesPart, 10);
    const seconds = Number.parseInt(secondsPart, 10);
    const paddedMillis = millisPart.padEnd(3, '0');
    const millis = Number.parseInt(paddedMillis, 10);

    if (
        !Number.isFinite(hours) ||
        !Number.isFinite(minutes) ||
        !Number.isFinite(seconds) ||
        !Number.isFinite(millis) ||
        minutes >= 60 ||
        seconds >= 60
    ) {
        return null;
    }

    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
};

const parseSubtitleCues = (text) => {
    if (typeof text !== 'string' || text.length === 0) {
        return [];
    }

    const cues = [];
    const lines = text.split(/\r?\n/);

    for (const line of lines) {
        if (!line.includes('-->')) {
            continue;
        }

        const match = TIMESTAMP_LINE_RE.exec(line);
        if (!match) {
            continue;
        }

        const startMs = parseTimestampMs(match[1], match[2], match[3], match[4]);
        const endMs = parseTimestampMs(match[5], match[6], match[7], match[8]);

        if (startMs === null || endMs === null || endMs <= startMs) {
            continue;
        }

        cues.push({ startMs, endMs });
    }

    return cues;
};

const computeMedian = (values) => {
    if (values.length === 0) {
        return 0;
    }

    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);

    return sorted.length % 2 === 1
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
};

const collectInlierDeltas = (refStarts, scaledTargetStarts, centerOffsetMs) => {
    const inliers = [];
    let i = 0;
    let j = 0;

    while (i < refStarts.length && j < scaledTargetStarts.length) {
        const delta = refStarts[i] - scaledTargetStarts[j];
        const err = delta - centerOffsetMs;

        if (Math.abs(err) <= INLIER_TOLERANCE_MS) {
            inliers.push(delta);
            i += 1;
            j += 1;
        } else if (err < -INLIER_TOLERANCE_MS) {
            i += 1;
        } else {
            j += 1;
        }
    }

    return inliers;
};

const evaluateScale = (refStarts, targetStarts, scale, denom) => {
    const scaledTargets = new Array(targetStarts.length);
    for (let i = 0; i < targetStarts.length; i++) {
        scaledTargets[i] = targetStarts[i] * scale;
    }

    const halfBins = Math.floor(MAX_OFFSET_MS / BIN_SIZE_MS);
    const binCount = halfBins * 2 + 1;
    const histogram = new Int32Array(binCount);

    let lo = 0;
    let hi = 0;
    const targetLen = scaledTargets.length;

    for (const refStart of refStarts) {
        const minTarget = refStart - MAX_OFFSET_MS;
        const maxTarget = refStart + MAX_OFFSET_MS;

        while (lo < targetLen && scaledTargets[lo] < minTarget) {
            lo += 1;
        }
        if (hi < lo) {
            hi = lo;
        }
        while (hi < targetLen && scaledTargets[hi] <= maxTarget) {
            hi += 1;
        }

        for (let j = lo; j < hi; j++) {
            const delta = refStart - scaledTargets[j];
            const bin = Math.round(delta / BIN_SIZE_MS) + halfBins;
            if (bin >= 0 && bin < binCount) {
                histogram[bin] += 1;
            }
        }
    }

    let bestBin = halfBins;
    let bestScore = -1;
    for (let b = 0; b < binCount; b++) {
        const score =
            histogram[b] +
            (b > 0 ? histogram[b - 1] : 0) +
            (b + 1 < binCount ? histogram[b + 1] : 0);
        if (score > bestScore) {
            bestScore = score;
            bestBin = b;
        }
    }

    if (bestScore <= 0) {
        return { offsetMs: 0, scale, confidence: 0 };
    }

    const coarseOffsetMs = (bestBin - halfBins) * BIN_SIZE_MS;
    const coarseInliers = collectInlierDeltas(refStarts, scaledTargets, coarseOffsetMs);
    if (coarseInliers.length === 0) {
        return { offsetMs: 0, scale, confidence: 0 };
    }

    const refinedOffsetMs = computeMedian(coarseInliers);
    const refinedInliers = collectInlierDeltas(refStarts, scaledTargets, refinedOffsetMs);
    const finalOffsetMs = refinedInliers.length > 0 ? computeMedian(refinedInliers) : refinedOffsetMs;
    const inlierCount = refinedInliers.length > 0 ? refinedInliers.length : coarseInliers.length;
    const confidence = Math.max(0, Math.min(1, inlierCount / denom));

    return {
        offsetMs: Math.round(finalOffsetMs),
        scale,
        confidence,
    };
};

const alignCues = (reference, target) => {
    if (!Array.isArray(reference) || !Array.isArray(target) || reference.length < MIN_CUES || target.length < MIN_CUES) {
        return { offsetMs: 0, scale: 1, confidence: 0 };
    }

    const refStarts = reference
        .map((cue) => cue.startMs)
        .filter((ms) => Number.isFinite(ms))
        .sort((a, b) => a - b);
    const targetStarts = target
        .map((cue) => cue.startMs)
        .filter((ms) => Number.isFinite(ms))
        .sort((a, b) => a - b);

    if (refStarts.length < MIN_CUES || targetStarts.length < MIN_CUES) {
        return { offsetMs: 0, scale: 1, confidence: 0 };
    }

    const denom = Math.min(refStarts.length, targetStarts.length);
    let best = evaluateScale(refStarts, targetStarts, CANDIDATE_SCALES[0], denom);

    for (let i = 1; i < CANDIDATE_SCALES.length; i++) {
        const candidate = evaluateScale(refStarts, targetStarts, CANDIDATE_SCALES[i], denom);
        const threshold = best.scale === 1 ? best.confidence + SCALE_ONE_TIE_MARGIN : best.confidence;
        if (candidate.confidence > threshold) {
            best = candidate;
        }
    }

    return best;
};

const isValidHttpUrl = (value) => {
    if (typeof value !== 'string') {
        return false;
    }
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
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

const fetchSubtitleText = async (subtitleUrl) => {
    const subRes = await fetch(subtitleUrl, {
        signal: AbortSignal.timeout(SUBTITLE_FETCH_TIMEOUT_MS),
    });
    if (!subRes.ok) {
        throw new Error(`Failed to fetch subtitle: HTTP ${subRes.status}`);
    }

    const contentLengthHeader = subRes.headers.get('content-length');
    if (contentLengthHeader) {
        const declaredLength = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_SUBTITLE_BYTES) {
            throw new Error('Subtitle file exceeds 5 MB limit');
        }
    }

    if (!subRes.body) {
        const buffer = Buffer.from(await subRes.arrayBuffer());
        if (buffer.length > MAX_SUBTITLE_BYTES) {
            throw new Error('Subtitle file exceeds 5 MB limit');
        }
        return buffer.toString('utf8');
    }

    const reader = subRes.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            if (value) {
                totalBytes += value.byteLength;
                if (totalBytes > MAX_SUBTITLE_BYTES) {
                    await reader.cancel();
                    throw new Error('Subtitle file exceeds 5 MB limit');
                }
                chunks.push(Buffer.from(value));
            }
        }
    } finally {
        reader.releaseLock();
    }

    return Buffer.concat(chunks).toString('utf8');
};

const FFMPEG_PATH = resolveFfmpegPath();

const extractEmbeddedSrt = (streamUrl) => new Promise((resolve, reject) => {
    const args = [
        '-nostdin',
        '-v', 'error',
        '-t', '600',
        '-i', streamUrl,
        '-map', '0:s:0',
        '-f', 'srt',
        'pipe:1',
    ];
    const child = spawn(FFMPEG_PATH, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
    });

    const stdoutChunks = [];
    let stdoutBytes = 0;
    let stderrText = '';
    let timedOut = false;
    let settled = false;

    const finishReject = (err) => {
        if (settled) {
            return;
        }
        settled = true;
        clearTimeout(timer);
        reject(err);
    };

    const finishResolve = (text) => {
        if (settled) {
            return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(text);
    };

    const timer = setTimeout(() => {
        timedOut = true;
        try {
            child.kill();
        } catch {
            // Ignore kill errors if process already exited.
        }
        const partial = Buffer.concat(stdoutChunks).toString('utf8');
        if (parseSubtitleCues(partial).length >= MIN_CUES) {
            finishResolve(partial);
        } else {
            finishReject(new Error('ffmpeg subtitle extraction timed out'));
        }
    }, FFMPEG_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
        if (stdoutBytes >= MAX_SUBTITLE_BYTES) {
            return;
        }
        const remaining = MAX_SUBTITLE_BYTES - stdoutBytes;
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        stdoutChunks.push(slice);
        stdoutBytes += slice.length;
    });

    child.stderr.on('data', (chunk) => {
        if (stderrText.length < 16384) {
            stderrText += chunk.toString('utf8');
        }
    });

    child.on('error', (err) => {
        finishReject(err);
    });

    child.on('close', (code) => {
        if (settled) {
            return;
        }
        const output = Buffer.concat(stdoutChunks).toString('utf8');
        if (code === 0 || (timedOut && parseSubtitleCues(output).length >= MIN_CUES)) {
            finishResolve(output);
        } else {
            finishReject(new Error(stderrText.trim() || `ffmpeg exited with code ${code}`));
        }
    });
});

const webServer = http.createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
    let filePath = path.join(BUILD_DIR, reqPath === '/' ? 'index.html' : reqPath);

    if (!filePath.startsWith(BUILD_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(BUILD_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
});

webServer.listen(PORT, '127.0.0.1', () => {
    console.log(`Stremio Nuvio-Edition UI serving at http://localhost:${PORT}/`);
});

// Zero-copy CORS proxy for local Stremio streaming server (11471 -> 11470) + ffmpeg cue-align /health & /sync
const proxyServer = http.createServer(async (req, res) => {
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

    if (parsedUrl && req.method === 'POST' && parsedUrl.pathname === '/sync') {
        try {
            const body = await readJsonBody(req);
            const { streamUrl, subtitleUrl } = body ?? {};

            if (!isValidHttpUrl(streamUrl) || !isValidHttpUrl(subtitleUrl)) {
                sendJson(req, res, 400, { ok: false, error: 'Valid http(s) streamUrl and subtitleUrl are required' });
                return;
            }

            const [embeddedSrt, externalSub] = await Promise.all([
                extractEmbeddedSrt(streamUrl),
                fetchSubtitleText(subtitleUrl),
            ]);

            const referenceCues = parseSubtitleCues(embeddedSrt);
            const targetCues = parseSubtitleCues(externalSub);

            if (referenceCues.length < MIN_CUES || targetCues.length < MIN_CUES) {
                sendJson(req, res, 422, {
                    ok: false,
                    error: 'Insufficient subtitle cues for alignment',
                    referenceCues: referenceCues.length,
                    targetCues: targetCues.length,
                });
                return;
            }

            const result = alignCues(referenceCues, targetCues);
            sendJson(req, res, 200, {
                ok: true,
                offsetMs: result.offsetMs,
                scale: result.scale,
                confidence: result.confidence,
            });
        } catch (error) {
            sendJson(req, res, 500, {
                ok: false,
                error: error instanceof Error ? error.message : 'Sync failed',
            });
        }
        return;
    }

    const headers = { ...req.headers, host: `${STREMIO_SERVER_HOST}:${STREMIO_SERVER_PORT}`, origin: `http://${STREMIO_SERVER_HOST}:${STREMIO_SERVER_PORT}` };
    const upstream = http.request({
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

    upstream.on('error', () => {
        if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': origin });
        }
        res.end('Stremio streaming server unreachable on 127.0.0.1:11470');
    });

    req.pipe(upstream);
});

proxyServer.listen(PROXY_PORT, '127.0.0.1', () => {
    console.log(`Stremio streaming server CORS proxy listening at http://127.0.0.1:${PROXY_PORT}/ -> :${STREMIO_SERVER_PORT}`);
});
