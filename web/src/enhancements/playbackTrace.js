const MAX_EVENTS = 240;
const recentEvents = [];
let active = false;
let startTime = 0;
let sampledPosition = null;

export const startPlaybackTrace = () => {
    active = true;
    startTime = performance.now();
    recentEvents.length = 0;
    sampledPosition = null;
    return () => { active = false; };
};

export const recordPlaybackEvent = (event, value) => {
    if (!active) return;
    const previous = recentEvents[recentEvents.length - 1];
    if (previous?.[1] === event && previous[2] === value) return;
    recentEvents.push([Math.round(performance.now() - startTime), event, value]);
    if (recentEvents.length > MAX_EVENTS) recentEvents.shift();
};

const NATIVE_PROPERTIES = new Set(['time-pos', 'pause', 'seeking', 'paused-for-cache', 'eof-reached',
    'sid', 'vid', 'duration', 'demuxer-cache-time', 'cache-buffering-state']);

export const recordNativePlaybackEvent = (direction, method, arg) => {
    if (!active) return;
    if (method === 'mpv-prop-change' && NATIVE_PROPERTIES.has(arg?.name)) {
        const value = typeof arg.data === 'number' || typeof arg.data === 'boolean' ? arg.data : null;
        if (arg.name === 'time-pos' && typeof value === 'number') {
            if (sampledPosition !== null && Math.abs(value - sampledPosition) < 0.25) return;
            sampledPosition = value;
        }
        recordPlaybackEvent('mpv:' + arg.name, value);
    } else if (method === 'mpv-set-prop' && NATIVE_PROPERTIES.has(arg?.[0])) {
        const value = typeof arg[1] === 'number' || typeof arg[1] === 'boolean' ? arg[1] : null;
        recordPlaybackEvent(direction + ':' + arg[0], value);
    } else if (method === 'mpv-command' && ['loadfile', 'stop', 'seek'].includes(arg?.[0])) {
        recordPlaybackEvent(direction + ':' + arg[0]);
    } else if (method === 'mpv-event-video-ready') {
        recordPlaybackEvent(method, { ready: arg?.ready === true, loadId: Number(arg?.loadId) });
    } else if (method === 'mpv-event-ended') {
        recordPlaybackEvent(method, {
            error: Boolean(arg?.error),
            reason: ['eof', 'stop', 'quit', 'redirect', 'error', 'other'].includes(arg?.reason) ? arg.reason : null,
        });
    }
};

export const exportPlaybackTrace = () => JSON.stringify({ unit: 'ms', events: recentEvents });
