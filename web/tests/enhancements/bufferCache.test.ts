import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    BUFFER_CACHE_PRESETS,
    normalizeBufferCacheSettings,
    detectBufferCachePreset,
    buildMpvBufferCacheProps,
} from '../../src/enhancements/bufferCache/mpvBufferCache.ts';

describe('enhancements/bufferCache/mpvBufferCache', () => {
    it('clamps out-of-range buffer values and keeps maxBufferSec >= minBufferSec', () => {
        const normalized = normalizeBufferCacheSettings({
            enabled: true,
            startBufferSec: 99,
            minBufferSec: 180,
            maxBufferSec: 60,
            backBufferSec: -10,
            maxRamMb: 99999,
        });
        assert.equal(normalized.startBufferSec, 30);
        assert.equal(normalized.minBufferSec, 180);
        assert.equal(normalized.maxBufferSec, 180);
        assert.equal(normalized.backBufferSec, 0);
        assert.equal(normalized.maxRamMb, 8192);
    });

    it('keeps the 8 GB rewind preset split across both MPV queues', () => {
        const settings = { enabled: true, ...BUFFER_CACHE_PRESETS.rewind };
        assert.equal(detectBufferCachePreset(settings), 'rewind');
        const props = Object.fromEntries(buildMpvBufferCacheProps(settings));
        assert.equal(props['cache-pause-wait'], 0);
        assert.equal(props['cache-secs'], 300);
        assert.equal(props['demuxer-max-bytes'], '4506MiB');
        assert.equal(props['demuxer-max-back-bytes'], '3686MiB');
    });

    it('detects built-in presets vs custom settings', () => {
        assert.equal(detectBufferCachePreset({ enabled: true, ...BUFFER_CACHE_PRESETS.high_ram }), 'high_ram');
        assert.equal(detectBufferCachePreset({ enabled: true, ...BUFFER_CACHE_PRESETS.ultra_ram }), 'ultra_ram');
        assert.equal(
            detectBufferCachePreset({ enabled: true, ...BUFFER_CACHE_PRESETS.high_ram, maxRamMb: 2048 }),
            'custom'
        );
    });

    it('builds RAM-only MPV demuxer properties with proportional forward and backward caps', () => {
        const props = Object.fromEntries(
            buildMpvBufferCacheProps({
                enabled: true,
                startBufferSec: 4,
                minBufferSec: 60,
                maxBufferSec: 300,
                backBufferSec: 180,
                maxRamMb: 1536,
            })
        );
        assert.equal(props['cache'], 'yes');
        assert.equal(props['cache-on-disk'], 'no');
        assert.equal(props['cache-secs'], 300);
        assert.equal(props['demuxer-readahead-secs'], 300);
        assert.equal(props['cache-pause-initial'], 'yes');
        assert.equal(props['cache-pause-wait'], 4);
        assert.equal(props['demuxer-donate-buffer'], 'yes');
        assert.equal(props['demuxer-max-back-bytes'], '576MiB');
        assert.equal(props['demuxer-max-bytes'], '960MiB');
    });
});
