const stats = {};
const mpv = {};
let start, panel, lastPausedForCache = false;

window.sourceStart = () => {
    start = performance.now();
    stats.load = stats.frame = null;
    stats.stalls = 0;
    lastPausedForCache = false;
    for (const k of Object.keys(mpv)) delete mpv[k];
};
window.sourceLoad = () => {
    if (!start) window.sourceStart();
    stats.load = Math.round(performance.now() - start);
};

// Subscribe to native libmpv IPC signals when running in Stremio Enhanced Linux.
const attachNativeListener = () => {
    const wv = window.chrome?.webview;
    if (!wv || wv.__linuxInsightsAttached) return Boolean(wv);
    wv.__linuxInsightsAttached = true;
    wv.addEventListener('message', e => {
        let msg;
        try { msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
        if (!msg || msg.type !== 1 || !Array.isArray(msg.args)) return;
        const [kind, payload] = msg.args;
        if (kind === 'mpv-prop-change' && payload && typeof payload.name === 'string') {
            mpv[payload.name] = payload.data;
            if (payload.name === 'paused-for-cache') {
                const paused = Boolean(payload.data);
                if (paused && !lastPausedForCache && stats.frame != null) stats.stalls = (stats.stalls || 0) + 1;
                lastPausedForCache = paused;
            }
        } else if (kind === 'linux-timing' && payload) {
            if (typeof payload.loadMs === 'number') stats.load = Math.round(payload.loadMs);
            if (typeof payload.seekMs === 'number') stats.seek = Math.round(payload.seekMs);
        } else if (kind === 'mpv-event-video-ready' && payload?.ready && start && !stats.frame) {
            stats.frame = Math.round(performance.now() - start);
        }
    });
    return true;
};
if (!attachNativeListener()) {
    const timer = setInterval(() => { if (attachNativeListener()) clearInterval(timer); }, 250);
    setTimeout(() => clearInterval(timer), 10000);
}

document.addEventListener('playing', e => {
    if (e.target instanceof HTMLVideoElement && start && !stats.frame)
        stats.frame = Math.round(performance.now() - start);
}, true);
document.addEventListener('waiting', () => { if (stats.frame) stats.stalls++; }, true);

const closePanel = () => {
    if (!panel) return;
    panel.remove();
    panel = null;
    window.stremioLinux?.send('linux-insights-open', false);
};

window.addEventListener('keydown', e => {
    if (!e.ctrlKey || !e.shiftKey || e.code !== 'KeyI') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (panel) { closePanel(); return; }
    attachNativeListener();
    window.stremioLinux?.send('linux-insights-open', true);

    panel = document.createElement('aside');
    panel.style.cssText = 'position:fixed;right:18px;top:15%;background:#141421f5;color:white;border:1px solid #555;border-radius:12px;padding:18px;z-index:2147483647;font:14px/1.7 monospace;white-space:pre-line';
    document.body.append(panel);
    const data = document.createElement('div');
    panel.append(data);

    const presetButtons = {};
    const updateButtonStyles = () => {
        const active = window.linuxSound || 'Normal';
        for (const [m, btn] of Object.entries(presetButtons)) {
            btn.style.background = m === active ? '#6c5ce7' : '#36364a';
        }
    };

    for (const mode of ['Normal', 'Dialogue', 'Night', 'Export', 'Close']) {
        const b = document.createElement('button');
        b.textContent = mode;
        b.style.cssText = 'background:#36364a;color:white;border:none;border-radius:5px;padding:7px 10px;margin:6px 3px 0;cursor:pointer';
        if (mode === 'Normal' || mode === 'Dialogue' || mode === 'Night') {
            presetButtons[mode] = b;
        }
        b.onclick = () => {
            if (mode === 'Close') { closePanel(); return; }
            if (mode === 'Export') {
                const link = document.createElement('a');
                link.download = 'playback.json';
                link.href = 'data:application/json,' + encodeURIComponent(JSON.stringify({ ...stats, mpv }));
                link.click();
                return;
            }
            window.linuxSound = mode === 'Normal' ? null : mode;
            updateButtonStyles();
            if (window.stremioLinux) {
                window.stremioLinux.send('linux-audio-preset', mode);
            } else {
                const v = document.querySelector('video');
                v?.linuxLevel?.(v.linuxVolume ?? v.volume * 100, window.linuxSound);
            }
        };
        panel.append(b);
    }
    updateButtonStyles();

    const refresh = () => {
        if (!data.isConnected) return;
        const isNative = Boolean(window.stremioLinux);
        if (isNative) {
            const w = Number(mpv['video-params/w']) || 0;
            const h = Number(mpv['video-params/h']) || 0;
            const dropped = Number(mpv['frame-drop-count']) || 0;
            const decDropped = Number(mpv['decoder-frame-drop-count']) || 0;
            const dropText = decDropped > 0 ? `${dropped} vo / ${decDropped} dec dropped` : `${dropped} dropped frames`;
            const hwdec = mpv['hwdec-current'] || 'sw';
            const vcodec = mpv['video-codec'] || '—';
            const acodec = mpv['audio-codec-name'] || '—';
            const fps = typeof mpv['estimated-vf-fps'] === 'number' ? mpv['estimated-vf-fps'].toFixed(2) : '—';
            const cfps = typeof mpv['container-fps'] === 'number' ? mpv['container-fps'].toFixed(2) : '—';
            const buffer = typeof mpv['demuxer-cache-duration'] === 'number' ? Math.round(mpv['demuxer-cache-duration']) : 0;
            const speedBytes = Number(mpv['cache-speed']) || 0;
            const speedText = speedBytes > 0 ? ` · ${(speedBytes / (1024 * 1024)).toFixed(1)} MB/s` : '';
            stats.bufferSeconds = buffer;
            stats.dropped = dropped;
            data.textContent = `Playback insights   ·   Ctrl Shift I
${w} × ${h}   ·   ${dropText}
Video   ${vcodec} (${hwdec})   ·   ${fps} / ${cfps} fps
Source → load    ${stats.load ?? '—'} ms
Source → playing ${stats.frame ?? '—'} ms
Buffer  ${buffer}s${speedText}   ·   stalls ${stats.stalls || 0}
Audio   ${acodec}   ·   ${window.linuxSound || 'Normal'}`;
        } else {
            const v = document.querySelector('video');
            let buffer = 0;
            if (v) for (let i = 0; i < v.buffered.length; i++) {
                if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime)
                    buffer = Math.round(v.buffered.end(i) - v.currentTime);
            }
            stats.bufferSeconds = buffer;
            stats.dropped = v?.getVideoPlaybackQuality().droppedVideoFrames;
            data.textContent = `Playback insights   ·   Ctrl Shift I
${v?.videoWidth || 0} × ${v?.videoHeight || 0}   ·   ${stats.dropped ?? 0} dropped frames
Source → load    ${stats.load ?? '—'} ms
Source → playing ${stats.frame ?? '—'} ms
Buffer ${buffer}s   ·   stalls ${stats.stalls || 0}
Audio   ${window.linuxSound || 'Normal'}`;
        }
        setTimeout(refresh, 500);
    };
    refresh();
}, true);
