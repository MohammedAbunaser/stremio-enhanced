import React, { forwardRef, memo, MouseEvent, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import classNames from 'classnames';
import { languages } from 'stremio/common';
import { Button } from 'stremio/components';
import styles from './AudioMenu.less';

type Props = {
    className: string,
    selectedAudioTrackId: string | null,
    audioTracks: AudioTrack[],
    onAudioTrackSelected: (id: string) => void,
};

const englishLanguageNames = typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'language' })
    : null;

const BCP47_LIKE_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;

const formatAudioLanguage = (lang: string): string => {
    const trimmed = typeof lang === 'string' ? lang.trim() : '';
    if (!trimmed) {
        return languages.label(lang);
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
                    // Fall back to langs English name / languages.label below.
                }
            }
        }
        if (found.name) {
            return found.name;
        }
    } else if (englishLanguageNames && trimmed.toLowerCase() !== 'und' && BCP47_LIKE_RE.test(trimmed)) {
        try {
            const displayName = englishLanguageNames.of(trimmed);
            if (displayName && displayName.toLowerCase() !== trimmed.toLowerCase() && displayName !== 'root') {
                return displayName;
            }
        } catch {
            // Fall back to languages.label below.
        }
    }

    return languages.label(lang);
};

const AudioMenu = memo(forwardRef<HTMLDivElement, Props>(({ className, selectedAudioTrackId, audioTracks, onAudioTrackSelected }: Props, ref) => {
    const { t } = useTranslation();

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
                        audioTracks.map(({ id, label, lang }, index) => (
                            <Button
                                key={index}
                                title={label}
                                className={classNames(styles['option'], { 'selected': selectedAudioTrackId === id })}
                                data-id={id}
                                onClick={onAudioTrackClick}
                            >
                                <div className={styles['info']}>
                                    <div className={styles['lang']}>
                                        {formatAudioLanguage(lang)}
                                    </div>
                                    <div className={styles['label']}>
                                        {label}
                                    </div>
                                </div>
                                {
                                    selectedAudioTrackId === id ?
                                        <div className={styles['icon']} />
                                        :
                                        null
                                }
                            </Button>
                        ))
                    }
                </div>
            </div>
        </div>
    );
}));

export default AudioMenu;
