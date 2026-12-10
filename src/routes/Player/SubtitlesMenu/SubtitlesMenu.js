// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const PropTypes = require('prop-types');
const classnames = require('classnames');
const { languages, useProfile } = require('stremio/common');
const { SUBTITLES_SIZES, DEFAULT_SUBTITLES_LANGUAGE, LOCAL_SUBTITLES_LANGUAGE } = require('stremio/common/CONSTANTS');
const { Button } = require('stremio/components');
const styles = require('./styles');
const { t } = require('i18next');
const { default: Stepper } = require('./Stepper');
const { default: SubtitleVariant } = require('./SubtitleVariant');
const { default: SubtitleFontPicker } = require('stremio/enhancements/subtitleStyle/SubtitleFontPicker');
const { groupAndSortMenuSubtitles, pickPreferredTrackForLanguage } = require('stremio/enhancements/subtitleFilter/subtitleCatalog');
const { snapSubtitleDelay, SUBTITLES_DELAY_STEP_MS } = require('../subtitleDelay');

const SubtitlesMenu = React.memo(React.forwardRef((props, ref) => {
    const profile = useProfile();

    const [browsingLanguage, setBrowsingLanguage] = React.useState(null);
    const variantsListRef = React.useRef(null);
    const {
        allSubtitles,
        languages: subtitlesLanguages,
        selectedLanguage: selectedSubtitlesLanguage,
        tracksForLanguage: subtitlesTracksForLanguage,
    } = React.useMemo(() => groupAndSortMenuSubtitles({
        subtitlesTracks: props.subtitlesTracks,
        extraSubtitlesTracks: props.extraSubtitlesTracks,
        selectedSubtitlesTrackId: props.selectedSubtitlesTrackId,
        selectedExtraSubtitlesTrackId: props.selectedExtraSubtitlesTrackId,
        subtitlesLanguage: props.subtitlesLanguage,
        interfaceLanguage: props.interfaceLanguage,
        defaultLanguage: DEFAULT_SUBTITLES_LANGUAGE,
        localLanguage: LOCAL_SUBTITLES_LANGUAGE,
        browsingLanguage,
        toCode: languages.toCode,
    }), [
        props.subtitlesTracks,
        props.extraSubtitlesTracks,
        props.selectedSubtitlesTrackId,
        props.selectedExtraSubtitlesTrackId,
        props.subtitlesLanguage,
        props.interfaceLanguage,
        browsingLanguage,
    ]);
    const displayLanguage = browsingLanguage ?? selectedSubtitlesLanguage;
    React.useEffect(() => {
        if (selectedSubtitlesLanguage) {
            setBrowsingLanguage(null);
        }
    }, [selectedSubtitlesLanguage]);
    React.useEffect(() => {
        if (variantsListRef.current) {
            variantsListRef.current.scrollTop = 0;
        }
    }, [displayLanguage]);
    const onMouseDown = React.useCallback((event) => {
        event.nativeEvent.subtitlesMenuClosePrevented = true;
    }, []);
    const subtitlesLanguageOnClick = React.useCallback((event) => {
        const language = event.currentTarget.dataset.lang;
        setBrowsingLanguage(language || null);
        const track = pickPreferredTrackForLanguage(allSubtitles, language);
        if (language && !track) return;
        if (!track) {
            if (typeof props.onSubtitlesTrackSelected === 'function') {
                props.onSubtitlesTrackSelected(null);
            }
            if (typeof props.onExtraSubtitlesTrackSelected === 'function') {
                props.onExtraSubtitlesTrackSelected(null);
            }
        } else if (track.embedded) {
            if (typeof props.onSubtitlesTrackSelected === 'function') {
                props.onSubtitlesTrackSelected(track);
            }
        } else {
            if (typeof props.onExtraSubtitlesTrackSelected === 'function') {
                props.onExtraSubtitlesTrackSelected(track);
            }
        }
    }, [allSubtitles, props.onSubtitlesTrackSelected, props.onExtraSubtitlesTrackSelected]);
    const subtitlesTrackOnSelect = React.useCallback((track) => {
        setBrowsingLanguage(null);
        if (track.embedded) {
            if (typeof props.onSubtitlesTrackSelected === 'function') {
                props.onSubtitlesTrackSelected(track);
            }
        } else {
            if (typeof props.onExtraSubtitlesTrackSelected === 'function') {
                props.onExtraSubtitlesTrackSelected(track);
            }
        }
    }, [props.onSubtitlesTrackSelected, props.onExtraSubtitlesTrackSelected]);
    const onSubtitlesDelayChanged = React.useCallback((value) => {
        if (typeof props.selectedExtraSubtitlesTrackId === 'string') {
            if (props.extraSubtitlesDelay !== null && !isNaN(props.extraSubtitlesDelay)) {
                if (typeof props.onExtraSubtitlesDelayChanged === 'function') {
                    const delay = Math.round(value * 1000);
                    props.onExtraSubtitlesDelayChanged(snapSubtitleDelay(delay, delay - props.extraSubtitlesDelay));
                }
            }
        }
    }, [props.selectedExtraSubtitlesTrackId, props.extraSubtitlesDelay, props.onExtraSubtitlesDelayChanged]);
    const onSubtitlesSizeChanged = React.useCallback((value) => {
        if (typeof props.selectedSubtitlesTrackId === 'string') {
            if (props.subtitlesSize !== null && !isNaN(props.subtitlesSize)) {
                if (typeof props.onSubtitlesSizeChanged === 'function') {
                    props.onSubtitlesSizeChanged(value);
                }
            }
        } else if (typeof props.selectedExtraSubtitlesTrackId === 'string') {
            if (props.extraSubtitlesSize !== null && !isNaN(props.extraSubtitlesSize)) {
                if (typeof props.onExtraSubtitlesSizeChanged === 'function') {
                    props.onExtraSubtitlesSizeChanged(value);
                }
            }
        }
    }, [props.selectedSubtitlesTrackId, props.selectedExtraSubtitlesTrackId, props.subtitlesSize, props.extraSubtitlesSize, props.onSubtitlesSizeChanged, props.onExtraSubtitlesSizeChanged]);
    const onSubtitlesOffsetChanged = React.useCallback((value) => {
        if (typeof props.selectedSubtitlesTrackId === 'string') {
            if (props.subtitlesOffset !== null && !isNaN(props.subtitlesOffset)) {
                if (typeof props.onSubtitlesOffsetChanged === 'function') {
                    props.onSubtitlesOffsetChanged(value);
                }
            }
        } else if (typeof props.selectedExtraSubtitlesTrackId === 'string') {
            if (props.extraSubtitlesOffset !== null && !isNaN(props.extraSubtitlesOffset)) {
                if (typeof props.onExtraSubtitlesOffsetChanged === 'function') {
                    props.onExtraSubtitlesOffsetChanged(value);
                }
            }
        }
    }, [props.selectedSubtitlesTrackId, props.selectedExtraSubtitlesTrackId, props.subtitlesOffset, props.extraSubtitlesOffset, props.onSubtitlesOffsetChanged, props.onExtraSubtitlesOffsetChanged]);
    const renderVariant = (track) => (
        <SubtitleVariant
            key={track.origin + ':' + track.id}
            track={track}
            selected={props.selectedSubtitlesTrackId === track.id || props.selectedExtraSubtitlesTrackId === track.id}
            loading={typeof props.loadingTrackId === 'string' && props.loadingTrackId === track.id}
            autoSyncStatus={!track.embedded && props.selectedExtraSubtitlesTrackId === track.id &&
                props.autoSyncStatus?.startsWith('Auto-synced') ? props.autoSyncStatus : null}
            onSelect={subtitlesTrackOnSelect}
        />
    );
    return (
        <div ref={ref} className={classnames(props.className, styles['subtitles-menu-container'])} onMouseDown={onMouseDown}>
            <div className={styles['languages-container']}>
                <div className={styles['languages-header']}>{t('PLAYER_SUBTITLES_LANGUAGES')}</div>
                <div className={styles['languages-list']}>
                    <Button title={t('OFF')} className={classnames(styles['language-option'], { 'selected': selectedSubtitlesLanguage === null })} onClick={subtitlesLanguageOnClick}>
                        <div className={styles['language-label']}>{t('OFF')}</div>
                        {
                            selectedSubtitlesLanguage === null ?
                                <div className={styles['icon']} />
                                :
                                null
                        }
                    </Button>
                    {subtitlesLanguages.map((lang, index) => (
                        <Button
                            key={index}
                            title={languages.label(lang)}
                            className={classnames(styles['language-option'], {
                                'selected': selectedSubtitlesLanguage === lang,
                                'browsing': displayLanguage === lang && selectedSubtitlesLanguage !== lang,
                            })}
                            data-lang={lang}
                            onClick={subtitlesLanguageOnClick}
                        >
                            <div className={styles['language-label']}>
                                {
                                    lang === 'local' ? t('LOCAL') : languages.label(lang) || lang
                                }
                            </div>
                            {
                                selectedSubtitlesLanguage === lang ?
                                    <div className={styles['icon']} />
                                    :
                                    null
                            }
                        </Button>
                    ))}
                </div>
            </div>
            <div className={styles['variants-container']}>
                <div className={styles['variants-header']}>{t('PLAYER_SUBTITLES_VARIANTS')}</div>
                {
                    subtitlesTracksForLanguage.length > 0 ?
                        <div ref={variantsListRef} className={styles['variants-list']}>
                            {subtitlesTracksForLanguage.map(renderVariant)}
                        </div>
                        :
                        <div className={styles['no-variants-container']}>
                            <div className={styles['no-variants-label']}>
                                {t('PLAYER_SUBTITLES_DISABLED')}
                            </div>
                        </div>
                }
            </div>
            <div className={styles['subtitles-settings-container']}>
                <div className={styles['settings-header']}>{t('PLAYER_SUBTITLES_SETTINGS')}</div>
                <div className={styles['settings-list']}>
                    <div className={styles['settings-section']}>
                        {
                            typeof props.selectedExtraSubtitlesTrackId === 'string'
                                && props.hasExtraSubtitlesPreview
                                && profile.hasPremium ?
                                <Button className={styles['button-container']} onClick={props.onOpenLiveSync}>{t('SUBTITLES_LIVE_SYNC_SHORT')}</Button>
                                :
                                <Stepper
                                    accelerate
                                    className={styles['stepper']}
                                    label={'DELAY'}
                                    value={props.extraSubtitlesDelay / 1000}
                                    unit={'s'}
                                    step={SUBTITLES_DELAY_STEP_MS / 1000}
                                    disabled={props.extraSubtitlesDelay === null}
                                    onChange={onSubtitlesDelayChanged}
                                />
                        }
                        <Stepper
                            className={styles['stepper']}
                            label={'SIZE'}
                            value={props.selectedSubtitlesTrackId ? props.subtitlesSize : props.selectedExtraSubtitlesTrackId ? props.extraSubtitlesSize : null}
                            unit={'%'}
                            step={25}
                            min={SUBTITLES_SIZES[0]}
                            max={SUBTITLES_SIZES[SUBTITLES_SIZES.length - 1]}
                            disabled={(props.assSubtitlesStylingActive && !props.canResizeNativeSubtitles) || (props.selectedSubtitlesTrackId && props.subtitlesSize === null) || (props.selectedExtraSubtitlesTrackId && props.extraSubtitlesSize === null)}
                            onChange={onSubtitlesSizeChanged}
                        />
                        <Stepper
                            className={styles['stepper']}
                            label={'PLAYER_SUBTITLES_VERTICAL_POSITION'}
                            value={props.selectedSubtitlesTrackId ? props.subtitlesOffset : props.selectedExtraSubtitlesTrackId ? props.extraSubtitlesOffset : null}
                            unit={'%'}
                            step={1}
                            min={0}
                            max={100}
                            disabled={props.assSubtitlesStylingActive || (props.selectedSubtitlesTrackId && props.subtitlesOffset === null) || (props.selectedExtraSubtitlesTrackId && props.extraSubtitlesOffset === null)}
                            onChange={onSubtitlesOffsetChanged}
                        />
                    </div>
                    <div className={styles['settings-section']}>
                        <SubtitleFontPicker />
                    </div>
                    {(props.canOverrideStyle || (props.autoSyncEnabled && props.selectedExtraSubtitlesTrackId) || (props.selectedExtraSubtitlesTrackId && props.autoSyncStatus && !props.autoSyncStatus.startsWith('Auto-synced'))) && (
                        <div className={styles['settings-actions']}>
                            {props.canOverrideStyle && (
                                <Button className={styles['button-container']} onClick={props.onToggleStyle}>
                                    {props.useOwnStyle ? t('NUVIO_RESTORE_SUB_STYLE', { defaultValue: 'Restore track style' }) : t('NUVIO_USE_SUB_STYLE', { defaultValue: 'Use my subtitle style' })}
                                </Button>
                            )}
                            {props.autoSyncEnabled && props.selectedExtraSubtitlesTrackId && (
                                <Button className={styles['button-container']} onClick={props.onAutoSyncRetry}>
                                    {t('NUVIO_RETRY_SUBTITLE_SYNC', { defaultValue: 'Sync subtitles again' })}
                                </Button>
                            )}
                            {props.selectedExtraSubtitlesTrackId && props.autoSyncStatus &&
                                !props.autoSyncStatus.startsWith('Auto-synced') && (
                                <small className={styles['sync-status']} role="status">{props.autoSyncStatus}</small>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}));

SubtitlesMenu.displayName = 'SubtitlesMenu';

SubtitlesMenu.propTypes = {
    className: PropTypes.string,
    subtitlesLanguage: PropTypes.string,
    interfaceLanguage: PropTypes.string,
    subtitlesTracks: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string.isRequired,
        lang: PropTypes.string.isRequired,
        origin: PropTypes.string.isRequired,
        ass: PropTypes.bool
    })),
    selectedSubtitlesTrackId: PropTypes.string,
    subtitlesOffset: PropTypes.number,
    subtitlesSize: PropTypes.number,
    extraSubtitlesTracks: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string.isRequired,
        lang: PropTypes.string.isRequired,
        origin: PropTypes.string.isRequired,
        label: PropTypes.string,
        url: PropTypes.string,
        embedded: PropTypes.bool,
        local: PropTypes.bool,
        exclusive: PropTypes.bool,
        ass: PropTypes.bool
    })),
    selectedExtraSubtitlesTrackId: PropTypes.string,
    extraSubtitlesOffset: PropTypes.number,
    extraSubtitlesDelay: PropTypes.number,
    extraSubtitlesSize: PropTypes.number,
    hasExtraSubtitlesPreview: PropTypes.bool,
    assSubtitlesStylingActive: PropTypes.bool,
    loadingTrackId: PropTypes.string,
    autoSyncStatus: PropTypes.string,
    autoSyncEnabled: PropTypes.bool,
    canOverrideStyle: PropTypes.bool,
    canResizeNativeSubtitles: PropTypes.bool,
    useOwnStyle: PropTypes.bool,
    onToggleStyle: PropTypes.func,
    onAutoSyncRetry: PropTypes.func,
    onSubtitlesTrackSelected: PropTypes.func,
    onExtraSubtitlesTrackSelected: PropTypes.func,
    onSubtitlesOffsetChanged: PropTypes.func,
    onSubtitlesSizeChanged: PropTypes.func,
    onExtraSubtitlesOffsetChanged: PropTypes.func,
    onExtraSubtitlesDelayChanged: PropTypes.func,
    onExtraSubtitlesSizeChanged: PropTypes.func,
    onOpenLiveSync: PropTypes.func,
};

module.exports = SubtitlesMenu;
