// Copyright (C) 2017-2026 Smart code 203358507

import { useEffect } from 'react';
import { useRouteActive } from 'stremio/common/useRouteFocused';
import { emitGamepadFeedback } from 'stremio/enhancements/gamepadFeedback/gamepadFeedback';
import { useGamepad } from '../GamepadContext';
import useFullscreen from 'stremio/common/Fullscreen';

const useHorizontalNavGamepadNavigation = (gamepadHandlerId: string, onGoBack?: () => void) => {
    const gamepad = useGamepad();
    const routeActive = useRouteActive();
    const [,,,toggleFullscreen] = useFullscreen();

    useEffect(() => {
        if (!routeActive) return;

        const goBack = () => {
            emitGamepadFeedback('back');
            const openDialog = document.querySelector<HTMLDialogElement>('dialog[open]');
            if (openDialog && typeof openDialog.close === 'function') {
                openDialog.close();
                return;
            }
            if (document.querySelector('[data-gamepad-popup="true"]')) {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
                return;
            }
            onGoBack?.();
        };

        const onFullscreen = toggleFullscreen as () => void;
        gamepad?.on('buttonY', gamepadHandlerId, onFullscreen);
        gamepad?.on('buttonB', gamepadHandlerId, goBack);

        return () => {
            gamepad?.off('buttonY', gamepadHandlerId, onFullscreen);
            gamepad?.off('buttonB', gamepadHandlerId, goBack);
        };
    }, [gamepad, gamepadHandlerId, onGoBack, toggleFullscreen, routeActive]);
};

export default useHorizontalNavGamepadNavigation;
