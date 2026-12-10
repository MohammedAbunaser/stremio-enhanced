import React, { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ColorInput, MultiselectMenu, Toggle } from 'stremio/components';
import { getSettings, setSetting, subscribeSettings, HOLD_SPACE_SPEEDS, type BufferCacheSettings, type NuvioSettings, type SkipSegmentsSettings } from 'stremio/enhancements/config';
import {
    BUFFER_CACHE_PRESETS,
    MAX_BUFFER_RAM_MIB,
    detectBufferCachePreset,
    normalizeBufferCacheSettings,
    type BufferCachePresetKey,
} from 'stremio/enhancements/bufferCache/mpvBufferCache';
import SubtitleFontPicker from 'stremio/enhancements/subtitleStyle/SubtitleFontPicker';
import { Group, Row, RowButton } from '../components';
import SearchHitContext from '../SearchHitContext';
import SubtitlesPreview from './SubtitlesPreview';
import SubtitleStyleSlider from './SubtitleStyleSlider';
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
    | 'showContentAdvisory'
    | 'lowEffects'
    | 'showPlayPauseHud'
    | 'overrideEmbeddedAssStyle';

type SkipSegmentSettingKey = keyof SkipSegmentsSettings;

const ALLOWED_SUBTITLE_LANGUAGES = ['eng', 'en', 'ara', 'ar'];

const SKIP_SEGMENT_TOGGLES: { rowId: string, key: SkipSegmentSettingKey, labelKey: string, defaultLabel: string }[] = [
    {
        rowId: 'nuvioSkipEnabled',
        key: 'enabled',
        labelKey: 'NUVIO_ENABLE_SKIP_SEGMENTS',
        defaultLabel: 'Enable skip segments',
    },
    {
        rowId: 'nuvioSkipIntro',
        key: 'intro',
        labelKey: 'NUVIO_SKIP_INTRO',
        defaultLabel: 'Skip intro',
    },
    {
        rowId: 'nuvioSkipRecap',
        key: 'recap',
        labelKey: 'NUVIO_SKIP_RECAP',
        defaultLabel: 'Skip recap',
    },
    {
        rowId: 'nuvioSkipOutro',
        key: 'outro',
        labelKey: 'NUVIO_SKIP_OUTRO',
        defaultLabel: 'Skip outro',
    },
    {
        rowId: 'nuvioSkipPostCredits',
        key: 'postCredits',
        labelKey: 'NUVIO_SKIP_POST_CREDITS',
        defaultLabel: 'Skip to post-credits',
    },
];

