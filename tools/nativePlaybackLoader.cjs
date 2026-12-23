// ShellVideo suppresses a premature EOF because it must not mark a title watched.
// Surface premature EOF / unexpected stop / keep-open eof-reached as recoverable load failures
// so the UI can reopen the stopped file at the last valid position.
module.exports = function nativePlaybackLoader(source) {
    const suppressedEnd = 'if (!isKnownEarlyEof()) onEnded();';
    const stopEnd = "else if (args.reason === 'stop' && videoReadyEventsSupported && props.loaded) {\n            onEnded();\n        }";
    const defaultPropBranch = "default: {\n                props[args.name] = args.data;\n                break;\n            }";
    const trackCodec = "ass: codec === 'ass' || codec === 'ssa',";
    const defaultAssScale = "ipc.send('mpv-set-prop', ['sub-scale', 1]);";
    const sizedAssScale = 'props.assSubtitlesStylingActive ? 1 : propValue * SUBS_SCALE_FACTOR';
    const timeUpdate = "props[args.name] = Math.round(args.data*1000);";
    const propListener = "ipc.on('mpv-prop-change', function(args) {";
    const endedListener = "    });\n    ipc.on('mpv-event-ended', function(args) {";
    const readyListener = "    });\n    ipc.on('mpv-event-video-ready', function(args) {";
    const readyEnd = "    });\n\n    function getProp(propName) {";
    const destroyBody = "events.removeAllListeners();\n                break;";
    const trackListHead = "props['track-list'] = args.data;\n                props.audioTracks = args.data.filter(function(x) { return x.type === 'audio'; })";
    const subTrackFilter = "props.subtitlesTracks = args.data\n                    .filter(function(x) { return x.type === 'sub'; })";
    const subTrackLang = "lang: x.lang === undefined ? 'Track ' + (index + 1) : x.lang,";
    const subTrackMode = "mode: x.id === props.sid ? 'showing' : 'disabled',";

    if (!source.includes(suppressedEnd)) throw new Error('The native player EOF handler has changed');
    if (!source.includes(stopEnd)) throw new Error('The native player stop handler has changed');
    if (!source.includes(defaultPropBranch)) throw new Error('The native player prop switch has changed');
    if (!source.includes(trackCodec)) throw new Error('The native subtitle track shape has changed');
    if (!source.includes(defaultAssScale) || !source.includes(sizedAssScale)) throw new Error('The native ASS scale handler has changed');
    if (!source.includes(timeUpdate)) throw new Error('The native playback clock handler has changed');
    if (!source.includes(propListener) || !source.includes(endedListener) || !source.includes(readyListener) || !source.includes(readyEnd) || !source.includes(destroyBody)) {
        throw new Error('The native player IPC listener lifecycle has changed');
    }
    if (!source.includes(trackListHead) || !source.includes(subTrackFilter) || !source.includes(subTrackLang) || !source.includes(subTrackMode)) {
        throw new Error('The native player track-list handler has changed');
    }

    const emitInterrupted = `{
                onError({
                    playbackInterrupted: true,
                    resumeTime: props['time-pos'],
                    wasPaused: props.pause === true,
                    critical: true,
                    message: 'The source stopped before the end of the video.'
                });
            }`;

    return source
        .replace('var SUBS_SCALE_FACTOR =', 'var DEFAULT_ASS_SCALE = 1.2;\nvar SUBS_SCALE_FACTOR =')
        .replace(defaultAssScale, "ipc.send('mpv-set-prop', ['sub-scale', DEFAULT_ASS_SCALE * ((props.subtitlesSize ?? 100) / 100)]);")
        .replace(sizedAssScale, 'props.assSubtitlesStylingActive ? DEFAULT_ASS_SCALE * (propValue / 100) : propValue * SUBS_SCALE_FACTOR')
        .replace("if (propName === 'subtitlesSize' && typeof props.subtitlesSize === 'number') return props.subtitlesSize;", "if (propName === 'subtitlesSize' && (props.assSubtitlesStylingActive || typeof props.subtitlesSize === 'number')) return props.subtitlesSize ?? 100;")
        .replace(timeUpdate, timeUpdate + "\n                if (typeof args.data === 'number' && Number.isFinite(args.data)) events.emit('subtitleClock', props[args.name]);")
        .replace(propListener, "function onMpvPropChange(args) {\n        if (destroyed) return;")
        .replace(endedListener, "    }\n    ipc.on('mpv-prop-change', onMpvPropChange);\n    function onMpvEventEnded(args) {\n        if (destroyed) return;")
        .replace(readyListener, "    }\n    ipc.on('mpv-event-ended', onMpvEventEnded);\n    function onMpvEventVideoReady(args) {\n        if (destroyed) return;")
        .replace(
            readyEnd,
            "    }\n    ipc.on('mpv-event-video-ready', onMpvEventVideoReady);\n\n    function getProp(propName) {"
        )
        .replace(
            destroyBody,
            "if (typeof ipc.off === 'function') {\n                    ipc.off('mpv-prop-change', onMpvPropChange);\n                    ipc.off('mpv-event-ended', onMpvEventEnded);\n                    ipc.off('mpv-event-video-ready', onMpvEventVideoReady);\n                }\n                events.removeAllListeners();\n                break;"
        )
        .replace(trackListHead, "var trackList = Array.isArray(args.data) ? args.data : [];\n                props['track-list'] = trackList;\n                props.audioTracks = trackList.filter(function(x) { return x && x.type === 'audio'; })")
        .replace(subTrackFilter, "props.subtitlesTracks = trackList\n                    .filter(function(x) { return x && x.type === 'sub'; })")
        .replace(subTrackLang, "lang: typeof x.lang === 'string' && x.lang.trim() ? x.lang : 'Track ' + (index + 1),")
        .replace(subTrackMode, "mode: ('EMBEDDED_' + x.id) === props.sid ? 'showing' : 'disabled',")
        .replace(trackCodec, trackCodec + "\n                            codec: codec,\n                            subtitleIndex: index,\n                            ffIndex: x['ff-index'],")
        .replace(suppressedEnd, `
            if (!isKnownEarlyEof()) {
                onEnded();
            } else if (stream !== null) ${emitInterrupted}`)
        .replace(stopEnd, `else if (args.reason === 'stop' && videoReadyEventsSupported && props.loaded) {
            if (!isKnownEarlyEof()) {
                onEnded();
            } else if (stream !== null) ${emitInterrupted}
        }`)
        .replace(defaultPropBranch, `case 'eof-reached': {
                props[args.name] = args.data;
                if (args.data === true && stream !== null && props.loaded && isKnownEarlyEof()) ${emitInterrupted}
                break;
            }
            ${defaultPropBranch}`);
};
