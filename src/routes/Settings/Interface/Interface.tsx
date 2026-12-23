import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Scale, MultiselectMenu, Toggle } from 'stremio/components';
import { getSettings, setSetting, subscribeSettings } from 'stremio/enhancements/config';
import {
    probeGamepadRumbleStatus,
    testGamepadRumble,
    type GamepadRumbleState,
} from 'stremio/enhancements/gamepadFeedback/gamepadFeedback';
import { Group, Row, RowButton } from '../components';
import useInterfaceOptions from './useInterfaceOptions';
import SpotlightSettings, { type SpotlightState } from './SpotlightSettings';
import Appearance from '../Appearance';

type Props = {
    profile: Profile,
    spotlight: SpotlightState,
};

const Interface = ({ profile, spotlight }: Props) => {
    const { t } = useTranslation();

    const {
        interfaceLanguageSelect,
        interfaceThemes,
        interfaceSize,
        hideSpoilersToggle,
        gamepadSupportToggle,
    } = useInterfaceOptions(profile);

    const [enhancedSettings, setEnhancedSettings] = useState(getSettings);
    const [rumbleState, setRumbleState] = useState<GamepadRumbleState>('none');
    useEffect(() => subscribeSettings(setEnhancedSettings), []);

    useEffect(() => {
        if (!profile.settings.gamepadSupport) return;
        const refresh = () => setRumbleState(probeGamepadRumbleStatus());
        refresh();
        const bridge = (window as unknown as {
            stremioLinux?: {
                on?: (name: string, cb: (payload: { state?: GamepadRumbleState }) => void) => void;
                off?: (name: string, cb: (payload: { state?: GamepadRumbleState }) => void) => void;
            };
        }).stremioLinux;
        const onStatus = (payload: { state?: GamepadRumbleState }) => {
            if (payload?.state === 'supported' || payload?.state === 'no-rumble' || payload?.state === 'none') {
                setRumbleState(payload.state);
            }
        };
        bridge?.on?.('gamepad-rumble-status', onStatus);
        window.addEventListener('gamepadconnected', refresh);
        window.addEventListener('gamepaddisconnected', refresh);
        return () => {
            bridge?.off?.('gamepad-rumble-status', onStatus);
            window.removeEventListener('gamepadconnected', refresh);
            window.removeEventListener('gamepaddisconnected', refresh);
        };
    }, [profile.settings.gamepadSupport]);

    const rumbleDescription =
        rumbleState === 'supported'
            ? t('ENHANCED_GAMEPAD_RUMBLE_READY', { defaultValue: 'Controller rumble ready' })
            : rumbleState === 'no-rumble'
                ? t('ENHANCED_GAMEPAD_RUMBLE_NONE', { defaultValue: 'Connected · No rumble (switch controller to XInput / PC mode)' })
                : t('ENHANCED_GAMEPAD_RUMBLE_DISCONNECTED', { defaultValue: 'No controller detected' });

    return (
        <React.Fragment>
            <Group title={t('SETTINGS_GROUP_LANGUAGE_DISPLAY')}>
                <Row rowId={'lang'} label={t('SETTINGS_UI_LANGUAGE')} control={'wide'}>
                    <MultiselectMenu className={'multiselect'} portal={true} {...interfaceLanguageSelect} />
                </Row>
                {
                    profile.hasPremium &&
                        <Row rowId={'theme'} label={t('THEME')} control={'wide'} supporters={true}>
                            <MultiselectMenu className={'multiselect'} portal={true} {...interfaceThemes} />
                        </Row>
                }
                <Row rowId={'zoom'} label={t('SETTINGS_UI_ZOOM')} control={'scale'} stackOnPhone={true}>
                    <Scale {...interfaceSize} />
                </Row>
            </Group>
            {
                profile.hasPremium &&
                    <Appearance profile={profile} />
            }
            <Group title={t('SETTINGS_SECTION_BOARD')}>
                <SpotlightSettings profile={profile} spotlight={spotlight} />
            </Group>
            <Group title={t('SETTINGS_GROUP_BEHAVIOR')}>
                <Row rowId={'blur'} label={t('SETTINGS_BLUR_UNWATCHED_IMAGE')}>
                    <Toggle aria-label={t('SETTINGS_BLUR_UNWATCHED_IMAGE')} {...hideSpoilersToggle} />
                </Row>
                <Row rowId={'gamepad'} label={t('SETTINGS_GAMEPAD')}>
                    <Toggle aria-label={t('SETTINGS_GAMEPAD')} {...gamepadSupportToggle} />
                </Row>
                {
                    profile.settings.gamepadSupport && (
                        <React.Fragment>
                            <Row
                                rowId={'gamepadSounds'}
                                label={t('ENHANCED_GAMEPAD_SOUNDS', { defaultValue: 'Controller navigation sounds' })}
                                description={t('ENHANCED_GAMEPAD_SOUNDS_DESC', { defaultValue: 'Play subtle console-style chimes only when navigating with a controller' })}
                            >
                                <Toggle
                                    aria-label={t('ENHANCED_GAMEPAD_SOUNDS', { defaultValue: 'Controller navigation sounds' })}
                                    checked={enhancedSettings.gamepadSounds}
                                    onClick={() => setSetting('gamepadSounds', !enhancedSettings.gamepadSounds)}
                                />
                            </Row>
                            <Row
                                rowId={'gamepadHaptics'}
                                label={t('ENHANCED_GAMEPAD_HAPTICS', { defaultValue: 'Controller haptic feedback' })}
                                description={t('ENHANCED_GAMEPAD_HAPTICS_DESC', { defaultValue: 'Soft rumble feedback when navigating menus, adjusting sliders, or holding fast playback' })}
                            >
                                <Toggle
                                    aria-label={t('ENHANCED_GAMEPAD_HAPTICS', { defaultValue: 'Controller haptic feedback' })}
                                    checked={enhancedSettings.gamepadHaptics}
                                    onClick={() => setSetting('gamepadHaptics', !enhancedSettings.gamepadHaptics)}
                                />
                            </Row>
                            <Row
                                rowId={'gamepadTestRumble'}
                                label={t('ENHANCED_GAMEPAD_TEST_RUMBLE', { defaultValue: 'Test controller vibration' })}
                                description={rumbleDescription}
                            >
                                <RowButton
                                    label={t('ENHANCED_GAMEPAD_TEST_RUMBLE_BTN', { defaultValue: 'Test vibration' })}
                                    onClick={testGamepadRumble}
                                />
                            </Row>
                        </React.Fragment>
                    )
                }
            </Group>
        </React.Fragment>
    );
};

export default Interface;
