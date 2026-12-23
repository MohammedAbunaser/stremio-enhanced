export const ADVISORY_TAGS = [
    'fear', 'gore', 'language', 'mature themes', 'nudity', 'self-harm', 'sex',
    'sexual violence', 'smoking', 'substances', 'suggestive content', 'suicide', 'violence',
];

export const SEVERITY_RANK = { severe: 3, moderate: 2, mild: 1 };

const CATEGORY_ORDER = [
    'violence', 'alcohol', 'frightening', 'profanity', 'nudity',
    'sexual-violence', 'suicide', 'self-harm', 'themes',
];

export const isMatureRating = (rating) => ['TV-MA', 'R', 'NC-17', '18+', '17+', 'R18+', '18'].includes(rating);
export const isTeenRating = (rating) => ['TV-14', 'PG-13', '16+', '15+', '15', '14+', 'MA15+'].includes(rating);

export const cleanAdvisoryTags = (items) => {
    if (!Array.isArray(items)) return [];
    const tags = new Set(items.filter((item) => typeof item === 'string').map((item) => item.trim().toLowerCase()));
    return ADVISORY_TAGS.filter((tag) => tags.has(tag)).slice(0, 4);
};

export const cleanAdvisoryItems = (items) => {
    if (!Array.isArray(items)) return [];
    const byCategory = new Map();
    for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const category = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
        const label = typeof raw.label === 'string' ? raw.label.trim() : '';
        const severity = typeof raw.severity === 'string' ? raw.severity.trim().toLowerCase() : '';
        if (!category || !label || !Object.prototype.hasOwnProperty.call(SEVERITY_RANK, severity)) continue;
        const existing = byCategory.get(category);
        if (!existing || SEVERITY_RANK[severity] > SEVERITY_RANK[existing.severity]) {
            byCategory.set(category, { category, label, severity });
        }
    }
    return [...byCategory.values()]
        .sort((a, b) => {
            const rankDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
            if (rankDiff !== 0) return rankDiff;
            const idxA = CATEGORY_ORDER.indexOf(a.category);
            const idxB = CATEGORY_ORDER.indexOf(b.category);
            return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
        })
        .slice(0, 5);
};

export const itemsFromDescriptors = (descriptors, rating) => {
    if (!Array.isArray(descriptors) || !descriptors.length) return [];
    const mature = isMatureRating(rating);
    const teen = isTeenRating(rating);
    const items = [];
    const seen = new Set(cleanAdvisoryTags(descriptors));
    if (seen.has('gore')) {
        items.push({ category: 'violence', label: 'Violence & Gore', severity: 'severe' });
    } else if (seen.has('violence')) {
        items.push({ category: 'violence', label: 'Violence', severity: mature ? 'severe' : teen ? 'moderate' : 'mild' });
    }
    if (seen.has('sexual violence')) {
        items.push({ category: 'sexual-violence', label: 'Sexual Violence', severity: 'severe' });
    }
    if (seen.has('suicide')) {
        items.push({ category: 'suicide', label: 'Suicide', severity: 'severe' });
    }
    if (seen.has('self-harm')) {
        items.push({ category: 'self-harm', label: 'Self-Harm', severity: 'severe' });
    }
    if (seen.has('substances') && seen.has('smoking')) {
        items.push({ category: 'alcohol', label: 'Alcohol, Drugs & Smoking', severity: mature ? 'severe' : 'moderate' });
    } else if (seen.has('substances')) {
        items.push({ category: 'alcohol', label: 'Alcohol & Drugs', severity: mature ? 'severe' : 'moderate' });
    } else if (seen.has('smoking')) {
        items.push({ category: 'alcohol', label: 'Smoking', severity: 'moderate' });
    }
    if (seen.has('fear')) {
        items.push({ category: 'frightening', label: 'Intense Scenes', severity: mature ? 'severe' : teen ? 'moderate' : 'mild' });
    }
    if (seen.has('language')) {
        items.push({ category: 'profanity', label: 'Profanity', severity: mature || teen ? 'moderate' : 'mild' });
    }
    if (seen.has('nudity')) {
        items.push({ category: 'nudity', label: 'Sex & Nudity', severity: mature ? 'severe' : 'moderate' });
    } else if (seen.has('sex')) {
        items.push({ category: 'nudity', label: 'Sex & Nudity', severity: 'moderate' });
    } else if (seen.has('suggestive content')) {
        items.push({ category: 'nudity', label: 'Suggestive Content', severity: 'moderate' });
    }
    if (seen.has('mature themes')) {
        items.push({ category: 'themes', label: 'Mature Themes', severity: mature ? 'moderate' : 'mild' });
    }
    return cleanAdvisoryItems(items);
};

