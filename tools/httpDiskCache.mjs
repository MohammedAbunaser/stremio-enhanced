import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createDiskCacheLru } from './diskCacheLru.mjs';

const CHUNK = 2 * 1024 * 1024;
const SIGNATURE_SAMPLE_BYTES = 64 * 1024;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) {
    blocked.addSubnet(ip, bits);
}
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const publicAddress = (address) => net.isIPv4(address) ? !blocked.check(address)
    : net.isIPv6(address) && publicV6.check(address, 'ipv6');
const publicLookup = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error);
        const eligible = addresses.filter(({ address }) => publicAddress(address));
        if (!eligible.length) return callback(new Error('No public media address'));
        if (options.all) return callback(null, eligible);
        callback(null, eligible[0].address, eligible[0].family);
    });
};

export function publicMediaUrl(input) {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid media URL');
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(hostname) && !publicAddress(hostname)) throw new Error('Non-public media address');
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) throw new Error('Local media address');
    return url;
}

export async function requestPublicRange(input, headers, signal, redirects = 5) {
    const url = publicMediaUrl(input);
    const client = url.protocol === 'https:' ? https : http;
    const response = await new Promise((resolve, reject) => {
        const request = client.get(url, { headers, signal, lookup: publicLookup }, resolve);
        request.on('error', reject);
        request.setTimeout(15000, () => request.destroy(new Error('Media request timed out')));
    });
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.destroy();
        if (!redirects) throw new Error('Too many media redirects');
        return requestPublicRange(new URL(response.headers.location, url), headers, signal, redirects - 1);
    }
    return { response, url };
}

const contentRange = (value) => {
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value ?? '');
    if (!match) return null;
    const [start, end, size] = match.slice(1).map(Number);
    return [start, end, size].every(Number.isSafeInteger) && start <= end && end < size ? { start, end, size } : null;
};

export const parseMediaRange = (header, size) => {
    if (header === undefined) return { start: 0, end: size - 1 };
    const match = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!match || (!match[1] && !match[2])) return null;
    const left = Number(match[1]);
    const right = Number(match[2]);
    if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) return null;
    const start = match[1] ? left : Math.max(0, size - right);
    const end = match[1] && match[2] ? Math.min(right, size - 1) : size - 1;
    return start <= end ? { start, end } : null;
};

async function readChunk(response, length) {
    const data = Buffer.allocUnsafe(length);
    let total = 0;
    for await (const chunk of response) {
        if (total + chunk.length > length) throw new Error('Unexpected upstream chunk size');
        chunk.copy(data, total);
        total += chunk.length;
    }
    if (total !== length) throw new Error('Truncated upstream video range');
    return data;
}

