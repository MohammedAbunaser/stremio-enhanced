// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const PropTypes = require('prop-types');
const classnames = require('classnames');
const { useTranslation } = require('react-i18next');
const { useCore } = require('stremio/core');
const { usePlatform, useProfile, useToast, useStreamingServer } = require('stremio/common');
const { default: ensureVideoDownloadUrl } = require('stremio/common/ensureVideoDownloadUrl');
const { default: usePlayOnDevice } = require('../usePlayOnDevice');
const { exportPlaybackTrace } = require('stremio/enhancements/playbackTrace');
const Option = require('./Option');
const styles = require('./styles');

const OptionsMenu = React.memo(React.forwardRef(({ className, stream, playbackDevices, extraSubtitlesTracks, selectedExtraSubtitlesTrackId, canMarkOpening, openingMarker, onOpeningMarker }, ref) => {
    const { t } = useTranslation();
    const core = useCore();
    const platform = usePlatform();
    const toast = useToast();
    const profile = useProfile();
    const streamingServer = useStreamingServer();
    const [markerTime, setMarkerTime] = React.useState('');
    const copyPlaybackTrace = () => {
        navigator.clipboard.writeText(exportPlaybackTrace()).then(
            () => toast.show({ type: 'success', title: 'Playback trace copied', timeout: 3000 }),
            () => toast.show({ type: 'error', title: 'Could not copy playback trace', timeout: 3000 }),
        );
    };
    const updateOpening = (action) => {
        const time = markerTime.trim() ? Number(markerTime) : undefined;
        const saved = onOpeningMarker(action, time);
        toast.show({
            type: saved ? 'success' : 'error',
            title: saved
                ? t('ENHANCED_OPENING_MARKER_UPDATED', { defaultValue: 'Opening marker updated' })
                : t('ENHANCED_OPENING_MARKER_INVALID', { defaultValue: 'Check the opening timestamps' }),
            timeout: 2500,
        });
        if (saved) setMarkerTime('');
    };
    const { streamingUrl, playOnDevice } = usePlayOnDevice(stream);
    const [downloadUrl, magnetUrl] = React.useMemo(() => {
        return stream !== null ?
            stream.deepLinks &&
            stream.deepLinks.externalPlayer &&
            [
                ensureVideoDownloadUrl(stream.deepLinks.externalPlayer.download, [
                    streamingServer.baseUrl,
                    streamingServer.remoteUrl,
                    streamingServer.selected?.transportUrl,
                ]),
                stream.deepLinks.externalPlayer.magnet,
            ]
            :
            [null, null];
    }, [stream, streamingServer.baseUrl, streamingServer.remoteUrl, streamingServer.selected?.transportUrl]);
    const externalDevices = React.useMemo(() => {
        return playbackDevices.filter(({ type }) => type === 'external');
    }, [playbackDevices]);

    const subtitlesTrackUrl = React.useMemo(() => {
        const track = extraSubtitlesTracks?.find(({ id }) => id === selectedExtraSubtitlesTrackId);
        return track?.fallbackUrl ?? track?.url ?? null;
    }, [extraSubtitlesTracks, selectedExtraSubtitlesTrackId]);

    const onCopyStreamButtonClick = React.useCallback(() => {
        if (streamingUrl || downloadUrl) {
            navigator.clipboard.writeText(streamingUrl || downloadUrl)
                .then(() => {
                    toast.show({
                        type: 'success',
                        title: 'Copied',
                        message: t('PLAYER_COPY_STREAM_SUCCESS'),
                        timeout: 3000
                    });
                })
                .catch((e) => {
                    console.error(e);
                    toast.show({
                        type: 'error',
                        title: t('ERROR'),
                        message: `${t('PLAYER_COPY_STREAM_ERROR')}: ${streamingUrl || downloadUrl}`,
                        timeout: 3000
                    });
                });
        }
    }, [streamingUrl, downloadUrl]);

    const onDownloadVideoButtonClick = React.useCallback(() => {
        if (profile.features.downloads && streamingServer.ipcKey !== null) {
            core.transport.dispatch({
                action: 'StreamingServer',
                args: {
                    action: 'AddDownload',
                    args: downloadUrl,
                }
            });
        } else {
            if (downloadUrl) {
                platform.openExternal(downloadUrl);
            }
        }
    }, [downloadUrl, profile.features.downloads, streamingServer.ipcKey]);

    const onCopyMagnetButtonClick = React.useCallback(() => {
        if (magnetUrl) {
            navigator.clipboard.writeText(magnetUrl)
                .then(() => {
                    toast.show({
                        type: 'success',
                        title: 'Copied',
                        message: t('PLAYER_COPY_MAGNET_LINK_SUCCESS'),
                        timeout: 3000
                    });
                })
                .catch((e) => {
                    console.error(e);
                    toast.show({
                        type: 'error',
                        title: t('Error'),
                        message: `${t('PLAYER_COPY_MAGNET_LINK_ERROR')}: ${magnetUrl}`,
                        timeout: 3000
                    });
                });
        }
    }, [magnetUrl]);

    const onDownloadSubtitlesClick = React.useCallback(() => {
        subtitlesTrackUrl && platform.openExternal(subtitlesTrackUrl);
    }, [subtitlesTrackUrl]);

    const onMouseDown = React.useCallback((event) => {
        event.nativeEvent.optionsMenuClosePrevented = true;
    }, []);

    return (
        <div ref={ref} className={classnames(className, styles['options-menu-container'])} onMouseDown={onMouseDown}>
            {
                streamingUrl || downloadUrl ?
                    <Option
                        icon={'link'}
                        label={t('CTX_COPY_STREAM_LINK')}
                        disabled={stream === null}
                        onClick={onCopyStreamButtonClick}
                    />
                    :
                    null
            }
            {
                magnetUrl ?
                    <Option
                        icon={'magnet-link'}
                        label={t('CTX_COPY_MAGNET_LINK')}
                        disabled={stream === null}
                        onClick={onCopyMagnetButtonClick}
                    />
                    :
                    null
            }
            {
                downloadUrl ?
                    <Option
                        icon={'download'}
                        label={t('CTX_DOWNLOAD_VIDEO')}
                        disabled={stream === null}
                        onClick={onDownloadVideoButtonClick}
                    />
                    :
                    null
            }
            {
                subtitlesTrackUrl ?
                    <Option
                        icon={'download'}
                        label={t('CTX_DOWNLOAD_SUBS')}
                        disabled={stream === null}
                        onClick={onDownloadSubtitlesClick}
                    />
                    :
                    null
            }
            {
                streamingUrl && externalDevices.map(({ id, name }) => (
                    <Option
                        key={id}
                        icon={'vlc'}
                        label={t('PLAYER_PLAY_IN', { device: name })}
                        deviceId={id}
                        disabled={stream === null}
                        onClick={playOnDevice}
                    />
                ))
            }
            <Option icon={'copy'} label="Copy playback trace" onClick={copyPlaybackTrace} />
            {canMarkOpening && (
                <div className={styles['opening-markers']}>
                    <input
                        aria-label={t('ENHANCED_OPENING_MARKER_TIME', { defaultValue: 'Opening marker time in milliseconds' })}
                        type="number"
                        min="0"
                        step="1"
                        placeholder={t('ENHANCED_OPENING_CURRENT_FRAME', { defaultValue: 'Current frame (ms)' })}
                        value={markerTime}
                        onChange={(event) => setMarkerTime(event.target.value)}
                    />
                    <button type="button" onClick={() => updateOpening('start')}>
                        {t('ENHANCED_MARK_OPENING_START', { defaultValue: 'Mark opening start' })}
                    </button>
                    <button type="button" disabled={openingMarker?.startMs === undefined} onClick={() => updateOpening('end')}>
                        {t('ENHANCED_MARK_OPENING_END', { defaultValue: 'Mark opening end' })}
                    </button>
                    {openingMarker && (
                        <button type="button" onClick={() => updateOpening('clear')}>
                            {t('ENHANCED_CLEAR_OPENING_MARKER', { defaultValue: 'Clear saved opening' })}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}));

OptionsMenu.propTypes = {
    className: PropTypes.string,
    stream: PropTypes.object,
    playbackDevices: PropTypes.array,
    extraSubtitlesTracks: PropTypes.array,
    selectedExtraSubtitlesTrackId: PropTypes.string,
    canMarkOpening: PropTypes.bool,
    openingMarker: PropTypes.object,
    onOpeningMarker: PropTypes.func,
};

module.exports = OptionsMenu;
