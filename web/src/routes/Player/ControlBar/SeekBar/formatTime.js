// Copyright (C) 2017-2023 Smart code 203358507

const formatUnit = (value) => {
    return ('0' + value).slice(-1 * Math.max(value.toString().length, 2));
};

const formatTime = (time, prefix = '') => {
    if (time === null || isNaN(time)) {
        return '--:--';
    }

    const totalSeconds = Math.max(0, Math.floor(time / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
        return `${prefix}${hours}:${formatUnit(minutes)}:${formatUnit(seconds)}`;
    }

    return `${prefix}${formatUnit(minutes)}:${formatUnit(seconds)}`;
};

module.exports = formatTime;
