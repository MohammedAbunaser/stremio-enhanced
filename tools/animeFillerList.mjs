// Copyright (C) 2017-2026 Smart code 203358507

export const slugifyShowTitle = (title) => {
    if (typeof title !== 'string') {
        return '';
    }
    return title
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
};

export const parseEpisodeRanges = (rangeText) => {
    if (typeof rangeText !== 'string') {
        return [];
    }
    const out = new Set();
    for (const part of rangeText.split(/[,\s]+/)) {
        const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part.trim());
        if (!m) {
            continue;
        }
        const start = Number.parseInt(m[1], 10);
        const end = m[2] ? Number.parseInt(m[2], 10) : start;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start || end - start > 5000) {
            continue;
        }
        for (let n = start; n <= end; n++) {
            out.add(n);
        }
    }
    return Array.from(out).sort((a, b) => a - b);
};

const stripTags = (html) => html.replace(/<[^>]*>/g, '');

const extractBlock = (html, className) => {
    const escaped = className.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&');
    const re = new RegExp(
        `<div class="${escaped}">\\s*<span class="Label">[^<]*</span>\\s*<span class="Episodes">([\\s\\S]*?)</span>\\s*</div>`,
        'i'
    );
    const m = re.exec(html);
    return m ? parseEpisodeRanges(stripTags(m[1])) : [];
};

const extractRows = (html, className) => {
    const re = /<tr class="([^"]*)">[\s\S]*?<td class="Number">\s*(\d+)\s*<\/td>/gi;
    const out = new Set();
    let m;
    while ((m = re.exec(html)) !== null) {
        const tokens = m[1].toLowerCase().split(/\s+/);
        if (tokens.includes(className)) {
            out.add(Number.parseInt(m[2], 10));
        }
    }
    return Array.from(out).sort((a, b) => a - b);
};

const union = (a, b) => Array.from(new Set([...a, ...b])).sort((x, y) => x - y);

export const parseAnimeFillerListHtml = (html) => {
    if (typeof html !== 'string' || html.length === 0) {
        return { filler: [], mixed: [] };
    }
    const filler = union(extractBlock(html, 'filler'), extractRows(html, 'filler'));
    const mixed = union(extractBlock(html, 'mixed_canon/filler'), extractRows(html, 'mixed_canon/filler'));
    return { filler, mixed };
};