const Player = ({ profile }: Props) => {
    const { t } = useTranslation();
    const searchHit = useContext(SearchHitContext);
    const [showShadowControls, setShowShadowControls] = useState(false);
    const [showBufferControls, setShowBufferControls] = useState(false);
    useEffect(() => {
        if (searchHit?.startsWith('subShadow') && searchHit !== 'subShadow') setShowShadowControls(true);
        if (searchHit?.startsWith('nuvioBuffer') && searchHit !== 'nuvioBufferEnabled') setShowBufferControls(true);
    }, [searchHit]);
    const [nuvioSettings, setNuvioSettings] = useState<NuvioSettings>(() => getSettings());
    const subtitleStyle = nuvioSettings.subtitleStyle;
    const updateSubtitleStyle = useCallback((changes: Partial<NuvioSettings['subtitleStyle']>) => {
        setSetting('subtitleStyle', { ...getSettings().subtitleStyle, ...changes });
    }, []);

    const bufferCache = normalizeBufferCacheSettings(nuvioSettings.bufferCache);
    const bufferPreset = detectBufferCachePreset(bufferCache);
    const updateBufferCache = useCallback((changes: Partial<BufferCacheSettings>) => {
        const next = normalizeBufferCacheSettings({ ...getSettings().bufferCache, ...changes });
        setSetting('bufferCache', next);
    }, []);
    const selectBufferPreset = useCallback((presetKey: string) => {
        if (Object.prototype.hasOwnProperty.call(BUFFER_CACHE_PRESETS, presetKey)) {
            setSetting('bufferCache', {
                enabled: true,
                ...BUFFER_CACHE_PRESETS[presetKey as Exclude<BufferCachePresetKey, 'custom'>],
            });
        }
    }, []);
    const formatRamMb = useCallback((mb: number) => (mb >= 1024 ? `${Number((mb / 1024).toFixed(2))} GB` : `${mb} MB`), []);
    const formatSeconds = useCallback((sec: number) => (sec >= 60 && sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`), []);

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

    const renderToggleRow = (rowId: string, key: BooleanNuvioSettingKey, labelKey: string, defaultLabel: string) => {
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
    };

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
                <Row
                    rowId={'nuvioSubtitlesFilter'}
                    label={t('NUVIO_ENGLISH_ARABIC_SUBTITLES', { defaultValue: 'English & Arabic subtitles only' })}
                >
                    <Toggle
                        aria-label={t('NUVIO_ENGLISH_ARABIC_SUBTITLES', { defaultValue: 'English & Arabic subtitles only' })}
                        checked={nuvioSettings.allowedSubtitleLanguages.length > 0}
                        onClick={toggleAllowedSubtitles}
                    />
                </Row>
                {renderToggleRow('nuvioAutoSyncSubtitles', 'autoSyncSubtitles', 'NUVIO_AUTO_SYNC_SUBTITLES', 'Auto-sync subtitles')}
                {renderToggleRow('nuvioSuppressSubtitlesPopup', 'suppressSubtitlesLoadedToast', 'NUVIO_HIDE_SUBTITLES_LOADED_POPUP', 'Hide "Subtitles loaded" popup')}
                <Row
                    rowId={'nuvioOverrideEmbeddedAssStyle'}
                    label={t('NUVIO_OVERRIDE_EMBEDDED_ASS', { defaultValue: 'Use custom style for embedded & ASS subtitles' })}
                    description={t('NUVIO_OVERRIDE_EMBEDDED_ASS_DESC', { defaultValue: 'Override embedded and ASS/SSA subtitle fonts, colors, outlines, and size with your own style' })}
                >
                    <Toggle
                        aria-label={t('NUVIO_OVERRIDE_EMBEDDED_ASS', { defaultValue: 'Use custom style for embedded & ASS subtitles' })}
                        checked={nuvioSettings.overrideEmbeddedAssStyle}
                        onClick={() => toggleNuvioBoolean('overrideEmbeddedAssStyle')}
                    />
                </Row>
                <Row rowId={'subSize'} label={t('SETTINGS_SUBTITLES_SIZE')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...subtitlesSizeSelect} />
                </Row>
                <Row rowId={'subPos'} label={t('PLAYER_SUBTITLES_VERTICAL_POSITION')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...subtitlesOffsetSelect} />
                </Row>
                <Row rowId={'subBold'} label={t('BOLD')}>
                    <Toggle aria-label={t('BOLD')} {...subtitlesBoldToggle} />
                </Row>
                <Row rowId={'ass'} label={t('SETTINGS_ASS_SUBTITLES_STYLING')}>
                    <Toggle aria-label={t('SETTINGS_ASS_SUBTITLES_STYLING')} {...assSubtitlesStylingToggle} />
                </Row>
            </Group>

            <Group title={t('NUVIO_SUBTITLE_APPEARANCE', { defaultValue: 'Subtitle appearance' })}>
                <Row rowId={'subFont'} label={t('NUVIO_SUBTITLE_FONT', { defaultValue: 'Subtitle font' })} control={'wide'}>
                    <SubtitleFontPicker />
                </Row>
                <Row rowId={'subColor'} label={t('SETTINGS_SUBTITLES_COLOR')} control={'wide'}>
                    <ColorInput className={'color-input'} {...subtitlesTextColorInput} />
                </Row>
                <Row rowId={'subBg'} label={t('SETTINGS_SUBTITLES_COLOR_BACKGROUND')} control={'wide'}>
                    <ColorInput className={'color-input'} {...subtitlesBackgroundColorInput} />
                </Row>
                <Row rowId={'subOutline'} label={t('SETTINGS_SUBTITLES_COLOR_OUTLINE')} control={'wide'}>
                    <ColorInput
                        className={'color-input'}
                        value={subtitleStyle.outlineColor}
                        onChange={(outlineColor) => {
                            subtitlesOutlineColorInput.onChange(outlineColor);
                            updateSubtitleStyle({ outlineColor });
                        }}
                    />
                </Row>
                <Row rowId={'subOutlineStrength'} label={t('NUVIO_OUTLINE_STRENGTH', { defaultValue: 'Outline strength' })} control={'wide'}>
                    <SubtitleStyleSlider
                        label={t('NUVIO_OUTLINE_STRENGTH', { defaultValue: 'Outline strength' })}
                        max={6}
                        step={0.5}
                        value={subtitleStyle.outlineEnabled ? subtitleStyle.outlineWidth : 0}
                        onChange={(value) => updateSubtitleStyle({ outlineWidth: value, outlineEnabled: value > 0 })}
                    />
                </Row>
                <Row rowId={'subShadow'} label={t('NUVIO_DROP_SHADOW', { defaultValue: 'Drop shadow' })}>
                    <Toggle
                        aria-label={t('NUVIO_DROP_SHADOW', { defaultValue: 'Drop shadow' })}
                        checked={subtitleStyle.shadowEnabled}
                        onClick={() => updateSubtitleStyle({ shadowEnabled: !subtitleStyle.shadowEnabled })}
                    />
                </Row>
                {(subtitleStyle.shadowEnabled || showShadowControls) && (
                    <React.Fragment>
                        <Row rowId={'subShadowOffset'} label={t('NUVIO_SHADOW_DISTANCE', { defaultValue: 'Shadow distance' })} control={'wide'}>
                            <SubtitleStyleSlider
                                label={t('NUVIO_SHADOW_DISTANCE', { defaultValue: 'Shadow distance' })}
                                max={12}
                                value={subtitleStyle.shadowOffset ?? 2}
                                onChange={(value) => updateSubtitleStyle({ shadowOffset: value })}
                            />
                        </Row>
                        <Row rowId={'subShadowBlur'} label={t('NUVIO_SHADOW_BLUR', { defaultValue: 'Shadow blur' })} control={'wide'}>
                            <SubtitleStyleSlider
                                label={t('NUVIO_SHADOW_BLUR', { defaultValue: 'Shadow blur' })}
                                max={20}
                                value={subtitleStyle.shadowBlur ?? 6}
                                onChange={(value) => updateSubtitleStyle({ shadowBlur: value })}
                            />
                        </Row>
                        <Row rowId={'subShadowColor'} label={t('NUVIO_SHADOW_COLOR', { defaultValue: 'Shadow color' })} control={'wide'}>
                            <ColorInput
                                className={'color-input'}
                                value={subtitleStyle.shadowColor ?? '#000000d9'}
                                onChange={(shadowColor) => updateSubtitleStyle({ shadowColor })}
                            />
                        </Row>
                    </React.Fragment>
                )}
            </Group>

            <Group title={t('SETTINGS_SECTION_AUDIO')}>
                <Row rowId={'audio'} label={t('SETTINGS_DEFAULT_AUDIO_TRACK')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...audioLanguageSelect} />
                </Row>
                {renderToggleRow('nuvioPreferOriginalAudio', 'preferOriginalAudio', 'NUVIO_PREFER_ORIGINAL_AUDIO', 'Prefer original audio')}
            </Group>

            <Group title={t('SETTINGS_SECTION_AUTO_PLAY')}>
                <Row rowId={'auto'} label={t('AUTO_PLAY')}>
                    <Toggle aria-label={t('AUTO_PLAY')} {...bingeWatchingToggle} />
                </Row>
                {renderToggleRow('nuvioNextEpisodePreload', 'enableNextEpisodePreload', 'NUVIO_NEXT_EPISODE_PRELOAD', 'Next-episode preload & countdown')}
                <Row rowId={'popup'} label={t('SETTINGS_NEXT_VIDEO_POPUP_DURATION')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...nextVideoPopupDurationSelect} />
                </Row>
            </Group>

            <Group title={t('NUVIO_SKIP_SEGMENTS', { defaultValue: 'Skip segments' })}>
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

            <Group title={t('SETTINGS_SECTION_CONTROLS')}>
                <Row rowId={'seek'} label={t('SETTINGS_SEEK_KEY')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...seekTimeDurationSelect} />
                </Row>
                <Row rowId={'seekShift'} label={t('SETTINGS_SEEK_KEY_SHIFT')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...seekShortTimeDurationSelect} />
                </Row>
                <Row rowId={'nuvioHoldSpaceSpeed'} label={t('NUVIO_HOLD_SPACE_SPEED', { defaultValue: 'Hold Space playback speed' })} control={'wide'}>
                    <MultiselectMenu
                        className={'multiselect'}
                        portal={true}
                        options={HOLD_SPACE_SPEEDS.map((speed) => ({ value: String(speed), label: `${speed}×` }))}
                        value={String(nuvioSettings.holdSpaceSpeed)}
                        onSelect={(value) => setSetting('holdSpaceSpeed', Number(value))}
                    />
                </Row>
                <Row rowId={'external'} label={t('SETTINGS_PLAY_IN_EXTERNAL_PLAYER')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...playInExternalPlayerSelect} />
                </Row>
            </Group>

            <Group title={t('NUVIO_BUFFER_CACHE', { defaultValue: 'Buffer & RAM cache (MPV)' })}>
                <Row
                    rowId={'nuvioBufferEnabled'}
                    label={t('NUVIO_BUFFER_ENABLED', { defaultValue: 'Custom RAM cache' })}
                    description={t('NUVIO_BUFFER_ENABLED_DESC', { defaultValue: 'Buffer video ahead and behind directly in RAM for instant seeking and zero stutters' })}
                >
                    <Toggle
                        aria-label={t('NUVIO_BUFFER_ENABLED', { defaultValue: 'Custom RAM cache' })}
                        checked={bufferCache.enabled}
                        onClick={() => updateBufferCache({ enabled: !bufferCache.enabled })}
                    />
                </Row>
                {(bufferCache.enabled || showBufferControls) && (
                    <React.Fragment>
                        <Row rowId={'nuvioBufferPreset'} label={t('NUVIO_BUFFER_PRESET', { defaultValue: 'Cache preset' })} control={'wide'}>
                            <MultiselectMenu
                                className={'multiselect'}
                                portal={true}
                                options={[
                                    { value: 'balanced', label: 'Balanced (512 MB · 2m ahead)' },
                                    { value: 'high_ram', label: 'High RAM (1.5 GB · 5m ahead)' },
                                    { value: 'ultra_ram', label: 'Ultra RAM (3 GB · 10m ahead)' },
                                    { value: 'rewind', label: t('NUVIO_BUFFER_PRESET_REWIND', { defaultValue: 'Rewind (8 GB · 5m ahead)' }) },
                                    ...(bufferPreset === 'custom' ? [{ value: 'custom', label: 'Custom' }] : []),
                                ]}
                                value={bufferPreset}
                                onSelect={selectBufferPreset}
                            />
                        </Row>
                        <Row
                            rowId={'nuvioBufferStart'}
                            label={t('NUVIO_BUFFER_START', { defaultValue: 'Start / rebuffer wait' })}
                            control={'wide'}
                        >
                            <SubtitleStyleSlider
                                label={t('NUVIO_BUFFER_START', { defaultValue: 'Start / rebuffer wait' })}
                                min={0}
                                max={30}
                                step={1}
                                value={bufferCache.startBufferSec}
                                formatValue={formatSeconds}
                                onChange={(startBufferSec) => updateBufferCache({ startBufferSec })}
                            />
                        </Row>
                        <Row
                            rowId={'nuvioBufferMin'}
                            label={t('NUVIO_BUFFER_MIN', { defaultValue: 'Min forward buffer' })}
                            control={'wide'}
                        >
                            <SubtitleStyleSlider
                                label={t('NUVIO_BUFFER_MIN', { defaultValue: 'Min forward buffer' })}
                                min={5}
                                max={300}
                                step={5}
                                value={bufferCache.minBufferSec}
                                formatValue={formatSeconds}
                                onChange={(minBufferSec) => updateBufferCache({
                                    minBufferSec,
                                    maxBufferSec: Math.max(bufferCache.maxBufferSec, minBufferSec),
                                })}
                            />
                        </Row>
                        <Row
                            rowId={'nuvioBufferMax'}
                            label={t('NUVIO_BUFFER_MAX', { defaultValue: 'Max forward buffer' })}
                            control={'wide'}
                        >
                            <SubtitleStyleSlider
                                label={t('NUVIO_BUFFER_MAX', { defaultValue: 'Max forward buffer' })}
                                min={15}
                                max={900}
                                step={15}
                                value={bufferCache.maxBufferSec}
                                formatValue={formatSeconds}
                                onChange={(maxBufferSec) => updateBufferCache({ maxBufferSec })}
                            />
                        </Row>
                        <Row
                            rowId={'nuvioBufferBack'}
                            label={t('NUVIO_BUFFER_BACK', { defaultValue: 'Backward buffer (rewind)' })}
                            control={'wide'}
                        >
                            <SubtitleStyleSlider
                                label={t('NUVIO_BUFFER_BACK', { defaultValue: 'Backward buffer (rewind)' })}
                                min={0}
                                max={600}
                                step={15}
                                value={bufferCache.backBufferSec}
                                formatValue={formatSeconds}
                                onChange={(backBufferSec) => updateBufferCache({ backBufferSec })}
                            />
                        </Row>
                        <Row
                            rowId={'nuvioBufferRam'}
                            label={t('NUVIO_BUFFER_RAM', { defaultValue: 'Max RAM limit' })}
                            control={'wide'}
                        >
                            <SubtitleStyleSlider
                                label={t('NUVIO_BUFFER_RAM', { defaultValue: 'Max RAM limit' })}
                                min={128}
                                max={MAX_BUFFER_RAM_MIB}
                                step={128}
                                value={bufferCache.maxRamMb}
                                formatValue={formatRamMb}
                                onChange={(maxRamMb) => updateBufferCache({ maxRamMb })}
                            />
                        </Row>
                    </React.Fragment>
                )}
            </Group>

            <Group title={t('NUVIO_INTERFACE_EFFECTS', { defaultValue: 'Player appearance & overlays' })}>
                <Row
                    rowId={'nuvioPlayerAccentColor'}
                    label={t('NUVIO_PLAYER_ACCENT_COLOR', { defaultValue: 'Player accent color' })}
                    control={'wide'}
                >
                    <ColorInput
                        className={'color-input'}
                        value={nuvioSettings.playerAccentColor}
                        onChange={selectPlayerAccentColor}
                    />
                </Row>
                <Row
                    rowId={'nuvioSeekbarGradientColor'}
                    label={t('NUVIO_SEEKBAR_GRADIENT_COLOR', { defaultValue: 'Seekbar gradient end color' })}
                    description={t('NUVIO_SEEKBAR_GRADIENT_COLOR_DESC', { defaultValue: 'The gradient starts with your player accent color.' })}
                    control={'wide'}
                >
                    <ColorInput
                        className={'color-input'}
                        value={nuvioSettings.seekbarGradientColor ?? nuvioSettings.playerAccentColor}
                        onChange={(color) => setSetting('seekbarGradientColor', color)}
                    />
                    <RowButton
                        label={t('NUVIO_SEEKBAR_GRADIENT_AUTO', { defaultValue: 'Auto' })}
                        disabled={nuvioSettings.seekbarGradientColor === null}
                        onClick={() => setSetting('seekbarGradientColor', null)}
                    />
                </Row>
                {renderToggleRow('nuvioAnimeFillerBadges', 'showAnimeFillerBadges', 'NUVIO_ANIME_FILLER_BADGES', 'Anime filler badges')}
                {renderToggleRow('nuvioContentAdvisory', 'showContentAdvisory', 'NUVIO_CONTENT_ADVISORY', 'Content advisory overlay')}
                {renderToggleRow('nuvioPlayPauseHud', 'showPlayPauseHud', 'NUVIO_PLAY_PAUSE_HUD', 'Show play and pause indicator')}
                {renderToggleRow('nuvioLowEffects', 'lowEffects', 'NUVIO_LOW_EFFECTS', 'Reduce player effects')}
            </Group>
        </React.Fragment>
    );
};

export default Player;
