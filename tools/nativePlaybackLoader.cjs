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

    if (!source.includes(suppressedEnd)) throw new Error('The native player EOF handler has changed');
    if (!source.includes(stopEnd)) throw new Error('The native player stop handler has changed');
    if (!source.includes(defaultPropBranch)) throw new Error('The native player prop switch has changed');
    if (!source.includes(trackCodec)) throw new Error('The native subtitle track shape has changed');
    if (!source.includes(defaultAssScale) || !source.includes(sizedAssScale)) throw new Error('The native ASS scale handler has changed');
    if (!source.includes(timeUpdate)) throw new Error('The native playback clock handler has changed');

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
