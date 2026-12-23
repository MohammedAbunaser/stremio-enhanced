// Copyright (C) 2017-2026 Smart code 203358507

export type SubtitleCue = {
    startMs: number;
    endMs: number;
    text: string;
};

const TIMESTAMP_LINE_RE =
    /^\s*(\d{1,3}:)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,3}:)?(\d{2}):(\d{2})[.,](\d{1,3})(?:\s.*)?$/;
const ASS_DIALOGUE_RE =
    /^Dialogue:\s*[^,]*,(\d+:\d{2}:\d{2}\.\d{1,3}),(\d+:\d{2}:\d{2}\.\d{1,3}),[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,(.*)$/i;

const parseTimestampMs = (
    hoursPart: string | undefined,
    minutesPart: string,
    secondsPart: string,
    millisPart: string,
): number | null => {
    const hours = hoursPart ? Number.parseInt(hoursPart.slice(0, -1), 10) : 0;
    const minutes = Number.parseInt(minutesPart, 10);
    const seconds = Number.parseInt(secondsPart, 10);
    const millis = Number.parseInt(millisPart.padEnd(3, '0'), 10);

    if (
        !Number.isFinite(hours) ||
        !Number.isFinite(minutes) ||
        !Number.isFinite(seconds) ||
        !Number.isFinite(millis) ||
        minutes >= 60 ||
        seconds >= 60
    ) {
        return null;
    }

    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
};

const cleanCueText = (raw: string): string =>
    raw
        .replace(/\\N|\\n/g, '\n')
        .replace(/\\h/g, ' ')
        .replace(/\{[^}]*\}/g, '')
        .replace(/<\/?[a-z][^>]*>/gi, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .trim();

export const parseSubtitleCues = (input: string): SubtitleCue[] => {
    if (typeof input !== 'string' || input.length === 0) {
        return [];
    }

    const lines = input.replace(/^\uFEFF/, '').split(/\r?\n/);
    const cues: SubtitleCue[] = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        const assMatch = ASS_DIALOGUE_RE.exec(line);
        if (assMatch) {
            const tsMatch = TIMESTAMP_LINE_RE.exec(`${assMatch[1]} --> ${assMatch[2]}`);
            if (!tsMatch) continue;
            const startMs = parseTimestampMs(tsMatch[1], tsMatch[2], tsMatch[3], tsMatch[4]);
            const endMs = parseTimestampMs(tsMatch[5], tsMatch[6], tsMatch[7], tsMatch[8]);
            const text = cleanCueText(assMatch[3]);
            if (startMs !== null && endMs !== null && endMs > startMs && text) {
                cues.push({ startMs, endMs, text });
            }
            continue;
        }

        if (!line.includes('-->')) continue;
        const tsMatch = TIMESTAMP_LINE_RE.exec(line);
        if (!tsMatch) continue;

        const startMs = parseTimestampMs(tsMatch[1], tsMatch[2], tsMatch[3], tsMatch[4]);
        const endMs = parseTimestampMs(tsMatch[5], tsMatch[6], tsMatch[7], tsMatch[8]);
        const textLines: string[] = [];
        let j = i + 1;
        while (j < lines.length && lines[j].trim() !== '') {
            textLines.push(lines[j]);
            j++;
        }
        i = j;

        const text = cleanCueText(textLines.join('\n'));
        if (startMs !== null && endMs !== null && endMs > startMs && text) {
            cues.push({ startMs, endMs, text });
        }
    }

    cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    return cues;
};

export const mergeSubtitleCues = (
    existing: readonly SubtitleCue[],
    incoming: readonly SubtitleCue[],
): SubtitleCue[] => {
    if (incoming.length === 0) return existing.slice();
    if (existing.length === 0) return incoming.slice();
    const seen = new Set<string>();
    const merged: SubtitleCue[] = [];
    const add = (cue: SubtitleCue) => {
        const key = `${cue.startMs}|${cue.endMs}|${cue.text}`;
        if (!seen.has(key)) {
            seen.add(key);
            merged.push(cue);
        }
    };
    for (let i = 0; i < existing.length; i++) add(existing[i]);
    for (let i = 0; i < incoming.length; i++) add(incoming[i]);
    merged.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    return merged;
};

export type DualSubtitleTrackLike = {
    id?: string | null;
    url?: string | null;
    fallbackUrl?: string | null;
    embedded?: boolean;
    nativeExternal?: boolean;
    subtitleIndex?: number | null;
    ffIndex?: number | null;
    codec?: string | null;
};

const UNSUPPORTED_EMBEDDED_CODECS = /^(?:hdmv_pgs_subtitle|pgs|dvd_subtitle|vobsub|dvb_subtitle|xsub)$/i;

export const isDualSubtitleTrackSupported = (track: DualSubtitleTrackLike | null | undefined): boolean => {
    if (!track || typeof track.id !== 'string' || !track.id) return false;
    if (track.embedded) {
        if (track.nativeExternal) return false;
        if (typeof track.codec === 'string' && UNSUPPORTED_EMBEDDED_CODECS.test(track.codec.trim())) {
            return false;
        }
        return (
            (typeof track.subtitleIndex === 'number' && Number.isInteger(track.subtitleIndex) && track.subtitleIndex >= 0) ||
            (typeof track.ffIndex === 'number' && Number.isInteger(track.ffIndex) && track.ffIndex >= 0) ||
            /^EMBEDDED_\d+$/i.test(track.id)
        );
    }
    return Boolean(track.fallbackUrl || track.url);
};

export const findActiveCues = (cues: readonly SubtitleCue[], timeMs: number): SubtitleCue[] => {
    if (!Array.isArray(cues) || cues.length === 0 || !Number.isFinite(timeMs)) {
        return [];
    }

    // Binary search for the first cue whose startMs > timeMs
    let lo = 0;
    let hi = cues.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cues[mid].startMs <= timeMs) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }

    // Scan backward conservatively for overlapping cues (ASS/SRT cues rarely last > 30s)
    const active: SubtitleCue[] = [];
    const earliestCheck = Math.max(0, lo - 24);
    for (let i = earliestCheck; i < lo; i++) {
        const cue = cues[i];
        if (cue.startMs <= timeMs && cue.endMs > timeMs) {
            active.push(cue);
        }
    }

    return active;
};
