// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect, useState } from 'react';
import { useGamepad } from 'stremio/services';
import styles from './GamepadHintBar.less';

const readRoute = () => {
    if (typeof window === 'undefined') return '';
    return `${window.location.hash || ''} ${window.location.pathname || ''}`;
};

const GamepadHintBar = () => {
    const gamepad = useGamepad();
    const [route, setRoute] = useState(readRoute);

    useEffect(() => {
        const update = () => setRoute(readRoute());
        window.addEventListener('hashchange', update);
        window.addEventListener('popstate', update);
        return () => {
            window.removeEventListener('hashchange', update);
            window.removeEventListener('popstate', update);
        };
    }, []);

    if (/\/player(?:[/?#]|$)/.test(route)) return null;

    const isPs = gamepad?.controllerType === 'playstation';
    const confirmKey = isPs ? '✕' : 'A';
    const backKey = isPs ? '○' : 'B';
    const prevTab = isPs ? 'L1' : 'LB';
    const nextTab = isPs ? 'R1' : 'RB';
    const inSettings = /\/settings(?:[/?#]|$)/.test(route);

    return (
        <div className={styles['hint-bar']} aria-hidden={'true'}>
            <span className={styles['item']}>
                <kbd>{confirmKey}</kbd> Select
            </span>
            <span className={styles['item']}>
                <kbd>{backKey}</kbd> Back
            </span>
            <span className={styles['item']}>
                <kbd>R-Stick</kbd> Scroll
            </span>
            {inSettings && (
                <span className={styles['item']}>
                    <kbd>{prevTab}/{nextTab}</kbd> Tabs
                </span>
            )}
        </div>
    );
};

export default GamepadHintBar;
