// Copyright (C) 2017-2026 Smart code 203358507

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
const {
    formatSubtitleName,
    groupAndSortMenuSubtitles,
    pickPreferredTrackForLanguage,
} = require('stremio/enhancements/subtitleFilter/subtitleCatalog');
const { isDualSubtitleTrackSupported } = require('stremio/enhancements/dualSubtitles/useDualSubtitle');
const { snapSubtitleDelay, SUBTITLES_DELAY_STEP_MS } = require('../subtitleDelay');

const formatSlotSummary = (track) => {
    if (!track) return t('OFF', { defaultValue: 'Off' });
    const langLabel = track.lang === 'local'
        ? t('LOCAL')
        : (languages.label(track.lang) || track.lang || 'Unknown');
    let detail = '';
    if (track.embedded) {
        if (track.label && track.label !== track.lang) {
            detail = track.label;
        } else {
            detail = t('EMBEDDED', { defaultValue: 'Embedded' });
        }
    } else if (track.label && !track.label.startsWith('http')) {
        detail = formatSubtitleName(track.label).primary || track.label;
    } else if (track.origin) {
        detail = t(track.origin);
    }
    if (detail && detail.toLowerCase() !== String(langLabel).toLowerCase()) {
        return `${langLabel} · ${detail}`;
    }
    return String(langLabel);
};

