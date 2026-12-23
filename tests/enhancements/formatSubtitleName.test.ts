// Copyright (C) 2017-2026 Smart code 203358507

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatSubtitleName } from '../../src/enhancements/subtitleFilter/subtitleCatalog.ts';

describe('enhancements/subtitleFilter/formatSubtitleName', () => {
    it('condenses verbose scene/release filenames while keeping source, resolution, group, and SDH', () => {
        const res = formatSubtitleName('Game.of.Thrones.S05E01.The.Wars.to.Come.1080p.BluRay.x265.HEVC.AAC.5.1-RARBG.HI.eng.srt');
        assert.equal(res.primary, 'RARBG · BluRay 1080p');
        assert.deepEqual(res.tags, ['SDH']);
    });

    it('extracts fansub bracket group and resolution cleanly', () => {
        const res = formatSubtitleName("[SubsPlease] Frieren - Beyond Journey's End - 01 (1080p) [A1B2C3D4].ass");
        assert.equal(res.primary, 'SubsPlease · 1080p');
        assert.deepEqual(res.tags, []);
    });

    it('extracts leading bracket tag + CR WEB-DL + resolution', () => {
        const res = formatSubtitleName('[charlie] Frieren.Beyond.Journeys.End.S01E01.1080p.CR.WEB-DL.AAC2.0.H.264-VARYG.srt');
        assert.equal(res.primary, 'charlie · CR 1080p');
    });

    it('keeps short descriptive embedded labels clean as-is', () => {
        assert.deepEqual(formatSubtitleName('Signs & Songs'), { primary: 'Signs & Songs', tags: [] });
        assert.deepEqual(formatSubtitleName('Full_Subtitles'), { primary: 'Full Subtitles', tags: [] });
    });

    it('detects Forced tag cleanly', () => {
        const res = formatSubtitleName('Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.H.265-FLUX.Forced.ar.srt');
        assert.equal(res.primary, 'FLUX · WEB-DL 2160p');
        assert.deepEqual(res.tags, ['Forced']);
    });
});
