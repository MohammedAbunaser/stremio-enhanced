import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    isAssSubtitle,
    normalizeAssSubtitle,
    pickTextSubtitleStream,
} from '../../tools/assNormalize.mjs';

describe('tools/assNormalize', () => {
    it('rewrites Latin fonts and inline \\fn overrides to Segoe UI in Arabic ASS and fixes missing PlayResY + tiny Fontsize', () => {
        const input = [
            '[Script Info]',
            'Title: Arabic Sub',
            'ScriptType: v4.00+',
            '',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
            'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
            'Style: Signs,Impact,18,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,8,10,10,10,1',
            '',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\fnTimes New Roman\\b1}مرحبا بكم',
        ].join('\n');

        assert.equal(isAssSubtitle(input), true);
        const output = normalizeAssSubtitle(input);

        assert.match(output, /^PlayResX: 1920$/m);
        assert.match(output, /^PlayResY: 1080$/m);
        assert.match(output, /^Style: Default,Segoe UI,52,/m);
        assert.match(output, /^Style: Signs,Segoe UI,18,/m);
        assert.ok(output.includes('{\\fnSegoe UI\\b1}مرحبا بكم'));
    });

    it('preserves non-Arabic ASS fonts while normalizing missing PlayResY and abnormally tiny main Fontsize', () => {
        const input = [
            '[Script Info]',
            'ScriptType: v4.00+',
            'PlayResX: 1920',
            'PlayResY: 1080',
            '',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour',
            'Style: Default,Trebuchet MS,22,&H00FFFFFF',
            'Style: Notes,Calibri,20,&H00FFFFFF',
            '',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\fnTrebuchet MS}Hello world',
        ].join('\n');

        const output = normalizeAssSubtitle(input);
        assert.match(output, /^Style: Default,Trebuchet MS,52,&H00FFFFFF$/m);
        assert.match(output, /^Style: Notes,Calibri,20,&H00FFFFFF$/m);
        assert.ok(output.includes('{\\fnTrebuchet MS}Hello world'));

        const missingYInput = [
            '[Script Info]',
            'PlayResX: 1280',
            '',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize',
            'Style: Default,Open Sans,16',
        ].join('\n');
        const missingYOutput = normalizeAssSubtitle(missingYInput);
        assert.match(missingYOutput, /^PlayResY: 720$/m);
        assert.match(missingYOutput, /^Style: Default,Open Sans,35$/m);
    });

    it('leaves normal ASS files and plain SRT files unchanged', () => {
        const normalAss = [
            '[Script Info]',
            'PlayResX: 1920',
            'PlayResY: 1080',
            '',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize',
            'Style: Default,Open Sans,56',
            '',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Normal dialogue',
        ].join('\n');

        assert.equal(normalizeAssSubtitle(normalAss), normalAss);

        const srt = '1\n00:00:01,000 --> 00:00:03,000\nمرحبا\n';
        assert.equal(isAssSubtitle(srt), false);
        assert.equal(normalizeAssSubtitle(srt), srt);
    });

    it('pickTextSubtitleStream skips image-based PGS/VobSub streams and prefers English text streams', () => {
        const streams = [
            { index: 2, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
            { index: 3, codec_name: 'dvd_subtitle', tags: { language: 'eng' } },
            { index: 4, codec_name: 'ass', tags: { language: 'jpn' } },
            { index: 5, codec_name: 'subrip', tags: { language: 'eng' } },
        ];
        assert.equal(pickTextSubtitleStream(streams)?.index, 5);

        const nonEnglishText = [
            { index: 2, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
            { index: 3, codec_name: 'ass', tags: { language: 'ara' } },
        ];
        assert.equal(pickTextSubtitleStream(nonEnglishText)?.index, 3);

        const pgsOnly = [
            { index: 2, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
            { index: 3, codec_name: 'dvd_subtitle', tags: { language: 'jpn' } },
        ];
        assert.equal(pickTextSubtitleStream(pgsOnly), null);
        assert.equal(pickTextSubtitleStream([]), null);
    });
});
