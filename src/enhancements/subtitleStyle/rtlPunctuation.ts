// Copyright (C) 2017-2026 Smart code 203358507

export const RTL_CHAR_RE = /[\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const EDGE_BIDI_MARKS_RE = /^[\u200E\u200F\u202A-\u202E\u2066-\u2069]+|[\u200E\u200F\u202A-\u202E\u2066-\u2069]+$/g;
const LEADING_PREFLIPPED_PUNCT_RE = /^((?:\.(?!\.)|[!?؟]+|[,،;؛:])+)\s*(.+)$/;
const ALREADY_ENDS_WITH_PUNCT_RE = /[.!?؟,،;؛:]["'”’»)\]]*\s*$/;
const TRAILING_SPEAKER_DASH_RE = /^(.+?)\s+([-–—])$/;

export const hasRtlScript = (text: string | null | undefined): boolean => {
    return typeof text === 'string' && RTL_CHAR_RE.test(text);
};

export const normalizeRtlSubtitleLine = (line: string): string => {
    if (!hasRtlScript(line)) {
        return line;
    }

    const leadingWs = line.match(/^\s*/)?.[0] ?? '';
    const trailingWs = line.match(/\s*$/)?.[0] ?? '';
    let core = line.trim().replace(EDGE_BIDI_MARKS_RE, '').trim();
    if (!core || !hasRtlScript(core)) {
        return line;
    }

    // Preserve optional leading dialogue speaker dash (e.g. "- .مرحباً").
    let speakerPrefix = '';
    const dashMatch = /^([-–—]\s+)(.+)$/.exec(core);
    if (dashMatch && hasRtlScript(dashMatch[2])) {
        speakerPrefix = dashMatch[1];
        core = dashMatch[2].replace(EDGE_BIDI_MARKS_RE, '').trim();
    }

    // Fix pre-flipped ("LTR-hacked") leading terminal punctuation on RTL lines:
    // e.g. ".كتاب كتبته الساحرة الأسطورية فلامّي" -> "كتاب كتبته الساحرة الأسطورية فلامّي."
    const punctMatch = LEADING_PREFLIPPED_PUNCT_RE.exec(core);
    if (punctMatch && !ALREADY_ENDS_WITH_PUNCT_RE.test(punctMatch[2])) {
        const leadingPunct = punctMatch[1];
        const body = punctMatch[2].trim();
        if (hasRtlScript(body)) {
            core = `${body}${leadingPunct}`;
        }
    }

    // Fix trailing speaker dash ("مرحباً -") -> "- مرحباً".
    if (!speakerPrefix) {
        const trailingDash = TRAILING_SPEAKER_DASH_RE.exec(core);
        if (trailingDash && hasRtlScript(trailingDash[1])) {
            speakerPrefix = `${trailingDash[2]} `;
            core = trailingDash[1].trim();
        }
    }

    return `${leadingWs}${speakerPrefix}${core}${trailingWs}`;
};

export const normalizeRtlSubtitleText = (text: string): string => {
    if (!hasRtlScript(text)) {
        return text;
    }
    return text.split('\n').map(normalizeRtlSubtitleLine).join('\n');
};

const walkAndNormalizeTextNodes = (node: Node): void => {
    if (node.nodeType === 3) {
        const current = node.nodeValue;
        if (typeof current === 'string' && hasRtlScript(current)) {
            const next = normalizeRtlSubtitleText(current);
            if (next !== current) {
                node.nodeValue = next;
            }
        }
        return;
    }
    const children = Array.from(node.childNodes);
    for (const child of children) {
        walkAndNormalizeTextNodes(child);
    }
};

export const normalizeRtlCueElement = (cueNode: HTMLElement | null | undefined): boolean => {
    if (!cueNode) {
        return false;
    }
    const isRtl = hasRtlScript(cueNode.textContent);
    if (isRtl) {
        walkAndNormalizeTextNodes(cueNode);
        cueNode.setAttribute('dir', 'rtl');
        cueNode.style.direction = 'rtl';
    } else {
        cueNode.setAttribute('dir', 'ltr');
        cueNode.style.direction = 'ltr';
    }
    cueNode.style.unicodeBidi = 'isolate';
    return isRtl;
};
