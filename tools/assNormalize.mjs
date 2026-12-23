const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const ASS_HEADER_RE = /^\s*(?:\[Script Info\]|\[V4\+?\s*Styles\])/im;
const STYLES_SECTION_RE = /^\[v4\+?\s*styles\]$/i;
const MAIN_STYLE_NAME_RE =
    /^\*?(?:default|main|dialog(?:ue)?|normal|standard|base|subs?|subtitles?|primary|english|eng|arabic|ara|text|body)(?:[\s_-].*)?$/i;
const NON_DIALOGUE_STYLE_RE =
    /\b(?:sign|signs|note|notes|ruby|furigana|karaoke|kfx|op|ed|opening|ending|credit|credits|watermark|logo|typeset|ts)\b/i;

const TEXT_SUBTITLE_CODECS = new Set([
    'subrip',
    'srt',
    'ass',
    'ssa',
    'webvtt',
    'mov_text',
]);

export const isAssSubtitle = (text) =>
    typeof text === 'string' && ASS_HEADER_RE.test(text);

const inferPlayResYFromX = (playResX) => {
    if (playResX === 384) {
        return 288;
    }
    if (playResX === 1280) {
        return 720;
    }
    if (playResX === 1920) {
        return 1080;
    }
    return Math.max(288, Math.round((playResX * 9) / 16));
};

const parseStyleFormatIndices = (formatValue) => {
    const fields = formatValue.split(',').map((field) => field.trim().toLowerCase());
    return {
        nameIdx: fields.indexOf('name'),
        fontnameIdx: fields.indexOf('fontname'),
        fontsizeIdx: fields.indexOf('fontsize'),
    };
};

const isNamedMainDialogueStyle = (styleName) => {
    const cleaned = String(styleName || '').trim();
    if (!cleaned) {
        return false;
    }
    if (/^\*?default$/i.test(cleaned)) {
        return true;
    }
    return MAIN_STYLE_NAME_RE.test(cleaned) && !NON_DIALOGUE_STYLE_RE.test(cleaned);
};

const replaceStyleFieldPreservingSpace = (existingField, nextValue) => {
    const leadingWhitespace = existingField.match(/^\s*/)?.[0] ?? '';
    return `${leadingWhitespace}${nextValue}`;
};

const rewriteInlineAssFonts = (line, fontName) => {
    return line.replace(/\{[^}]*\}/g, (overrideBlock) =>
        overrideBlock.replace(/\\fn[^\\}]*/gi, `\\fn${fontName}`)
    );
};

