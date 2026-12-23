const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const transform = require('../../tools/nativePlaybackLoader.cjs');

test('a native EOF soon after a seek is delivered as an interruption, without completing the episode', async () => {
    const filename = require.resolve('@stremio/stremio-video/src/ShellVideo/ShellVideo');
    const moduleStub = { exports: {} };
    const requireFromShell = createRequire(filename);
    const windowStub = { document: { getElementsByTagName: () => [] } };
    new Function('require', 'module', 'window', transform(readFileSync(filename, 'utf8')))(requireFromShell, moduleStub, windowStub);
    const ipc = new EventEmitter();
    const sent = [];
    ipc.send = (event, args) => sent.push({ event, args });
    const player = new moduleStub.exports({ shellTransport: ipc });
    const errors = [];
    let ended = 0;
    player.on('error', (error) => errors.push(error));
    player.on('ended', () => ended++);

    const prop = (name, data) => ipc.emit('mpv-prop-change', { name, data });
    const load = async (loadId, time) => {
        player.dispatch({ type: 'command', commandName: 'load', commandArgs: { stream: { url: 'https://example.test/video.mkv' } } });
        prop('mpv-version', '0.40.0');
        await Promise.resolve();
        ipc.emit('mpv-event-video-ready', { loadId, ready: false });
        ipc.emit('mpv-event-video-ready', { loadId, ready: true });
        prop('duration', 1500);
        prop('time-pos', time);
    };
    await load(1, 775.389);
    ipc.emit('mpv-event-ended', { reason: 'eof' });
    assert.equal(ended, 0);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].playbackInterrupted, true);
    assert.equal(errors[0].resumeTime, 775389);
    assert.equal(errors[0].critical, true);

    await load(2, 1498);
    ipc.emit('mpv-event-ended', { reason: 'eof' });
    assert.equal(ended, 1);
    assert.equal(errors.length, 1);

    await load(3, 500);
    ipc.emit('mpv-event-ended', { reason: 'stop' });
    assert.equal(ended, 1, 'Unexpected mid-episode stop must not complete the episode');
    assert.equal(errors.length, 2);
    assert.equal(errors[1].playbackInterrupted, true);
    assert.equal(errors[1].resumeTime, 500000);

    await load(4, 620);
    prop('eof-reached', true);
    assert.equal(ended, 1, 'keep-open eof-reached mid-episode must surface as interruption');
    assert.equal(errors.length, 3);
    assert.equal(errors[2].playbackInterrupted, true);
    assert.equal(errors[2].resumeTime, 620000);

    player.dispatch({ type: 'command', commandName: 'load', commandArgs: {
        stream: { url: 'https://example.test/video.mkv' }, assSubtitlesStyling: true,
    } });
    await Promise.resolve();
    prop('track-list', [{ id: 2, type: 'sub', codec: 'ass', lang: 'eng' }]);
    prop('sid', 2);
    const lastScale = () => sent.filter(({ args }) => args?.[0] === 'sub-scale' && Array.isArray(args)).at(-1)?.args[1];
    assert.equal(lastScale(), 1.2);
    player.dispatch({ type: 'setProp', propName: 'subtitlesSize', propValue: 125 });
    assert.equal(lastScale(), 1.5);
});

