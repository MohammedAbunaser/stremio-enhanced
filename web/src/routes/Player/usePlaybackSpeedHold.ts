// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import useLiveRef from 'stremio/common/useLiveRef';
import { emitGamepadFeedback } from 'stremio/enhancements/gamepadFeedback/gamepadFeedback';

// On Linux a held key can generate release/press pairs as well as repeated
// keydowns. Wait one short repeat interval before committing the release.
const SPACE_RELEASE_MS = 50;
type Source = 'keyboard' | 'pointer' | 'gamepad';
type Hold = {
    source: Source,
    timer: ReturnType<typeof setTimeout> | null,
    releaseTimer: ReturnType<typeof setTimeout> | null,
    speed: number,
    active: boolean,
};

const usePlaybackSpeedHold = (enabled: boolean, stream: unknown, playbackSpeed: number | null, setPlaybackSpeed: (speed: number) => void, holdSpaceSpeed: number) => {
    const speedRef = useLiveRef(playbackSpeed);
    const holdRef = useRef<Hold | null>(null);
    const suppressClickRef = useRef(false);
    const [holdingSpeed, setHoldingSpeed] = useState<number | null>(null);

    const finish = useCallback((source?: Source) => {
        const hold = holdRef.current;
        if (!hold || (source && source !== hold.source)) return null;

        holdRef.current = null;
        if (hold.timer !== null) clearTimeout(hold.timer);
        if (hold.releaseTimer !== null) clearTimeout(hold.releaseTimer);
        if (hold.active) {
            if (hold.source === 'pointer') suppressClickRef.current = true;
            if (hold.source === 'gamepad') emitGamepadFeedback('speedRelease', { silent: true });
            setPlaybackSpeed(hold.speed);
        }
        setHoldingSpeed(null);
        return hold.active ? 'held' : 'pending';
    }, [setPlaybackSpeed]);

    const cancel = useCallback(() => {
        finish();
    }, [finish]);

    const activate = useCallback((hold: Hold) => {
        if (holdRef.current !== hold || hold.active || hold.releaseTimer !== null) return;
        hold.active = true;
        const boost = hold.source === 'keyboard' || hold.source === 'gamepad' ? holdSpaceSpeed : 2;
        if (hold.source === 'gamepad') emitGamepadFeedback('speedHold', { silent: true });
        setPlaybackSpeed(boost);
        setHoldingSpeed(boost);
    }, [holdSpaceSpeed, setPlaybackSpeed]);

    const start = useCallback((source: Source, repeat = false) => {
        if (!enabled) return;
        const current = holdRef.current;
        if (current) {
            if (source === 'keyboard' && current.source === source && current.releaseTimer !== null) {
                clearTimeout(current.releaseTimer);
                current.releaseTimer = null;
                // The hold threshold may have passed between a repeat pair.
                if (current.timer === null) activate(current);
            }
            return;
        }
        if (repeat) return;

        suppressClickRef.current = false;
        const hold: Hold = { source, timer: null, releaseTimer: null, speed: speedRef.current ?? 1, active: false };
        hold.timer = setTimeout(() => {
            hold.timer = null;
            activate(hold);
        }, source === 'gamepad' ? 350 : 400);
        holdRef.current = hold;
    }, [enabled, activate, speedRef]);

    const releaseSpace = useCallback((onTap: () => void) => {
        const hold = holdRef.current;
        if (hold?.source !== 'keyboard' || hold.releaseTimer !== null) return;
        const release = () => {
            if (holdRef.current === hold && finish('keyboard') === 'pending') onTap();
        };
        if ('stremioLinux' in globalThis) hold.releaseTimer = setTimeout(release, SPACE_RELEASE_MS);
        else release();
    }, [finish]);

    const releaseGamepad = useCallback((onTap: () => void) => {
        const hold = holdRef.current;
        if (hold?.source !== 'gamepad') return;
        if (finish('gamepad') === 'pending') onTap();
    }, [finish]);

    const isActive = useCallback(() => holdRef.current !== null, []);
    const consumeClick = useCallback(() => {
        const suppressed = suppressClickRef.current;
        suppressClickRef.current = false;
        return suppressed;
    }, []);

    useLayoutEffect(() => {
        if (!enabled) cancel();
        return cancel;
    }, [enabled, stream, cancel]);

    return { start, finish, releaseSpace, releaseGamepad, cancel, isActive, consumeClick, holdingSpeed };
};

export default usePlaybackSpeedHold;
