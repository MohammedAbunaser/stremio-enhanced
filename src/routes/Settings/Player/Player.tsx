import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ColorInput, MultiselectMenu, Toggle } from 'stremio/components';
import { getSettings, setSetting, subscribeSettings, type NuvioSettings, type SkipSegmentsSettings } from 'stremio/enhancements/config';
import { Group, Row } from '../components';
import SubtitlesPreview from './SubtitlesPreview';
import usePlayerOptions from './usePlayerOptions';

type Props = {
    profile: Profile,
};

type BooleanNuvioSettingKey =
    | 'preferOriginalAudio'
    | 'autoSyncSubtitles'
    | 'suppressSubtitlesLoadedToast'
    | 'enableNextEpisodePreload'
    | 'showAnimeFillerBadges'
    | 'showContentAdvisory';

type SkipSegmentSettingKey = keyof SkipSegmentsSettings;

const ALLOWED_SUBTITLE_LANGUAGES = ['eng', 'en', 'ara', 'ar'];

const PLAYER_ACCENT_SWATCHES: { hex: string, labelKey: string, defaultLabel: string }[] = [
    { hex: '#ffffff', labelKey: 'NUVIO_ACCENT_WHITE', defaultLabel: 'White' },
    { hex: '#a855f7', labelKey: 'NUVIO_ACCENT_VIOLET', defaultLabel: 'Violet' },
    { hex: '#ef4444', labelKey: 'NUVIO_ACCENT_CRIMSON', defaultLabel: 'Crimson' },
    { hex: '#06b6d4', labelKey: 'NUVIO_ACCENT_CYAN', defaultLabel: 'Cyan' },
    { hex: '#f59e0b', labelKey: 'NUVIO_ACCENT_AMBER', defaultLabel: 'Amber' },
];

const NUVIO_TOGGLES: { rowId: string, key: BooleanNuvioSettingKey, labelKey: string, defaultLabel: string }[] = [
    {
        rowId: 'nuvioPreferOriginalAudio',
        key: 'preferOriginalAudio',
        labelKey: 'NUVIO_PREFER_ORIGINAL_AUDIO',
        defaultLabel: 'Prefer Original Audio',
    },
    {
        rowId: 'nuvioAutoSyncSubtitles',
        key: 'autoSyncSubtitles',
        labelKey: 'NUVIO_AUTO_SYNC_SUBTITLES',
        defaultLabel: 'Auto-Sync Subtitles',
    },
    {
        rowId: 'nuvioSuppressSubtitlesPopup',
        key: 'suppressSubtitlesLoadedToast',
        labelKey: 'NUVIO_HIDE_SUBTITLES_LOADED_POPUP',
        defaultLabel: 'Hide "Subtitles Loaded" Popup',
    },
    {
        rowId: 'nuvioNextEpisodePreload',
        key: 'enableNextEpisodePreload',
        labelKey: 'NUVIO_NEXT_EPISODE_PRELOAD',
        defaultLabel: 'Next-Episode Auto-Preload & Countdown',
    },
    {
        rowId: 'nuvioAnimeFillerBadges',
        key: 'showAnimeFillerBadges',
        labelKey: 'NUVIO_ANIME_FILLER_BADGES',
        defaultLabel: 'Anime Filler Badges',
    },
    {
        rowId: 'nuvioContentAdvisory',
        key: 'showContentAdvisory',
        labelKey: 'NUVIO_CONTENT_ADVISORY',
        defaultLabel: 'Content Advisory Overlay (Netflix-style)',
    },
];

const SKIP_SEGMENT_TOGGLES: { rowId: string, key: SkipSegmentSettingKey, labelKey: string, defaultLabel: string }[] = [
    {
        rowId: 'nuvioSkipEnabled',
        key: 'enabled',
        labelKey: 'NUVIO_ENABLE_SKIP_SEGMENTS',
        defaultLabel: 'Enable Skip Segments',
    },
    {
        rowId: 'nuvioSkipIntro',
        key: 'intro',
        labelKey: 'NUVIO_SKIP_INTRO',
        defaultLabel: 'Skip Intro',
    },
    {
        rowId: 'nuvioSkipRecap',
        key: 'recap',
        labelKey: 'NUVIO_SKIP_RECAP',
        defaultLabel: 'Skip Recap',
    },
    {
        rowId: 'nuvioSkipOutro',
        key: 'outro',
        labelKey: 'NUVIO_SKIP_OUTRO',
        defaultLabel: 'Skip Outro',
    },
    {
        rowId: 'nuvioSkipPostCredits',
        key: 'postCredits',
        labelKey: 'NUVIO_SKIP_POST_CREDITS',
        defaultLabel: 'Skip to Post-Credits',
    },
];

