const createTorrent = require('@stremio/stremio-video/src/withStreamingServer/createTorrent');
const episodeFileIndex = require('./episodeFile');

module.exports = async function createEpisodeTorrent(server, hash, index, sources, series) {
    const torrent = await createTorrent(server, hash, index === -1 ? null : index, sources, series);
    if (!series?.episode) return torrent;
    const files = await fetch(new URL('/' + encodeURIComponent(hash) + '/stats.json', server), {
        signal: AbortSignal.timeout(2500),
    }).then((response) => response.ok ? response.json() : null).then((stats) => stats?.files).catch(() => null);
    const resolved = episodeFileIndex(files, torrent.fileIdx, series);
    if (resolved === torrent.fileIdx) return torrent;
    const url = new URL(torrent.url);
    url.pathname = '/' + encodeURIComponent(hash) + '/' + resolved;
    return { ...torrent, url: url.href, fileIdx: resolved };
};
