// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect, useRef, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useToast from 'stremio/common/Toast/useToast';
import { setGamepadInputMode } from 'stremio/enhancements/gamepadFeedback/gamepadFeedback';
import GamepadContext from './GamepadContext';
import type { ControllerType } from './GamepadContext';

type GamepadEventHandlers = Map<string, Map<string, (data?: string) => void>>;

type GamepadProviderProps = {
    enabled: boolean;
    onGuide?: () => void;
    children: React.ReactNode;
};

const detectControllerType = (gamepad: Gamepad): ControllerType => {
    const id = gamepad.id.toLowerCase();
    // Sony vendor id 054c — DualShock / DualSense / generic PlayStation
    if (/sony|playstation|dualsense|dualshock|054c/.test(id)) return 'playstation';
    // Microsoft vendor id 045e — Xbox / XInput
    if (/xbox|microsoft|xinput|045e/.test(id)) return 'xbox';
    // Browser "Standard Gamepad" mapping mirrors the Xbox layout
    if (gamepad.mapping === 'standard') return 'xbox';
    return 'generic';
};

type Direction = 'up' | 'down' | 'left' | 'right';
type DirectionRepeatState = { dir: Direction | null; startedAt: number; nextFireAt: number };

type NormalizedGamepad = {
    buttons: {
        a: boolean;
        b: boolean;
        x: boolean;
        y: boolean;
        lb: boolean;
        rb: boolean;
        l2: boolean;
        r2: boolean;
        select: boolean;
        start: boolean;
        l3: boolean;
        r3: boolean;
        dpadUp: boolean;
        dpadDown: boolean;
        dpadLeft: boolean;
        dpadRight: boolean;
    };
    lx: number;
    ly: number;
    rx: number;
    ry: number;
};

const pressed = (controller: Gamepad, idx: number) => Boolean(controller.buttons[idx]?.pressed);
const axis = (controller: Gamepad, idx: number) => controller.axes[idx] ?? 0;

const normalizeGamepad = (controller: Gamepad): NormalizedGamepad => {
    const lx = axis(controller, 0);
    const ly = axis(controller, 1);
    const rx = axis(controller, 2);
    const ry = axis(controller, 3);

    if (controller.mapping === 'standard') {
        return {
            buttons: {
                a: pressed(controller, 0),
                b: pressed(controller, 1),
                x: pressed(controller, 2),
                y: pressed(controller, 3),
                lb: pressed(controller, 4),
                rb: pressed(controller, 5),
                l2: pressed(controller, 6) || (controller.buttons[6]?.value ?? 0) > 0.5,
                r2: pressed(controller, 7) || (controller.buttons[7]?.value ?? 0) > 0.5,
                select: pressed(controller, 8),
                start: pressed(controller, 9),
                l3: pressed(controller, 10),
                r3: pressed(controller, 11),
                dpadUp: pressed(controller, 12),
                dpadDown: pressed(controller, 13),
                dpadLeft: pressed(controller, 14),
                dpadRight: pressed(controller, 15),
            },
            lx,
            ly,
            rx,
            ry,
        };
    }

    const id = controller.id.toLowerCase();
    const isAndroidHid = /shanwan|2563.*0526|0526.*2563/.test(id)
        || (controller.buttons.length === 15 && controller.axes.length >= 8);

    if (isAndroidHid) {
        return {
            buttons: {
                a: pressed(controller, 0),
                b: pressed(controller, 1),
                x: pressed(controller, 3),
                y: pressed(controller, 4),
                lb: pressed(controller, 6),
                rb: pressed(controller, 7),
                l2: pressed(controller, 8),
                r2: pressed(controller, 9),
                select: pressed(controller, 10),
                start: pressed(controller, 11),
                l3: pressed(controller, 13),
                r3: pressed(controller, 14),
                dpadLeft: axis(controller, 6) < -0.5,
                dpadRight: axis(controller, 6) > 0.5,
                dpadUp: axis(controller, 7) < -0.5,
                dpadDown: axis(controller, 7) > 0.5,
            },
            lx,
            ly,
            rx,
            ry,
        };
    }

    return {
        buttons: {
            a: pressed(controller, 0),
            b: pressed(controller, 1),
            x: pressed(controller, 2),
            y: pressed(controller, 3),
            lb: pressed(controller, 4),
            rb: pressed(controller, 5),
            l2: pressed(controller, 6),
            r2: pressed(controller, 7),
            select: pressed(controller, 8),
            start: pressed(controller, 9),
            l3: pressed(controller, 10),
            r3: pressed(controller, 11),
            dpadUp: pressed(controller, 12) || axis(controller, 7) < -0.5,
            dpadDown: pressed(controller, 13) || axis(controller, 7) > 0.5,
            dpadLeft: pressed(controller, 14) || axis(controller, 6) < -0.5,
            dpadRight: pressed(controller, 15) || axis(controller, 6) > 0.5,
        },
        lx,
        ly,
        rx,
        ry,
    };
};

