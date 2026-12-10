import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createDiskCacheLru } from './diskCacheLru.mjs';

export function patchDiskCache(source) {
    const replaceOne = (pattern, replacement) => {
        if ([...source.matchAll(new RegExp(pattern.source, 'g'))].length !== 1) {
            throw new Error(`Unsupported Stremio streaming server build (${pattern.source})`);
        }
        source = source.replace(pattern, () => replacement);
    };
    if (!source.includes('process.env.STREMIO_ENHANCED_STREAMING_PORT')) {
        replaceOne(/(createServer\(app\)\), port = )11470;/, 'createServer(app)), port = Number(process.env.STREMIO_ENHANCED_STREAMING_PORT || 11470);');
    }
    const enhancedOrigin = '(process.env.STREMIO_ENHANCED_STREAMING_PORT && req.headers.origin === "http://localhost:8080")';
    if (!source.includes(enhancedOrigin)) {
        replaceOne(/req.headers.origin.match\("peario.xyz"\)/, `${enhancedOrigin} || req.headers.origin.match("peario.xyz")`);
    }
    const previouslyPatched = source.includes('const stremioDiskLru =');
    const sharedPatch = source.includes('httpPattern =');
    const cacheFunction = previouslyPatched
        ? /    const stremioDiskLru = [\s\S]*?(?=    function getCacheLocations\(callback\))/
        : /    function clearCache\(cachePath, toSize, requiredSize, callback\) \{[\s\S]*?(?=    function getCacheLocations\(callback\))/;
    replaceOne(cacheFunction,
        `    const stremioDiskLru = (${createDiskCacheLru.toString()})(fs, path, () => enginefs.list());
    function clearCache(cachePath, toSize, requiredSize, callback) {
        stremioDiskLru.trim(cachePath, toSize).then(result => callback && callback(result));
    }
`);
    if (!sharedPatch) replaceOne(/                var pending = !1;\s+for \(var entry of await fs\.promises\.readdir\(cachePath, \{[\s\S]*?\}\)\);(?=\s+await fs\.promises\.rmdir\(cachePath\))/,
        `                await stremioDiskLru.trim(cachePath, 0);
                var pending = (await fs.promises.readdir(cachePath)).some(name =>
                    /^(?:http-)?[a-f0-9]{40}$/i.test(name) || name.startsWith(".stremio-lru-")
                );`);
    if (previouslyPatched) return source;
    replaceOne(/        clearCache: clearCache,/, '        clearCache: clearCache,\n        touchDiskCache: stremioDiskLru.touch,');
    replaceOne(/            console\.log\("Engine " \+ hash \+ " destroyed"\), cleanOldCacheRoots\(\);/,
        `            console.log("Engine " + hash + " destroyed"), cleanOldCacheRoots();
            cache.touchDiskCache(enginefs.getCachePath(""), hash).then(() => {
                cache.clearCache(enginefs.getCachePath(""), settings.cacheSize, 0);
            });`);
    replaceOne(/        const rarHttp = __webpack_require__\(1134\);/,
        `        const trimDiskCache = () => {
            if (Number.isFinite(settings.cacheSize)) {
                cache.clearCache(enginefs.getCachePath(""), settings.cacheSize, 0);
            }
        };
        server.on("listening", trimDiskCache);
        setInterval(trimDiskCache, 60000).unref();
        const rarHttp = __webpack_require__(1134);`);
    return source;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const [, , source, output] = process.argv;
    if (!source || !output) throw new Error('Pass the original and a new output filename');
    await fs.writeFile(output, patchDiskCache(await fs.readFile(source, 'utf8')), { flag: 'wx' });
}
