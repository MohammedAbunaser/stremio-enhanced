// Copyright (C) 2017-2026 Smart code 203358507

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';

const execute = promisify(execFile);
const timestamp = (ms) => new Date(ms).toISOString().slice(11, 23).replace('.', ',');
const cueTimes = (start) => {
    let time = start;
    return Array.from({ length: 24 }, (_, index) => {
        time += 1800 + ((index * 397) % 2400);
        return time;
    });
};
const fixture = (shift, start = 3800, length = 750) => cueTimes(start).map((time, index) =>
    `${index + 1}\n${timestamp(time + shift)} --> ${timestamp(time + shift + length)}\nFixture dialogue\n`
).join('\n');

const checkPlayerRoute = async (executable, profile, route) => {
    const browser = spawn(executable, [
        '--headless=new', '--no-first-run', '--disable-background-networking',
        '--autoplay-policy=no-user-gesture-required',
        '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    let socket;
    let nextId = 0;
    const command = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++nextId;
        const listener = ({ data }) => {
            const message = JSON.parse(data);
            if (message.id !== id) return;
            socket.removeEventListener('message', listener);
            clearTimeout(timeout);
            if (message.error) reject(new Error(message.error.message));
            else resolve(message.result);
        };
        const timeout = setTimeout(() => {
            socket.removeEventListener('message', listener);
            reject(new Error(`Browser did not respond to ${method}`));
        }, 5000);
        socket.addEventListener('message', listener);
        socket.send(JSON.stringify({ id, method, params }));
    });
    try {
        let port;
        for (let i = 0; i < 40 && !port; i++) {
            port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0].trim();
            if (!port) await wait(200);
        }
        assert.ok(port, 'Headless Edge did not publish a debugging port');
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
        socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve, { once: true });
            socket.addEventListener('error', reject, { once: true });
        });
        const errors = [];
        let captionRequests = 0;
        socket.addEventListener('message', ({ data }) => {
            const event = JSON.parse(data);
            if (event.method === 'Network.requestWillBeSent' && event.params.request.url.endsWith('/browser-track.vtt')) {
                captionRequests++;
            }
            if (event.method === 'Runtime.exceptionThrown') {
                const { text, exception } = event.params.exceptionDetails;
                errors.push(exception?.description ?? text);
            }
        });
        await command('Runtime.enable');
        await command('Network.enable');
        await command('Network.setBlockedURLs', { urls: ['*www.gstatic.com/*', '*appleid.cdn-apple.com/*'] });
        const started = performance.now();
        await command('Page.navigate', { url: route });
        let lastResult;
        for (let i = 0; i < 60; i++) {
            const response = await command('Runtime.evaluate', {
                expression: '({ mounted: !!document.querySelector(\'[class*="player-container"]\'), state: document.readyState, title: document.title, text: document.body?.innerText.slice(0, 200) })',
                returnByValue: true,
            });
            lastResult = response.result?.value;
            if (lastResult?.mounted) {
                const mountTime = Math.round(performance.now() - started);
                const evaluate = async (expression) => (await command('Runtime.evaluate', {
                    expression, returnByValue: true,
                })).result?.value;
                for (let attempt = 0; attempt < 40; attempt++) {
                    if (await evaluate("document.querySelector('video')?.readyState >= 2")) break;
                    await wait(200);
                }
                assert.equal(await evaluate("document.querySelector('video')?.readyState >= 2"), true, 'Playable fixture did not load');
                await wait(350);
                await evaluate("document.activeElement?.blur()");
                const initialMute = await evaluate("document.querySelector('video').muted");
                await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ة', code: 'KeyM', bubbles: true }))");
                await wait(200);
                const muteState = await evaluate(`({
                    muted: document.querySelector('video').muted,
                    hud: document.querySelector('[class*="action-hud"]')?.textContent,
                    focused: document.activeElement?.tagName,
                    text: document.body.innerText.slice(0, 350)
                })`);
                assert.equal(muteState.muted, !initialMute, `Arabic M must toggle mute. ${JSON.stringify(muteState)} ${errors.join(' ')}`);
                const beforeSeek = await evaluate("document.querySelector('video').currentTime");
                const seekPoint = await evaluate(`(() => {
                    const slider = document.querySelector('[class*="seek-bar-container"] [class*="slider-container"]');
                    const bounds = slider.getBoundingClientRect();
                    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
                })()`);
                await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...seekPoint });
                await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...seekPoint });
                await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...seekPoint });
                await wait(2200);
                const afterSeek = await evaluate("document.querySelector('video').currentTime");
                assert.ok(afterSeek >= 40 && afterSeek <= 60, `Playback should stay at the seek target (${beforeSeek} → ${afterSeek})`);
                const hasCaption = () => evaluate("document.body.innerText.includes('Playback fixture caption')");
                const toggleCaptions = () => evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ؤ', code: 'KeyC', bubbles: true }))");
                if (!(await hasCaption())) await toggleCaptions();
                for (let attempt = 0; attempt < 10 && !(await hasCaption()); attempt++) await wait(200);
                assert.equal(await hasCaption(), true, 'Fixture captions should render');
                await evaluate("window.fixtureVideo = document.querySelector('video')");
                await toggleCaptions();
                assert.equal(await hasCaption(), false, 'Second shortcut should turn captions off');
                await toggleCaptions();
                for (let attempt = 0; attempt < 10 && !(await hasCaption()); attempt++) await wait(100);
                assert.equal(await hasCaption(), true, 'Previous captions should return');
                assert.equal(captionRequests, 1, 'Turning captions back on should reuse the downloaded track');
                assert.equal(await evaluate(`window.fixtureVideo === document.querySelector('video') && window.fixtureVideo.currentTime >= ${afterSeek - 0.5}`),
                    true, 'Caption toggles must preserve the active video and seek position');
                const openSubtitleMenu = () => evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', bubbles: true }))");
                await openSubtitleMenu();
                const { root } = await command('DOM.getDocument');
                const { nodeId } = await command('DOM.querySelector', {
                    nodeId: root.nodeId,
                    selector: '[class*="subtitles-settings-container"] input[type=file]',
                });
                assert.ok(nodeId, 'The player subtitle menu should offer font import');
                await command('DOM.setFileInputFiles', { nodeId, files: [path.resolve('assets/fonts/PlusJakartaSans.ttf')] });
                for (let attempt = 0; attempt < 20; attempt++) {
                    if (await evaluate("!!document.querySelector('option[value^=StremioImported-]')")) break;
                    await wait(100);
                }
                assert.equal(await evaluate(`(() => {
                    const [english, arabic] = document.querySelectorAll('[class*="subtitles-settings-container"] select');
                    if (!english || !arabic) return false;
                    const imported = Array.from(arabic.options).find(({ value }) => value.startsWith('StremioImported-'));
                    const system = Array.from(english.options).find(({ text }) => text === 'Arial');
                    if (!imported || !system) return false;
                    english.value = system.value;
                    english.dispatchEvent(new Event('change', { bubbles: true }));
                    arabic.value = imported.value;
                    arabic.dispatchEvent(new Event('change', { bubbles: true }));
                    return true;
                })()`), true, 'English and Arabic pickers should allow independent font choices');
                const getImportedFont = () => evaluate(`(() => {
                    const rootStyle = getComputedStyle(document.documentElement);
                    if (!rootStyle.getPropertyValue('--enhanced-sub-font').includes('Arial')) return;
                    const family = rootStyle.getPropertyValue('--enhanced-sub-font-ar');
                    return Array.from(document.fonts).find((font) => family.startsWith(font.family) && font.family.startsWith('StremioImported-'))?.family;
                })()`);
                let importedFont;
                for (let attempt = 0; attempt < 20 && !importedFont; attempt++) {
                    importedFont = await getImportedFont();
                    if (!importedFont) await wait(100);
                }
                assert.ok(importedFont, 'Arabic should use its imported font while English uses Arial');
                await command('Page.reload');
                for (let attempt = 0; attempt < 40 && await getImportedFont() !== importedFont; attempt++) await wait(200);
                assert.equal(await getImportedFont(), importedFont, 'Imported font should load again after restarting the interface');
                return mountTime;
            }
            await wait(200);
        }
        assert.fail(`The direct Player route did not mount. ${JSON.stringify(lastResult)} ${errors.slice(0, 3).join('\n')}`);
    } finally {
        if (socket?.readyState === WebSocket.OPEN) await command('Browser.close').catch(() => {});
        socket?.close();
        if (browser.exitCode === null) browser.kill();
    }
};

