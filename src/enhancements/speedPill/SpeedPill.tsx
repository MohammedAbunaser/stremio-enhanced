// Copyright (C) 2017-2026 Smart code 203358507

import React from 'react';
import styles from './SpeedPill.less';

type Props = {
    speed: number | null;
};

const SpeedPill = ({ speed }: Props) => {
    if (speed === null) {
        return null;
    }

    return (
        <div className={styles['speed-pill']} role="status" aria-live="polite">
            <span className={styles['value']}>{speed}x</span>
            <span className={styles['arrows']} aria-hidden="true">▸▸</span>
        </div>
    );
};

export default SpeedPill;