const BUTTON_EVENTS: ReadonlyArray<readonly [number, string, string | null]> = [
    [1 << 0, 'buttonA', 'select+buttonA'],
    [1 << 1, 'buttonB', 'select+buttonB'],
    [1 << 2, 'buttonX', 'select+buttonX'],
    [1 << 3, 'buttonY', 'select+buttonY'],
    [1 << 4, 'buttonLT', 'select+buttonLT'],
    [1 << 5, 'buttonRT', 'select+buttonRT'],
    [1 << 6, 'buttonStart', 'select+buttonStart'],
    [1 << 7, 'buttonL2', 'select+buttonL2'],
    [1 << 8, 'buttonR2', 'select+buttonR2'],
    [1 << 10, 'buttonL3', null],
    [1 << 11, 'buttonR3', null],
];

const GamepadProvider = ({ enabled, onGuide, children }: GamepadProviderProps) => {
    const { t } = useTranslation();
    const toast = useToast();
    const connectedGamepads = useRef<number>(0);
    const lastButtonState = useRef<number[]>([]);
    const selectChordUsed = useRef<boolean[]>([]);
    const dpadState = useRef<DirectionRepeatState>({ dir: null, startedAt: 0, nextFireAt: 0 });
    const leftStickState = useRef<DirectionRepeatState>({ dir: null, startedAt: 0, nextFireAt: 0 });
    const rightStickState = useRef<DirectionRepeatState>({ dir: null, startedAt: 0, nextFireAt: 0 });
    const eventHandlers = useRef<GamepadEventHandlers>(new Map());
    const lockPrefix = useRef<string | null>(null);
    const [controllerType, setControllerType] = useState<ControllerType>('generic');
    const [hasConnectedGamepad, setHasConnectedGamepad] = useState(false);

    const on = useCallback((event: string, id: string, callback: (data?: string) => void) => {
        if (!eventHandlers.current.has(event)) {
            eventHandlers.current.set(event, new Map());
        }

        const handlers = eventHandlers.current.get(event)!;

        // Ensure only one handler per component
        handlers.set(id, callback);
    }, []);

    const off = useCallback((event: string, id: string, callback?: (data?: string) => void) => {
        const handlersMap = eventHandlers.current.get(event);
        if (callback && handlersMap?.get(id) !== callback) return;
        handlersMap?.delete(id);
        if (handlersMap?.size === 0) {
            eventHandlers.current.delete(event);
        }
    }, []);

    const lock = useCallback((prefix: string) => {
        lockPrefix.current = prefix;
    }, []);

    const unlock = useCallback(() => {
        lockPrefix.current = null;
    }, []);

    const emit = (event: string, data?: string) => {
        if (eventHandlers.current.has(event)) {
            const handlersMap = eventHandlers.current.get(event)!;

            if (!handlersMap || handlersMap.size === 0) return;

            if (lockPrefix.current) {
                const matching = Array.from(handlersMap.entries())
                    .filter(([id]) => id.startsWith(lockPrefix.current!));
                if (matching.length > 0) {
                    matching[matching.length - 1][1](data);
                }
                return;
            }

            const latestHandler = Array.from(handlersMap.values()).slice(-1)[0];
            if (latestHandler) {
                latestHandler(data);
            }
        }
    };

    const onGamepadConnected = useCallback((e: GamepadEvent) => {
        setHasConnectedGamepad(true);
        setControllerType(detectControllerType(e.gamepad));
        // @ts-expect-error show() expects no arguments
        toast.show({
            type: 'info',
            title: t('GAMEPAD_CONNECTED'),
            timeout: 4000,
        });
    }, [toast, t]);

    const onGamepadDisconnected = useCallback(() => {
        const remaining = Array.from(navigator.getGamepads()).filter(
            (gp) => gp !== null
        ) as Gamepad[];
        setHasConnectedGamepad(remaining.length > 0);
        setControllerType(remaining.length > 0 ? detectControllerType(remaining[0]) : 'generic');
        // @ts-expect-error show() expects no arguments
        toast.show({
            type: 'info',
            title: t('GAMEPAD_DISCONNECTED'),
            timeout: 4000,
        });
    }, [toast, t]);

    useEffect(() => {
        if (!enabled) {
            setHasConnectedGamepad(false);
            return;
        }

        if (typeof navigator.getGamepads === 'function') {
            const existing = Array.from(navigator.getGamepads()).filter(
                (gp) => gp !== null
            ) as Gamepad[];
            setHasConnectedGamepad(existing.length > 0);
            if (existing.length > 0) {
                setControllerType(detectControllerType(existing[0]));
            }
        }

        window.addEventListener('gamepadconnected', onGamepadConnected);
        window.addEventListener('gamepaddisconnected', onGamepadDisconnected);

        return () => {
            window.removeEventListener('gamepadconnected', onGamepadConnected);
            window.removeEventListener('gamepaddisconnected', onGamepadDisconnected);
        };
    }, [enabled, onGamepadConnected, onGamepadDisconnected]);

    useEffect(() => {
        if (onGuide) {
            on('buttonX', 'guide', onGuide);
        }
        return () => {
            off('buttonX', 'guide');
        };
    }, [onGuide]);

    useEffect(() => {
        if (!enabled || !hasConnectedGamepad || typeof navigator.getGamepads !== 'function') return;

        let animationFrameId: number;
        let lastFrameMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

        const updateStatus = () => {
            const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
            const dtMs = Math.min(50, Math.max(0, nowPerf - lastFrameMs));
            lastFrameMs = nowPerf;

            if (document.hasFocus()) {
                const currentTime = Date.now();
                const rawPads = navigator.getGamepads();
                let count = 0;

                for (let index = 0; index < rawPads.length; index++) {
                    const controller = rawPads[index];
                    if (!controller) continue;
                    count++;

                    const normalized = normalizeGamepad(controller);
                    const { buttons, lx, ly, rx, ry } = normalized;

                    const buttonsState =
                        (buttons.a ? 1 << 0 : 0) |
                        (buttons.b ? 1 << 1 : 0) |
                        (buttons.x ? 1 << 2 : 0) |
                        (buttons.y ? 1 << 3 : 0) |
                        (buttons.lb ? 1 << 4 : 0) |
                        (buttons.rb ? 1 << 5 : 0) |
                        (buttons.start ? 1 << 6 : 0) |
                        (buttons.l2 ? 1 << 7 : 0) |
                        (buttons.r2 ? 1 << 8 : 0) |
                        (buttons.select ? 1 << 9 : 0) |
                        (buttons.l3 ? 1 << 10 : 0) |
                        (buttons.r3 ? 1 << 11 : 0);

                    const prevState = lastButtonState.current[index] ?? 0;
                    const newlyPressed = buttonsState & ~prevState;
                    const newlyReleased = prevState & ~buttonsState;
                    lastButtonState.current[index] = buttonsState;

                    if (newlyPressed !== 0) {
                        setGamepadInputMode(true);
                    }

                    const selectHeld = Boolean(buttonsState & (1 << 9));
                    const selectWasHeld = Boolean(prevState & (1 << 9));
                    const otherNewlyPressed = newlyPressed & ~(1 << 9);

                    if (selectHeld) {
                        if (otherNewlyPressed !== 0) {
                            selectChordUsed.current[index] = true;
                            for (const [bit, , chordEvent] of BUTTON_EVENTS) {
                                if (chordEvent && (otherNewlyPressed & bit)) emit(chordEvent);
                            }
                        }
                    } else {
                        if (selectWasHeld) {
                            if (!selectChordUsed.current[index]) emit('buttonSelect');
                            selectChordUsed.current[index] = false;
                        }
                        for (const [bit, normalEvent] of BUTTON_EVENTS) {
                            if (otherNewlyPressed & bit) emit(normalEvent);
                        }
                    }

                    if (newlyReleased !== 0) {
                        for (const [bit, normalEvent] of BUTTON_EVENTS) {
                            if (newlyReleased & bit) emit(`${normalEvent}:up`);
                        }
                    }

                    const dpadDir: Direction | null =
                        buttons.dpadUp ? 'up' :
                        buttons.dpadDown ? 'down' :
                        buttons.dpadLeft ? 'left' :
                        buttons.dpadRight ? 'right' :
                        null;

                    if (dpadDir === null) {
                        dpadState.current = { dir: null, startedAt: 0, nextFireAt: 0 };
                    } else if (dpadDir !== dpadState.current.dir) {
                        setGamepadInputMode(true);
                        emit('analog', dpadDir);
                        dpadState.current = { dir: dpadDir, startedAt: currentTime, nextFireAt: currentTime + 280 };
                    } else if (currentTime >= dpadState.current.nextFireAt) {
                        setGamepadInputMode(true);
                        emit('analog', dpadDir);
                        const heldMs = currentTime - dpadState.current.startedAt;
                        dpadState.current.nextFireAt = currentTime + (heldMs >= 650 ? 72 : 115);
                    }

                    const deadZone = 0.28;

                    const handleStick = (
                        eventName: 'analog' | 'analogRight',
                        x: number,
                        y: number,
                        stateRef: React.MutableRefObject<DirectionRepeatState>
                    ) => {
                        const absX = Math.abs(x);
                        const absY = Math.abs(y);
                        const mag = Math.max(absX, absY);

                        let dir: Direction | null = null;
                        if (mag > deadZone) {
                            dir = absX >= absY
                                ? (x < 0 ? 'left' : 'right')
                                : (y < 0 ? 'up' : 'down');
                        }

                        if (dir === null) {
                            stateRef.current = { dir: null, startedAt: 0, nextFireAt: 0 };
                        } else if (dir !== stateRef.current.dir) {
                            setGamepadInputMode(true);
                            emit(eventName, dir);
                            stateRef.current = { dir, startedAt: currentTime, nextFireAt: currentTime + 280 };
                        } else if (currentTime >= stateRef.current.nextFireAt) {
                            setGamepadInputMode(true);
                            emit(eventName, dir);
                            const heldMs = currentTime - stateRef.current.startedAt;
                            const baseDelay = heldMs >= 650 ? 72 : Math.round(190 - Math.min(mag, 1) * 75);
                            stateRef.current.nextFireAt = currentTime + baseDelay;
                        }
                    };

                    handleStick('analog', lx, ly, leftStickState);
                    if (controller.axes.length > 2) {
                        if (Math.abs(rx) > 0.18 || Math.abs(ry) > 0.18) {
                            setGamepadInputMode(true);
                            emit('analogRightScroll', `${rx.toFixed(3)},${ry.toFixed(3)},${dtMs.toFixed(1)}`);
                        }
                        handleStick('analogRight', rx, ry, rightStickState);
                    }
                }
                connectedGamepads.current = count;
            }
            animationFrameId = requestAnimationFrame(updateStatus);
        };

        animationFrameId = requestAnimationFrame(updateStatus);

        return () => {
            cancelAnimationFrame(animationFrameId);
        };
    }, [enabled, hasConnectedGamepad]);

    return (
        <GamepadContext.Provider value={{ on, off, lock, unlock, controllerType }}>
            {children}
        </GamepadContext.Provider>
    );
};

export default GamepadProvider;
