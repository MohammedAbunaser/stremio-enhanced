const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const transform = require('../../tools/videoSubtitleLoader.cjs');

test('ASS style changes preserve the selected captions and their timing', async () => {
    const cueNodes = [];
    class Element {
        style = {};
        children = [];
        appendChild(child) { this.children.push(child); }
        removeChild(child) { this.children.splice(this.children.indexOf(child), 1); }
        get lastChild() { return this.children.at(-1); }
        hasChildNodes() { return this.children.length > 0; }
        querySelector() { return null; }
    }
    const track = { id: 'EMBEDDED_2', lang: 'eng', codec: 'ass', ass: true, embedded: true, subtitleIndex: 1 };
    let native;
    class NativeVideo extends EventEmitter {
        static manifest = { props: [], events: [], commands: [] };
        selections = [];
        constructor() {
            super();
            native = this;
        }
        dispatch(action) {
            if (action.propName === 'selectedSubtitlesTrackId' && action.type === 'setProp') {
                this.selections.push(action.propValue);
                this.emit('propChanged', action.propName, action.propValue);
            }
        }
    }
    const filename = require.resolve('@stremio/stremio-video/src/withHTMLSubtitles/withHTMLSubtitles');
    const requireFromRenderer = createRequire(filename);
    const moduleStub = { exports: {} };
    const requests = [];
    const originalStyles = [];
    const fetch = (url) => new Promise((resolve) => requests.push({ url: new URL(url), resolve }));
    const requireInTest = (name) => {
        if (name.includes('playbackTrace')) return { recordPlaybackEvent() {} };
        if (name === './usesCanvasASS') return () => false;
        if (name === './assRenderer') return () => ({
            destroy() {}, preload() {}, setDelay() {}, setOpacity() {}, setTime() {},
            load(track) { originalStyles.push(track.id); return Promise.resolve(track); },
        });
        if (name === './subtitlesRenderer') return {
            render() {
                const cue = Object.assign(new Element(), { textContent: 'Episode dialogue' });
                cueNodes.push(cue);
                return [cue];
            },
        };
        if (name === './subtitlesParser') return {
            parse(text) {
                assert.match(text, /00:08:05\.000 --> 00:08:08\.000/);
                return Promise.resolve({ times: [485000, 488000], 485000: [], 488000: [] });
            },
        };
        return requireFromRenderer(name);
    };
    const document = { createElement: () => new Element() };
    new Function('require', 'module', 'HTMLElement', 'document', 'window', 'fetch', 'requestAnimationFrame', 'cancelAnimationFrame',
        transform(readFileSync(filename, 'utf8'))
    )(requireInTest, moduleStub, Element, document, {}, fetch, () => 1, () => {});
    const player = new (moduleStub.exports(NativeVideo))({ containerElement: new Element() });
    const set = (propName, propValue) => player.dispatch({ type: 'setProp', propName, propValue });
    const selections = [];
    player.on('propChanged', (name, value) => {
        if (name === 'selectedSubtitlesTrackId') selections.push(value);
    });
    player.dispatch({ type: 'observeProp', propName: 'selectedSubtitlesTrackId' });
    player.dispatch({ type: 'command', commandName: 'load', commandArgs: { stream: { url: 'https://example.test/episode.mkv' } } });
    native.emit('propChanged', 'subtitlesTracks', [track]);
    native.emit('propChanged', 'paused', true);
    native.emit('propChanged', 'time', 434000);
    set('embeddedSubtitleStyleOverride', 'http://127.0.0.1:11471');
    set('selectedSubtitlesTrackId', track.id);
    const tick = () => new Promise(setImmediate);
    const reply = (request, text) => request.resolve({ ok: true, text: () => Promise.resolve(text) });
    assert.deepEqual(native.selections, [track.id]);
    assert.equal(requests[0].url.searchParams.get('from'), '420000');
    reply(requests[0], '');
    await tick();
    assert.deepEqual(native.selections, [track.id]);
    native.emit('subtitleClock', 486000);
    reply(requests[1], '1\n00:08:05,000 --> 00:08:08,000\nEpisode dialogue\n');
    await tick();
    assert.deepEqual(native.selections, [track.id, null]);
    assert.equal(cueNodes.at(-1)?.style.fontFamily, 'var(--enhanced-sub-font)');
    assert.ok(selections.length > 0 && selections.every((id) => id === track.id));
    native.emit('subtitleClock', 546000);
    requests[2].resolve({ ok: false, status: 502 });
    await tick();
    assert.deepEqual(native.selections, [track.id, null, track.id]);
    assert.ok(selections.every((id) => id === track.id));
    set('embeddedSubtitleStyleOverride', null);
    assert.equal(selections.at(-1), track.id);
    assert.deepEqual(native.selections, [track.id, null, track.id]);
    set('selectedSubtitlesTrackId', null);
    assert.equal(selections.at(-1), null);

    player.dispatch({ type: 'command', commandName: 'load', commandArgs: {
        stream: { url: 'https://example.test/episode.mkv' }, assSubtitlesStyling: true,
    } });
    const ass = new TextEncoder().encode('[Events]\nDialogue: 0,0:08:05.00,0:08:08.00,Default,,0,0,0,,Episode dialogue').buffer;
    player.dispatch({ type: 'command', commandName: 'addLocalSubtitles', commandArgs: { filename: 'dialogue.ass', buffer: ass } });
    const styleEvents = [];
    player.on('propChanged', (name, value) => {
        if (name === 'extraSubtitlesDelay' || name === 'assSubtitlesStylingActive') styleEvents.push([name, value]);
    });
    player.dispatch({ type: 'observeProp', propName: 'extraSubtitlesDelay' });
    player.dispatch({ type: 'observeProp', propName: 'assSubtitlesStylingActive' });
    set('selectedExtraSubtitlesTrackId', 'LOCAL_0');
    await tick();
    set('extraSubtitlesDelay', 1300);
    assert.deepEqual(originalStyles, ['LOCAL_0']);
    set('embeddedSubtitleStyleOverride', 'http://127.0.0.1:11471');
    await tick();
    assert.deepEqual(originalStyles, ['LOCAL_0']);
    assert.deepEqual(styleEvents.filter(([name]) => name === 'assSubtitlesStylingActive').at(-1), ['assSubtitlesStylingActive', false]);
    assert.deepEqual(styleEvents.filter(([name]) => name === 'extraSubtitlesDelay').at(-1), ['extraSubtitlesDelay', 1300]);
    set('embeddedSubtitleStyleOverride', null);
    await tick();
    assert.deepEqual(originalStyles, ['LOCAL_0', 'LOCAL_0']);
    assert.deepEqual(styleEvents.filter(([name]) => name === 'extraSubtitlesDelay').at(-1), ['extraSubtitlesDelay', 1300]);
});
