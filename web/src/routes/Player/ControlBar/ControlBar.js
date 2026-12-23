// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const PropTypes = require('prop-types');
const classnames = require('classnames');
const { default: Icon } = require('@stremio/stremio-icons/react');
const { Button } = require('stremio/components');
const { useServices } = require('stremio/services');
const SeekBar = require('./SeekBar');
const formatTime = require('./SeekBar/formatTime');
const VolumeSlider = require('./VolumeSlider');
const styles = require('./styles');
const { usePlatform, useBinaryState } = require('stremio/common');
const { default: getReleaseYear } = require('stremio/common/getReleaseYear');
const { t } = require('i18next');

const formatLiveDelay = (delay) => `−${formatTime(Math.max(0, delay)).replace(/^00:/, '').replace(/^0(?=\d:)/, '')}`;

const VIDEO_SCALE_ICONS = {
    contain: 'video-scale-fit',
    cover: 'video-scale-crop',
    fill: 'video-scale-stretch'
};

const ControlBar = React.forwardRef(({
    className,
    paused,
    time,
    duration,
    buffered,
    volume,
    muted,
    playbackSpeed,
    subtitlesTracks,
    audioTracks,
    metaItem,
    video,
    seriesInfo,
    title,
    nextVideo,
    stream,
    introOutro,
    timedMarkers,
    statisticsAvailable,
    onChangeSource,
    onPlayRequested,
    onPauseRequested,
    onNextVideoRequested,
    onMuteRequested,
    onUnmuteRequested,
    onVolumeChangeRequested,
    onSeekRequested,
    onToggleSubtitlesMenu,
    onToggleAudioMenu,
    onToggleSpeedMenu,
    onToggleSideDrawer,
    onToggleOptionsMenu,
    shellCastSupported,
    onToggleCastDevicesMenu,
    videoScale,
    videoScaleLabel,
    live,
    liveTiming,
    seekable,
    buffering,
    onVideoScaleChanged,
    onToggleStatisticsMenu,
    buttonsMenuOpen,
    onToggleButtonsMenu,
    onTouchEnd,
    ...props
}, ref) => {
    const { chromecast } = useServices();
    const platform = usePlatform();
    const [chromecastServiceActive, setChromecastServiceActive] = React.useState(() => chromecast.active);
    const [previewTime, setPreviewTime] = React.useState(null);
    const [remainingTimeMode, , , toggleRemainingTimeMode] = useBinaryState(false);

    const metaContent = metaItem?.content ?? (metaItem?.name ? metaItem : null);
    const activeVideo = React.useMemo(() => {
        if (video) {
            return video;
        }
        if (!Array.isArray(metaContent?.videos) || !seriesInfo) {
            return null;
        }
        if (typeof seriesInfo.season === 'number' && typeof seriesInfo.episode === 'number') {
            return metaContent.videos.find(
                (item) => item.season === seriesInfo.season && item.episode === seriesInfo.episode
            ) || null;
        }
        return null;
    }, [video, metaContent, seriesInfo]);

    const primaryTitle = React.useMemo(() => {
        const candidate = metaContent?.name || title || stream?.name || '';
        return typeof candidate === 'string' ? candidate.trim() : '';
    }, [metaContent, title, stream]);

    const episodeLine = React.useMemo(() => {
        const season = typeof activeVideo?.season === 'number' ? activeVideo.season : (typeof seriesInfo?.season === 'number' ? seriesInfo.season : null);
        const episode = typeof activeVideo?.episode === 'number' ? activeVideo.episode : (typeof seriesInfo?.episode === 'number' ? seriesInfo.episode : null);
        const episodeTitle = (typeof activeVideo?.title === 'string' && activeVideo.title.trim()) ||
            (typeof activeVideo?.name === 'string' && activeVideo.name.trim()) ||
            null;
        if (season !== null && episode !== null) {
            return episodeTitle && episodeTitle !== primaryTitle ?
                `S${season} E${episode} \u2022 ${episodeTitle}`
                :
                `S${season} E${episode}`;
        }
        if (episodeTitle && episodeTitle !== primaryTitle) {
            return episodeTitle;
        }
        return null;
    }, [activeVideo, seriesInfo, primaryTitle]);

    const yearLine = React.useMemo(() => {
        const directYear = getReleaseYear(activeVideo?.released) || getReleaseYear(metaContent?.released);
        if (directYear) {
            return directYear;
        }
        const releaseInfo = (typeof activeVideo?.releaseInfo === 'string' && activeVideo.releaseInfo.trim()) ||
            (typeof metaContent?.releaseInfo === 'string' && metaContent.releaseInfo.trim()) ||
            null;
        if (!releaseInfo) {
            return null;
        }
        const yearMatch = releaseInfo.match(/\b\d{4}\b/);
        return yearMatch ? yearMatch[0] : releaseInfo;
    }, [activeVideo, metaContent]);

    const liveMinimum = live && seekable ? liveTiming.start : 0;
    const liveMaximum = live ? (seekable ? liveTiming.end : 100) : duration;
    const seekDisabled = !seekable || !Number.isFinite(time) || !Number.isFinite(liveMaximum) || liveMaximum <= liveMinimum;
    const rawDisplayedTime = previewTime !== null ? previewTime : time;
    const behindLive = live && seekable && Number.isFinite(rawDisplayedTime) && liveMaximum - rawDisplayedTime > liveTiming.tolerance;
    const displayedTime = live && !behindLive ? liveMaximum : rawDisplayedTime;
    const displayedVolume = typeof volume === 'number' && Number.isFinite(volume) ? Math.round(muted ? 0 : volume) : null;

    const onGoLiveClick = React.useCallback(() => {
        if (seekDisabled) {
            return;
        }
        if (typeof onSeekRequested === 'function') {
            onSeekRequested(liveMaximum);
        }
        if (typeof onPlayRequested === 'function') {
            onPlayRequested();
        }
    }, [seekDisabled, liveMaximum, onSeekRequested, onPlayRequested]);
    const onSubtitlesButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.subtitlesMenuClosePrevented = true;
    }, []);
    const onAudioButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.audioMenuClosePrevented = true;
    }, []);
    const onSpeedButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.speedMenuClosePrevented = true;
    }, []);
    const onVideosButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.videosMenuClosePrevented = true;
    }, []);
    const onOptionsButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.optionsMenuClosePrevented = true;
    }, []);
    const onStatisticsButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.statisticsMenuClosePrevented = true;
    }, []);
    const onCastDevicesButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.castDevicesMenuClosePrevented = true;
    }, []);
    const onPlayPauseButtonMouseDown = React.useCallback((event) => {
        event.nativeEvent.liveSyncMenuClosePrevented = true;
    }, []);
    const onPlayPauseButtonClick = React.useCallback(() => {
        if (paused) {
            if (typeof onPlayRequested === 'function') {
                onPlayRequested();
            }
        } else {
            if (typeof onPauseRequested === 'function') {
                onPauseRequested();
            }
        }
    }, [paused, onPlayRequested, onPauseRequested]);
    const onNextVideoButtonClick = React.useCallback(() => {
        if (nextVideo !== null && typeof onNextVideoRequested === 'function') {
            onNextVideoRequested();
        }
    }, [nextVideo, onNextVideoRequested]);
    const onMuteButtonClick = React.useCallback(() => {
        if (muted) {
            if (typeof onUnmuteRequested === 'function') {
                onUnmuteRequested();
            }
        } else {
            if (typeof onMuteRequested === 'function') {
                onMuteRequested();
            }
        }
    }, [muted, onMuteRequested, onUnmuteRequested]);
    const castButtonDisabled = platform.shell.active ? !shellCastSupported : !chromecastServiceActive;
    const onChromecastButtonClick = React.useCallback(() => {
        if (platform.shell.active) {
            if (shellCastSupported && typeof onToggleCastDevicesMenu === 'function') {
                onToggleCastDevicesMenu();
            }
            return;
        }
        if (castButtonDisabled) {
            return;
        }
        chromecast.transport.requestSession();
    }, [castButtonDisabled, platform.shell.active, shellCastSupported, onToggleCastDevicesMenu]);
    React.useEffect(() => {
        const onStateChanged = () => {
            setChromecastServiceActive(chromecast.active);
        };
        chromecast.on('stateChanged', onStateChanged);
        return () => {
            chromecast.off('stateChanged', onStateChanged);
        };
    }, []);
    return (
        <div ref={ref} {...props} onTouchStart={props.onMouseOver} onTouchMove={props.onMouseMove} onTouchEnd={onTouchEnd} className={classnames(className, styles['control-bar-container'])}>
            {
                primaryTitle || episodeLine || yearLine ?
                    <div className={styles['meta-container']}>
                        {
                            primaryTitle ?
                                <div className={styles['meta-title']} title={primaryTitle}>{primaryTitle}</div>
                                :
                                null
                        }
                        {
                            episodeLine ?
                                <div className={styles['meta-subtitle']} title={episodeLine}>{episodeLine}</div>
                                :
                                null
                        }
                        {
                            yearLine ?
                                <div className={styles['meta-year']}>{yearLine}</div>
                                :
                                null
                        }
                    </div>
                    :
                    null
            }
            <SeekBar
                className={styles['seek-bar']}
                time={time}
                duration={duration}
                buffered={buffered}
                onSeekRequested={onSeekRequested}
                onPreviewTimeChange={setPreviewTime}
                introOutro={introOutro}
                timedMarkers={timedMarkers}
                live={live}
                liveTiming={liveTiming}
                seekable={seekable}
            />
            <div className={styles['control-bar-buttons-container']}>
                <Button className={classnames(styles['control-bar-button'], { 'disabled': typeof paused !== 'boolean' })} title={paused ? t('PLAYER_PLAY') : t('PLAYER_PAUSE')} tabIndex={-1} onMouseDown={onPlayPauseButtonMouseDown} onClick={onPlayPauseButtonClick}>
                    <Icon className={styles['icon']} name={typeof paused !== 'boolean' || paused ? 'play' : 'pause'} />
                </Button>
                {
                    nextVideo !== null ?
                        <Button className={classnames(styles['control-bar-button'])} title={t('PLAYER_NEXT_VIDEO')} tabIndex={-1} onClick={onNextVideoButtonClick}>
                            <Icon className={styles['icon']} name={'next'} />
                        </Button>
                        :
                        null
                }
                <Button className={classnames(styles['control-bar-button'], { 'disabled': typeof muted !== 'boolean' })} title={muted ? t('PLAYER_UNMUTE') : t('PLAYER_MUTE')} tabIndex={-1} onClick={onMuteButtonClick}>
                    <Icon
                        className={styles['icon']}
                        name={
                            (typeof muted === 'boolean' && muted) ? 'volume-mute' :
                                (volume === null || isNaN(volume)) ? 'volume-off' :
                                    volume === 0 ? 'volume-mute' :
                                        volume < 30 ? 'volume-low' :
                                            volume < 70 ? 'volume-medium' :
                                                'volume-high'
                        }
                    />
                </Button>
                {
                    !platform.isMobile ?
                        <React.Fragment>
                            <VolumeSlider
                                className={styles['volume-slider']}
                                volume={volume}
                                muted={muted}
                                onVolumeChangeRequested={onVolumeChangeRequested}
                            />
                            {
                                displayedVolume !== null ?
                                    <div className={classnames(styles['volume-percentage'], { [styles['muted']]: muted })}>
                                        {`${displayedVolume}%`}
                                    </div>
                                    :
                                    null
                            }
                        </React.Fragment>
                        : null
                }
                <div className={styles['spacing']} />
                {
                    live ?
                        <div className={styles['live-status']}>
                            {
                                behindLive ?
                                    <span className={styles['live-delay']}>{formatLiveDelay(liveMaximum - displayedTime)}</span>
                                    :
                                    <div className={classnames(styles['live-badge-layer'], { [styles['at-live']]: paused === false && !buffering })}>
                                        <div className={styles['live-badge-label']}>{t('PLAYER_LIVE')}</div>
                                    </div>
                            }
                            {
                                seekable && (behindLive || paused) ?
                                    <Button className={styles['go-live']} role={'button'} tabIndex={-1} onClick={onGoLiveClick}>
                                        {t('PLAYER_GO_LIVE', { defaultValue: 'Go live' })}
                                    </Button>
                                    :
                                    null
                            }
                        </div>
                        :
                        <Button className={styles['time-button']} onClick={toggleRemainingTimeMode} tabIndex={-1}>
                            <span className={styles['time-current']}>{formatTime(displayedTime)}</span>
                            <span className={styles['time-separator']}>/</span>
                            <span className={styles['time-duration']}>
                                {
                                    remainingTimeMode && duration !== null && !isNaN(duration) ?
                                        formatTime((duration - displayedTime) / (playbackSpeed || 1), '-')
                                        :
                                        formatTime(duration)
                                }
                            </span>
                        </Button>
                }
                <Button className={styles['control-bar-buttons-menu-button']} tabIndex={-1} onClick={onToggleButtonsMenu}>
                    <Icon className={styles['icon']} name={'more-vertical'} />
                </Button>
                <div className={classnames(styles['control-bar-buttons-menu-container'], { 'open': buttonsMenuOpen })}>
                    {
                        statisticsAvailable &&
                            <Button className={styles['control-bar-button']} tabIndex={-1} onMouseDown={onStatisticsButtonMouseDown} onClick={onToggleStatisticsMenu}>
                                <Icon className={styles['icon']} name={'network'} />
                            </Button>
                    }
                    <Button className={classnames(styles['control-bar-button'], { 'disabled': playbackSpeed === null })} tabIndex={-1} onMouseDown={onSpeedButtonMouseDown} onClick={onToggleSpeedMenu}>
                        <Icon className={styles['icon']} name={'speed'} />
                    </Button>
                    <Button className={classnames(styles['control-bar-button'], { 'disabled': castButtonDisabled })} tabIndex={-1} onMouseDown={onCastDevicesButtonMouseDown} onClick={onChromecastButtonClick}>
                        <Icon className={styles['icon']} name={'cast'} />
                    </Button>
                    <Button className={classnames(styles['control-bar-button'], { 'disabled': !Array.isArray(subtitlesTracks) || subtitlesTracks.length === 0 })} tabIndex={-1} onMouseDown={onSubtitlesButtonMouseDown} onClick={onToggleSubtitlesMenu}>
                        <Icon className={styles['icon']} name={'subtitles'} />
                    </Button>
                    <Button className={classnames(styles['control-bar-button'], { 'disabled': !Array.isArray(audioTracks) || audioTracks.length === 0 })} tabIndex={-1} onMouseDown={onAudioButtonMouseDown} onClick={onToggleAudioMenu}>
                        <Icon className={styles['icon']} name={'audio-tracks'} />
                    </Button>
                    {
                        metaItem?.content?.videos?.length > 0 ?
                            <Button className={styles['control-bar-button']} tabIndex={-1} onMouseDown={onVideosButtonMouseDown} onClick={onToggleSideDrawer}>
                                <Icon className={styles['icon']} name={'episodes'} />
                            </Button>
                            :
                            null
                    }
                    <Button className={classnames(styles['control-bar-button'], { 'disabled': videoScale === null })} title={videoScaleLabel} tabIndex={-1} onClick={onVideoScaleChanged}>
                        <Icon className={styles['icon']} name={VIDEO_SCALE_ICONS[videoScale || 'contain']} />
                    </Button>
                    {typeof onChangeSource === 'function' && (
                        <Button
                            className={styles['control-bar-button']}
                            title={t('ENHANCED_CHANGE_SOURCE', { defaultValue: 'Change source' })}
                            aria-label={t('ENHANCED_CHANGE_SOURCE', { defaultValue: 'Change source' })}
                            aria-haspopup={'dialog'}
                            role={'button'}
                            onClick={onChangeSource}
                        >
                            <Icon className={styles['icon']} name={'link'} />
                        </Button>
                    )}
                    <Button className={classnames(styles['control-bar-button'], { 'disabled': !stream })} tabIndex={-1} onMouseDown={onOptionsButtonMouseDown} onClick={onToggleOptionsMenu}>
                        <Icon className={styles['icon']} name={'more-horizontal'} />
                    </Button>
                </div>
            </div>
        </div>
    );
});

