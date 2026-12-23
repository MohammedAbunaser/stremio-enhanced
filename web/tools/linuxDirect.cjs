// The Windows shell protocol uses a native decoder. HTML capability checks
// and probing for HLS lead to an unnecessary remux of multi-track files.
module.exports = function linuxDirect(source) {
    const direct = 'function getPlayability(stream, options) {'
    const signature = 'fetchVideoParams.fetchEmbeddedSubtitleSignature('
    const tail = 'result.probe\n                                ).then(function(response) {'
    for (const part of [direct, signature, tail]) {
        if (!source.includes(part)) throw Error('Streaming wrapper changed: '+part)
    }
    return source.replace(direct, direct + `
        if (globalThis.stremioLinux) return Promise.resolve({ canPlay: true, probe: null });
    `).replace(signature,`
            (globalThis.stremioLinux ? isPlayerLoaded(video, Video.manifest.props) : Promise.resolve())
                .then(function(){
                    if (commandArgs !== loadArgs) return null;
                    return fetchVideoParams.fetchEmbeddedSubtitleSignature(`)
      .replace(tail,`result.probe);
                }).then(function(response) {`)
}
