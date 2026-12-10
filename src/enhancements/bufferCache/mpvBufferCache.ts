import type { BufferCacheSettings } from '../config.ts';

export type BufferCachePresetKey = 'balanced' | 'high_ram' | 'ultra_ram' | 'rewind' | 'custom';
export const MAX_BUFFER_RAM_MIB = 8192;

export const BUFFER_CACHE_PRESETS: Record<Exclude<BufferCachePresetKey, 'custom'>, Omit<BufferCacheSettings, 'enabled'>> = {
    balanced: {
        startBufferSec: 2,
        minBufferSec: 30,
        maxBufferSec: 120,
        backBufferSec: 60,
        maxRamMb: 512,
    },
    high_ram: {
        startBufferSec: 3,
        minBufferSec: 60,
        maxBufferSec: 300,
        backBufferSec: 180,
        maxRamMb: 1536,
    },
    ultra_ram: {
        startBufferSec: 5,
        minBufferSec: 120,
        maxBufferSec: 600,
        backBufferSec: 300,
        maxRamMb: 3072,
    },
    rewind: {
        startBufferSec: 0,
        minBufferSec: 60,
        maxBufferSec: 300,
        backBufferSec: 300,
        maxRamMb: MAX_BUFFER_RAM_MIB,
    },
};

const clamp = (value: number, min: number, max: number, fallback: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.round(Math.max(min, Math.min(max, value)));
};

export const normalizeBufferCacheSettings = (raw: BufferCacheSettings): BufferCacheSettings => {
    const startBufferSec = clamp(raw.startBufferSec, 0, 30, 3);
    const minBufferSec = clamp(raw.minBufferSec, 5, 300, 60);
    const maxBufferSec = Math.max(minBufferSec, clamp(raw.maxBufferSec, 15, 900, 300));
    const backBufferSec = clamp(raw.backBufferSec, 0, 600, 180);
    const maxRamMb = clamp(raw.maxRamMb, 128, MAX_BUFFER_RAM_MIB, 1536);

    return {
        enabled: raw.enabled !== false,
        startBufferSec,
        minBufferSec,
        maxBufferSec,
        backBufferSec,
        maxRamMb,
    };
};

export const detectBufferCachePreset = (settings: BufferCacheSettings): BufferCachePresetKey => {
    const norm = normalizeBufferCacheSettings(settings);
    for (const key of Object.keys(BUFFER_CACHE_PRESETS) as Exclude<BufferCachePresetKey, 'custom'>[]) {
        const preset = BUFFER_CACHE_PRESETS[key];
        if (
            norm.startBufferSec === preset.startBufferSec &&
            norm.minBufferSec === preset.minBufferSec &&
            norm.maxBufferSec === preset.maxBufferSec &&
            norm.backBufferSec === preset.backBufferSec &&
            norm.maxRamMb === preset.maxRamMb
        ) {
            return key;
        }
    }
    return 'custom';
};

export const buildMpvBufferCacheProps = (settings: BufferCacheSettings): [string, string | number][] => {
    const norm = normalizeBufferCacheSettings(settings);
    if (!norm.enabled) {
        return [
            ['cache', 'auto'],
            ['cache-on-disk', 'no'],
        ];
    }

    const totalSec = Math.max(1, norm.maxBufferSec + norm.backBufferSec);
    const backRatio = norm.backBufferSec > 0
        ? Math.max(0.15, Math.min(0.45, norm.backBufferSec / totalSec))
        : 0;
    const backMb = backRatio > 0 ? Math.max(32, Math.round(norm.maxRamMb * backRatio)) : 0;
    const forwardMb = Math.max(64, norm.maxRamMb - backMb);

    return [
        ['cache', 'yes'],
        ['cache-on-disk', 'no'],
        ['cache-secs', norm.maxBufferSec],
        ['demuxer-readahead-secs', Math.max(norm.minBufferSec, norm.maxBufferSec)],
        ['cache-pause-initial', norm.startBufferSec > 0 ? 'yes' : 'no'],
        ['cache-pause-wait', norm.startBufferSec],
        ['demuxer-max-bytes', `${forwardMb}MiB`],
        ['demuxer-max-back-bytes', `${backMb}MiB`],
        ['demuxer-donate-buffer', 'yes'],
    ];
};
