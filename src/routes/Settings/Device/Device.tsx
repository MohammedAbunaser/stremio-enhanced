// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useDiscord, usePlatform } from 'stremio/common';
import useToast from 'stremio/common/Toast/useToast';
import { MultiselectMenu, Toggle } from 'stremio/components';
import { Group, Row } from '../components';
import useDeviceOptions from './useDeviceOptions';
import styles from './Device.less';

type Props = {
    profile: Profile,
};

const Device = ({ profile }: Props) => {
    const { t } = useTranslation();
    const platform = usePlatform();
    const { shell } = platform;
    const discord = useDiscord();
    const toast = useToast();
    const { videoAdapters, videoAdapter, activeVideoAdapter } = shell.state;
    const automaticGpu = t('ENHANCED_VIDEO_GPU_AUTO', { defaultValue: 'Automatic' });
    const gpuOptions = [{ label: automaticGpu, value: '' }, ...videoAdapters.map((name) => ({ label: name, value: name }))];

    useEffect(() => {
        const onVideoAdapterSelected = ({ error }: { error: boolean }) => {
            if (error) {
                toast.show({ type: 'error', title: t('ENHANCED_VIDEO_GPU_SAVE_ERROR', { defaultValue: 'Could not save the video GPU preference' }), timeout: 4000 });
            }
        };
        shell.on('video-adapter-selected', onVideoAdapterSelected);
        return () => { shell.off('video-adapter-selected', onVideoAdapterSelected); };
    }, [shell.on, shell.off, toast, t]);

    const {
        surroundSoundToggle,
        audioPassthroughToggle,
        hardwareDecodingToggle,
        gpuVideoProcessingToggle,
        videoModeSelect,
        pauseOnMinimizeToggle,
        quitOnCloseToggle,
        escExitFullscreenToggle,
        discordRpcToggle,
        mpvConfigSelect,
    } = useDeviceOptions(profile);

    return (
        <React.Fragment>
            <Group title={t('PLAYBACK')}>
                <Row rowId={'surround'} label={t('SETTINGS_SURROUND_SOUND')}>
                    <Toggle aria-label={t('SETTINGS_SURROUND_SOUND')} {...surroundSoundToggle} />
                </Row>
                {
                    shell.active && shell.capabilities.audioPassthrough &&
                        <Row rowId={'passthrough'} label={t('SETTINGS_AUDIO_PASSTHROUGH')}>
                            <Toggle aria-label={t('SETTINGS_AUDIO_PASSTHROUGH')} {...audioPassthroughToggle} />
                        </Row>
                }
                {
                    shell.active &&
                        <Row rowId={'hwdec'} label={t('SETTINGS_HWDEC')}>
                            <Toggle aria-label={t('SETTINGS_HWDEC')} {...hardwareDecodingToggle} />
                        </Row>
                }
                {videoAdapters.length > 1 &&
                    <Row
                        rowId={'videoGpu'}
                        label={t('ENHANCED_VIDEO_GPU', { defaultValue: 'Video GPU' })}
                        description={videoAdapter !== activeVideoAdapter
                            ? t('ENHANCED_VIDEO_GPU_RESTART', { defaultValue: 'Quit Stremio_Enhanced from the tray and reopen it to apply this choice.' })
                            : t('ENHANCED_VIDEO_GPU_DESC', { defaultValue: 'Choose the GPU used for rendering and hardware decoding.' })}
                        control={'wide'}
                    >
                        <MultiselectMenu
                            className={'multiselect'}
                            portal={true}
                            options={gpuOptions}
                            value={videoAdapter}
                            onSelect={(adapter: string) => shell.send('select-video-adapter', adapter)}
                        />
                    </Row>
                }
                {
                    shell.active && shell.capabilities.gpuVideoProcessing &&
                        <Row rowId={'gpu'} label={t('SETTINGS_GPU_VIDEO_PROCESSING')}>
                            <Toggle aria-label={t('SETTINGS_GPU_VIDEO_PROCESSING')} {...gpuVideoProcessingToggle} />
                        </Row>
                }
                {
                    shell.active && platform.name === 'windows' &&
                        <Row rowId={'videoMode'} label={t('SETTINGS_VIDEO_MODE')} control={'wide'}>
                            <MultiselectMenu className={'multiselect'} portal={true} {...videoModeSelect} />
                        </Row>
                }
                {
                    shell.active &&
                        <Row rowId={'pause'} label={t('SETTINGS_PAUSE_MINIMIZED')}>
                            <Toggle aria-label={t('SETTINGS_PAUSE_MINIMIZED')} {...pauseOnMinimizeToggle} />
                        </Row>
                }
                {
                    mpvConfigSelect !== null &&
                        <Row rowId={'mpvConfig'} label={t('SETTINGS_MPV_CONFIG')} control={'wide'}>
                            <div className={styles['mpv-config-control']} title={mpvConfigSelect.title}>
                                <MultiselectMenu className={'multiselect'} portal={true} {...mpvConfigSelect} />
                            </div>
                        </Row>
                }
            </Group>
            {
                shell.active &&
                    <Group title={t('SETTINGS_GROUP_DESKTOP_APP')}>
                        <Row rowId={'quit'} label={t('SETTINGS_QUIT_ON_CLOSE')}>
                            <Toggle aria-label={t('SETTINGS_QUIT_ON_CLOSE')} {...quitOnCloseToggle} />
                        </Row>
                        <Row rowId={'esc'} label={t('SETTINGS_FULLSCREEN_EXIT')}>
                            <Toggle aria-label={t('SETTINGS_FULLSCREEN_EXIT')} {...escExitFullscreenToggle} />
                        </Row>
                        {
                            discord.available &&
                                <Row rowId={'discord'} label={t('SETTINGS_DISCORD')}>
                                    <Toggle aria-label={t('SETTINGS_DISCORD')} {...discordRpcToggle} />
                                </Row>
                        }
                    </Group>
            }
        </React.Fragment>
    );
};

export default Device;