test('an interrupted file reloads once at the attempted position and can be retried manually', async () => {
    const effects = [];
    let instance;
    class Video extends EventEmitter {
        calls = [];
        constructor() {
            super();
            instance = this;
        }
        dispatch(action) { this.calls.push(action); }
    }
    const dependencies = {
        react: {
            useRef: (current) => ({ current }),
            useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
            useCallback: (callback) => callback,
            useEffect: (callback) => effects.push(callback),
        },
        '@stremio/stremio-video': Video,
        eventemitter3: EventEmitter,
        'stremio/enhancements/config': { getSettings: () => ({ linuxReuseLinks: true }) },
        'stremio/enhancements/playbackTrace': { recordPlaybackEvent: () => {}, startPlaybackTrace: () => () => {} },
    };
    const moduleStub = { exports: {} };
    new Function('require', 'module', 'window', readFileSync('src/routes/Player/useVideo.js', 'utf8'))(
        (name) => dependencies[name], moduleStub, {},
    );
    const controller = moduleStub.exports();
    controller.containerRef.current = {};
    effects.forEach((effect) => effect());
    const errors = [];
    controller.events.on('error', (error) => errors.push(error));
    controller.load({ stream: { url: 'https://example.test/video.mkv' }, time: 17000 });
    const interruption = { playbackInterrupted: true, critical: true, resumeTime: 775389 };
    instance.emit('error', interruption);
    assert.equal(instance.calls.length, 1, 'The wrapper must have time to unload before recovery');
    await Promise.resolve();
    assert.deepEqual(instance.calls.map(({ commandArgs }) => commandArgs.time), [17000, 775389]);
    assert.deepEqual(errors, []);
    instance.emit('error', { ...interruption, resumeTime: 776000 });
    await Promise.resolve();
    assert.equal(instance.calls.length, 2);
    assert.equal(errors.length, 1, 'A second failure must stop automatic retries');
    controller.retryInterruptedPlayback();
    await Promise.resolve();
    assert.equal(instance.calls[2].commandArgs.time, 776000);
});

test('ShellVideo unregisters IPC listeners on destroy and normalizes blank/missing track-list languages', () => {
    const filename = require.resolve('@stremio/stremio-video/src/ShellVideo/ShellVideo');
    const moduleStub = { exports: {} };
    const requireFromShell = createRequire(filename);
    const windowStub = { document: { getElementsByTagName: () => [] } };
    new Function('require', 'module', 'window', transform(readFileSync(filename, 'utf8')))(requireFromShell, moduleStub, windowStub);

    const ipc = new EventEmitter();
    ipc.send = () => {};
    const player = new moduleStub.exports({ shellTransport: ipc });
    let tracks = [];
    player.on('propChanged', (name, value) => {
        if (name === 'subtitlesTracks') tracks = value;
    });
    player.dispatch({ type: 'observeProp', propName: 'subtitlesTracks' });
    player.dispatch({ type: 'observeProp', propName: 'selectedSubtitlesTrackId' });

    assert.equal(ipc.listenerCount('mpv-prop-change'), 1);
    assert.equal(ipc.listenerCount('mpv-event-ended'), 1);
    assert.equal(ipc.listenerCount('mpv-event-video-ready'), 1);

    ipc.emit('mpv-prop-change', { name: 'sid', data: 2 });
    ipc.emit('mpv-prop-change', { name: 'track-list', data: [
        { id: 1, type: 'sub', codec: 'subrip' },
        { id: 2, type: 'sub', codec: 'subrip', lang: '' },
        { id: 3, type: 'sub', codec: 'subrip', lang: null },
        { id: 4, type: 'sub', codec: 'subrip', lang: 'eng', title: 'English' },
    ] });
    assert.deepEqual(tracks.map((t) => [t.id, t.lang, t.mode]), [
        ['EMBEDDED_1', 'Track 1', 'disabled'],
        ['EMBEDDED_2', 'Track 2', 'showing'],
        ['EMBEDDED_3', 'Track 3', 'disabled'],
        ['EMBEDDED_4', 'eng', 'disabled'],
    ]);

    ipc.emit('mpv-prop-change', { name: 'track-list', data: null });
    assert.deepEqual(tracks, []);

    player.dispatch({ type: 'command', commandName: 'destroy' });
    assert.equal(ipc.listenerCount('mpv-prop-change'), 0);
    assert.equal(ipc.listenerCount('mpv-event-ended'), 0);
    assert.equal(ipc.listenerCount('mpv-event-video-ready'), 0);
});