export const normalizeAssSubtitle = (text) => {
    if (!isAssSubtitle(text)) {
        return text;
    }

    const hasArabic = ARABIC_SCRIPT_RE.test(text);
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);

    let currentSection = '';
    let scriptInfoHeaderIdx = -1;
    let scriptInfoLastContentIdx = -1;
    let playResXLineIdx = -1;
    let playResXVal = NaN;
    let playResYLineIdx = -1;
    let playResYVal = NaN;

    let styleFormat = { nameIdx: 0, fontnameIdx: 1, fontsizeIdx: 2 };
    let hasNamedMainStyle = false;

    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
            currentSection = trimmed.toLowerCase();
            if (currentSection === '[script info]') {
                scriptInfoHeaderIdx = i;
                scriptInfoLastContentIdx = i;
            } else if (STYLES_SECTION_RE.test(currentSection)) {
                styleFormat = { nameIdx: 0, fontnameIdx: 1, fontsizeIdx: 2 };
            }
            continue;
        }

        if (currentSection === '[script info]') {
            if (trimmed.length > 0) {
                scriptInfoLastContentIdx = i;
            }
            const xMatch = /^PlayResX\s*:\s*(.*)$/i.exec(trimmed);
            if (xMatch) {
                playResXLineIdx = i;
                const parsed = Number.parseFloat(xMatch[1]);
                if (Number.isFinite(parsed) && parsed > 0) {
                    playResXVal = parsed;
                }
            }
            const yMatch = /^PlayResY\s*:\s*(.*)$/i.exec(trimmed);
            if (yMatch) {
                playResYLineIdx = i;
                const parsed = Number.parseFloat(yMatch[1]);
                if (Number.isFinite(parsed) && parsed > 0) {
                    playResYVal = parsed;
                }
            }
        } else if (STYLES_SECTION_RE.test(currentSection)) {
            const formatMatch = /^Format\s*:(.*)$/i.exec(trimmed);
            if (formatMatch) {
                styleFormat = parseStyleFormatIndices(formatMatch[1]);
                continue;
            }
            const styleMatch = /^Style\s*:(.*)$/i.exec(trimmed);
            if (styleMatch && styleFormat.nameIdx >= 0) {
                const fields = styleMatch[1].split(',');
                const styleName = fields[styleFormat.nameIdx];
                if (isNamedMainDialogueStyle(styleName)) {
                    hasNamedMainStyle = true;
                }
            }
        }
    }

    const missingPlayResY = !Number.isFinite(playResYVal) || playResYVal <= 0;
    const hasPlayResX = Number.isFinite(playResXVal) && playResXVal > 0;
    const effectivePlayResX = hasPlayResX ? playResXVal : 1920;
    const effectivePlayResY = missingPlayResY
        ? (hasPlayResX ? inferPlayResYFromX(playResXVal) : 1080)
        : playResYVal;

    const tinyThreshold = effectivePlayResY >= 1000
        ? 36
        : Math.round(effectivePlayResY * 0.033);
    const minReadableFontSize = Math.round(effectivePlayResY * 0.048);

    const outLines = lines.slice();

    if (missingPlayResY && scriptInfoHeaderIdx !== -1) {
        if (playResYLineIdx !== -1) {
            outLines[playResYLineIdx] = `PlayResY: ${effectivePlayResY}`;
        }
        if (!hasPlayResX && playResXLineIdx !== -1) {
            outLines[playResXLineIdx] = `PlayResX: ${effectivePlayResX}`;
        }

        const insertions = [];
        if (!hasPlayResX && playResXLineIdx === -1) {
            insertions.push(`PlayResX: ${effectivePlayResX}`);
        }
        if (playResYLineIdx === -1) {
            insertions.push(`PlayResY: ${effectivePlayResY}`);
        }
        if (insertions.length > 0) {
            const insertAt = (playResXLineIdx !== -1 && hasPlayResX)
                ? playResXLineIdx + 1
                : scriptInfoLastContentIdx + 1;
            outLines.splice(insertAt, 0, ...insertions);
        }
    }

    currentSection = '';
    styleFormat = { nameIdx: 0, fontnameIdx: 1, fontsizeIdx: 2 };
    let eventTextFieldCount = 9;

    for (let i = 0; i < outLines.length; i++) {
        const line = outLines[i];
        const trimmed = line.trim();
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
            currentSection = trimmed.toLowerCase();
            if (STYLES_SECTION_RE.test(currentSection)) {
                styleFormat = { nameIdx: 0, fontnameIdx: 1, fontsizeIdx: 2 };
            } else if (currentSection === '[events]') {
                eventTextFieldCount = 9;
            }
            continue;
        }

        if (STYLES_SECTION_RE.test(currentSection)) {
            const formatMatch = /^Format\s*:(.*)$/i.exec(trimmed);
            if (formatMatch) {
                styleFormat = parseStyleFormatIndices(formatMatch[1]);
                continue;
            }

            if (/^\s*Style\s*:/i.test(line)) {
                const colonIdx = line.indexOf(':');
                const prefix = line.slice(0, colonIdx + 1);
                const body = line.slice(colonIdx + 1);
                const fields = body.split(',');

                if (hasArabic && styleFormat.fontnameIdx >= 0 && styleFormat.fontnameIdx < fields.length) {
                    fields[styleFormat.fontnameIdx] = replaceStyleFieldPreservingSpace(
                        fields[styleFormat.fontnameIdx],
                        'Segoe UI'
                    );
                }

                if (styleFormat.fontsizeIdx >= 0 && styleFormat.fontsizeIdx < fields.length) {
                    const styleName = styleFormat.nameIdx >= 0 && styleFormat.nameIdx < fields.length
                        ? fields[styleFormat.nameIdx].trim()
                        : '';
                    const shouldNormalizeSize = hasNamedMainStyle
                        ? isNamedMainDialogueStyle(styleName)
                        : !NON_DIALOGUE_STYLE_RE.test(styleName);

                    if (shouldNormalizeSize) {
                        const rawSize = Number.parseFloat(fields[styleFormat.fontsizeIdx].trim());
                        if (!Number.isFinite(rawSize) || rawSize < tinyThreshold) {
                            const nextSize = Math.max(
                                Number.isFinite(rawSize) ? Math.round(rawSize) : 0,
                                minReadableFontSize
                            );
                            fields[styleFormat.fontsizeIdx] = replaceStyleFieldPreservingSpace(
                                fields[styleFormat.fontsizeIdx],
                                String(nextSize)
                            );
                        }
                    }
                }

                outLines[i] = `${prefix}${fields.join(',')}`;
            }
        } else if (hasArabic && currentSection === '[events]') {
            const formatMatch = /^Format\s*:(.*)$/i.exec(trimmed);
            if (formatMatch) {
                const eventFields = formatMatch[1].split(',').map((f) => f.trim().toLowerCase());
                const textIdx = eventFields.indexOf('text');
                if (textIdx >= 0) {
                    eventTextFieldCount = textIdx;
                }
                continue;
            }

            if (/^\s*(?:Dialogue|Comment)\s*:/i.test(line)) {
                const colonIdx = line.indexOf(':');
                const prefix = line.slice(0, colonIdx + 1);
                const body = line.slice(colonIdx + 1);
                let commaCount = 0;
                let textStartIdx = -1;
                for (let j = 0; j < body.length; j++) {
                    if (body[j] === ',') {
                        commaCount += 1;
                        if (commaCount === eventTextFieldCount) {
                            textStartIdx = j + 1;
                            break;
                        }
                    }
                }
                if (textStartIdx !== -1) {
                    const beforeText = body.slice(0, textStartIdx);
                    const textPart = body.slice(textStartIdx);
                    outLines[i] = `${prefix}${beforeText}${rewriteInlineAssFonts(textPart, 'Segoe UI')}`;
                } else {
                    outLines[i] = rewriteInlineAssFonts(line, 'Segoe UI');
                }
            }
        }
    }

    let result = outLines.join(eol);
    if (scriptInfoHeaderIdx === -1 && missingPlayResY) {
        const header = [
            '[Script Info]',
            'ScriptType: v4.00+',
            `PlayResX: ${effectivePlayResX}`,
            `PlayResY: ${effectivePlayResY}`,
            '',
        ].join(eol);
        result = `${header}${eol}${result}`;
    }

    return result;
};

const isEnglishLanguageTag = (lang) => {
    if (typeof lang !== 'string') {
        return false;
    }
    const normalized = lang.trim().toLowerCase();
    return (
        normalized === 'eng' ||
        normalized === 'en' ||
        normalized.startsWith('en-') ||
        normalized.startsWith('en_')
    );
};

export const pickTextSubtitleStream = (streams) => {
    if (!Array.isArray(streams) || streams.length === 0) {
        return null;
    }

    const textStreams = streams.filter((stream) => {
        if (!stream || typeof stream.index !== 'number' || !Number.isInteger(stream.index) || stream.index < 0) {
            return false;
        }
        const codec = typeof stream.codec_name === 'string'
            ? stream.codec_name.trim().toLowerCase()
            : '';
        return TEXT_SUBTITLE_CODECS.has(codec);
    });

    if (textStreams.length === 0) {
        return null;
    }

    const englishStream = textStreams.find((stream) => {
        const tags = stream.tags;
        if (!tags || typeof tags !== 'object') {
            return false;
        }
        const lang = tags.language ?? tags.LANGUAGE ?? tags.lang;
        return isEnglishLanguageTag(lang);
    });

    return englishStream ?? textStreams[0];
};
