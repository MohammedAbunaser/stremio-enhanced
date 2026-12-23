import React from 'react';
import styles from './SubtitleStyleSlider.less';

type Props = {
    label: string;
    value: number;
    min?: number;
    max: number;
    step?: number;
    unit?: string;
    formatValue?: (value: number) => string;
    disabled?: boolean;
    onChange: (value: number) => void;
};

const SubtitleStyleSlider = ({ label, value, min = 0, max, step = 1, unit = 'px', formatValue, disabled, onChange }: Props) => {
    const span = Math.max(1, max - min);
    const pct = Math.max(0, Math.min(100, (100 * (value - min)) / span));
    const display = formatValue ? formatValue(value) : `${value} ${unit}`;

    return (
        <div className={styles.slider}>
            <input
                type="range"
                aria-label={label}
                min={min}
                max={max}
                step={step}
                value={value}
                disabled={disabled}
                style={{ '--filled': `${pct}%` } as React.CSSProperties}
                onChange={(event) => onChange(event.target.valueAsNumber)}
            />
            <output aria-hidden="true">{display}</output>
        </div>
    );
};

export default SubtitleStyleSlider;
