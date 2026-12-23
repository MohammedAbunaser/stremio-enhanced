import test from 'node:test';
import assert from 'node:assert/strict';

import {
    parseImdbParentsGuide,
    parseCommonSenseMedia,
    parseTmdbContentAdvisory,
    lookupContentAdvisory,
} from '../../tools/contentAdvisory.mjs';

const buildCsmHtml = ({
    title,
    age,
    scores,
}: {
    title: string;
    age?: string;
    scores: Record<string, { dots: number; teaser?: string }>;
}) => {
    const blocks = Object.entries(scores).map(([key, { dots, teaser = '' }]) => {
        const circles = Array.from({ length: 5 }, (_, idx) =>
            idx < dots ? '<i class="icon-circle-solid active"></i>' : '<i class="icon-circle-solid"></i>'
        ).join('');
        return `<button id="content-grid-item-${key}" class="rating">
            <span class="rating__score">${circles}</span>
            <span class="rating__teaser"><p>${teaser}</p></span>
        </button>`;
    }).join('\n');
    return `<html><head><title>${title} - Parents' Guide | Common Sense Media</title></head>
        <body><h1>Parents' Guide to ${title}</h1>${age ? `<span class="rating__age">${age}</span>` : ''}${blocks}</body></html>`;
};

test('contentAdvisory: IMDb Parents Guide filters out mild alcohol/sex noise (Frieren case)', () => {
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: {
            pageProps: {
                contentData: {
                    data: {
                        title: {
                            certificate: { rating: 'TV-14' },
                            parentsGuide: {
                                categories: [
                                    { category: { id: 'VIOLENCE' }, severity: { id: 'MODERATE' } },
                                    { category: { id: 'FRIGHTENING' }, severity: { id: 'MILD' } },
                                    { category: { id: 'ALCOHOL' }, severity: { id: 'MILD' } },
                                    { category: { id: 'NUDITY' }, severity: { id: 'MILD' } },
                                    { category: { id: 'PROFANITY' }, severity: { id: 'NONE' } },
                                ],
                            },
                        },
                    },
                },
            },
        },
    })}</script>`;

    assert.deepEqual(parseImdbParentsGuide(html), {
        rating: 'TV-14',
        descriptors: ['violence'],
        items: [{ category: 'violence', label: 'Violence', severity: 'moderate' }],
        source: 'imdb',
    });
});

test('contentAdvisory: TMDB content_ratings extracts official US rating and TV descriptors', () => {
    const parsed = parseTmdbContentAdvisory({
        results: [
            { iso_3166_1: 'DE', rating: '12', descriptors: [] },
            { iso_3166_1: 'US', rating: 'TV-14', descriptors: ['FV', 'V', 'L'] },
        ],
    }, 'series');

    assert.deepEqual(parsed, {
        rating: 'TV-14',
        descriptors: ['language', 'violence'],
        items: [
            { category: 'violence', label: 'Violence', severity: 'moderate' },
            { category: 'profanity', label: 'Profanity', severity: 'moderate' },
        ],
        source: 'official',
    });
});

test('contentAdvisory: an available IMDb guide wins over official and TMDB fallbacks, even with no tags', async () => {
    const requests: string[] = [];
    const data = { certificate: { rating: 'TV-Y' }, parentsGuide: {
        categories: [{ category: { text: 'Alcohol, Drugs & Smoking' }, severity: { text: 'Mild' } }],
    } };
    const result = await lookupContentAdvisory({ type: 'series', imdbId: 'tt7678620', tmdbApiKey: 'fixture' }, async (url: string) => {
        requests.push(url);
        return new Response(`<script id='__NEXT_DATA__'>${JSON.stringify(data)}</script>`);
    });
    assert.deepEqual(result, { rating: 'TV-Y', descriptors: [], items: [], source: 'imdb' });
    assert.equal(requests.length, 1);
    assert.match(requests[0], /imdb\.com/);
});

test('contentAdvisory: official ratings beat keywords, which require specific evidence', async () => {
    const requests: string[] = [];
    const fetchMetadata = async (url: string) => {
        requests.push(url);
        if (url.includes('www.imdb.com')) return new Response('', { status: 202 });
        if (url.includes('/find/')) return Response.json({ tv_results: [{ id: 456 }] });
        if (url.includes('/content_ratings')) return Response.json({ results: [{ iso_3166_1: 'US', rating: 'TV-MA' }] });
        return Response.json({ results: [{ name: 'drinking' }, { name: 'substance abuse' }, { name: 'suicide' }] });
    };
    const fromOfficial = await lookupContentAdvisory({
        type: 'series', imdbId: 'tt10000001', rating: 'TV-14-DLV', tmdbApiKey: 'fixture',
    }, fetchMetadata);
    assert.deepEqual(fromOfficial, {
        rating: 'TV-14',
        descriptors: ['language', 'suggestive content', 'violence'],
        items: [
            { category: 'violence', label: 'Violence', severity: 'moderate' },
            { category: 'profanity', label: 'Profanity', severity: 'moderate' },
            { category: 'nudity', label: 'Suggestive Content', severity: 'moderate' },
        ],
        source: 'official',
    });
    assert.equal(requests.length, 1);

    const fromKeywords = await lookupContentAdvisory({
        type: 'series', imdbId: 'tt10000002', tmdbApiKey: 'fixture',
    }, fetchMetadata);
    assert.deepEqual(fromKeywords, {
        rating: 'TV-MA',
        descriptors: ['substances', 'suicide'],
        items: [
            { category: 'alcohol', label: 'Alcohol & Drugs', severity: 'severe' },
            { category: 'suicide', label: 'Suicide', severity: 'severe' },
        ],
        source: 'tmdb',
    });
    assert.match(requests.at(-1)!, /\/keywords/);
});

test('contentAdvisory: the six requested outputs follow from their example severities', () => {
    const labels = ['NUDITY', 'VIOLENCE', 'PROFANITY', 'ALCOHOL', 'FRIGHTENING'];
    const cases = [
        ['Breaking Bad', 'TV-MA', [1, 2, 2, 3, 1], ['language', 'smoking', 'substances', 'violence']],
        ['Better Call Saul', 'TV-MA', [1, 2, 2, 3, 1], ['language', 'smoking', 'substances', 'violence']],
        ['Mouse', 'TV-MA', [1, 3, 2, 2, 1], ['gore', 'language', 'smoking', 'violence']],
        ['Attack on Titan', 'TV-MA', [1, 3, 1, 1, 3], ['fear', 'gore', 'violence']],
        ['Frieren', 'TV-14', [1, 2, 1, 1, 2], ['fear', 'violence']],
        ['Bluey', 'TV-Y', [0, 1, 0, 1, 1], []],
    ] as const;
    for (const [title, rating, severities, expected] of cases) {
        const categories = labels.map((id, i) => ({
            category: { id }, severity: { id: ['NONE', 'MILD', 'MODERATE', 'SEVERE'][severities[i]] },
        }));
        const html = `<script id="__NEXT_DATA__">${JSON.stringify({ certificate: { rating }, parentsGuide: { categories } })}</script>`;
        const parsed = parseImdbParentsGuide(html);
        assert.equal(parsed?.rating, rating, title);
        assert.deepEqual(parsed?.descriptors, expected, title);
        assert.equal(parsed?.source, 'imdb', title);
        if (rating === 'TV-Y') assert.deepEqual(parsed?.items, [], title);
        else assert.ok((parsed?.items.length ?? 0) > 0, title);
    }
});

test('contentAdvisory: a lighter title gets one mild warning, and legacy summaries keep real severity', () => {
    const summary = `<script type="application/ld+json">{"contentRating":"TV-PG"}</script>
        <h3>Violence &amp; Gore</h3><span>Mild</span>
        <h3>Profanity</h3><span>Mild</span>
        <h3>Alcohol, Drugs &amp; Smoking</h3><span>Mild</span>`;
    assert.deepEqual(parseImdbParentsGuide(summary), {
        rating: 'TV-PG',
        descriptors: ['violence'],
        items: [{ category: 'violence', label: 'Violence', severity: 'mild' }],
        source: 'imdb',
    });
    assert.deepEqual(parseImdbParentsGuide(summary.replaceAll('Mild', 'None')), {
        rating: 'TV-PG',
        descriptors: ['mature themes'],
        items: [{ category: 'themes', label: 'Mature Themes', severity: 'mild' }],
        source: 'imdb',
    });
});

test('contentAdvisory: Common Sense Media maps severe/moderate bars accurately for Sopranos, Breaking Bad, Frieren, and Bluey', () => {
    const sopranos = parseCommonSenseMedia(buildCsmHtml({
        title: 'The Sopranos',
        age: 'age 17+',
        scores: {
            language: { dots: 5, teaser: 'Constant f-bombs and profanity.' },
            violence: { dots: 4, teaser: 'Frequent bloody shootings and brutal beatings.' },
            sex: { dots: 4, teaser: 'Explicit sexual scenes and nudity.' },
            drugs: { dots: 3, teaser: 'Heavy drinking, cigar smoking, and occasional drugs.' },
        },
    }), 'series');
    assert.equal(sopranos?.rating, 'TV-MA');
    assert.deepEqual(sopranos?.items, [
        { category: 'violence', label: 'Violence & Gore', severity: 'severe' },
        { category: 'profanity', label: 'Profanity', severity: 'severe' },
        { category: 'nudity', label: 'Sex & Nudity', severity: 'severe' },
        { category: 'alcohol', label: 'Alcohol, Drugs & Smoking', severity: 'moderate' },
    ]);

    const breakingBad = parseCommonSenseMedia(buildCsmHtml({
        title: 'Breaking Bad',
        age: 'age 17+',
        scores: {
            drugs: { dots: 5, teaser: 'Revolves around making and selling illegal meth.' },
            violence: { dots: 4, teaser: 'Frequent graphic/gory violence and shootings.' },
            language: { dots: 4, teaser: 'Frequent strong language.' },
            sex: { dots: 3, teaser: 'Brief nudity and sexual scenes.' },
        },
    }), 'series', 'TV-MA');
    assert.deepEqual(breakingBad?.items, [
        { category: 'violence', label: 'Violence & Gore', severity: 'severe' },
        { category: 'alcohol', label: 'Alcohol, Drugs & Smoking', severity: 'severe' },
        { category: 'profanity', label: 'Profanity', severity: 'moderate' },
        { category: 'nudity', label: 'Sex & Nudity', severity: 'moderate' },
    ]);

    const frieren = parseCommonSenseMedia(buildCsmHtml({
        title: "Frieren: Beyond Journey's End",
        age: 'age 13+',
        scores: {
            drugs: { dots: 3, teaser: 'Characters occasionally drink wine and beer at taverns.' },
            violence: { dots: 2, teaser: 'Fantasy magic battles against monsters.' },
            sex: { dots: 2, teaser: 'Light romantic subtext.' },
        },
    }), 'series', 'TV-14');
    assert.deepEqual(frieren?.items, [
        { category: 'violence', label: 'Violence', severity: 'mild' },
    ]);
    assert.equal(frieren?.descriptors.includes('substances'), false);
    assert.equal(frieren?.descriptors.includes('sex'), false);

    const bluey = parseCommonSenseMedia(buildCsmHtml({
        title: 'Bluey',
        age: 'age 4+',
        scores: { violence: { dots: 1 }, language: { dots: 1 } },
    }), 'series', 'TV-Y');
    assert.deepEqual(bluey?.items, []);
    assert.deepEqual(bluey?.descriptors, []);
});

test('contentAdvisory: lookup falls back cleanly to CSM and conservative genre advisories when IMDb challenges', async () => {
    const sopranosHtml = buildCsmHtml({
        title: 'The Sopranos',
        age: 'age 17+',
        scores: {
            language: { dots: 5 },
            violence: { dots: 4, teaser: 'Graphic violence' },
            sex: { dots: 4 },
            drugs: { dots: 3, teaser: 'Drinking and smoking' },
        },
    });
    const fetchWithCsm = async (url: string) => {
        if (url.includes('commonsensemedia.org/tv-reviews/the-sopranos')) {
            return new Response(sopranosHtml, { status: 200 });
        }
        return new Response('', { status: 404 });
    };
    const sopranos = await lookupContentAdvisory({
        imdbId: 'tt0141842',
        type: 'series',
        title: 'The Sopranos',
        year: '1999',
        genres: ['Crime', 'Drama'],
    }, fetchWithCsm);
    assert.equal(sopranos?.source, 'csm');
    assert.equal(sopranos?.rating, 'TV-MA');
    assert.equal(sopranos?.items.length, 4);

    const unavailable = async () => new Response('', { status: 202 });
    const genreFallback = await lookupContentAdvisory({
        imdbId: 'tt19999124',
        type: 'series',
        rating: 'TV-MA',
        title: 'Obscure Crime Show',
        genres: ['Crime', 'Drama'],
    }, unavailable);
    assert.equal(genreFallback?.source, 'genre');
    assert.deepEqual(genreFallback?.items, [
        { category: 'violence', label: 'Violence', severity: 'moderate' },
        { category: 'profanity', label: 'Profanity', severity: 'moderate' },
    ]);
});

test('contentAdvisory: verified series guides survive an IMDb challenge without changing the warning rules', async () => {
    const unavailable = async () => new Response('', { status: 202 });
    for (const [imdbId, rating, descriptors] of [
        ['tt22248376', 'TV-14', ['violence']],
        ['tt0131179', 'TV-14', ['fear', 'smoking', 'violence']],
        ['tt13634792', 'TV-MA', ['fear', 'gore', 'violence']],
    ] as const) {
        const res = await lookupContentAdvisory({
            imdbId, type: 'series', rating: 'TV-14',
        }, unavailable);
        assert.equal(res?.rating, rating);
        assert.deepEqual(res?.descriptors, descriptors);
        assert.equal(res?.source, 'imdb-cache');
        assert.ok((res?.items.length ?? 0) > 0);
    }
    assert.deepEqual(await lookupContentAdvisory({
        imdbId: 'tt19999123', type: 'series', rating: 'TV-14',
    }, unavailable), { rating: 'TV-14', descriptors: [], items: [], source: null });
});
