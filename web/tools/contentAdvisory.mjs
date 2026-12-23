import {
    canUseMildAdvisory,
    cleanAdvisoryItems,
    cleanAdvisoryTags,
    genreAdvisories,
    hasAllAgesRating,
    isMatureRating,
    itemsFromDescriptors,
    keywordAdvisories,
    officialRating,
} from '../src/enhancements/contentAdvisory/advisoryTags.mjs';

const cache = new Map();
const pending = new Map();
const IMDB_ID = /^tt\d{5,12}$/;
const US_HEADERS = { 'Accept-Language': 'en-US,en;q=0.9' };
const CSM_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
};
const CATEGORIES = {
    violence: ['violence', 'gore', 'violence'],
    profanity: ['language', 'language'],
    alcohol: [null, 'smoking', 'substances'],
    nudity: ['suggestive content', 'nudity', 'sex'],
    frightening: ['fear', 'fear'],
};
// Series-level IMDb Parents Guide observations verified 2026-12-08.
// A live guide always takes precedence over these values.
const VERIFIED_IMDB_GUIDES = {
    // https://www.imdb.com/title/tt22248376/parentalguide/certificates
    tt22248376: { rating: 'TV-14', violence: 'moderate', profanity: 'mild', alcohol: 'mild', nudity: 'none', frightening: 'mild' },
    // https://www.imdb.com/es/title/tt0131179/parentalguide/
    tt0131179: { rating: 'TV-14', violence: 'moderate', profanity: 'mild', alcohol: 'moderate', nudity: 'mild', frightening: 'moderate' },
    // https://www.imdb.com/title/tt13634792/parentalguide/
    tt13634792: { rating: 'TV-MA', violence: 'severe', profanity: 'mild', alcohol: 'mild', nudity: 'none', frightening: 'severe' },
};
const categoryKey = (value) => {
    const text = String(value ?? '').toLowerCase();
    return Object.keys(CATEGORIES).find((cat) => (
        text.includes(cat) || (cat === 'nudity' && text.includes('sex'))
    ));
};
const severityKey = (value) => {
    const text = String(value ?? '').toLowerCase();
    return /^(none|mild|moderate|severe)$/.test(text) ? text : null;
};

const findInObject = (root, predicate) => {
    const stack = [root];
    for (let index = 0; stack.length && index < 5000; index++) {
        const current = stack.pop();
        if (!current || typeof current !== 'object') continue;
        if (predicate(current)) return current;
        for (const value of Object.values(current)) {
            if (value && typeof value === 'object') stack.push(value);
        }
    }
    return null;
};

const parseImdbPage = (html) => {
    if (typeof html !== 'string') return null;
    const categories = new Map();
    let certificate = { rating: null, descriptors: [] };
    const next = /<script\b[^>]*\bid=['"]__NEXT_DATA__['"][^>]*>([\s\S]*?)<\/script>/i.exec(html);
    if (next) {
        try {
            const data = JSON.parse(next[1]);
            const title = findInObject(data, (item) => Array.isArray(item.parentsGuide?.categories));
            const guide = title?.parentsGuide ?? findInObject(data,
                (item) => Array.isArray(item.categories) && item.categories.some((entry) => entry?.category && entry?.severity));
            const cert = title?.certificate ?? findInObject(data, (item) => typeof item.certificate?.rating === 'string')?.certificate;
            certificate = officialRating(cert?.rating, cert?.ratingReason);
            for (const entry of guide?.categories ?? []) {
                const category = categoryKey(entry.category?.id) ?? categoryKey(entry.category?.text);
                const severity = severityKey(entry.severity?.id) ?? severityKey(entry.severity?.text);
                if (category && severity) categories.set(category, severity);
            }
        } catch { /* Continue with the visible section summaries. */ }
    }

    if (!categories.size) {
        const headings = [...html.matchAll(/<h[2-4]\b[^>]*>\s*(Sex\s*(?:&amp;|&|and)\s*Nudity|Violence\s*(?:&amp;|&|and)\s*Gore|Profanity|Alcohol,?\s*Drugs\s*(?:&amp;|&|and)\s*Smoking|Frightening\s*(?:&amp;|&|and)\s*Intense\s+Scenes)\s*<\/h[2-4]>/gi)];
        for (let i = 0; i < headings.length; i++) {
            const start = headings[i].index + headings[i][0].length;
            const end = Math.min(headings[i + 1]?.index ?? html.length, start + 5500);
            const summary = html.slice(start, end);
            const severity = /\bfound this (?:to have )?(none|mild|moderate|severe)\b/i.exec(summary)?.[1]
                ?? />\s*(none|mild|moderate|severe)\s*<\//i.exec(summary)?.[1];
            if (severity) categories.set(categoryKey(headings[i][1]), severity.toLowerCase());
        }
        if (!certificate.rating) {
            certificate = officialRating(/"contentRating"\s*:\s*"([^"]+)"/i.exec(html)?.[1]);
        }
    }
    return { categories, certificate };
};