const Player = ({ profile }: Props) => {
    const { t } = useTranslation();
    const [nuvioSettings, setNuvioSettings] = useState<NuvioSettings>(() => getSettings());

    useEffect(() => {
        return subscribeSettings(setNuvioSettings);
    }, []);

    const toggleAllowedSubtitles = useCallback(() => {
        const current = getSettings();
        setSetting(
            'allowedSubtitleLanguages',
            current.allowedSubtitleLanguages.length > 0 ? [] : [...ALLOWED_SUBTITLE_LANGUAGES],
        );
    }, []);

    const toggleNuvioBoolean = useCallback((key: BooleanNuvioSettingKey) => {
        const current = getSettings();
        setSetting(key, !current[key]);
    }, []);

    const selectPlayerAccentColor = useCallback((hex: string) => {
        setSetting('playerAccentColor', hex);
    }, []);

    const toggleSkipSegment = useCallback((key: SkipSegmentSettingKey) => {
        const current = getSettings();
        if (key !== 'enabled' && !current.skipSegments.enabled) {
            return;
        }
        setSetting('skipSegments', {
            ...current.skipSegments,
            [key]: !current.skipSegments[key],
        });
    }, []);

    const {
        subtitlesLanguageSelect,
        subtitlesSizeSelect,
        subtitlesOffsetSelect,
        subtitlesTextColorInput,
        subtitlesBackgroundColorInput,
        subtitlesOutlineColorInput,
        subtitlesBoldToggle,
        assSubtitlesStylingToggle,
        audioLanguageSelect,
        seekTimeDurationSelect,
        seekShortTimeDurationSelect,
        playInExternalPlayerSelect,
        nextVideoPopupDurationSelect,
        bingeWatchingToggle,
    } = usePlayerOptions(profile);

    return (
        <React.Fragment>
            <Group title={t('SETTINGS_SECTION_SUBTITLES')}>
                <SubtitlesPreview settings={profile.settings} />
                <Row rowId={'subLang'} label={t('SETTINGS_SUBTITLES_LANGUAGE')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...subtitlesLanguageSelect} />
                </Row>
                <Row rowId={'subSize'} label={t('SETTINGS_SUBTITLES_SIZE')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...subtitlesSizeSelect} />
                </Row>
                <Row rowId={'subPos'} label={t('PLAYER_SUBTITLES_VERTICAL_POSITION')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...subtitlesOffsetSelect} />
                </Row>
                <Row rowId={'subColor'} label={t('SETTINGS_SUBTITLES_COLOR')} control={'wide'}>
                    <ColorInput className={'color-input'} {...subtitlesTextColorInput} />
                </Row>
                <Row rowId={'subBg'} label={t('SETTINGS_SUBTITLES_COLOR_BACKGROUND')} control={'wide'}>
                    <ColorInput className={'color-input'} {...subtitlesBackgroundColorInput} />
                </Row>
                <Row rowId={'subOutline'} label={t('SETTINGS_SUBTITLES_COLOR_OUTLINE')} control={'wide'}>
                    <ColorInput className={'color-input'} {...subtitlesOutlineColorInput} />
                </Row>
                <Row rowId={'subBold'} label={t('BOLD')}>
                    <Toggle aria-label={t('BOLD')} {...subtitlesBoldToggle} />
                </Row>
                <Row rowId={'ass'} label={t('SETTINGS_ASS_SUBTITLES_STYLING')}>
                    <Toggle aria-label={t('SETTINGS_ASS_SUBTITLES_STYLING')} {...assSubtitlesStylingToggle} />
                </Row>
            </Group>
            <Group title={t('SETTINGS_SECTION_AUDIO')}>
                <Row rowId={'audio'} label={t('SETTINGS_DEFAULT_AUDIO_TRACK')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...audioLanguageSelect} />
                </Row>
            </Group>
            <Group title={t('SETTINGS_SECTION_CONTROLS')}>
                <Row rowId={'seek'} label={t('SETTINGS_SEEK_KEY')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...seekTimeDurationSelect} />
                </Row>
                <Row rowId={'seekShift'} label={t('SETTINGS_SEEK_KEY_SHIFT')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...seekShortTimeDurationSelect} />
                </Row>
            </Group>
            <Group title={t('SETTINGS_SECTION_AUTO_PLAY')}>
                <Row rowId={'auto'} label={t('AUTO_PLAY')}>
                    <Toggle aria-label={t('AUTO_PLAY')} {...bingeWatchingToggle} />
                </Row>
                <Row rowId={'popup'} label={t('SETTINGS_NEXT_VIDEO_POPUP_DURATION')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...nextVideoPopupDurationSelect} />
                </Row>
            </Group>
            <Group title={t('SETTINGS_SECTION_ADVANCED')}>
                <Row rowId={'external'} label={t('SETTINGS_PLAY_IN_EXTERNAL_PLAYER')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...playInExternalPlayerSelect} />
                </Row>
            </Group>
            <Group title={t('NUVIO_ENHANCEMENTS', { defaultValue: 'Nuvio Enhancements' })}>
                <Row
                    rowId={'nuvioSubtitlesFilter'}
                    label={t('NUVIO_ENGLISH_ARABIC_SUBTITLES', { defaultValue: 'English & Arabic Subtitles Only' })}
                >
                    <Toggle
                        aria-label={t('NUVIO_ENGLISH_ARABIC_SUBTITLES', { defaultValue: 'English & Arabic Subtitles Only' })}
                        checked={nuvioSettings.allowedSubtitleLanguages.length > 0}
                        onClick={toggleAllowedSubtitles}
                    />
                </Row>
                {NUVIO_TOGGLES.map(({ rowId, key, labelKey, defaultLabel }) => {
                    const label = t(labelKey, { defaultValue: defaultLabel });
                    return (
                        <Row key={rowId} rowId={rowId} label={label}>
                            <Toggle
                                aria-label={label}
                                checked={nuvioSettings[key]}
                                onClick={() => toggleNuvioBoolean(key)}
                            />
                        </Row>
                    );
                })}
                <Row
                    rowId={'nuvioPlayerAccentColor'}
                    label={t('NUVIO_PLAYER_ACCENT_COLOR', { defaultValue: 'Player Accent Color' })}
                >
                    <div
                        role={'radiogroup'}
                        aria-label={t('NUVIO_PLAYER_ACCENT_COLOR', { defaultValue: 'Player Accent Color' })}
                        style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}
                    >
                        {PLAYER_ACCENT_SWATCHES.map(({ hex, labelKey, defaultLabel }) => {
                            const swatchLabel = t(labelKey, { defaultValue: defaultLabel });
                            const selected = nuvioSettings.playerAccentColor.toLowerCase() === hex.toLowerCase();
                            return (
                                <button
                                    key={hex}
                                    type={'button'}
                                    role={'radio'}
                                    aria-checked={selected}
                                    aria-label={swatchLabel}
                                    title={swatchLabel}
                                    onClick={() => selectPlayerAccentColor(hex)}
                                    style={{
                                        width: '1.75rem',
                                        height: '1.75rem',
                                        borderRadius: '9999px',
                                        backgroundColor: hex,
                                        border: selected ? '2px solid #ffffff' : '2px solid rgba(255, 255, 255, 0.25)',
                                        boxShadow: selected ? `0 0 0 2px rgba(0, 0, 0, 0.85), 0 0 0 4px ${hex}` : 'none',
                                        cursor: 'pointer',
                                        padding: 0,
                                        outline: 'none',
                                        transform: selected ? 'scale(1.12)' : 'scale(1)',
                                        transition: 'transform 120ms ease, box-shadow 120ms ease, border-color 120ms ease',
                                    }}
                                />
                            );
                        })}
                    </div>
                </Row>
            </Group>
            <Group title={t('NUVIO_SKIP_SEGMENTS', { defaultValue: 'Skip Segments' })}>
                {SKIP_SEGMENT_TOGGLES.map(({ rowId, key, labelKey, defaultLabel }) => {
                    const label = t(labelKey, { defaultValue: defaultLabel });
                    const disabled = key !== 'enabled' && !nuvioSettings.skipSegments.enabled;
                    return (
                        <Row key={rowId} rowId={rowId} label={label}>
                            <Toggle
                                aria-label={label}
                                checked={nuvioSettings.skipSegments[key]}
                                disabled={disabled}
                                tabIndex={disabled ? -1 : 0}
                                onClick={() => toggleSkipSegment(key)}
                            />
                        </Row>
                    );
                })}
            </Group>
        </React.Fragment>
    );
};

export default Player;
