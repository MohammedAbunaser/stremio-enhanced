// Adapt the installed stremio-video renderer without editing node_modules.
module.exports = function videoSubtitleLoader(source) {
    function replace(anchor, replacement) {
        if (!source.includes(anchor)) throw new Error('stremio-video subtitle renderer changed: ' + anchor);
        source = source.replace(anchor, replacement);
    }
    replace("var EventEmitter = require('eventemitter3');", "var EventEmitter = require('eventemitter3');\nvar recordPlaybackEvent = require('stremio/enhancements/playbackTrace').recordPlaybackEvent;");
    replace("video.on('error', onVideoError);", `video.on('error', onVideoError);
        video.on('subtitleClock', function(time) {
            if (embeddedASSWindow && embeddedASSWindow.source.forcePlain) {
                videoState.time = time;
                videoState.lastSyncAt = Date.now();
                videoState.minTime = -Infinity;
                updateEmbeddedASSWindow(time);
            }
        });`);
    replace("removeNativeASSTrack(nativeAssTrackId);\n                nativeAssTrackId = null;", `removeNativeASSTrack(nativeAssTrackId);
                nativeAssTrackId = null;
                video.dispatch({ type: 'setProp', propName: 'subtitlesDelay', propValue: 0 });`);
    replace('function getSubtitlesData(track, isFallback) {', `
        var subtitleDownloads = new Map();
        var parsedSubtitles = new Map();
        function rememberSubtitle(cache, key, load) {
            if (cache.has(key)) {
                var existing = cache.get(key);
                cache.delete(key);
                cache.set(key, existing);
                return existing;
            }
            var result = load().catch(function(error) {
                if (cache.get(key) === result) cache.delete(key);
                throw error;
            });
            cache.set(key, result);
            if (cache.size > 4) cache.delete(cache.keys().next().value);
            return result;
        }
        function getSubtitlesData(track, isFallback) {
            var url = isFallback ? track.fallbackUrl : track.url;
            if (typeof url !== 'string' || (!isFallback && typeof track.content === 'string')) {
                return downloadSubtitles(track, isFallback);
            }
            return rememberSubtitle(subtitleDownloads, JSON.stringify([url, track.lang]), function() {
                return downloadSubtitles(track, isFallback);
            });
        }
        function downloadSubtitles(track, isFallback) {`);
    const parse = `return Promise.resolve()
                .then(function() {
                    return subtitlesConverter.convert(text, isASS ? 'ass' : null);
                })
                .then(function(convertedText) {
                    return subtitlesParser.parse(convertedText);
                })`;
    replace(parse, `return rememberSubtitle(parsedSubtitles, JSON.stringify([track.id, isASS, text]), function() {
                ${parse};
            })`);
    replace("subtitlesElement.style.textAlign = 'center';", "subtitlesElement.style.textAlign = 'center';\n        subtitlesElement.style.overflow = 'visible';");
    replace("topCuesElement.style.left = '0';", "topCuesElement.style.left = '0';\n            topCuesElement.style.overflow = 'visible';");
    replace("bottomCuesElement.style.left = '0';", "bottomCuesElement.style.left = '0';\n            bottomCuesElement.style.overflow = 'visible';");
    replace('var lastTimeIndex = null;', `var lastTimeIndex = null;
        var exitingSubtitlesTimer = null;
        function clearSubtitlesElement() {
            if (exitingSubtitlesTimer !== null) {
                if (typeof clearTimeout === 'function') clearTimeout(exitingSubtitlesTimer);
                exitingSubtitlesTimer = null;
            }
            while (subtitlesElement.hasChildNodes()) {
                subtitlesElement.removeChild(subtitlesElement.lastChild);
            }
        }`);
    replace('lastTimeIndex = timeIndex;', `var isNewCue = timeIndex !== lastTimeIndex;
            lastTimeIndex = timeIndex;`);
    replace(`            while (subtitlesElement.hasChildNodes()) {
                subtitlesElement.removeChild(subtitlesElement.lastChild);
            }

            if (timeIndex === -1) {
                return;
            }`, `            var renderedCueNodes = timeIndex === -1 ? [] : subtitlesRenderer.render(cuesByTime, timeIndex);
            if (renderedCueNodes.length === 0) {
                if (isNewCue && subtitlesElement.hasChildNodes() && typeof setTimeout === 'function') {
                    if (exitingSubtitlesTimer !== null) {
                        if (typeof clearTimeout === 'function') clearTimeout(exitingSubtitlesTimer);
                        exitingSubtitlesTimer = null;
                    }
                    var existingChildren = subtitlesElement.childNodes || subtitlesElement.children || [];
                    var startedExit = false;
                    for (var ei = 0; ei < existingChildren.length; ei++) {
                        var existingNode = existingChildren[ei];
                        if (existingNode && existingNode.hasChildNodes && existingNode.hasChildNodes() &&
                            !(existingNode.classList && existingNode.classList.contains('stremio-sub-cue-exiting'))) {
                            if (existingNode.classList) existingNode.classList.add('stremio-sub-cue-exiting');
                            if (existingNode.style) {
                                existingNode.style.pointerEvents = 'none';
                            }
                            startedExit = true;
                        }
                    }
                    if (startedExit) {
                        exitingSubtitlesTimer = setTimeout(clearSubtitlesElement, 130);
                        return;
                    }
                }
                clearSubtitlesElement();
                return;
            }
            clearSubtitlesElement();`);
    replace('subtitlesRenderer.render(cuesByTime, timeIndex).forEach(function(cueNode) {', 'renderedCueNodes.forEach(function(cueNode) {');
    replace('cueNode.style.textShadow = ', `var rtlCharRe = /[\\u0590-\\u05ff\\u0600-\\u06ff\\u0750-\\u077f\\u08a0-\\u08ff\\ufb50-\\ufdff\\ufe70-\\ufeff]/;
                var isRtlCue = rtlCharRe.test(cueNode.textContent || '');
                if (isRtlCue) {
                    (function fixRtlNode(node) {
                        if (node.nodeType === 3 && typeof node.nodeValue === 'string' && rtlCharRe.test(node.nodeValue)) {
                            node.nodeValue = node.nodeValue.split('\\n').map(function(line) {
                                if (!rtlCharRe.test(line)) return line;
                                var leadWs = (line.match(/^\\s*/) || [''])[0];
                                var trailWs = (line.match(/\\s*$/) || [''])[0];
                                var core = line.trim().replace(/^[\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]+|[\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]+$/g, '').trim();
                                var dashPrefix = '';
                                var dashMatch = /^([-–—]\\s+)(.+)$/.exec(core);
                                if (dashMatch && rtlCharRe.test(dashMatch[2])) {
                                    dashPrefix = dashMatch[1];
                                    core = dashMatch[2].replace(/^[\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]+|[\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]+$/g, '').trim();
                                }
                                var punctMatch = /^((?:\\.(?!\\.)|[!?؟]+|[,،;؛:])+)\\s*(.+)$/.exec(core);
                                if (punctMatch && !/[.!?؟,،;؛:]["'”’»)\\]]*\\s*$/.test(punctMatch[2]) && rtlCharRe.test(punctMatch[2])) {
                                    core = punctMatch[2].trim() + punctMatch[1];
                                }
                                if (!dashPrefix) {
                                    var trailDash = /^(.+?)\\s+([-–—])$/.exec(core);
                                    if (trailDash && rtlCharRe.test(trailDash[1])) {
                                        dashPrefix = trailDash[2] + ' ';
                                        core = trailDash[1].trim();
                                    }
                                }
                                return leadWs + dashPrefix + core + trailWs;
                            }).join('\\n');
                        } else if (node.childNodes) {
                            for (var ci = 0; ci < node.childNodes.length; ci++) fixRtlNode(node.childNodes[ci]);
                        }
                    })(cueNode);
                }
                if (typeof cueNode.setAttribute === 'function') cueNode.setAttribute('dir', isRtlCue ? 'rtl' : 'ltr');
                cueNode.style.direction = isRtlCue ? 'rtl' : 'ltr';
                cueNode.style.unicodeBidi = 'isolate';
                var language = embeddedASSWindow && embeddedASSWindow.source.forcePlain
                    ? embeddedASSWindow.track.lang
                    : tracks.find(function(track) { return track.id === selectedTrackId; })?.lang;
                var isArabicTrack = /^(ar|ara|arb|arabic)(?:$|[-_])/i.test(language);
                cueNode.style.fontFamily = isRtlCue || isArabicTrack
                    ? 'var(--enhanced-sub-font-ar, var(--enhanced-sub-font))' : 'var(--enhanced-sub-font)';
                cueNode.style.webkitTextStroke = 'var(--enhanced-sub-outline)';
                cueNode.style.paintOrder = 'stroke fill';
                if (isNewCue && cueNode.classList) {
                    cueNode.classList.add('stremio-sub-cue-animated');
                }
                if (cueNode.childNodes && cueNode.childNodes.length > 0 && typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof document.createTextNode === 'function') {
                    var segLines = [[]];
                    (function collectCueLines(parentNode, wrappers) {
                        var children = Array.prototype.slice.call(parentNode.childNodes);
                        for (var li = 0; li < children.length; li++) {
                            var child = children[li];
                            if (child.nodeType === 1 && child.tagName && child.tagName.toUpperCase() === 'BR') {
                                segLines.push([]);
                            } else if (child.nodeType === 3 && typeof child.nodeValue === 'string') {
                                var parts = child.nodeValue.split('\\n');
                                for (var pi = 0; pi < parts.length; pi++) {
                                    if (pi > 0) segLines.push([]);
                                    if (parts[pi].length > 0) {
                                        var leaf = document.createTextNode(parts[pi]);
                                        for (var wi = wrappers.length - 1; wi >= 0; wi--) {
                                            var wrapClone = wrappers[wi].cloneNode(false);
                                            wrapClone.appendChild(leaf);
                                            leaf = wrapClone;
                                        }
                                        segLines[segLines.length - 1].push(leaf);
                                    }
                                }
                            } else if (child.nodeType === 1 && child.childNodes && child.childNodes.length > 0) {
                                collectCueLines(child, wrappers.concat(child));
                            } else {
                                segLines[segLines.length - 1].push(child);
                            }
                        }
                    })(cueNode, []);
                    while (cueNode.firstChild) cueNode.removeChild(cueNode.firstChild);
                    var useRtlSegment = isRtlCue || isArabicTrack;
                    for (var si = 0; si < segLines.length; si++) {
                        if (segLines[si].length === 0) continue;
                        var lineNode = document.createElement('span');
                        if (lineNode.classList) lineNode.classList.add('stremio-sub-cue-line');
                        var segNode = document.createElement('span');
                        if (segNode.classList) {
                            segNode.classList.add('stremio-sub-cue-segment');
                            if (useRtlSegment) segNode.classList.add('stremio-sub-cue-segment-rtl');
                        }
                        segNode.style.backgroundColor = backgroundColor;
                        for (var ni = 0; ni < segLines[si].length; ni++) {
                            segNode.appendChild(segLines[si][ni]);
                        }
                        lineNode.appendChild(segNode);
                        cueNode.appendChild(lineNode);
                    }
                    if (cueNode.classList) cueNode.classList.add('stremio-sub-cue-box');
                    cueNode.style.backgroundColor = 'transparent';
                    cueNode.style.padding = '0.08em 0';
                    cueNode.style.lineHeight = '1.55';
                    cueNode.style.overflow = 'visible';
                }
                cueNode.style.textShadow = 'var(--enhanced-sub-shadow, ' + `);
    replace("' + outlineColor;\n", "' + outlineColor + ')';\n");
    replace('var assSubtitlesStylingEnabled =', 'var embeddedStyleHelper = null;\n        var embeddedStyleStream = null;\n        var assSubtitlesStylingEnabled =');
    replace('var virtualSource = track &&', `if (embeddedStyleHelper && embeddedStyleStream && track && track.embedded &&
                !track.nativeExternal && typeof track.subtitleIndex === 'number' &&
                (track.ass || /^(ass|ssa|subrip|srt|webvtt|mov_text|text)$/i.test(track.codec))) {
                var source = new URL('/embedded-subtitle-style', embeddedStyleHelper);
                source.searchParams.set('url', embeddedStyleStream);
                var ordinal = 's:' + track.subtitleIndex;
                source.searchParams.set('index', Number.isInteger(track.ffIndex) && track.ffIndex >= 0 ? track.ffIndex : ordinal);
                source.searchParams.set('ordinal', ordinal);
                return { trackId: track.id, url: source.href, windowed: true, forcePlain: true, format: 'srt' };
            }
            var virtualSource = track &&`);
    replace('var embeddedASSSource = getEmbeddedASSSource(selectedVideoTrack);', `var embeddedASSSource = getEmbeddedASSSource(selectedVideoTrack);
                    if (embeddedStyleHelper && embeddedASSSource && !embeddedASSSource.forcePlain) {
                        embeddedASSSource = Object.assign({}, embeddedASSSource, { forcePlain: true });
                    }`);
    replace("return source !== null && (assSubtitlesStylingEnabled || (source.windowed === true && track.id === source.trackId));",
        "return source !== null && (source.forcePlain || assSubtitlesStylingEnabled || (source.windowed === true && track.id === source.trackId));");
    replace('return nativeAssSubtitlesSupported &&', 'return !embeddedStyleHelper && nativeAssSubtitlesSupported &&');
    replace('return isASS && assSubtitlesStylingEnabled ?', 'return isASS && assSubtitlesStylingEnabled && !embeddedStyleHelper ?');
    replace('assSubtitlesStylingEnabled || canDelegateNativeASS(selectedTrack)', 'embeddedStyleHelper || assSubtitlesStylingEnabled || canDelegateNativeASS(selectedTrack)');
    replace('function setProp(propName, propValue) {', 'function setProp(propName, propValue, retainedDelay) {');
    replace('selectedTrackId = selectedTrack.id;\n                        delay = 0;', 'selectedTrackId = selectedTrack.id;\n                        delay = retainedDelay ?? 0;');
    replace('if (!assSubtitlesStylingEnabled) {\n                cuesByTime', 'if (!assSubtitlesStylingEnabled || source.forcePlain) {\n                cuesByTime');
    replace('if (embeddedASSWindow && embeddedASSWindow.plain) cuesByTime = null;', `if (embeddedASSWindow && embeddedASSWindow.plain) {
                cuesByTime = null;
                renderSubtitles();
            }`);
    replace("subtitlesConverter.convert(text, 'ass')", "subtitlesConverter.convert(text, windowState.source.format || 'ass')");
    replace('var request = { from: Math.floor(time / 30000) * 30000 };\n            request.to = request.from + 60000;', `var wholeTrack = windowState.source.forcePlain && !windowState.source.windowed;
            var request = { from: wholeTrack ? 0 : Math.floor(time / 30000) * 30000 };
            request.to = wholeTrack ? Infinity : request.from + 60000;`);
    replace("sourceURL.searchParams.set('from', request.from);\n            sourceURL.searchParams.set('to', request.to);", `if (!wholeTrack) {
                sourceURL.searchParams.set('from', request.from);
                sourceURL.searchParams.set('to', request.to);
            }`);
    replace('if (windowState.plain) {\n                        return Promise.resolve()', `if (windowState.plain) {
                        if (windowState.source.forcePlain && !text.trim()) {
                            cuesByTime = null;
                            forceRender = true;
                            return windowState.track;
                        }
                        return Promise.resolve()`);
    replace('.catch(function() {\n                                return null;', `.catch(function(error) {
                                if (windowState.source.forcePlain) {
                                    windowState.failure = 'invalid-cues';
                                    throw error;
                                }
                                return null;`);
    replace("return fetch(sourceURL.toString(), windowState.controller", `if (windowState.source.forcePlain) recordPlaybackEvent('embedded-style:request', request.from);
            return fetch(sourceURL.toString(), windowState.controller`);
    replace("if (!response.ok) throw new Error('Embedded ASS extraction failed (' + response.status + ')');", `if (!response.ok) {
                        if (windowState.source.forcePlain) windowState.failure = response.status;
                        throw new Error('Embedded subtitle extraction failed (' + response.status + ')');
                    }`);
    replace("if (!windowState.plain) setASSSubtitlesStylingActive(true);", `if (!windowState.plain) setASSSubtitlesStylingActive(true);
                    if (windowState.source.forcePlain) {
                        var hasCues = cuesByTime !== null && cuesByTime.times.length > 0;
                        recordPlaybackEvent(hasCues ? 'embedded-style:ready' : 'embedded-style:empty', request.from);
                        if (hasCues && !windowState.nativeHidden) {
                            renderSubtitles();
                            windowState.nativeHidden = true;
                            video.dispatch({ type: 'setProp', propName: 'selectedSubtitlesTrackId', propValue: null });
                        }
                        if (!hasCues) {
                            updateEmbeddedASSWindow(getCurrentTime());
                            return;
                        }
                    }`);
    replace("fallbackFromEmbeddedASS(error, windowState.track);", `if (windowState.source.format === 'srt') {
                            recordPlaybackEvent('embedded-style:fallback', windowState.failure || 'unreachable');
                            // Retain the selected ID even while the native backend acknowledges the switch.
                            if (videoSelectedSubtitlesTrackId !== windowState.track.id) {
                                video.dispatch({ type: 'setProp', propName: 'selectedSubtitlesTrackId', propValue: windowState.track.id });
                            }
                            if (windowState.controller) windowState.controller.abort();
                            embeddedASSWindow = null;
                            cuesByTime = null;
                            renderSubtitles();
                            stopRenderLoop();
                        } else {
                            fallbackFromEmbeddedASS(error, windowState.track);
                        }`);
    replace("selectedEmbeddedASSTrackId = propValue;\n                        video.dispatch({", `selectedEmbeddedASSTrackId = propValue;
                        if (embeddedASSSource.forcePlain) {
                            onPropChanged('selectedSubtitlesTrackId');
                            if (embeddedASSSource.format === 'srt' && videoSelectedSubtitlesTrackId !== propValue) {
                                video.dispatch({ type: 'setProp', propName: 'selectedSubtitlesTrackId', propValue: propValue });
                            }
                            loadEmbeddedASS(selectedVideoTrack, embeddedASSSource, embeddedRequestId);
                            return true;
                        }
                        video.dispatch({`);
    replace("case 'selectedSubtitlesTrackId': {\n                    var selectedVideoTrack", `case 'embeddedSubtitleStyleOverride': {
                    if (embeddedStyleHelper === propValue) return true;
                    var activeId = selectedEmbeddedASSTrackId || videoSelectedSubtitlesTrackId;
                    var replacingOverride = Boolean(embeddedStyleHelper && selectedEmbeddedASSTrackId);
                    embeddedStyleHelper = propValue;
                    var extraTrack = tracks.find(function(track) { return track.id === selectedTrackId; });
                    if (extraTrack && extraTrack.ass) {
                        var originalDelay = delay;
                        selectedTrackId = null;
                        setProp('selectedExtraSubtitlesTrackId', extraTrack.id, originalDelay);
                        return true;
                    }
                    if (activeId && (propValue || replacingOverride)) {
                        selectionRequestId++;
                        clearEmbeddedASS();
                        if (!setProp('selectedSubtitlesTrackId', activeId) && videoSelectedSubtitlesTrackId !== activeId) {
                            video.dispatch({ type: 'setProp', propName: 'selectedSubtitlesTrackId', propValue: activeId });
                        }
                        events.emit('propChanged', 'selectedSubtitlesTrackId', activeId);
                    }
                    return true;
                }
                case 'selectedSubtitlesTrackId': {
                    var selectedVideoTrack`);
    replace("assSubtitlesStylingEnabled = commandArgs.assSubtitlesStyling === true;", `assSubtitlesStylingEnabled = commandArgs.assSubtitlesStyling === true;
                    embeddedStyleStream = commandArgs.stream && /^https?:\\/\\//i.test(commandArgs.stream.url) ? commandArgs.stream.url : null;`);
    replace("props: Video.manifest.props.concat(['subtitlesOffsetMinimum'", "props: Video.manifest.props.concat(['embeddedSubtitleStyleOverride', 'subtitlesOffsetMinimum'");
    return source;
};
