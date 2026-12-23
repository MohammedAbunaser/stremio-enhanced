const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { transpileModule, ModuleKind } = require('typescript');

test('local cache drives can be selected without a shell folder picker', () => {
    const server = {
        selected: { transportUrl: 'http://127.0.0.1:11471/' },
        settings: { type: 'Ready', content: { cacheRoot: 'C:\\' } },
        settingsOptions: [{
            id: 'cacheRoot',
            supportsDirectory: true,
            selections: [{ name: 'C:', val: 'C:\\' }, { name: 'D:', val: 'D:\\' }],
        }],
        cacheRootUpdate: null,
    };
    const actions = [];
    const shell = {
        capabilities: { cacheDirectoryPicker: false },
        state: { streamingServerUrl: 'http://127.0.0.1:11470/' },
    };
    const platform = { name: 'windows', shell };
    const dependencies = {
        react: { useEffect() {}, useRef: (current) => ({ current }), useState: (state) => [state, () => {}] },
        'react-i18next': { useTranslation: () => ({ t: (key) => key }) },
        'stremio/common': { usePlatform: () => platform },
        'stremio/core': { useCore: () => ({ transport: { dispatch: (action) => actions.push(action) } }) },
    };
    const source = readFileSync('src/routes/Settings/Streaming/useCacheLocation.ts', 'utf8');
    const { outputText } = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } });
    const exports = {};
    new Function('require', 'exports', outputText)((name) => dependencies[name], exports);
    const { select } = exports.default(server);
    assert.deepEqual(select.options.map(({ value }) => value), ['C:\\', 'D:\\']);
    select.onSelect('D:\\');
    assert.deepEqual(actions, [{
        action: 'StreamingServer',
        args: { action: 'UpdateCacheRoot', args: { transportUrl: server.selected.transportUrl, cacheRoot: 'D:\\' } },
    }]);
    assert.equal(exports.isCacheLocationSupported(platform, {
        ...server, selected: { transportUrl: 'https://example.test/' },
    }), false);
});