test('local helper normalizes external subs and corrects their delay against the active file', { timeout: 150000 }, async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'stremio-helper-test-'));
    const input = path.join(temp, 'reference.srt');
    const arabic = path.join(temp, 'arabic.srt');
    const movie = path.join(temp, 'fixture.mkv');
    const resumedMovie = path.join(temp, 'resumed.mkv');
    const speech = path.join(temp, 'speech.wav');
    const audioMovie = path.join(temp, 'audio.mka');
    const browserMovie = path.join(temp, 'fixture.webm');
    let helper;
    let server;
    try {
        await writeFile(input, fixture(0));
        await writeFile(arabic, fixture(0).replaceAll('Fixture dialogue', 'حوار عربي'));
        const makeMovie = (output, duration, containerOffset = '0') => execute('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=black:size=64x64:rate=4:duration=${duration}`,
            '-i', input, '-i', arabic, '-map', '0:v', '-map', '1:s', '-map', '2:s',
            '-c:v', 'mpeg4', '-c:s:0', 'srt', '-c:s:1', 'ass', '-metadata:s:s:0', 'language=eng',
            '-metadata:s:s:1', 'language=ara', '-output_ts_offset', containerOffset, output], { timeout: 10000 });
        await makeMovie(movie, 90);
        await writeFile(arabic, '1\n00:06:59,000 --> 00:07:06,000\nسطر قبل الحد\n\n2\n00:07:15,000 --> 00:07:18,000\nحوار عربي\n\n3\n00:08:01,000 --> 00:08:03,000\nسطر بعد النافذة\n');
        await makeMovie(resumedMovie, 490, '10');
        const bytes = await readFile(movie);
        const resumedBytes = await readFile(resumedMovie);
        let browserBytes;
        if (process.env.STREMIO_TEST_BUILD === '1' && process.env.STREMIO_TEST_BROWSER) {
            await execute('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                'color=black:size=64x64:rate=4:duration=90', '-c:v', 'libvpx-vp9', browserMovie], { timeout: 10000 });
            browserBytes = await readFile(browserMovie);
        }
        let audioBytes;
        if (process.env.STREMIO_TEST_AUDIO_SYNC === '1') {
            await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                'Add-Type -AssemblyName System.Speech; $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer; $voice.SetOutputToWaveFile($env:STREMIO_TEST_SPEECH_FILE); $voice.Speak("Check the subtitle timing."); $voice.Dispose()'],
            { env: { ...process.env, STREMIO_TEST_SPEECH_FILE: speech }, timeout: 10000 });
            const times = cueTimes(65_000);
            const split = times.map((_, index) => `[voice${index}]`).join('');
            const delayed = times.map((_, index) => `[delayed${index}]`).join('');
            const graph = [
                `[0:a]asplit=${times.length}${split}`,
                ...times.map((time, index) => `[voice${index}]adelay=${time}:all=1[delayed${index}]`),
                `${delayed}amix=inputs=${times.length}:normalize=0[mixed]`,
            ].join(';');
            await execute('ffmpeg', ['-nostdin', '-v', 'error', '-i', speech, '-filter_complex', graph,
                '-map', '[mixed]', '-ar', '16000', '-ac', '1', '-c:a', 'flac', audioMovie], { timeout: 10000 });
            audioBytes = await readFile(audioMovie);
        }
        server = http.createServer((req, res) => {
            if (req.url === '/browser-track.vtt') {
                res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/vtt', 'Cache-Control': 'no-store' });
                res.end('WEBVTT\n\n00:00:00.000 --> 00:01:29.000\nPlayback fixture caption\n');
                return;
            }
            if (req.url === '/fixture.webm' && browserBytes) {
                const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
                const start = match ? Number(match[1]) : 0;
                const end = match?.[2] ? Math.min(Number(match[2]), browserBytes.length - 1) : browserBytes.length - 1;
                res.setHeader('Access-Control-Allow-Origin', '*');
                res.setHeader('Content-Type', 'video/webm');
                res.setHeader('Accept-Ranges', 'bytes');
                if (match) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${browserBytes.length}` });
                res.end(browserBytes.subarray(start, end + 1));
                return;
            }
            const body = req.url === '/video.mkv' ? bytes : req.url === '/resumed.mkv' ? resumedBytes : req.url === '/audio.mka' ? audioBytes
                : Buffer.from(req.url === '/audio.srt' ? fixture(-21_700, 65_000, 1100) : fixture(-1700));
            if (!body) {
                res.writeHead(404).end();
                return;
            }
            res.setHeader('Content-Length', body.length);
            res.end(body);
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const mediaOrigin = `http://127.0.0.1:${server.address().port}`;

        helper = spawn(process.execPath, ['tools/serve-build.mjs'], {
            env: { ...process.env, PORT: '0', PROXY_PORT: '0' },
            stdio: ['ignore', 'pipe', 'inherit'],
            windowsHide: true,
        });
        let output = '';
        let proxyPort;
        let webPort;
        for await (const chunk of helper.stdout.iterator({ destroyOnReturn: false })) {
            output += chunk;
            proxyPort = /proxy listening at http:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1];
            webPort = /UI serving at http:\/\/localhost:(\d+)/.exec(output)?.[1];
            if (proxyPort && webPort) break;
        }
        assert.ok(proxyPort, output);
        assert.ok(webPort, output);
        const helperOrigin = `http://127.0.0.1:${proxyPort}`;
        const windowParams = new URLSearchParams({ url: `${mediaOrigin}/video.mkv`, index: 's:0', from: '30000' });
        const embeddedWindow = await fetch(`${helperOrigin}/embedded-subtitle-style?${windowParams}`,
            { headers: { Origin: `http://127.0.0.1:${webPort}` } });
        assert.equal(embeddedWindow.status, 200);
        const embeddedText = await embeddedWindow.text();
        assert.match(embeddedText, /00:00:[3-5]\d,\d{3} --> .*\r?\nFixture dialogue/);
        assert.doesNotMatch(embeddedText, /00:00:0\d,\d{3} -->/);
        windowParams.set('index', '2');
        const arabicWindow = await fetch(`${helperOrigin}/embedded-subtitle-style?${windowParams}`,
            { headers: { Origin: `http://127.0.0.1:${webPort}` } });
        assert.equal(arabicWindow.status, 200);
        const arabicText = await arabicWindow.text();
        assert.match(arabicText, /00:00:[3-5]\d,\d{3} --> .*\r?\nحوار عربي/);
        assert.doesNotMatch(arabicText, /Fixture dialogue/);
        windowParams.set('index', '99');
        windowParams.set('ordinal', 's:1');
        windowParams.set('from', '420000');
        windowParams.set('url', `${mediaOrigin}/resumed.mkv`);
        const resumedWindow = await fetch(`${helperOrigin}/embedded-subtitle-style?${windowParams}`,
            { headers: { Origin: `http://127.0.0.1:${webPort}` } });
        assert.equal(resumedWindow.status, 200);
        const resumedText = await resumedWindow.text();
        assert.match(resumedText, /00:06:59,000 --> 00:07:06,000\r?\nسطر قبل الحد/);
        assert.match(resumedText, /00:07:15,000 --> 00:07:18,000\r?\nحوار عربي/);
        assert.doesNotMatch(resumedText, /سطر بعد النافذة/);
        if (process.env.STREMIO_TEST_BUILD === '1') {
            const webOrigin = `http://127.0.0.1:${webPort}`;
            const index = await fetch(webOrigin).then((response) => response.text());
            const main = /([a-f0-9]+\/scripts\/main\.js)/.exec(index)?.[1];
            assert.ok(main);
            const asset = new URL(main, webOrigin);
            const identity = await fetch(asset, { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } });
            const brotli = await fetch(asset, { headers: { 'Accept-Encoding': 'br' } });
            assert.equal(brotli.headers.get('content-encoding'), 'br');
            const originalSize = Number(identity.headers.get('content-length'));
            const transferSize = Number(brotli.headers.get('content-length'));
            assert.ok(transferSize > 0 && transferSize < originalSize);
            assert.equal((await brotli.arrayBuffer()).byteLength, originalSize);
            const revalidated = await fetch(asset, { headers: {
                'Accept-Encoding': 'br',
                'If-None-Match': brotli.headers.get('etag'),
            } });
            assert.equal(revalidated.status, 304);
            console.log(`Main JavaScript ${originalSize} bytes uncompressed, ${transferSize} bytes over Brotli`);
            if (process.env.STREMIO_TEST_BROWSER) {
                const stream = deflateSync(JSON.stringify({
                    url: `${mediaOrigin}/fixture.webm`,
                    subtitles: [{ id: 'fixture-captions', lang: 'eng', url: `${mediaOrigin}/browser-track.vtt` }],
                })).toString('base64');
                const route = `${webOrigin}/#/player/${encodeURIComponent(stream)}`;
                const samples = [];
                const runs = process.env.STREMIO_TEST_BROWSER_RUNS === '5' ? 5 : 1;
                for (let run = 0; run < runs; run++) {
                    const browserProfile = path.resolve(temp, `browser-profile-${run}`);
                    try {
                        samples.push(await checkPlayerRoute(process.env.STREMIO_TEST_BROWSER, browserProfile, route));
                    } finally {
                        if (path.dirname(browserProfile) === path.resolve(temp)) {
                            await rm(browserProfile, { recursive: true, force: true, maxRetries: 3 });
                        }
                    }
                }
                samples.sort((a, b) => a - b);
                console.log(`Fresh Edge profile mounted Player in ${samples[Math.floor(samples.length / 2)]} ms median after navigation (${samples.join(', ')} ms)`);
            }
        }
        const subtitleUrl = `${mediaOrigin}/track.srt`;
        const normalized = await fetch(`${helperOrigin}/sub-utf8?url=${encodeURIComponent(subtitleUrl)}`);
        assert.equal(normalized.status, 200);
        assert.equal(await normalized.text(), fixture(-1700));

        const sync = (videoName = 'video.mkv', candidate = subtitleUrl) => fetch(`${helperOrigin}/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ streamUrl: `${mediaOrigin}/${videoName}`, subtitleUrl: candidate }),
            signal: AbortSignal.timeout(20000),
        }).then((response) => response.json());
        const result = await sync();
        assert.equal(result.ok, true, JSON.stringify(result));
        assert.equal(result.source, 'embedded');
        assert.equal(result.offsetMs, 1700);
        assert.deepEqual(await sync(), result);
        if (audioBytes) {
            const audioResult = await sync('audio.mka', `${mediaOrigin}/audio.srt`);
            assert.equal(audioResult.source, 'audio', JSON.stringify(audioResult));
            assert.ok(Math.abs(audioResult.offsetMs - 21_700) <= 350, JSON.stringify(audioResult));
        }
    } finally {
        if (helper?.exitCode === null) {
            const closed = once(helper, 'close');
            helper.kill();
            await closed;
        }
        server?.close();
        await Promise.allSettled([input, arabic, movie, resumedMovie, speech, audioMovie, browserMovie].map((file) => unlink(file)));
        await rmdir(temp);
    }
});
