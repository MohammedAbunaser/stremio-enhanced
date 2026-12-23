// Avoid an entire GStreamer registry scan on first play. libmpv accepts these
// directly. Keep the browser's detection for clients without our Rust bridge.
module.exports = function linuxCapabilities(source) {
    const target = 'module.exports = getMediaCapabilities();'
    if (!source.includes(target)) throw Error('Media capability module changed')
    return source.replace(target, `
        module.exports = globalThis.stremioLinux ? {
            formats: ['mp4','matroska,webm'],
            videoCodecs: ['h264','hevc','h265','vp8','vp9','av1'],
            audioCodecs: ['aac','mp3','ac3','eac3','dts','flac','vorbis','opus'],
            maxAudioChannels: 8
        } : getMediaCapabilities();`)
}
