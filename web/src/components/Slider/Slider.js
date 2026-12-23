// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const PropTypes = require('prop-types');
const classnames = require('classnames');
const { default: useRouteFocused } = require('stremio/common/useRouteFocused');
const useAnimationFrame = require('stremio/common/useAnimationFrame');
const useLiveRef = require('stremio/common/useLiveRef');
const { MINIMUM_OUTRO_DURATION } = require('stremio/common/CONSTANTS');
const styles = require('./styles');

const Slider = ({ className, value, buffered, hoverValue, timedMarkers, minimumValue, maximumValue, disabled, onSlide, onComplete, audioBoost, introOutro, stepValue }) => {
    const minimum = minimumValue !== null && !isNaN(minimumValue) ? minimumValue : 0;
    const maximum = maximumValue !== null && !isNaN(maximumValue) ? maximumValue : 100;
    const currentValue = value !== null && !isNaN(value) ? Math.min(maximum, Math.max(minimum, value)) : 0;
    const bufferedValue = buffered !== null && !isNaN(buffered) ? Math.min(maximum, Math.max(minimum, buffered)) : 0;
    const minimumValueRef = useLiveRef(minimum);
    const maximumValueRef = useLiveRef(maximum);
    const stepValueRef = useLiveRef(stepValue !== null && !isNaN(stepValue) ? stepValue : null);
    const valueRef = useLiveRef(currentValue);
    const onSlideRef = useLiveRef(onSlide);
    const onCompleteRef = useLiveRef(onComplete);
    const sliderContainerRef = React.useRef(null);
    const dragRectRef = React.useRef(null);
    const routeFocused = useRouteFocused();
    const [requestThumbAnimation, cancelThumbAnimation] = useAnimationFrame();
    const calculateValueForMouseX = React.useCallback((mouseX) => {
        if (sliderContainerRef.current === null) {
            return 0;
        }

        const rect = dragRectRef.current || sliderContainerRef.current.getBoundingClientRect();
        const { x: sliderX, width: sliderWidth } = rect;
        if (sliderWidth <= 0) {
            return minimumValueRef.current;
        }
        const thumbStart = Math.min(Math.max(mouseX - sliderX, 0), sliderWidth);
        const value = (thumbStart / sliderWidth) * (maximumValueRef.current - minimumValueRef.current) + minimumValueRef.current;
        const normalizedValue = stepValueRef.current ? parseFloat((Math.round(value / stepValueRef.current) * stepValueRef.current).toFixed(2)) : value;
        return normalizedValue;
    }, []);
    const retainThumb = React.useCallback(() => {
        dragRectRef.current = sliderContainerRef.current ? sliderContainerRef.current.getBoundingClientRect() : null;
        window.addEventListener('blur', onBlur);
        window.addEventListener('mouseup', onMouseUp);
        window.addEventListener('touchend', onTouchEnd);
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('touchmove', onTouchMove);
        document.documentElement.className = classnames(document.documentElement.className, styles['active-slider-within']);
    }, []);
    const releaseThumb = React.useCallback(() => {
        cancelThumbAnimation();
        dragRectRef.current = null;
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('mouseup', onMouseUp);
        window.removeEventListener('touchend', onTouchEnd);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('touchmove', onTouchMove);
        const classList = document.documentElement.className.split(' ');
        const classIndex = classList.indexOf(styles['active-slider-within']);
        if (classIndex !== -1) {
            classList.splice(classIndex, 1);
            document.documentElement.className = classnames(classList);
        }
    }, []);
    const onBlur = React.useCallback(() => {
        if (typeof onSlideRef.current === 'function') {
            onSlideRef.current(valueRef.current);
        }

        if (typeof onCompleteRef.current === 'function') {
            onCompleteRef.current(valueRef.current);
        }

        releaseThumb();
    }, []);
    const onMouseUp = React.useCallback((event) => {
        const value = calculateValueForMouseX(event.clientX);
        if (typeof onCompleteRef.current === 'function') {
            onCompleteRef.current(value);
        }

        releaseThumb();
    }, []);
    const onMouseMove = React.useCallback((event) => {
        requestThumbAnimation(() => {
            const value = calculateValueForMouseX(event.clientX);
            if (typeof onSlideRef.current === 'function') {
                onSlideRef.current(value);
            }
        });
    }, []);
    const onMouseDown = React.useCallback((event) => {
        if (event.button !== 0) {
            return;
        }

        const value = calculateValueForMouseX(event.clientX);
        if (typeof onSlideRef.current === 'function') {
            onSlideRef.current(value);
        }

        retainThumb();
    }, []);
    const onTouchStart = React.useCallback((event) => {
        const touch = event.touches[0];
        const value = calculateValueForMouseX(touch.clientX);
        if (typeof onSlideRef.current === 'function') {
            onSlideRef.current(value);
        }

        retainThumb();
        event.preventDefault();
    }, []);
    const onTouchMove = React.useCallback((event) => {
        requestThumbAnimation(() => {
            const touch = event.touches[0];
            const value = calculateValueForMouseX(touch.clientX);
            if (typeof onSlideRef.current === 'function') {
                onSlideRef.current(value);
            }
        });

        event.preventDefault();
    }, []);
    const onTouchEnd = React.useCallback((event) => {
        const touch = event.changedTouches[0];
        const value = calculateValueForMouseX(touch.clientX);
        if (typeof onCompleteRef.current === 'function') {
            onCompleteRef.current(value);
        }

        releaseThumb();
    }, []);
    React.useLayoutEffect(() => {
        if (!routeFocused || disabled) {
            releaseThumb();
        }
    }, [routeFocused, disabled]);
    React.useLayoutEffect(() => {
        return () => {
            releaseThumb();
        };
    }, []);
    const clampToUnitInterval = (value) => Math.max(0, Math.min(1, value));
    const range = (maximum - minimum) || 1;
    const toPosition = (absValue) => clampToUnitInterval((absValue - minimum) / range);

    const thumbPosition = toPosition(currentValue);
    const bufferedPosition = toPosition(bufferedValue);

    const hasIntro = Boolean(
        introOutro?.intro &&
        Number.isFinite(introOutro.intro.from) &&
        Number.isFinite(introOutro.intro.to)
    );
    const introFromPosition = hasIntro ? toPosition(introOutro.intro.from) : null;
    const introToPosition = hasIntro ? toPosition(introOutro.intro.to) : null;

    const hasOutro = Number.isFinite(introOutro?.outro) &&
        introOutro.outro > 0 &&
        maximum - introOutro.outro >= MINIMUM_OUTRO_DURATION;
    const outroFromPosition = hasOutro ? toPosition(introOutro.outro) : null;

    const showIntro = hasIntro && Number.isFinite(introFromPosition) && Number.isFinite(introToPosition);
    const showOutro = hasOutro && Number.isFinite(outroFromPosition);
    const markerPositions = new Set((timedMarkers ?? [])
        .filter((time) => Number.isFinite(time) && time >= minimum && time < maximum)
        .map(toPosition));
    if (showIntro) markerPositions.add(introFromPosition);
    if (showOutro) markerPositions.add(outroFromPosition);

    return (
        <div ref={sliderContainerRef} className={classnames(className, styles['slider-container'], { 'disabled': disabled })} onMouseDown={onMouseDown} onTouchStart={onTouchStart}>
            <div className={styles['layer']}>
                <div className={classnames(styles['track'], { [styles['audio-boost']]: audioBoost })} />
            </div>
            <div className={styles['layer']}>
                <div className={styles['track-before']} style={{ transform: `scaleX(${bufferedPosition})` }} />
            </div>
            {!disabled && Number.isFinite(hoverValue) && hoverValue > currentValue &&
                <div className={styles['layer']} aria-hidden="true">
                    <div className={styles['hover-track']} style={{ transform: `scaleX(${toPosition(hoverValue)})` }} />
                </div>
            }
            <div className={styles['layer']}>
                <div
                    className={classnames(styles['track-after'], { [styles['audio-boost']]: audioBoost })}
                    style={{
                        '--mask-width': `${(thumbPosition * 100).toFixed(4)}%`,
                        '--progress': thumbPosition,
                    }}
                />
            </div>
            {
                showIntro ?
                    <div className={styles['layer']}>
                        <div className={classnames(styles['intro'], { [styles['rounded']]: introFromPosition === 0 })} style={{ marginLeft: `calc(100% * ${introFromPosition})`, width: `calc(100% * (${introToPosition} - ${introFromPosition}))` }} />
                    </div>
                    : null
            }
            {
                showOutro ?
                    <div className={styles['layer']}>
                        <div className={styles['outro']} style={{ marginLeft: `calc(100% * ${outroFromPosition})`, width: `calc(100% * (1 - ${outroFromPosition}))` }} />
                    </div>
                    : null
            }
            {markerPositions.size > 0 &&
                <div className={classnames(styles['layer'], styles['markers-layer'])} aria-hidden="true">
                    {[...markerPositions].map((position) =>
                        <span key={position} className={styles['marker']} style={{ '--position': position }} />
                    )}
                </div>
            }
            <div className={classnames(styles['layer'], styles['thumb-layer'])}>
                <div className={styles['thumb']} style={{ left: `${(thumbPosition * 100).toFixed(4)}%` }} />
            </div>
        </div>
    );
};

Slider.propTypes = {
    className: PropTypes.string,
    value: PropTypes.number,
    buffered: PropTypes.number,
    hoverValue: PropTypes.number,
    timedMarkers: PropTypes.arrayOf(PropTypes.number),
    minimumValue: PropTypes.number,
    maximumValue: PropTypes.number,
    stepValue: PropTypes.number,
    disabled: PropTypes.bool,
    onSlide: PropTypes.func,
    onComplete: PropTypes.func,
    audioBoost: PropTypes.bool,
    introOutro: PropTypes.shape({
        intro: PropTypes.shape({
            from: PropTypes.number,
            to: PropTypes.number
        }),
        outro: PropTypes.number,
    })
};

module.exports = Slider;
