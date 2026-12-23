const assert = require('node:assert/strict');
const { test } = require('node:test');
const resolveEpisode = require('../../src/enhancements/bingeSync/episodeFile');
const files = ['NCOP01.mkv', 'Frieren - 01 [1080p].mkv', 'Frieren - 02.mkv'].map(name => ({ name }));

test('reselects the episode across a season-pack round trip with cached opening indexes', () => {
    const pack = ['OP01.mkv', 'ED01.mkv', 'Frieren - 01.mkv', 'Frieren - 02.mkv'].map(name => ({ name }));
    for (const episode of [1, 2, 1]) {
        for (const selected of [0, 1, 2, 3]) {
            assert.equal(resolveEpisode(pack, selected, { season: 1, episode }), episode + 1);
        }
    }
});

test('prefers an exact episode over an unnumbered file', () => {
    assert.equal(resolveEpisode([{ name: 'bonus.mkv' }, { name: 'Frieren - 01.mkv' }], 0,
        { season: 1, episode: 1 }), 1);
});
test('repairs a guessed opening and a wrong episode, and preserves the selected episode', () => {
    for (const index of [0, 1, 2, -1]) assert.equal(resolveEpisode(files, index, { season: 1, episode: 1 }), 1);
});
test('refuses to guess between indistinguishable releases after identifying an extra', () => {
    assert.throws(() => resolveEpisode([{name:'NCED01.mkv'}, {name:'a.mkv'}, {name:'b.mkv'}], 0, {season:1, episode:1}));
});
test('resolves the addon torrent through create and the file manifest before playback', async () => {
    const create = require('../../src/enhancements/bingeSync/createEpisodeTorrent');
    const original = global.fetch;
    const seen = [];
    global.fetch = async (url, options) => {
        const path = new URL(url).pathname;
        seen.push(path);
        if (path.endsWith('/create')) {
            assert.deepEqual(JSON.parse(options.body).guessFileIdx, { season: 1, episode: 1 });
            return Response.json({ guessedFileIdx: 0 });
        }
        return Response.json({ files });
    };
    try {
        const torrent = await create('http://localhost:11470', 'abc', null, [], { season: 1, episode: 1 });
        assert.equal(torrent.url, 'http://localhost:11470/abc/1');
        assert.equal(torrent.fileIdx, 1);
        assert.deepEqual(seen, ['/abc/create', '/abc/stats.json']);
    } finally { global.fetch = original; }
});
