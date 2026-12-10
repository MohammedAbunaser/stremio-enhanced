const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

test('evicts whole torrents in LRU order, protects active ones, and retains inactive data within budget', async (t) => {
    const { createDiskCacheLru } = await import('../../tools/diskCacheLru.mjs');
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'stremio-lru-'));
    t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
    const dir = path.join(root, 'stremio-cache');
    await fs.promises.mkdir(dir);
    const hashes = ['a', 'b', 'c'].map((x) => x.repeat(40));
    for (const hash of hashes) {
        await fs.promises.mkdir(path.join(dir, hash));
        await fs.promises.writeFile(path.join(dir, hash, 'video'), Buffer.alloc(100));
    }
    await fs.promises.writeFile(path.join(dir, 'keep.txt'), 'unmanaged');
    let now = Date.now() + 60000;
    const active = new Set([hashes[2]]);
    const lru = createDiskCacheLru(fs, path, () => [...active], () => now);
    for (const hash of hashes) {
        await lru.touch(dir, hash);
        now += 1000;
    }
    await lru.touch(dir, hashes[0]);
    const result = await lru.trim(dir, 200);
    assert.equal(result.deleted, 1);
    assert.deepEqual((await fs.promises.readdir(dir)).sort(), [hashes[0], hashes[2], 'keep.txt']);
    now += 7 * 24 * 60 * 60 * 1000;
    await lru.trim(dir, 200);
    assert.deepEqual((await fs.promises.readdir(dir)).sort(), [hashes[0], hashes[2], 'keep.txt']);
    active.clear();
    await lru.trim(dir, 0);
    assert.deepEqual(await fs.promises.readdir(dir), ['keep.txt']);
});

test('retains the newest half of an older HTTP episode to fill the remaining disk budget', async (t) => {
    const { createDiskCacheLru } = await import('../../tools/diskCacheLru.mjs');
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'stremio-lru-ranges-'));
    t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
    const dir = path.join(root, 'stremio-cache');
    const previous = path.join(dir, 'http-' + 'a'.repeat(40));
    const latest = path.join(dir, 'http-' + 'b'.repeat(40));
    const now = Date.now() + 60000;
    const lru = createDiskCacheLru(fs, path, () => [], () => now);
    for (const [entry, count, offset] of [[previous, 2, 0], [latest, 3, 5000]]) {
        await fs.promises.mkdir(entry, { recursive: true });
        for (let i = 0; i < count; i++) {
            const file = path.join(entry, i + '.chunk');
            await fs.promises.writeFile(file, Buffer.alloc(50));
            const used = new Date(now - 10000 + offset + i * 1000);
            await fs.promises.utimes(file, used, used);
        }
        const used = new Date(now - 10000 + offset);
        await fs.promises.utimes(entry, used, used);
    }
    await lru.trim(dir, 200);
    assert.deepEqual(await fs.promises.readdir(previous), ['1.chunk']);
    assert.deepEqual((await fs.promises.readdir(latest)).sort(), ['0.chunk', '1.chunk', '2.chunk']);
});