const TV_RATING = /^TV[ -]?(Y7|Y|G|PG|14|MA)(?:[ -]*((?:FV|[DLSV])+))?\b(?![\w-])/i;
const TV_TAGS = { FV: 'violence', V: 'violence', D: 'suggestive content', L: 'language', S: 'sex' };

export const officialRating = (value, reasons = []) => {
    const raw = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
    const text = raw.replace(/^rated\s+/i, '').replace(/^[a-z]{2}:\s*/i, '');
    const tv = TV_RATING.exec(text);
    const film = /^(PG[ -]?13|NC[ -]?17|PG|G|R)\b(?![\w-])/i.exec(text);
    const age = /^(?:[6-9]|1\d|2[01])\+?$/.test(text) ? text.replace(/\+?$/, '+') : null;
    const regional = /^(?:MA15\+|R18\+|U|U\/A|12A|12|15|18)$/i.test(text) ? text.toUpperCase() : null;
    const rating = tv ? 'TV-' + tv[1].toUpperCase() : film ? film[1].toUpperCase().replace(/^(PG|NC)[ -]?(\d+)/, '$1-$2') : age || regional;
    const listed = Array.isArray(reasons) ? reasons : [reasons];
    const controls = tv?.[2]?.toUpperCase().match(/FV|[DLSV]/g) ?? [];
    const tags = [...controls.map((code) => TV_TAGS[code])];
    const inlineReason = text.slice((tv || film)?.[0].length ?? text.length);
    for (const reason of [...listed, inlineReason]) {
        if (typeof reason !== 'string') continue;
        const code = TV_TAGS[reason.trim().toUpperCase()];
        if (tv && code) tags.push(code);
        let words = reason.toLowerCase();
        for (const [pattern, tag] of REASON_TAGS) {
            if (pattern.test(words)) {
                tags.push(tag);
                words = words.replace(pattern, ' ');
            }
        }
    }
    return { rating, descriptors: cleanAdvisoryTags(tags) };
};

const REASON_TAGS = [
    [/\b(?:sexual (?:violence|assault|abuse)|rape)\b/i, 'sexual violence'],
    [/\b(?:self[- ]harm|self[- ]injury)\b/i, 'self-harm'],
    [/\b(?:suicide|suicidal (?:themes|content|behavior))\b/i, 'suicide'],
    [/\b(?:suggestive (?:dialogue|content|references?|material)|innuendos?)\b/i, 'suggestive content'],
    [/\b(?:sex(?:ual content|ual material|ual situations|ual references)?|sensuality)\b/i, 'sex'],
    [/\bnudity\b/i, 'nudity'],
    [/\b(?:gore|gory|blood and gore)\b/i, 'gore'],
    [/\bviolence\b/i, 'violence'],
    [/\b(?:language|profanity|swearing)\b/i, 'language'],
    [/\b(?:smoking|tobacco)\b/i, 'smoking'],
    [/\b(?:drug (?:use|content|abuse|references?|addiction)|drugs|substance (?:use|abuse)|substances|alcohol abuse)\b/i, 'substances'],
    [/\b(?:fear|frightening (?:scenes|images)|scary (?:scenes|images)|terror)\b/i, 'fear'],
    [/\b(?:mature themes|thematic (?:material|elements))\b/i, 'mature themes'],
];

