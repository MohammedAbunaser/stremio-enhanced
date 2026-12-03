// Copyright (C) 2017-2026 Smart code 203358507

import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

const HOST = '127.0.0.1';
const PORT = Number.parseInt(process.env.SUBSYNC_HELPER_PORT || '11479', 10);
const MAX_BODY_BYTES = 64 * 1024;
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const SUBTITLE_FETCH_TIMEOUT_MS = 5_000;
const CLI_TIMEOUT_MS = 30_000;

const ALLOWED_STATIC_ORIGINS = new Set(['https://web.stremio.com']);

const isAllowedOrigin = (origin) => {
    if (typeof origin !== 'string' || origin.length === 0) {
        return false;
    }
    if (ALLOWED_STATIC_ORIGINS.has(origin)) {
        return true;
    }
    try {
        const parsed = new URL(origin);
        const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
        const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
        return isLocalHost && isHttp && parsed.origin === origin;
    } catch {
        return false;
    }
};

const getCorsHeaders = (req) => {
    const headers = {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Vary': 'Origin',
    };
    const origin = req?.headers?.origin;
    if (isAllowedOrigin(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
    }
    return headers;
};

const isCommandAvailable = (cmd) => {
    try {
        const checker = process.platform === 'win32' ? 'where' : 'which';
        execFileSync(checker, [cmd], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
};

const detectEngine = () => {
    if (isCommandAvailable('alass-cli')) {
        return 'alass';
    }
    if (isCommandAvailable('ffsubsync')) {
        return 'ffsubsync';
    }
    return 'none';
};

const sendJson = (req, res, statusCode, payload) => {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        ...getCorsHeaders(req),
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
        if (totalBytes > MAX_BODY_BYTES) {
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

const parseFirstTimestampMs = (text) => {
    const match = /(\d{1,3}:)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->/.exec(text);
    if (!match) {
        return null;
    }
    const hours = match[1] ? Number.parseInt(match[1].slice(0, -1), 10) : 0;
    const minutes = Number.parseInt(match[2], 10);
    const seconds = Number.parseInt(match[3], 10);
    const millis = Number.parseInt(match[4].padEnd(3, '0'), 10);
    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
};

const runCli = (command, args) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`${command} timed out`));
    }, CLI_TIMEOUT_MS);

    child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
    });

    child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
            resolve();
        } else {
            reject(new Error(stderr.trim() || `${command} exited with code ${code}`));
        }
    });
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

const runSync = async (engine, streamUrl, subtitleUrl) => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'stremio-subsync-'));
    try {
        const originalText = await fetchSubtitleText(subtitleUrl);
        const inputPath = path.join(tmpDir, 'input.srt');
        const outputPath = path.join(tmpDir, 'output.srt');
        await writeFile(inputPath, originalText, 'utf8');

        if (engine === 'alass') {
            await runCli('alass-cli', ['--disable-fps-guessing', streamUrl, inputPath, outputPath]);
        } else if (engine === 'ffsubsync') {
            await runCli('ffsubsync', [streamUrl, '-i', inputPath, '-o', outputPath]);
        } else {
            throw new Error('No sync engine available');
        }

        const syncedText = await readFile(outputPath, 'utf8');
        const beforeMs = parseFirstTimestampMs(originalText);
        const afterMs = parseFirstTimestampMs(syncedText);
        const offsetMs = beforeMs !== null && afterMs !== null ? Math.round(afterMs - beforeMs) : 0;

        return { offsetMs, engine };
    } finally {
        await rm(tmpDir, { recursive: true, force: true });
    }
};

const engine = detectEngine();

const server = http.createServer(async (req, res) => {
    let url;
    try {
        url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    } catch {
        sendJson(req, res, 400, { ok: false, error: 'Malformed request URL' });
        return;
    }

    if (req.method === 'OPTIONS') {
        const origin = req.headers.origin;
        if (origin && !isAllowedOrigin(origin)) {
            res.writeHead(403, getCorsHeaders(req));
            res.end();
            return;
        }
        res.writeHead(204, getCorsHeaders(req));
        res.end();
        return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(req, res, 200, { ok: true, engine });
        return;
    }

    if (req.method === 'POST' && url.pathname === '/sync') {
        if (engine === 'none') {
            sendJson(req, res, 503, { ok: false, error: 'No subtitle sync CLI (alass-cli or ffsubsync) found on PATH' });
            return;
        }

        try {
            const body = await readJsonBody(req);
            const { streamUrl, subtitleUrl } = body;

            if (!isValidHttpUrl(streamUrl) || !isValidHttpUrl(subtitleUrl)) {
                sendJson(req, res, 400, { ok: false, error: 'Valid http(s) streamUrl and subtitleUrl are required' });
                return;
            }

            const result = await runSync(engine, streamUrl, subtitleUrl);
            sendJson(req, res, 200, { ok: true, ...result });
        } catch (error) {
            sendJson(req, res, 500, {
                ok: false,
                error: error instanceof Error ? error.message : 'Sync failed',
            });
        }
        return;
    }

    sendJson(req, res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, HOST, () => {
    process.stdout.write(`[subsync-helper] listening on http://${HOST}:${PORT} (engine: ${engine})\n`);
});
