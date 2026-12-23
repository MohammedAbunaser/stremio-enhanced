import test from 'node:test';
import assert from 'node:assert/strict';

import {
    normalizeRtlSubtitleLine,
    normalizeRtlSubtitleText,
} from '../../src/enhancements/subtitleStyle/rtlPunctuation.ts';

test('rtlPunctuation: moves pre-flipped leading period/exclamation/question mark to logical end of Arabic lines', () => {
    assert.equal(
        normalizeRtlSubtitleLine('.كتاب كتبته الساحرة الأسطورية فلامّي'),
        'كتاب كتبته الساحرة الأسطورية فلامّي.'
    );
    assert.equal(
        normalizeRtlSubtitleLine('؟هل أنت بخير'),
        'هل أنت بخير؟'
    );
    assert.equal(
        normalizeRtlSubtitleLine('!انتظر لحظة'),
        'انتظر لحظة!'
    );
    assert.equal(
        normalizeRtlSubtitleLine('- .مرحباً بك'),
        '- مرحباً بك.'
    );
    assert.equal(
        normalizeRtlSubtitleLine('مرحباً بك -'),
        '- مرحباً بك'
    );
});

test('rtlPunctuation: strips edge LTR control marks, preserves ellipsis and already-correct lines, ignores English', () => {
    assert.equal(
        normalizeRtlSubtitleLine('\u202A.هذه جملة عربية\u202C'),
        'هذه جملة عربية.'
    );
    assert.equal(
        normalizeRtlSubtitleLine('...حسناً، دعنا نذهب'),
        '...حسناً، دعنا نذهب'
    );
    assert.equal(
        normalizeRtlSubtitleLine('كتاب كتبته الساحرة الأسطورية فلامّي.'),
        'كتاب كتبته الساحرة الأسطورية فلامّي.'
    );
    assert.equal(
        normalizeRtlSubtitleLine('.Hello world'),
        '.Hello world'
    );
    assert.equal(
        normalizeRtlSubtitleText('.السطر الأول\n؟السطر الثاني'),
        'السطر الأول.\nالسطر الثاني؟'
    );
});
