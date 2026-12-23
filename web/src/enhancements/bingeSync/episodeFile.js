// Only replace a selected file when the torrent manifest gives positive evidence.
const isExtra = (name) => /(?:^|[\s/\\._[(\]-])(?:nc(?:op|ed)|op|ed|creditless[ ._-]*(?:op|ed|opening|ending)|opening|ending|sample|trailer|extras?)(?:[ ._-]*\d{1,2})?(?=$|[\s/\\._()[\]-])/i.test(name);

function episodeFileIndex(files, selected, series) {
    if (!Array.isArray(files) || !series?.episode) return selected;
    const episode = Number(series.episode);
    const season = Number(series.season);
    const candidates = files.map((file, index) => {
        const name = file?.path || file?.name || '';
        const base = name.split(/[\\/]/).pop().replace(/_/g, ' ');
        const pair = /\bS(\d{1,2})[ .-]*E(\d{1,4})\b|\b(\d{1,2})x(\d{1,4})\b/i.exec(base);
        const bare = /(?:\bEp(?:isode)?\.?\s*|\s-\s+|^)(\d{1,4})(?:v\d+)?(?=[ .[(\]-]|$)/i.exec(base);
        const numbered = pair ? Number(pair[1] || pair[3]) === season && Number(pair[2] || pair[4]) === episode :
            bare ? Number(bare[1]) === episode : null;
        return { index, numbered, usable: /\.(mkv|mp4|webm|avi|m4v|mov|ts|m2ts)$/i.test(base) && !isExtra(name) };
    });
    if (!files.length) return selected;
    const picked = candidates[selected];
    if (picked?.usable && picked.numbered === true) return selected;
    const matches = candidates.filter((item) => item.usable && item.numbered === true);
    if (matches.length === 1) return matches[0].index;
    if (picked?.usable && picked.numbered !== false && matches.length === 0) return selected;
    const remaining = candidates.filter((item) => item.usable && item.numbered !== false);
    if (remaining.length === 1) return remaining[0].index;
    if (picked || candidates.some((item) => item.usable)) throw new Error('Could not identify the full episode in this torrent. Choose another release.');
    return selected;
}
module.exports = episodeFileIndex;
