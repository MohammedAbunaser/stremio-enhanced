const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { once } = require('node:events');
const { mkdir, mkdtemp, readdir, rm, writeFile, utimes } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { test } = require('node:test');

test('HTTP ranges persist across helper restarts and rotated links with the same strong validator', async (t) => {
    const { createHttpDiskCache, requestPublicRange } = await import('../../tools/httpDiskCache.mjs');
    const root = await mkdtemp(path.join(os.tmpdir(), 'stremio-http-cache-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    let source = Buffer.from('0123456789abcdef');
    const upstream = [];
    let etag = '"original"';
    const options = {
        chunkSize: 4,
        getSettings: async () => ({ cacheRoot: root, cacheSize: 64 }),
        requestRange: async (input, headers) => {
            upstream.push(headers.Range);
            const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.Range).map(Number);
            const response = Readable.from([source.subarray(start, end + 1)]);
            response.statusCode = 206;
            response.headers = { etag, 'content-range': `bytes ${start}-${end}/${source.length}`, 'content-type': 'video/mp4' };
            return { response, url: new URL(input) };
        },
    };
    let cache = createHttpDiskCache(options);
    const proxy = http.createServer((req, res) => void cache.serve(req.url.slice(1), req, res, {}));
    proxy.listen(0, '127.0.0.1');
    await once(proxy, 'listening');
    t.after(() => { cache.close(); proxy.close(); });
    const origin = `http://127.0.0.1:${proxy.address().port}`;
    const fetchRange = (id, range) => fetch(`${origin}/${id}`, { headers: { Range: range } });
    let id = await cache.register('https://media.example/movie?sig=first');
    const initial = await fetchRange(id, 'bytes=2-9');
    assert.equal(initial.status, 206);
    assert.equal(initial.headers.get('content-range'), 'bytes 2-9/16');
    assert.equal(await initial.text(), '23456789');
    assert.ok(upstream.includes('bytes=4-7'));
    cache.close();
    cache = createHttpDiskCache(options);
    id = await cache.register('https://media.example/movie?sig=second');
    upstream.length = 0;
    assert.equal(await (await fetchRange(id, 'bytes=5-9')).text(), '56789');
    assert.deepEqual(upstream, []);

    // Some debrid redirects rotate their host and path and expose no stable validators.
    etag = undefined;
    cache.close();
    cache = createHttpDiskCache(options);
    id = await cache.register('https://cdn2.example/new-ticket/movie');
    upstream.length = 0;
    assert.equal(await (await fetchRange(id, 'bytes=5-9')).text(), '56789');
    assert.deepEqual(upstream, []);

    etag = '"new-version"';
    source = Buffer.from('01234ABCDEabcdef');
    id = await cache.register('https://media.example/movie?sig=third');
    assert.equal(await (await fetchRange(id, 'bytes=5-9')).text(), 'ABCDE');
    await assert.rejects(requestPublicRange('http://127.0.0.1/private', {}), /Non-public/);
});

test('the shared eviction budget counts both HTTP entries and torrent data', async (t) => {
    const fs = require('node:fs');
    const { createDiskCacheLru } = await import('../../tools/diskCacheLru.mjs');
    const temp = await mkdtemp(path.join(os.tmpdir(), 'stremio-mixed-cache-'));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const root = path.join(temp, 'stremio-cache');
    const httpEntry = 'http-' + 'a'.repeat(40);
    const torrent = 'b'.repeat(40);
    for (const name of [httpEntry, torrent]) {
        const dir = path.join(root, name);
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, 'data'), Buffer.alloc(100));
    }
    const lease = path.join(root, httpEntry, '.http-active');
    await writeFile(lease, '');
    const lru = createDiskCacheLru(fs, path, () => [torrent]);
    assert.equal((await lru.trim(root, 100)).deleted, 0);
    const old = new Date(Date.now() - 120000);
    await utimes(lease, old, old);
    assert.equal((await lru.trim(root, 100)).deleted, 1);
    assert.deepEqual(await readdir(root), [torrent]);
});