const imdbItemLabel = (category, severity, rating) => {
    if (category === 'violence') return severity === 'severe' ? 'Violence & Gore' : 'Violence';
    if (category === 'alcohol') return 'Alcohol, Drugs & Smoking';
    if (category === 'frightening') return 'Intense Scenes';
    if (category === 'profanity') return 'Profanity';
    if (category === 'nudity') {
        if (severity === 'severe') return 'Sex & Nudity';
        return severity === 'mild' || ['TV-14', 'PG-13'].includes(rating) ? 'Suggestive Content' : 'Sex & Nudity';
    }
    return 'Mature Themes';
};

const imdbItems = (categories, rating) => {
    if (hasAllAgesRating(rating)) return [];
    const items = [];
    for (const severity of ['severe', 'moderate']) {
        for (const category of Object.keys(CATEGORIES)) {
            if (categories.get(category) !== severity) continue;
            items.push({ category, label: imdbItemLabel(category, severity, rating), severity });
        }
    }
    if (items.length || !canUseMildAdvisory(rating)) return cleanAdvisoryItems(items);
    const mildPriority = ['violence', 'frightening', 'profanity', 'nudity'];
    const mild = mildPriority.find((category) => categories.get(category) === 'mild');
    if (mild) {
        return cleanAdvisoryItems([{ category: mild, label: imdbItemLabel(mild, 'mild', rating), severity: 'mild' }]);
    }
    return cleanAdvisoryItems([{ category: 'themes', label: 'Mature Themes', severity: 'mild' }]);
};

const imdbDescriptors = (categories, rating) => {
    if (hasAllAgesRating(rating)) return [];
    const tags = [];
    for (const severity of ['severe', 'moderate']) {
        for (const [category, labels] of Object.entries(CATEGORIES)) {
            if (categories.get(category) !== severity) continue;
            if (severity === 'severe') {
                tags.push(...labels.slice(1));
            } else {
                tags.push(category === 'nudity'
                    ? ['TV-14', 'PG-13'].includes(rating) ? 'suggestive content' : 'sex'
                    : category === 'alcohol' ? 'smoking' : labels[0]);
            }
        }
    }
    if (tags.length || !canUseMildAdvisory(rating)) return cleanAdvisoryTags([...new Set(tags)].slice(0, 4));
    // Mild categories are tied. Prefer concrete scene warnings and leave the combined alcohol category unspecified.
    const mild = Object.keys(CATEGORIES).find((category) => categories.get(category) === 'mild' && CATEGORIES[category][0]);
    return [CATEGORIES[mild]?.[0] ?? 'mature themes'];
};

export function parseImdbParentsGuide(html, ratingHint) {
    const guide = parseImdbPage(html);
    if (!guide?.categories.size) return null;
    const rating = officialRating(ratingHint).rating ?? guide.certificate.rating;
    return {
        rating,
        descriptors: imdbDescriptors(guide.categories, rating),
        items: imdbItems(guide.categories, rating),
        source: 'imdb',
    };
}

const HARD_DRUGS_PATTERN = /\b(?:drug|drugs|cocaine|meth|heroin|marijuana|weed|smoking|cigarette|cigar|vaping|overdose|addiction|narcotic)\b/i;
const GORE_PATTERN = /\b(?:gore|gory|blood|graphic|brutal|dismember|behead|torture|mutilat)\b/i;

const inferRatingFromCsmAge = (age, type) => {
    if (!Number.isFinite(age)) return null;
    if (age >= 17) return type === 'movie' ? 'R' : 'TV-MA';
    if (age >= 13) return type === 'movie' ? 'PG-13' : 'TV-14';
    if (age >= 9) return type === 'movie' ? 'PG' : 'TV-PG';
    if (age <= 7) return type === 'movie' ? 'G' : 'TV-Y';
    return null;
};