ControlBar.propTypes = {
    className: PropTypes.string,
    paused: PropTypes.bool,
    time: PropTypes.number,
    duration: PropTypes.number,
    buffered: PropTypes.number,
    volume: PropTypes.number,
    muted: PropTypes.bool,
    playbackSpeed: PropTypes.number,
    videoScale: PropTypes.string,
    videoScaleLabel: PropTypes.string,
    live: PropTypes.bool,
    liveTiming: PropTypes.object,
    seekable: PropTypes.bool,
    buffering: PropTypes.bool,
    onVideoScaleChanged: PropTypes.func,
    subtitlesTracks: PropTypes.array,
    audioTracks: PropTypes.array,
    metaItem: PropTypes.object,
    video: PropTypes.object,
    seriesInfo: PropTypes.shape({
        season: PropTypes.number,
        episode: PropTypes.number,
    }),
    title: PropTypes.string,
    nextVideo: PropTypes.object,
    stream: PropTypes.object,
    timedMarkers: PropTypes.arrayOf(PropTypes.number),
    introOutro: PropTypes.shape({
        intro: PropTypes.shape({
            from: PropTypes.number,
            to: PropTypes.number,
        }),
        outro: PropTypes.number,
    }),
    statisticsAvailable: PropTypes.bool,
    onPlayRequested: PropTypes.func,
    onPauseRequested: PropTypes.func,
    onNextVideoRequested: PropTypes.func,
    onMuteRequested: PropTypes.func,
    onUnmuteRequested: PropTypes.func,
    onVolumeChangeRequested: PropTypes.func,
    onSeekRequested: PropTypes.func,
    onToggleSubtitlesMenu: PropTypes.func,
    onToggleAudioMenu: PropTypes.func,
    onToggleSpeedMenu: PropTypes.func,
    onToggleSideDrawer: PropTypes.func,
    onToggleOptionsMenu: PropTypes.func,
    shellCastSupported: PropTypes.bool,
    onToggleCastDevicesMenu: PropTypes.func,
    onToggleStatisticsMenu: PropTypes.func,
    onChangeSource: PropTypes.func,
    buttonsMenuOpen: PropTypes.bool,
    onToggleButtonsMenu: PropTypes.func,
    onMouseOver: PropTypes.func,
    onMouseMove: PropTypes.func,
    onTouchEnd: PropTypes.func,
};

module.exports = ControlBar;
