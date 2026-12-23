import React, { forwardRef, memo, MouseEvent, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import classNames from 'classnames';
import { languages } from 'stremio/common';
import { Button } from 'stremio/components';
import Stepper from '../SubtitlesMenu/Stepper';
import styles from './AudioMenu.less';

type Props = {
    className: string,
    selectedAudioTrackId: string | null,
    audioTracks: AudioTrack[],
    onAudioTrackSelected: (id: string) => void,
    audioDelayMs?: number,
    onAudioDelayChanged?: (delayMs: number) => void,
};

const englishLanguageNames = typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'language' })
    : null;

const BCP47_LIKE_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;
const SHORT_LANG_CODE_RE = /^[a-z]{2,3}$/i;

const getNativeAudioLanguage = (lang: string): string => {
    const trimmed = typeof lang === 'string' ? lang.trim() : '';
    if (!trimmed) {
        return languages.label(lang);
    }

    const found = languages.find(trimmed) ?? languages.find(trimmed.toLowerCase());
    if (found?.label) {
        return found.label;
    }

    return languages.label(lang);
};

const getEnglishAudioLanguage = (lang: string): string | null => {
    const trimmed = typeof lang === 'string' ? lang.trim() : '';
    if (!trimmed || trimmed.toLowerCase() === 'und') {
        return null;
    }

    const found = languages.find(trimmed) ?? languages.find(trimmed.toLowerCase());
    if (found) {
        if (englishLanguageNames) {
            const candidateCode = found.alpha2 || found['2T'] || found.code || found.ietf;
            if (candidateCode) {
                try {
                    const displayName = englishLanguageNames.of(candidateCode);
                    if (displayName && displayName.toLowerCase() !== candidateCode.toLowerCase()) {
                        return displayName;
                    }
                } catch {
                    // Fall back to langs English name below.
                }
            }
        }
        if (found.name) {
            return found.name;
        }
    } else if (englishLanguageNames && BCP47_LIKE_RE.test(trimmed)) {
        try {
            const displayName = englishLanguageNames.of(trimmed);
            if (displayName && displayName.toLowerCase() !== trimmed.toLowerCase() && displayName !== 'root') {
                return displayName;
            }
        } catch {
            // Unable to resolve English display name.
        }
    }

    return null;
};

const isRedundantTrackLabel = (
    rawLabel: string,
    lang: string,
    nativeName: string,
    englishName: string | null,
): boolean => {
    const trimmed = rawLabel.trim();
    if (!trimmed) {
        return true;
    }

    const lower = trimmed.toLowerCase();
    const trimmedLang = typeof lang === 'string' ? lang.trim().toLowerCase() : '';
    if (trimmedLang && lower === trimmedLang) {
        return true;
    }
    if (nativeName && lower === nativeName.trim().toLowerCase()) {
        return true;
    }
    if (englishName && lower === englishName.trim().toLowerCase()) {
        return true;
    }
    if (lower === 'und') {
        return true;
    }
    if (SHORT_LANG_CODE_RE.test(trimmed) && (languages.find(trimmed) || languages.find(lower))) {
        return true;
    }

    return false;
};

const formatAudioTrackSublabel = (lang: string, label: string, nativeName: string): string => {
    const englishName = getEnglishAudioLanguage(lang);
    const trimmedLabel = typeof label === 'string' ? label.trim() : '';
    const extraInfo = isRedundantTrackLabel(trimmedLabel, lang, nativeName, englishName)
        ? ''
        : trimmedLabel;

    if (englishName && extraInfo) {
        return `${englishName} • ${extraInfo}`;
    }
    if (englishName) {
        return englishName;
    }
    return extraInfo;
};

const AudioMenu = memo(forwardRef<HTMLDivElement, Props>(({ className, selectedAudioTrackId, audioTracks, onAudioTrackSelected, audioDelayMs = 0, onAudioDelayChanged }: Props, ref) => {
    const { t } = useTranslation();

    const onResetAudioDelay = useCallback(() => {
        onAudioDelayChanged?.(0);
    }, [onAudioDelayChanged]);

    const onAudioTrackClick = useCallback(({ currentTarget }: MouseEvent) => {
        const id = currentTarget.getAttribute('data-id')!;
        onAudioTrackSelected && onAudioTrackSelected(id);
    }, [onAudioTrackSelected]);

    const onMouseDown = (event: MouseEvent) => {
        // @ts-expect-error: Property 'audioMenuClosePrevented' does not exist on type 'MouseEvent'.
        event.nativeEvent.audioMenuClosePrevented = true;
    };

    return (
        <div ref={ref} className={classNames(className, styles['audio-menu'])} onMouseDown={onMouseDown}>
            <div className={styles['container']}>
                <div className={styles['header']}>
                    { t('AUDIO_TRACKS') }
                </div>
                <div className={styles['list']}>
                    {
                        audioTracks.map(({ id, label, lang }, index) => {
                            const nativeName = getNativeAudioLanguage(lang);
                            const subLabel = formatAudioTrackSublabel(lang, label, nativeName);
                            return (
                                <Button
                                    key={index}
                                    title={subLabel ? `${nativeName} — ${subLabel}` : nativeName}
                                    className={classNames(styles['option'], { 'selected': selectedAudioTrackId === id })}
                                    data-id={id}
                                    onClick={onAudioTrackClick}
                                >
                                    <div className={styles['info']}>
                                        <div className={styles['lang']}>
                                            {nativeName}
                                        </div>
                                        {subLabel ?
                                            <div className={styles['label']}>
                                                {subLabel}
                                            </div>
                                            :
                                            null
                                        }
                                    </div>
                                    {
                                        selectedAudioTrackId === id ?
                                            <div className={styles['icon']} />
                                            :
                                            null
                                    }
                                </Button>
                            );
                        })
                    }
                </div>
            </div>
            {onAudioDelayChanged ?
                <div className={styles['settings-container']}>
                    <div className={styles['header']}>
                        {t('PLAYER_AUDIO_SETTINGS', { defaultValue: 'Audio Delay' })}
                    </div>
                    <div className={styles['settings-body']}>
                        <Stepper
                            accelerate
                            className={styles['stepper']}
                            label={'DELAY'}
                            value={audioDelayMs}
                            unit={'ms'}
                            step={25}
                            min={-2000}
                            max={2000}
                            onChange={onAudioDelayChanged}
                        />
                        <Button
                            className={classNames(styles['reset-button'], { disabled: audioDelayMs === 0 })}
                            disabled={audioDelayMs === 0}
                            onClick={onResetAudioDelay}
                        >
                            {t('RESET', { defaultValue: 'Reset' })}
                        </Button>
                    </div>
                </div>
                :
                null
            }
        </div>
    );
}));

export default AudioMenu;