export function parseCommonSenseMedia(html, type = 'series', ratingHint = null) {
    if (typeof html !== 'string' || !html.includes('content-grid-item-')) return null;
    const ageMatch = /rating__age[^>]*>[\s\S]*?\bage\s*(\d+)\+/i.exec(html);
    const csmAge = ageMatch ? Number(ageMatch[1]) : null;
    const rating = officialRating(ratingHint).rating ?? inferRatingFromCsmAge(csmAge, type);
    if (hasAllAgesRating(rating)) {
        return { rating, descriptors: [], items: [], source: 'csm' };
    }

    const parts = html.split(/id="content-grid-item-/).slice(1);
    const scores = new Map();
    for (const part of parts) {
        const key = /^([a-z-]+)"/i.exec(part)?.[1];
        if (!key || !['violence', 'language', 'sex', 'drugs'].includes(key)) continue;
        const scoreSpan = /class="[^"]*rating__score[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(part)?.[1] ?? '';
        const active = (scoreSpan.match(/icon-circle-solid\s+active/g) || []).length;
        const teaserHtml = /class="[^"]*rating__teaser[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(part)?.[1] ?? '';
        const teaser = teaserHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        scores.set(key, { active, teaser });
    }
    if (!scores.size) return null;

    const mature = isMatureRating(rating) || (csmAge !== null && csmAge >= 16);
    const items = [];
    const tags = [];
    const mildCandidates = [];

    const violence = scores.get('violence');
    if (violence) {
        if (violence.active >= 4) {
            items.push({ category: 'violence', label: 'Violence & Gore', severity: 'severe' });
            tags.push('violence');
            if (GORE_PATTERN.test(violence.teaser)) tags.push('gore');
        } else if (violence.active === 3) {
            items.push({ category: 'violence', label: 'Violence', severity: 'moderate' });
            tags.push('violence');
        } else if (violence.active === 2) {
            mildCandidates.push({
                item: { category: 'violence', label: 'Violence', severity: 'mild' },
                tag: 'violence',
            });
        }
    }

    const language = scores.get('language');
    if (language) {
        if (language.active >= 5) {
            items.push({ category: 'profanity', label: 'Profanity', severity: 'severe' });
            tags.push('language');
        } else if (language.active >= 3) {
            items.push({ category: 'profanity', label: 'Profanity', severity: 'moderate' });
            tags.push('language');
        } else if (language.active === 2) {
            mildCandidates.push({
                item: { category: 'profanity', label: 'Profanity', severity: 'mild' },
                tag: 'language',
            });
        }
    }

    const sex = scores.get('sex');
    if (sex) {
        if (sex.active >= 4) {
            items.push({ category: 'nudity', label: 'Sex & Nudity', severity: 'severe' });
            tags.push('nudity', 'sex');
        } else if (sex.active === 3) {
            const teenLabel = ['TV-14', 'PG-13'].includes(rating);
            items.push({
                category: 'nudity',
                label: teenLabel ? 'Suggestive Content' : 'Sex & Nudity',
                severity: 'moderate',
            });
            tags.push(teenLabel ? 'suggestive content' : 'sex');
        }
    }

    const drugs = scores.get('drugs');
    if (drugs) {
        if (drugs.active >= 4) {
            items.push({ category: 'alcohol', label: 'Alcohol, Drugs & Smoking', severity: 'severe' });
            tags.push('smoking', 'substances');
        } else if (drugs.active === 3 && (mature || HARD_DRUGS_PATTERN.test(drugs.teaser))) {
            items.push({ category: 'alcohol', label: 'Alcohol, Drugs & Smoking', severity: 'moderate' });
            tags.push(HARD_DRUGS_PATTERN.test(drugs.teaser) ? 'substances' : 'smoking');
        }
    }

    if (!items.length && canUseMildAdvisory(rating) && mildCandidates.length) {
        items.push(mildCandidates[0].item);
        tags.push(mildCandidates[0].tag);
    }

    return {
        rating,
        descriptors: cleanAdvisoryTags(tags),
        items: cleanAdvisoryItems(items),
        source: 'csm',
    };
}

const slugifyTitle = (value) => String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const buildCsmSlugs = (title, year) => {
    const primary = slugifyTitle(title);
    if (!primary) return [];
    const candidates = [primary];
    const shortTitle = String(title ?? '').split(/[:—–-]/)[0]?.trim();
    const shortSlug = slugifyTitle(shortTitle);
    if (shortSlug && shortSlug.length >= 4 && !candidates.includes(shortSlug)) {
        candidates.push(shortSlug);
    }
    const yearStr = /\b(19\d\d|20\d\d)\b/.exec(String(year ?? ''))?.[1];
    if (yearStr) {
        const dated = `${primary}-${yearStr}`;
        if (!candidates.includes(dated)) candidates.push(dated);
    }
    return candidates.slice(0, 3);
};

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to', 'for', 'on', 'at']);

const csmPageMatchesTitle = (html, title) => {
    const heading = (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? /<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&amp;/gi, '&')
        .toLowerCase();
    if (!heading) return true;
    const tokens = slugifyTitle(title).split('-').filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
    if (!tokens.length) return true;
    const matched = tokens.filter((token) => heading.includes(token)).length;
    return matched >= Math.max(1, Math.ceil(tokens.length * 0.5));
};

async function fetchCommonSenseMedia({ title, year, type, rating }, fetchMetadata) {
    if (typeof title !== 'string' || !title.trim()) return null;
    const section = type === 'movie' ? 'movie-reviews' : 'tv-reviews';
    const slugs = buildCsmSlugs(title, year);
    for (const slug of slugs) {
        try {
            const response = await fetchMetadata(`https://www.commonsensemedia.org/${section}/${slug}`, {
                headers: CSM_HEADERS,
                signal: AbortSignal.timeout(3500),
            });
            if (response.status !== 200) continue;
            const html = await response.text();
            if (!csmPageMatchesTitle(html, title)) continue;
            const parsed = parseCommonSenseMedia(html, type, rating);
            if (parsed) return parsed;
        } catch {
            // Try next slug candidate or fall through.
        }
    }
    return null;
}

export function parseTmdbContentAdvisory(data, type) {
    const us = data?.results?.find((entry) => entry?.iso_3166_1 === 'US');
    const entries = type === 'series' ? (us ? [us] : []) : (us?.release_dates ?? []);
    let result = null;
    for (const entry of entries) {
        const value = officialRating(entry.rating ?? entry.certification,
            [entry.rating_reason, entry.ratingReason, ...(Array.isArray(entry.descriptors) ? entry.descriptors : [])]);
        if (value.descriptors.length) {
            return { ...value, items: itemsFromDescriptors(value.descriptors, value.rating), source: 'official' };
        }
        if (!result && value.rating) {
            result = { ...value, items: [], source: 'official' };
        }
    }
    return result;
}

async function fetchImdb(imdbId, fetchMetadata) {
    if (!IMDB_ID.test(imdbId ?? '')) return null;
    try {
        const response = await fetchMetadata(`https://www.imdb.com/title/${imdbId}/parentalguide/`, {
            headers: US_HEADERS, signal: AbortSignal.timeout(3000),
        });
        return response.status === 200 ? parseImdbPage(await response.text()) : null;
    } catch {
        return null;
    }
}

const makeTmdbRequest = (key, fetchMetadata) => async (path, query = {}) => {
    const headers = {};
    const params = new URLSearchParams(query);
    if (key.length > 50 || key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else params.set('api_key', key);
    try {
        const response = await fetchMetadata(`https://api.themoviedb.org/3${path}?${params}`, {
            headers, signal: AbortSignal.timeout(2500),
        });
        return response.ok ? await response.json() : null;
    } catch {
        return null;
    }
};

export async function lookupContentAdvisory(input, fetchMetadata = globalThis.fetch) {
    const {
        imdbId,
        episodeImdbId,
        episodeRating: rawEpisodeRating,
        type,
        rating: rawRating,
        officialDescriptors,
        tmdbApiKey,
        title,
        year,
        genres,
    } = input ?? {};
    if (!['movie', 'series'].includes(type) || !IMDB_ID.test(imdbId ?? '')) return null;
    const normalizedGenres = Array.isArray(genres) ? genres.filter((g) => typeof g === 'string' && g.trim()).slice(0, 6) : [];
    const key = JSON.stringify([
        imdbId, episodeImdbId, rawEpisodeRating, type, rawRating, officialDescriptors,
        Boolean(tmdbApiKey), title ?? null, year ?? null, normalizedGenres,
    ]);
    if (cache.get(key)?.expires > Date.now()) return cache.get(key).value;
    if (pending.has(key)) return pending.get(key);

    const request = (async () => {
        // 1. Live IMDb Parents Guide
        const parentalId = IMDB_ID.test(episodeImdbId ?? '') ? episodeImdbId : imdbId;
        const episodeGuide = await fetchImdb(parentalId, fetchMetadata);
        const guide = episodeGuide?.categories.size || parentalId === imdbId ? episodeGuide : await fetchImdb(imdbId, fetchMetadata);
        const supplied = officialRating(rawRating);
        const episodeRating = (parentalId === imdbId ? null : episodeGuide?.certificate.rating) ?? officialRating(rawEpisodeRating).rating;
        let rating = episodeRating ?? guide?.certificate.rating ?? supplied.rating;
        if (guide?.categories.size) {
            return {
                rating,
                descriptors: imdbDescriptors(guide.categories, rating),
                items: imdbItems(guide.categories, rating),
                source: 'imdb',
            };
        }

        // 2. Verified IMDb Parents Guides (titles missing from CSM or over-flagged by CSM)
        const verified = type === 'series' ? VERIFIED_IMDB_GUIDES[imdbId] : null;
        if (verified) {
            const { rating: verifiedRating, ...categories } = verified;
            rating = episodeRating ?? guide?.certificate.rating ?? verifiedRating;
            const catMap = new Map(Object.entries(categories));
            return {
                rating,
                descriptors: imdbDescriptors(catMap, rating),
                items: imdbItems(catMap, rating),
                source: 'imdb-cache',
            };
        }

        // 3. Supplied Official Sub-Ratings / Rating Reasons
        const official = cleanAdvisoryTags([...supplied.descriptors, ...(officialDescriptors ?? [])]);
        const descriptors = official.length ? official : episodeGuide?.certificate.descriptors?.length
            ? episodeGuide.certificate.descriptors : guide?.certificate.descriptors ?? [];
        if (descriptors.length || hasAllAgesRating(rating)) {
            return {
                rating,
                descriptors,
                items: hasAllAgesRating(rating) ? [] : itemsFromDescriptors(descriptors, rating),
                source: 'official',
            };
        }

        // 4. TMDB Official Content Ratings / Release Dates (run before CSM so official US rating is accurate)
        const tmdbKey = typeof tmdbApiKey === 'string' ? tmdbApiKey.trim() : '';
        let tmdb = null;
        let tmdbPath = null;
        if (tmdbKey) {
            tmdb = makeTmdbRequest(tmdbKey, fetchMetadata);
            const media = type === 'movie' ? 'movie' : 'tv';
            const hit = (await tmdb(`/find/${imdbId}`, { external_source: 'imdb_id' }))?.[`${media}_results`]?.[0];
            if (Number.isSafeInteger(hit?.id) && hit.id > 0) {
                tmdbPath = `/${media}/${hit.id}`;
                const tmdbOfficial = parseTmdbContentAdvisory(
                    await tmdb(tmdbPath + (type === 'movie' ? '/release_dates' : '/content_ratings')),
                    type
                );
                rating ??= tmdbOfficial?.rating ?? null;
                if (tmdbOfficial?.descriptors.length || hasAllAgesRating(rating)) {
                    const finalDescriptors = hasAllAgesRating(rating) ? [] : (tmdbOfficial?.descriptors ?? []);
                    return {
                        rating,
                        descriptors: finalDescriptors,
                        items: hasAllAgesRating(rating) ? [] : itemsFromDescriptors(finalDescriptors, rating),
                        source: 'official',
                    };
                }
            }
        }

        // 5. Common Sense Media Live Dot-Severity Lookup
        if (typeof title === 'string' && title.trim() && !hasAllAgesRating(rating)) {
            const csm = await fetchCommonSenseMedia({ title, year, type, rating }, fetchMetadata);
            if (csm && (csm.items.length > 0 || hasAllAgesRating(csm.rating))) {
                return {
                    rating: rating ?? csm.rating,
                    descriptors: csm.descriptors,
                    items: csm.items,
                    source: 'csm',
                };
            }
            if (csm?.rating) rating ??= csm.rating;
        }

        // 6. TMDB Keywords Fallback
        if (tmdb && tmdbPath) {
            const keywords = await tmdb(tmdbPath + '/keywords');
            const tags = keywordAdvisories(keywords?.keywords ?? keywords?.results);
            if (tags.length) {
                return {
                    rating,
                    descriptors: tags,
                    items: itemsFromDescriptors(tags, rating),
                    source: 'tmdb',
                };
            }
        }

        // 7. Conservative Genre + Rating Fallback
        if (normalizedGenres.length && rating && !hasAllAgesRating(rating)) {
            const fromGenres = genreAdvisories(normalizedGenres, rating);
            if (fromGenres.items.length) {
                return {
                    rating,
                    descriptors: fromGenres.descriptors,
                    items: fromGenres.items,
                    source: 'genre',
                };
            }
        }

        return rating ? { rating, descriptors: [], items: [], source: null } : null;
    })();

    pending.set(key, request);
    try {
        const value = await request;
        cache.delete(key);
        const longLived = ['imdb', 'imdb-cache', 'csm', 'official'].includes(value?.source);
        cache.set(key, { value, expires: Date.now() + (longLived ? 86400000 : 60000) });
        if (cache.size > 256) cache.delete(cache.keys().next().value);
        return value;
    } finally {
        pending.delete(key);
    }
}
