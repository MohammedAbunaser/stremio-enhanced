// Copyright (C) 2017-2026 Smart code 203358507

import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import useRouteFocused from 'stremio/common/useRouteFocused';
import { emitGamepadFeedback } from 'stremio/enhancements/gamepadFeedback/gamepadFeedback';
import { useGamepad } from '../GamepadContext';

const ROUTES = ['search', 'board', 'discover', 'library', 'calendar', 'addons', 'settings'];
const PATHS = ['/search', '/', '/discover', '/library', '/calendar', '/addons', '/settings'];

const useVerticalGamepadNavigation = (_sectionRef: React.RefObject<HTMLElement>, currentRoute: string) => {
    const gamepad = useGamepad();
    const navigate = useNavigate();
    const routeFocused = useRouteFocused();

    useEffect(() => {
        if (!routeFocused) return;

        const navigateTab = (direction: 'prev' | 'next') => {
            const currentIndex = ROUTES.indexOf(currentRoute);
            if (currentIndex === -1) return;

            let nextIndex = currentIndex;
            if (direction === 'next') nextIndex = Math.min(currentIndex + 1, ROUTES.length - 1);
            if (direction === 'prev') nextIndex = Math.max(currentIndex - 1, 0);

            if (nextIndex !== currentIndex) {
                emitGamepadFeedback('move');
                navigate(PATHS[nextIndex]);
            } else {
                emitGamepadFeedback('boundary');
            }
        };

        const onPrev = () => navigateTab('prev');
        const onNext = () => navigateTab('next');
        const onSearch = () => navigate('/search');
        gamepad?.on('buttonLT', currentRoute, onPrev);
        gamepad?.on('buttonRT', currentRoute, onNext);
        gamepad?.on('buttonSelect', currentRoute, onSearch);

        return () => {
            gamepad?.off('buttonLT', currentRoute, onPrev);
            gamepad?.off('buttonRT', currentRoute, onNext);
            gamepad?.off('buttonSelect', currentRoute, onSearch);
        };
    }, [gamepad, currentRoute, navigate, routeFocused]);
};

export default useVerticalGamepadNavigation;