export function createHttpDiskCache({ getSettings, requestRange = requestPublicRange, chunkSize = CHUNK }) {
    const sessions = new Map();
    const lru = createDiskCacheLru(fs, path, () => [], Date.now, true);

    const activeEntries = new Map();
    const writes = new Map();
    let lastSweep = 0;
    let sweepPending = false;
    const roots = new Set();

    function sweep(root, limit) {
        if (Date.now() - lastSweep < 15000 || sweepPending) return;
        lastSweep = Date.now();
        sweepPending = true;
        void lru.trim(root, limit).finally(() => { sweepPending = false; });
    }

    const maintenance = setInterval(async () => {
        try {
            const settings = await getSettings();
            if (!settings || typeof settings.cacheRoot !== 'string' || !path.isAbsolute(settings.cacheRoot)) return;
            const current = path.join(settings.cacheRoot, 'stremio-cache');
            roots.add(current);
            for (const root of roots) {
                await lru.trim(root, root === current ? settings.cacheSize : 0);
            }
        } catch { /* Preserve the cache while the streaming server is unavailable. */ }
    }, 60000);
    maintenance.unref();

    async function fingerprint(url, size, validator, validatorName, signal) {
        const length = Math.min(size, SIGNATURE_SAMPLE_BYTES);
        const lastStart = size - length;
        const starts = size <= 3 * length
            ? Array.from({ length: Math.ceil(size / length) }, (_, index) => index * length)
            : [0, Math.floor(lastStart / 3), Math.floor(2 * lastStart / 3), lastStart];
        const samples = await Promise.all(starts.map(async (start) => {
            const end = Math.min(size, start + length) - 1;
            const headers = { Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity' };
            if (validator) headers['If-Range'] = validator;
            const { response } = await requestRange(url, headers, signal);
            const range = contentRange(response.headers['content-range']);
            const actualValidator = response.headers[validatorName];
            if (response.statusCode !== 206 || range?.start !== start || range.end !== end || range.size !== size ||
                (validator && actualValidator && actualValidator !== validator) ||
                (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
                response.destroy();
                throw new Error('Media fingerprint range unavailable');
            }
            return readChunk(response, end - start + 1);
        }));
        const hash = createHash('sha256').update(`media-v1:${size}:`);
        for (const sample of samples) hash.update(sample);
        return hash.digest('hex').slice(0, 40);
    }

    async function register(url, signal) {
        const settings = await getSettings();
        if (!settings || typeof settings.cacheRoot !== 'string' || !path.isAbsolute(settings.cacheRoot) ||
            !(settings.cacheSize === null || settings.cacheSize >= chunkSize)) return null;
        const { response, url: effective } = await requestRange(url, { Range: 'bytes=0-0', 'Accept-Encoding': 'identity' }, signal);
        const range = contentRange(response.headers['content-range']);
        const headers = response.headers;
        response.destroy();
        const type = String(headers['content-type'] ?? 'application/octet-stream');
        if (response.statusCode !== 206 || range?.start !== 0 || range.end !== 0 ||
            !/^(?:video\/|audio\/|(?:application|binary)\/(?:octet-stream|mp4|x-matroska|force-download))/i.test(type) ||
            /\bno-store\b/i.test(headers['cache-control'] ?? '') ||
            (headers['content-encoding'] && headers['content-encoding'] !== 'identity')) return null;

        const root = path.resolve(settings.cacheRoot, 'stremio-cache');
        await fs.promises.mkdir(root, { recursive: true });
        if (path.relative(path.toNamespacedPath(root), path.toNamespacedPath(await fs.promises.realpath(root)))) return null;
        const id = randomUUID();
        const strongTag = /^"[^"]+"$/.test(headers.etag ?? '') ? headers.etag : null;
        const validator = strongTag ?? headers['last-modified'] ?? null;
        const media = new URL(effective);
        const identity = strongTag ? media.origin + media.pathname : url;
        const validatorName = strongTag ? 'etag' : 'last-modified';
        const legacyKey = createHash('sha256').update(JSON.stringify([identity, validator ?? id, range.size])).digest('hex').slice(0, 40);
        let signature = legacyKey;
        // Use a bounded sample so signed links can rotate without sharing raw URLs on disk.
        // Keep working with servers that reject the additional probe requests.
        const fingerprintTimeout = AbortSignal.timeout(350);
        const fingerprintSignal = signal ? AbortSignal.any([signal, fingerprintTimeout]) : fingerprintTimeout;
        try {
            signature = await fingerprint(effective, range.size, validator, validatorName, fingerprintSignal);
        } catch { /* Fall back to the original validator-based cache identity. */ }
        const key = 'http-' + signature;
        const directory = path.join(root, key);
        const legacyDirectory = signature !== legacyKey && validator ? path.join(root, 'http-' + legacyKey) : null;
        const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(headers['content-disposition'] ?? '')?.[1];
        let filename = /filename="?([^";]+)"?/i.exec(headers['content-disposition'] ?? '')?.[1];
        if (encodedName) {
            try { filename = decodeURIComponent(encodedName); } catch { /* Keep the ordinary filename. */ }
        }
        if (!filename) {
            const file = media.pathname.split('/').at(-1);
            if (/\.(?:mp4|mkv|webm|mov|avi|m4v|ts|m4a|mp3)$/i.test(file)) {
                try { filename = decodeURIComponent(file); } catch { /* The URL may be encoded unusually. */ }
            }
        }
        filename = filename?.split(/[/\\]/).at(-1)?.trim().slice(0, 255);
        sessions.set(id, { url, effective: effective.href, root, key, directory, legacyDirectory, size: range.size, type, filename, validator, validatorName, limit: settings.cacheSize, used: Date.now() });
        for (const [token, entry] of sessions) {
            if (Date.now() - entry.used > SESSION_IDLE_MS || sessions.size > 128) sessions.delete(token);
        }
        return id;
    }

    function saveChunk(entry, file, data) {
        const write = (writes.get(entry.directory) ?? Promise.resolve()).then(async () => {
            const temp = file + '.' + randomUUID() + '.tmp';
            try {
                if (Number.isFinite(entry.limit) && entry.size > entry.limit) {
                    const chunks = await Promise.all((await fs.promises.readdir(entry.directory))
                        .filter((name) => /^\d+\.chunk$/.test(name))
                        .map(async (name) => {
                            const target = path.join(entry.directory, name);
                            return { target, stat: await fs.promises.lstat(target) };
                        }));
                    let size = chunks.reduce((total, { stat }) => total + stat.size, 0);
                    for (const { target, stat } of chunks.sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs)) {
                        if (size + data.length <= entry.limit) break;
                        await fs.promises.unlink(target);
                        size -= stat.size;
                    }
                }
                await fs.promises.writeFile(temp, data, { flag: 'wx' });
                await fs.promises.rename(temp, file);
            } catch {
                await fs.promises.unlink(temp).catch(() => {});
            }
        });
        writes.set(entry.directory, write);
        return write.finally(() => { if (writes.get(entry.directory) === write) writes.delete(entry.directory); });
    }

    async function getChunk(entry, index) {
        const start = index * chunkSize;
        const end = Math.min(entry.size - 1, start + chunkSize - 1);
        const length = end - start + 1;
        const file = path.join(entry.directory, index + '.chunk');
        async function readCached(target) {
            try {
                const stat = await fs.promises.lstat(target);
                if (!stat.isFile() || stat.size !== length) return null;
                const data = await fs.promises.readFile(target);
                if (data.length !== length) return null;
                const now = new Date();
                void fs.promises.utimes(target, now, now).catch(() => {});
                return data;
            } catch { return null; }
        }
        const cached = await readCached(file);
        if (cached) return cached;
            if (entry.legacyDirectory &&
                path.relative(path.toNamespacedPath(entry.legacyDirectory),
                    path.toNamespacedPath(await fs.promises.realpath(entry.legacyDirectory).catch(() => entry.root))) === '') {
                const previous = await readCached(path.join(entry.legacyDirectory, index + '.chunk'));
                if (previous) {
                    await saveChunk(entry, file, previous);
                    return previous;
                }
            }
        return null;
    }

    // Deliver ranges immediately, retaining complete aligned blocks for later seeks.
    async function streamMiss(entry, offset, end, signal, send) {
        const index = Math.floor(offset / chunkSize);
        const start = chunkSize < 65536 ? index * chunkSize : offset;
        const limit = chunkSize < 65536 ? (index+1)*chunkSize-1 :
            Math.min(end, (index+4)*chunkSize-1);
        let stop = Math.min(entry.size-1, limit);
        // Stop before already buffered data, e.g. after a backwards seek.
        for (let i=index+1; i*chunkSize<=stop; i++) {
            const stat = await fs.promises.lstat(path.join(entry.directory,i+'.chunk')).catch(()=>null);
            if (stat?.isFile() && stat.size===Math.min(chunkSize,entry.size-i*chunkSize)) {
                stop=i*chunkSize-1;
                break;
            }
        }
        const headers = { Range: 'bytes='+start+'-'+stop, 'Accept-Encoding':'identity' };
        if (entry.validator) headers['If-Range']=entry.validator;
        const fetchRange = url=>requestRange(url,headers,signal);
        let result=await fetchRange(entry.effective);
        if ([401,403,404,410].includes(result.response.statusCode) && entry.effective!==entry.url) {
            result.response.destroy();
            result=await fetchRange(entry.url);
        }
        const {response,url}=result;
        const range=contentRange(response.headers['content-range']);
        const validator=response.headers[entry.validatorName];
        if (response.statusCode!==206 || range?.start!==start || range.end!==stop ||
            range.size!==entry.size || (entry.validator && validator && validator!==entry.validator) ||
            (response.headers['content-encoding'] && response.headers['content-encoding']!=='identity')) {
            response.destroy();
            throw Error('Invalid upstream range');
        }
        entry.effective=url.href;
        let pos=start, block=null, pending;
        for await (const data of response) {
            signal.throwIfAborted();
            if (pos+data.length>stop+1) throw Error('Excess range data');
            const lo=Math.max(offset-pos,0), hi=Math.min(end-pos+1,data.length);
            if (hi>lo) await send(data.subarray(lo,hi));
            for (let j=0;j<data.length;) {
                const within=pos%chunkSize;
                const n=Math.min(chunkSize-within,data.length-j);
                if (!within && Math.min(pos+chunkSize,entry.size)<=stop+1)
                    block=Buffer.allocUnsafe(Math.min(chunkSize,entry.size-pos));
                if (block) {
                    data.copy(block,within,j,j+n);
                    if (within+n===block.length) {
                        if (pending) await pending;
                        pending=saveChunk(entry,path.join(entry.directory,Math.floor(pos/chunkSize)+'.chunk'),block);
                        block=null;
                    }
                }
                pos+=n;
                j+=n;
            }
        }
        if (pos!==stop+1) throw Error('Truncated media range');
        if (pending) await pending;
        return Math.min(end+1,pos);
    }

    async function serve(id, req, res, cors) {
        const entry = sessions.get(id);
        if (!entry) { res.writeHead(404, cors).end(); return; }
        entry.used = Date.now();
        const range = parseMediaRange(req.headers.range, entry.size);
        if (!range) {
            res.writeHead(416, { ...cors, 'Content-Range': 'bytes */' + entry.size }).end();
            return;
        }
        const reply = {
            ...cors, 'Accept-Ranges': 'bytes', 'Content-Type': entry.type, 'Cache-Control': 'no-store',
            'Content-Length': range.end - range.start + 1,
        };
        if (req.headers.range) reply['Content-Range'] = `bytes ${range.start}-${range.end}/${entry.size}`;
        const status = req.headers.range ? 206 : 200;
        if (req.method === 'HEAD') { res.writeHead(status, reply).end(); return; }
        const lease = path.join(entry.directory, '.http-active');
        const closed = new AbortController();
        res.once('close', () => closed.abort());
        activeEntries.set(lease, (activeEntries.get(lease) ?? 0) + 1);
        const refreshLease = async () => {
            try { await fs.promises.writeFile(lease, String(Date.now())); } catch { /* A disk error need not stop playback. */ }
        };
        let heartbeat;
        try {
            await fs.promises.mkdir(entry.directory, { recursive: true });
            if (path.relative(path.toNamespacedPath(entry.directory), path.toNamespacedPath(await fs.promises.realpath(entry.directory)))) {
                throw new Error('Invalid media cache directory');
            }
            await refreshLease();
            heartbeat = setInterval(refreshLease, 20000);
            await lru.touch(entry.root, entry.key);
            const send = async data => {
                closed.signal.throwIfAborted();
                if (!res.headersSent) res.writeHead(status, reply);
                if (!res.write(data)) await once(res,'drain',{signal:AbortSignal.any([closed.signal,AbortSignal.timeout(30000)])});
            };
            for (let offset=range.start; offset<=range.end && !res.destroyed;) {
                entry.used=Date.now();
                const data=await getChunk(entry,Math.floor(offset/chunkSize));
                if (data) {
                    const first=offset%chunkSize;
                    const part=data.subarray(first,first+range.end-offset+1);
                    await send(part);
                    offset+=part.length;
                } else {
                    offset=await streamMiss(entry,offset,range.end,closed.signal,send);
                }
                sweep(entry.root, entry.limit);
            }
            res.end();
        } catch {
            if (!res.headersSent) res.writeHead(307, { ...cors, Location: entry.url, 'Cache-Control': 'no-store' }).end();
            else res.destroy();
        } finally {
            clearInterval(heartbeat);
            const remaining = activeEntries.get(lease) - 1;
            if (remaining) activeEntries.set(lease, remaining);
            else {
                activeEntries.delete(lease);
                await lru.touch(entry.root, entry.key);
                // An overlapping request may already have renewed this lease.
                if (!activeEntries.has(lease)) {
                    try { fs.unlinkSync(lease); } catch { /* A stale lease expires automatically. */ }
                }
                sweep(entry.root, entry.limit);
            }
        }
    }

    return { register, serve, filename: (id) => sessions.get(id)?.filename, close: () => clearInterval(maintenance) };
}
