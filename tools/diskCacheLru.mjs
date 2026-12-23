// This function is also embedded in the streaming server bundle by patchDiskCache.mjs.
export function createDiskCacheLru(fs, path, activeHashes, clock = Date.now, httpOnly = false) {
    const hashPattern = /^[0-9a-f]{40}$/i;
    const httpPattern = /^http-[0-9a-f]{40}$/i;
    const detachedPattern = /^\.stremio-lru-(?:http-)?[0-9a-f]{40}-\d+-\d+-\d+$/i;
    const markerName = '.stremio-last-used';
    let queue = Promise.resolve();
    let sequence = 0;

    async function cacheRoot(root) {
        const resolved = path.resolve(root);
        if (path.basename(resolved).toLowerCase() !== 'stremio-cache') return null;
        const stat = await fs.promises.lstat(resolved);
        const real = await fs.promises.realpath(resolved);
        return stat.isDirectory() && !stat.isSymbolicLink() &&
            path.relative(path.toNamespacedPath(resolved), path.toNamespacedPath(real)) === '' ? resolved : null;
    }

    async function touch(root, hash) {
        if (!hashPattern.test(hash) && !httpPattern.test(hash)) return;
        try {
            const safeRoot = await cacheRoot(root);
            if (!safeRoot) return;
            const entry = path.join(safeRoot, hash.toLowerCase());
            const stat = await fs.promises.lstat(entry);
            if (!stat.isDirectory() || stat.isSymbolicLink()) return;
            const marker = path.join(entry, markerName);
            // Exclusive creation avoids following a symlink at the marker path.
            try { await fs.promises.writeFile(marker, '', { flag: 'wx' }); }
            catch (error) { if (error.code !== 'EEXIST') throw error; }
            const mark = await fs.promises.lstat(marker);
            if (mark.isFile() && !mark.isSymbolicLink()) {
                const timestamp = new Date(clock());
                await fs.promises.utimes(marker, timestamp, timestamp);
            }
        } catch { /* A missing or busy cache entry will be reconsidered by the next sweep. */ }
    }

    async function measure(dir, chunks) {
        let size = 0;
        let modified = 0;
        for (const name of await fs.promises.readdir(dir)) {
            const file = path.join(dir, name);
            const stat = await fs.promises.lstat(file);
            if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) return null;
            if (stat.isDirectory()) {
                const nested = await measure(file);
                if (!nested) return null;
                size += nested.size;
                modified = Math.max(modified, nested.modified);
            } else {
                size += stat.size;
                modified = Math.max(modified, stat.mtimeMs, stat.atimeMs);
                if (chunks && /^\d+\.chunk$/.test(name)) {
                    chunks.push({ file, size: stat.size, used: stat.mtimeMs });
                }
            }
        }
        return { size, modified };
    }

    async function sweep(root, limit) {
        const result = { current: 0, to: limit, deleted: 0 };
        if (!Number.isFinite(limit) || limit < 0) return result;
        const dir = await cacheRoot(root);
        if (!dir) return result;
        const entries = [];
        for (const name of await fs.promises.readdir(dir)) {
            if (!hashPattern.test(name) && !httpPattern.test(name) && !detachedPattern.test(name)) continue;
            const entry = path.join(dir, name);
            try {
                const stat = await fs.promises.lstat(entry);
                if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
                const chunks = httpPattern.test(name) ? [] : undefined;
                const data = await measure(entry, chunks);
                if (!data) continue;
                result.current += data.size;
                const used = chunks?.length ? data.modified : Math.max(stat.mtimeMs, data.modified);
                entries.push({ name, entry, size: data.size, used, modified: stat.mtimeMs, chunks });
            } catch { /* The torrent may have written or removed a piece during the scan. */ }
        }

        let retained = result.current;
        for (const { name, entry, size, used, modified, chunks } of entries.sort((a, b) => a.used - b.used)) {
            const detached = detachedPattern.test(name);
            if (httpOnly && !httpPattern.test(name) && !name.startsWith('.stremio-lru-http-')) continue;
            if (!detached && limit > 0 && retained <= limit) continue;
            try {
                const checked = await cacheRoot(dir);
                if (checked !== dir || path.dirname(entry) !== dir) continue;
                let target = entry;
                if (!detached) {
                    const stat = fs.lstatSync(entry);
                    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mtimeMs !== modified) continue;
                    const marker = fs.lstatSync(path.join(entry, markerName), { throwIfNoEntry: false });
                    if (marker?.mtimeMs > used) continue;
                    const lease = httpPattern.test(name) && fs.lstatSync(path.join(entry, '.http-active'), { throwIfNoEntry: false });
                    if (lease && clock() - lease.mtimeMs < 90000) continue;
                    if (activeHashes().some((hash) => hash.toLowerCase() === name.toLowerCase())) continue;
                    if (limit > 0 && chunks?.length && retained - size < limit) {
                        for (const chunk of chunks.sort((a, b) => a.used - b.used)) {
                            if (retained <= limit) break;
                            const current = fs.lstatSync(chunk.file, { throwIfNoEntry: false });
                            if (!current || !current.isFile() || current.size !== chunk.size || current.mtimeMs !== chunk.used) break;
                            fs.unlinkSync(chunk.file);
                            retained -= chunk.size;
                            result.deleted++;
                        }
                        continue;
                    }
                    // No asynchronous work between the active-engine check and detaching its cache path.
                    target = path.join(dir, `.stremio-lru-${name}-${process.pid}-${clock()}-${++sequence}`);
                    fs.renameSync(entry, target);
                }
                await fs.promises.rm(target, { recursive: true, force: true });
                retained -= size;
                result.deleted++;
            } catch { /* Retry entries locked by Windows during the next sweep. */ }
        }
        return result;
    }

    return {
        touch,
        trim(root, limit) {
            const next = queue.then(() => sweep(root, limit)).catch(() => ({ current: 0, to: limit, deleted: 0 }));
            queue = next;
            return next;
        },
    };
}