const SubtitlesMenu = React.memo(React.forwardRef((props, ref) => {
    const profile = useProfile();

    const [activeSlot, setActiveSlot] = React.useState('primary');
    const [browsingLanguage, setBrowsingLanguage] = React.useState(null);
    const variantsListRef = React.useRef(null);

    const dualSupported = typeof props.onSecondarySubtitleTrackChanged === 'function';
    const isDualMode = dualSupported && activeSlot === 'dual';

    const dualEmbeddedTracks = React.useMemo(
        () => (Array.isArray(props.subtitlesTracks) ? props.subtitlesTracks.filter(isDualSubtitleTrackSupported) : []),
        [props.subtitlesTracks],
    );
    const dualExtraTracks = React.useMemo(
        () => (Array.isArray(props.extraSubtitlesTracks) ? props.extraSubtitlesTracks.filter(isDualSubtitleTrackSupported) : []),
        [props.extraSubtitlesTracks],
    );

    const dualSelectedIsEmbedded = React.useMemo(
        () => Boolean(props.secondarySubtitleTrackId && dualEmbeddedTracks.some((track) => track.id === props.secondarySubtitleTrackId)),
        [props.secondarySubtitleTrackId, dualEmbeddedTracks],
    );

    const primaryCatalog = React.useMemo(() => groupAndSortMenuSubtitles({
        subtitlesTracks: props.subtitlesTracks,
        extraSubtitlesTracks: props.extraSubtitlesTracks,
        selectedSubtitlesTrackId: props.selectedSubtitlesTrackId,
        selectedExtraSubtitlesTrackId: props.selectedExtraSubtitlesTrackId,
        subtitlesLanguage: props.subtitlesLanguage,
        interfaceLanguage: props.interfaceLanguage,
        defaultLanguage: DEFAULT_SUBTITLES_LANGUAGE,
        localLanguage: LOCAL_SUBTITLES_LANGUAGE,
        browsingLanguage: !isDualMode ? browsingLanguage : null,
        toCode: languages.toCode,
    }), [
        props.subtitlesTracks,
        props.extraSubtitlesTracks,
        props.selectedSubtitlesTrackId,
        props.selectedExtraSubtitlesTrackId,
        props.subtitlesLanguage,
        props.interfaceLanguage,
        isDualMode,
        browsingLanguage,
    ]);

    const dualCatalog = React.useMemo(() => groupAndSortMenuSubtitles({
        subtitlesTracks: dualEmbeddedTracks,
        extraSubtitlesTracks: dualExtraTracks,
        selectedSubtitlesTrackId: dualSelectedIsEmbedded ? props.secondarySubtitleTrackId : null,
        selectedExtraSubtitlesTrackId: !dualSelectedIsEmbedded ? props.secondarySubtitleTrackId : null,
        subtitlesLanguage: props.subtitlesLanguage,
        interfaceLanguage: props.interfaceLanguage,
        defaultLanguage: DEFAULT_SUBTITLES_LANGUAGE,
        localLanguage: LOCAL_SUBTITLES_LANGUAGE,
        browsingLanguage: isDualMode ? browsingLanguage : null,
        toCode: languages.toCode,
    }), [
        dualEmbeddedTracks,
        dualExtraTracks,
        dualSelectedIsEmbedded,
        props.secondarySubtitleTrackId,
        props.subtitlesLanguage,
        props.interfaceLanguage,
        isDualMode,
        browsingLanguage,
    ]);

    const activeCatalog = isDualMode ? dualCatalog : primaryCatalog;
    const {
        allSubtitles,
        languages: subtitlesLanguages,
        selectedLanguage: selectedSubtitlesLanguage,
        tracksForLanguage: subtitlesTracksForLanguage,
    } = activeCatalog;

    const primaryActiveTrack = React.useMemo(() => {
        const activeId = props.selectedSubtitlesTrackId || props.selectedExtraSubtitlesTrackId;
        if (!activeId) return null;
        return primaryCatalog.allSubtitles.find((track) => track.id === activeId) ?? null;
    }, [primaryCatalog.allSubtitles, props.selectedSubtitlesTrackId, props.selectedExtraSubtitlesTrackId]);

    const dualActiveTrack = React.useMemo(() => {
        if (!props.secondarySubtitleTrackId) return null;
        return dualCatalog.allSubtitles.find((track) => track.id === props.secondarySubtitleTrackId) ?? null;
    }, [dualCatalog.allSubtitles, props.secondarySubtitleTrackId]);

    const canSwapSlots = Boolean(
        typeof props.onSwapPrimaryAndDual === 'function' &&
        primaryActiveTrack &&
        dualActiveTrack &&
        isDualSubtitleTrackSupported(primaryActiveTrack),
    );

    const displayLanguage = browsingLanguage ?? selectedSubtitlesLanguage;

    React.useEffect(() => {
        if (selectedSubtitlesLanguage) {
            setBrowsingLanguage(null);
        }
    }, [selectedSubtitlesLanguage, activeSlot]);

    React.useEffect(() => {
        if (variantsListRef.current) {
            variantsListRef.current.scrollTop = 0;
        }
    }, [displayLanguage, activeSlot]);

    const onMouseDown = React.useCallback((event) => {
        event.nativeEvent.subtitlesMenuClosePrevented = true;
    }, []);

    const switchSlot = React.useCallback((slot) => {
        setActiveSlot(slot);
        setBrowsingLanguage(null);
    }, []);

    const onClearDualClick = React.useCallback((event) => {
        event.stopPropagation();
        event.preventDefault();
        if (typeof props.onSecondarySubtitleTrackChanged === 'function') {
            props.onSecondarySubtitleTrackChanged(null);
        }
    }, [props.onSecondarySubtitleTrackChanged]);

    const onClearDualKeyDown = React.useCallback((event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            onClearDualClick(event);
        }
    }, [onClearDualClick]);

    const subtitlesLanguageOnClick = React.useCallback((event) => {
        const language = event.currentTarget.dataset.lang;
        setBrowsingLanguage(language || null);

        if (isDualMode) {
            if (!language) {
                if (typeof props.onSecondarySubtitleTrackChanged === 'function') {
                    props.onSecondarySubtitleTrackChanged(null);
                }
                return;
            }
            const primaryId = props.selectedSubtitlesTrackId || props.selectedExtraSubtitlesTrackId;
            const nonPrimaryPool = allSubtitles.filter((track) => track.id !== primaryId);
            const track = pickPreferredTrackForLanguage(nonPrimaryPool, language)
                ?? pickPreferredTrackForLanguage(allSubtitles, language);
            if (!track) return;
            if (typeof props.onSecondarySubtitleTrackChanged === 'function') {
                props.onSecondarySubtitleTrackChanged(track.id);
            }
            return;
        }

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
    }, [
        isDualMode,
        allSubtitles,
        props.selectedSubtitlesTrackId,
        props.selectedExtraSubtitlesTrackId,
        props.onSubtitlesTrackSelected,
        props.onExtraSubtitlesTrackSelected,
        props.onSecondarySubtitleTrackChanged,
    ]);

    const subtitlesTrackOnSelect = React.useCallback((track) => {
        setBrowsingLanguage(null);
        if (isDualMode) {
            if (typeof props.onSecondarySubtitleTrackChanged === 'function') {
                props.onSecondarySubtitleTrackChanged(track.id);
            }
            return;
        }
        if (track.embedded) {
            if (typeof props.onSubtitlesTrackSelected === 'function') {
                props.onSubtitlesTrackSelected(track);
            }
        } else {
            if (typeof props.onExtraSubtitlesTrackSelected === 'function') {
                props.onExtraSubtitlesTrackSelected(track);
            }
        }
    }, [
        isDualMode,
        props.onSubtitlesTrackSelected,
        props.onExtraSubtitlesTrackSelected,
        props.onSecondarySubtitleTrackChanged,
    ]);

    const onQuickToggleSecondary = React.useCallback((track) => {
        if (typeof props.onSecondarySubtitleTrackChanged !== 'function') return;
        const nextId = props.secondarySubtitleTrackId === track.id ? null : track.id;
        props.onSecondarySubtitleTrackChanged(nextId);
    }, [props.secondarySubtitleTrackId, props.onSecondarySubtitleTrackChanged]);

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

    const onDualDelayChanged = React.useCallback((value) => {
        if (typeof props.onSecondarySubtitleDelayChanged === 'function') {
            props.onSecondarySubtitleDelayChanged(Math.round(value * 1000));
        }
    }, [props.onSecondarySubtitleDelayChanged]);

    const renderVariant = (track) => {
        const isPrimarySelected = props.selectedSubtitlesTrackId === track.id || props.selectedExtraSubtitlesTrackId === track.id;
        const isSecondarySelected = props.secondarySubtitleTrackId === track.id;
        return (
            <SubtitleVariant
                key={track.origin + ':' + track.id}
                track={track}
                selected={isDualMode ? isSecondarySelected : isPrimarySelected}
                dualMode={isDualMode}
                primaryBadge={isDualMode && isPrimarySelected}
                secondarySelected={isSecondarySelected}
                canSelectSecondary={dualSupported && isDualSubtitleTrackSupported(track)}
                loading={isDualMode
                    ? Boolean(props.secondarySubtitleLoading && isSecondarySelected)
                    : (typeof props.loadingTrackId === 'string' && props.loadingTrackId === track.id)}
                autoSyncStatus={isDualMode
                    ? (isSecondarySelected && props.secondarySubtitleStatus?.startsWith('Auto-synced') ? props.secondarySubtitleStatus : null)
                    : (!track.embedded && props.selectedExtraSubtitlesTrackId === track.id &&
                        props.autoSyncStatus?.startsWith('Auto-synced') ? props.autoSyncStatus : null)}
                onSelect={subtitlesTrackOnSelect}
                onSelectSecondary={dualSupported ? onQuickToggleSecondary : undefined}
            />
        );
    };

    const hasDualTracks = dualEmbeddedTracks.length > 0 || dualExtraTracks.length > 0;

    return (
        <div ref={ref} className={classnames(props.className, styles['subtitles-menu-container'])} onMouseDown={onMouseDown}>
            {dualSupported && (
                <div className={styles['slot-bar']} role={'tablist'} aria-label={t('ENHANCED_SUBTITLE_SLOTS', { defaultValue: 'Subtitle slots' })}>
                    <Button
                        role={'tab'}
                        aria-selected={!isDualMode}
                        className={classnames(styles['slot-tab'], {
                            [styles['active']]: !isDualMode,
                        })}
                        onClick={() => switchSlot('primary')}
                    >
                        <span className={styles['slot-badge-primary']}>1</span>
                        <div className={styles['slot-meta']}>
                            <div className={styles['slot-title']}>{t('ENHANCED_PRIMARY_SUBTITLE_SHORT', { defaultValue: 'Primary' })}</div>
                            <div className={styles['slot-summary']}>{formatSlotSummary(primaryActiveTrack)}</div>
                        </div>
                    </Button>
                    <Button
                        className={styles['slot-swap-button']}
                        title={t('ENHANCED_SWAP_SUBTITLES', { defaultValue: 'Swap Primary & Dual' })}
                        disabled={!canSwapSlots}
                        onClick={props.onSwapPrimaryAndDual}
                    >
                        ⇄
                    </Button>
                    <Button
                        role={'tab'}
                        aria-selected={isDualMode}
                        className={classnames(styles['slot-tab'], styles['slot-tab-dual'], {
                            [styles['active']]: isDualMode,
                            [styles['has-track']]: Boolean(dualActiveTrack),
                        })}
                        onClick={() => switchSlot('dual')}
                    >
                        <span className={styles['slot-badge-dual']}>2</span>
                        <div className={styles['slot-meta']}>
                            <div className={styles['slot-title']}>
                                {t('ENHANCED_DUAL_SUBTITLE_SHORT', { defaultValue: 'Dual (Top)' })}
                                {props.secondarySubtitleLoading && <span className={styles['slot-loading-dot']} aria-hidden={'true'} />}
                            </div>
                            <div className={styles['slot-summary']}>{formatSlotSummary(dualActiveTrack)}</div>
                        </div>
                        {dualActiveTrack && (
                            <span
                                role={'button'}
                                tabIndex={0}
                                className={styles['slot-clear-button']}
                                title={t('ENHANCED_DISABLE_DUAL_SUBTITLE', { defaultValue: 'Turn off Dual subtitle' })}
                                onClick={onClearDualClick}
                                onKeyDown={onClearDualKeyDown}
                            >
                                ✕
                            </span>
                        )}
                    </Button>
                </div>
            )}
            <div className={styles['menu-columns']}>
                <div className={styles['languages-container']}>
                    <div className={styles['languages-header']}>
                        {isDualMode
                            ? t('ENHANCED_DUAL_LANGUAGES', { defaultValue: 'Dual Languages' })
                            : t('PLAYER_SUBTITLES_LANGUAGES')}
                    </div>
                    <div className={styles['languages-list']}>
                        <Button
                            title={t('OFF')}
                            className={classnames(styles['language-option'], {
                                'selected': selectedSubtitlesLanguage === null,
                                [styles['dual-selected']]: isDualMode && selectedSubtitlesLanguage === null,
                            })}
                            onClick={subtitlesLanguageOnClick}
                        >
                            <div className={styles['language-label']}>{t('OFF')}</div>
                            {selectedSubtitlesLanguage === null ? (
                                <div className={classnames(styles['icon'], { [styles['dual-icon']]: isDualMode })} />
                            ) : null}
                        </Button>
                        {subtitlesLanguages.map((lang, index) => {
                            const isPrimaryLang = primaryCatalog.selectedLanguage === lang;
                            const isDualLang = dualCatalog.selectedLanguage === lang;
                            const isSelected = selectedSubtitlesLanguage === lang;
                            return (
                                <Button
                                    key={index}
                                    title={languages.label(lang)}
                                    className={classnames(styles['language-option'], {
                                        'selected': isSelected,
                                        [styles['dual-selected']]: isDualMode && isSelected,
                                        'browsing': displayLanguage === lang && !isSelected,
                                    })}
                                    data-lang={lang}
                                    onClick={subtitlesLanguageOnClick}
                                >
                                    <div className={styles['language-label']}>
                                        {lang === 'local' ? t('LOCAL') : languages.label(lang) || lang}
                                    </div>
                                    <div className={styles['language-indicators']}>
                                        {isPrimaryLang && (
                                            <span
                                                className={styles['lang-pill-primary']}
                                                title={t('ENHANCED_PRIMARY_SUBTITLE', { defaultValue: 'Primary subtitle' })}
                                            >
                                                1
                                            </span>
                                        )}
                                        {isDualLang && (
                                            <span
                                                className={styles['lang-pill-dual']}
                                                title={t('ENHANCED_DUAL_SUBTITLE_SHORT', { defaultValue: 'Dual (Top)' })}
                                            >
                                                2
                                            </span>
                                        )}
                                    </div>
                                </Button>
                            );
                        })}
                    </div>
                </div>
                <div className={styles['variants-container']}>
                    <div className={styles['variants-header']}>
                        <span>
                            {isDualMode
                                ? t('ENHANCED_DUAL_VARIANTS', { defaultValue: 'Dual Variants' })
                                : t('PLAYER_SUBTITLES_VARIANTS')}
                        </span>
                        {!isDualMode && dualSupported && hasDualTracks && (
                            <span className={styles['variants-hint']}>
                                {t('ENHANCED_DUAL_HINT', { defaultValue: 'Hover +2 for Dual' })}
                            </span>
                        )}
                    </div>
                    {
                        subtitlesTracksForLanguage.length > 0 ?
                            <div ref={variantsListRef} className={styles['variants-list']}>
                                {subtitlesTracksForLanguage.map(renderVariant)}
                            </div>
                            :
                            <div className={styles['no-variants-container']}>
                                <div className={styles['no-variants-label']}>
                                    {isDualMode
                                        ? t('ENHANCED_DUAL_DISABLED_HINT', { defaultValue: 'Pick a language to add a second subtitle at the top' })
                                        : t('PLAYER_SUBTITLES_DISABLED')}
                                </div>
                            </div>
                    }
                </div>
                <div className={styles['subtitles-settings-container']}>
                    <div className={styles['settings-header']}>
                        {isDualMode
                            ? t('ENHANCED_DUAL_SETTINGS', { defaultValue: 'Dual Settings' })
                            : t('PLAYER_SUBTITLES_SETTINGS')}
                    </div>
                    {isDualMode ? (
                        <div className={styles['settings-list']}>
                            <div className={styles['settings-section']}>
                                <Stepper
                                    accelerate
                                    className={styles['stepper']}
                                    label={'DELAY'}
                                    value={Math.round(((props.secondarySubtitleDelayMs ?? 0) / 1000) * 100) / 100}
                                    unit={'s'}
                                    step={SUBTITLES_DELAY_STEP_MS / 1000}
                                    disabled={!dualActiveTrack}
                                    onChange={onDualDelayChanged}
                                />
                                <Stepper
                                    className={styles['stepper']}
                                    label={'SIZE'}
                                    value={props.secondarySubtitleSizePercent ?? 85}
                                    unit={'%'}
                                    step={5}
                                    min={50}
                                    max={140}
                                    disabled={!dualActiveTrack}
                                    onChange={props.onSecondarySubtitleSizeChanged}
                                />
                                <Stepper
                                    className={styles['stepper']}
                                    label={'TOP POSITION'}
                                    value={props.secondarySubtitleOffset ?? 4}
                                    unit={'%'}
                                    step={1}
                                    min={1}
                                    max={35}
                                    disabled={!dualActiveTrack}
                                    onChange={props.onSecondarySubtitleOffsetChanged}
                                />
                            </div>
                            {dualActiveTrack && props.secondarySubtitleStatus && (
                                <div className={styles['settings-section']}>
                                    <div className={styles['dual-status-row']} role={'status'}>
                                        <span className={styles['dual-status-dot']} />
                                        <span>{props.secondarySubtitleStatus}</span>
                                    </div>
                                </div>
                            )}
                            <div className={styles['settings-actions']}>
                                {canSwapSlots && (
                                    <Button className={styles['button-container']} onClick={props.onSwapPrimaryAndDual}>
                                        {t('ENHANCED_SWAP_SUBTITLES', { defaultValue: 'Swap Primary & Dual' })}
                                    </Button>
                                )}
                                {dualActiveTrack && (
                                    <Button
                                        className={styles['button-container']}
                                        onClick={() => props.onSecondarySubtitleTrackChanged(null)}
                                    >
                                        {t('ENHANCED_DISABLE_DUAL_SUBTITLE', { defaultValue: 'Turn off Dual subtitle' })}
                                    </Button>
                                )}
                                <small className={styles['sync-status']}>
                                    {t('ENHANCED_DUAL_EMBEDDED_NOTE', { defaultValue: 'Supports both embedded tracks (in sync) and external subtitles.' })}
                                </small>
                            </div>
                        </div>
                    ) : (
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
                                            {props.useOwnStyle ? t('ENHANCED_RESTORE_SUB_STYLE', { defaultValue: 'Restore track style' }) : t('ENHANCED_USE_SUB_STYLE', { defaultValue: 'Use my subtitle style' })}
                                        </Button>
                                    )}
                                    {props.autoSyncEnabled && props.selectedExtraSubtitlesTrackId && (
                                        <Button className={styles['button-container']} onClick={props.onAutoSyncRetry}>
                                            {t('ENHANCED_RETRY_SUBTITLE_SYNC', { defaultValue: 'Sync subtitles again' })}
                                        </Button>
                                    )}
                                    {props.selectedExtraSubtitlesTrackId && props.autoSyncStatus &&
                                        !props.autoSyncStatus.startsWith('Auto-synced') && (
                                        <small className={styles['sync-status']} role="status">{props.autoSyncStatus}</small>
                                    )}
                                </div>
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
    secondarySubtitleTrackId: PropTypes.string,
    secondarySubtitleStatus: PropTypes.string,
    secondarySubtitleLoading: PropTypes.bool,
    secondarySubtitleDelayMs: PropTypes.number,
    secondarySubtitleSizePercent: PropTypes.number,
    secondarySubtitleOffset: PropTypes.number,
    onSecondarySubtitleTrackChanged: PropTypes.func,
    onSecondarySubtitleDelayChanged: PropTypes.func,
    onSecondarySubtitleSizeChanged: PropTypes.func,
    onSecondarySubtitleOffsetChanged: PropTypes.func,
    onSwapPrimaryAndDual: PropTypes.func,
    onExtraSubtitlesDelayChanged: PropTypes.func,
    onExtraSubtitlesSizeChanged: PropTypes.func,
    onOpenLiveSync: PropTypes.func,
};

module.exports = SubtitlesMenu;