const KEYWORD_TAGS = new Map(Object.entries({
    'body horror': 'gore', gore: 'gore', torture: 'gore', slasher: 'gore', bloodshed: 'gore', massacre: 'gore',
    'graphic violence': 'violence', 'extreme violence': 'violence', mafia: 'violence', mobster: 'violence',
    'organized crime': 'violence', gangster: 'violence', 'serial killer': 'violence', murder: 'violence',
    nudity: 'nudity', 'full frontal nudity': 'nudity',
    profanity: 'language', swearing: 'language', 'strong language': 'language',
    'sexual content': 'sex', erotica: 'sex', prostitution: 'sex',
    'sexual violence': 'sexual violence', 'sexual assault': 'sexual violence', rape: 'sexual violence',
    'self-harm': 'self-harm', 'self harm': 'self-harm', 'suicide attempt': 'suicide', suicide: 'suicide',
    smoking: 'smoking', 'cigarette smoking': 'smoking',
    drugs: 'substances', 'drug use': 'substances', 'drug abuse': 'substances', 'drug addiction': 'substances',
    'drug cartel': 'substances', 'drug dealer': 'substances', cocaine: 'substances', heroin: 'substances',
    methamphetamine: 'substances', 'substance abuse': 'substances', 'substance use disorder': 'substances',
    'alcohol abuse': 'substances',
    horror: 'fear', 'psychological thriller': 'fear',
}));

export const keywordAdvisories = (items) => cleanAdvisoryTags(
    Array.isArray(items) ? items.map((item) => KEYWORD_TAGS.get(String(item?.name ?? item).trim().toLowerCase())) : []
);

export const genreAdvisories = (genres, rating) => {
    if (!Array.isArray(genres) || !genres.length || hasAllAgesRating(rating)) {
        return { descriptors: [], items: [] };
    }
    const mature = isMatureRating(rating);
    const teen = isTeenRating(rating);
    if (!mature && !teen) return { descriptors: [], items: [] };

    const normalized = new Set(genres.filter((g) => typeof g === 'string').map((g) => g.trim().toLowerCase()));
    const descriptors = [];
    const items = [];

    if (normalized.has('horror')) {
        descriptors.push('fear', 'violence');
        items.push(
            { category: 'frightening', label: 'Intense Scenes', severity: mature ? 'severe' : 'moderate' },
            { category: 'violence', label: 'Violence', severity: 'moderate' }
        );
    }
    if (mature && (normalized.has('crime') || normalized.has('war') || normalized.has('western'))) {
        descriptors.push('violence', 'language');
        items.push(
            { category: 'violence', label: 'Violence', severity: 'moderate' },
            { category: 'profanity', label: 'Profanity', severity: 'moderate' }
        );
    }
    if (mature && (normalized.has('thriller') || normalized.has('action'))) {
        descriptors.push('violence');
        items.push({ category: 'violence', label: 'Violence', severity: 'moderate' });
        if (normalized.has('thriller')) {
            descriptors.push('fear');
            items.push({ category: 'frightening', label: 'Intense Scenes', severity: 'moderate' });
        }
    } else if (teen && (normalized.has('action') || normalized.has('thriller'))) {
        descriptors.push('violence');
        items.push({ category: 'violence', label: 'Violence', severity: 'moderate' });
    }

    return {
        descriptors: cleanAdvisoryTags(descriptors),
        items: cleanAdvisoryItems(items),
    };
};

export const canUseMildAdvisory = (rating) => ['TV-PG', 'TV-14', 'PG-13'].includes(rating);
export const hasAllAgesRating = (rating) => ['TV-Y', 'TV-G', 'G'].includes(rating);
