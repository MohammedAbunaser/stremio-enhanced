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

const DEFAULT_FILLER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_MAX_CACHE_ENTRIES = 128;

export const createAnimeFillerLookup = ({
    fetchImpl = globalThis.fetch,
    ttlMs = DEFAULT_FILLER_CACHE_TTL_MS,
    maxEntries = DEFAULT_MAX_CACHE_ENTRIES,
} = {}) => {
    const fillerCache = new Map();

    const fetchFillerSlug = async (slug) => {
        const res = await fetchImpl(`https://www.animefillerlist.com/shows/${slug}`, {
            signal: AbortSignal.timeout(6000),
            headers: { 'User-Agent': 'Mozilla/5.0 StremioEnhancedEdition' },
        });
        if (!res.ok) {
            return null;
        }
        return parseAnimeFillerListHtml(await res.text());
    };

    return async (title) => {
        const baseSlug = slugifyShowTitle(title);
        if (!baseSlug) {
            return { ok: false, filler: [], mixed: [] };
        }
        const cached = fillerCache.get(baseSlug);
        if (cached && Date.now() - cached.at < ttlMs) {
            return cached.data;
        }

        const candidates = [baseSlug];
        const noSubtitle = slugifyShowTitle(String(title).split(/[:\-–]/)[0]);
        if (noSubtitle && noSubtitle !== baseSlug) {
            candidates.push(noSubtitle);
        }

        let data = { ok: false, filler: [], mixed: [] };
        for (const slug of candidates) {
            try {
                const parsed = await fetchFillerSlug(slug);
                if (parsed) {
                    data = { ok: true, ...parsed };
                    break;
                }
            } catch {
                // try next candidate
            }
        }

        // Cache hits for ttlMs; misses only briefly so transient failures retry soon.
        fillerCache.delete(baseSlug);
        fillerCache.set(baseSlug, { at: data.ok ? Date.now() : Date.now() - ttlMs + 60_000, data });
        if (fillerCache.size > maxEntries) {
            fillerCache.delete(fillerCache.keys().next().value);
        }
        return data;
    };
};

export const lookupFillers = createAnimeFillerLookup();
