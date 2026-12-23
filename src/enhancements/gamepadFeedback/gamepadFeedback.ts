// Copyright (C) 2017-2026 Smart code 203358507

import { getSetting } from '../config';

export type GamepadFeedbackKind =
    | 'move'
    | 'slider'
    | 'confirm'
    | 'toggle'
    | 'back'
    | 'boundary'
    | 'speedHold'
    | 'speedRelease';

export type GamepadRumbleState = 'supported' | 'no-rumble' | 'none';

type FeedbackOptions = {
    /** Normalized slider ratio [0..1] to modulate slider tick pitch */
    ratio?: number;
    /** Skip sound (e.g. during active video playback) while still allowing soft haptics */
    silent?: boolean;
};

type HapticProfile = {
    duration: number;
    weak: number;
    strong: number;
};

const HAPTIC_PROFILES: Record<GamepadFeedbackKind, HapticProfile> = {
    move: { duration: 36, weak: 0.35, strong: 0.22 },
    slider: { duration: 32, weak: 0.30, strong: 0.18 },
    confirm: { duration: 70, weak: 0.60, strong: 0.48 },
    toggle: { duration: 55, weak: 0.48, strong: 0.35 },
    back: { duration: 50, weak: 0.38, strong: 0.30 },
    boundary: { duration: 60, weak: 0.22, strong: 0.50 },
    speedHold: { duration: 90, weak: 0.70, strong: 0.55 },
    speedRelease: { duration: 45, weak: 0.38, strong: 0.25 },
};

let audioCtx: AudioContext | null = null;
let toneFilter: BiquadFilterNode | null = null;
let lastMoveSoundAt = 0;
let lastHapticAt = 0;
let inputModeListenerAttached = false;
let lastPointerPos: { x: number; y: number } | null = null;

type StremioLinuxBridge = {
    send?: (name: string, args?: unknown) => void;
    on?: (name: string, cb: (payload: unknown) => void) => void;
    off?: (name: string, cb: (payload: unknown) => void) => void;
};

const getLinuxBridge = (): StremioLinuxBridge | null => {
    if (typeof window === 'undefined') return null;
    const bridge = (window as unknown as { stremioLinux?: StremioLinuxBridge }).stremioLinux;
    return bridge && typeof bridge.send === 'function' ? bridge : null;
};

const getAudioOutput = (): { ctx: AudioContext; out: AudioNode } | null => {
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) {
        try {
            audioCtx = new Ctor();
            toneFilter = audioCtx.createBiquadFilter();
            toneFilter.type = 'lowpass';
            toneFilter.frequency.value = 900;
            toneFilter.Q.value = 0.7;
            toneFilter.connect(audioCtx.destination);
        } catch {
            return null;
        }
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => undefined);
    }
    return { ctx: audioCtx, out: toneFilter ?? audioCtx.destination };
};

const playTone = (
    ctx: AudioContext,
    out: AudioNode,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    peakGain: number,
    type: OscillatorType = 'sine',
    delaySec = 0,
) => {
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    if (endFreq !== startFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
};

export const playGamepadSound = (kind: GamepadFeedbackKind, options: FeedbackOptions = {}): void => {
    if (options.silent || !getSetting('gamepadSounds')) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if ((kind === 'move' || kind === 'slider') && nowMs - lastMoveSoundAt < 28) {
        return;
    }
    lastMoveSoundAt = nowMs;

    const audio = getAudioOutput();
    if (!audio) return;
    const { ctx, out } = audio;

    try {
        // Warm, low-frequency console-inspired tones through a 900 Hz low-pass filter
        switch (kind) {
            case 'move':
                playTone(ctx, out, 260, 195, 0.024, 0.065, 'sine');
                break;
            case 'slider': {
                const ratio = Math.max(0, Math.min(1, options.ratio ?? 0.5));
                const freq = 190 + ratio * 160;
                playTone(ctx, out, freq, freq * 1.05, 0.02, 0.055, 'triangle');
                break;
            }
            case 'confirm':
                playTone(ctx, out, 293.66, 329.63, 0.045, 0.065, 'sine', 0);
                playTone(ctx, out, 392.00, 440.00, 0.058, 0.065, 'sine', 0.03);
                break;
            case 'toggle':
                playTone(ctx, out, 240, 340, 0.036, 0.06, 'sine');
                break;
            case 'back':
                playTone(ctx, out, 230, 145, 0.05, 0.06, 'sine');
                break;
            case 'boundary':
                playTone(ctx, out, 115, 78, 0.038, 0.055, 'triangle');
                break;
            case 'speedHold':
                playTone(ctx, out, 250, 360, 0.045, 0.05, 'sine');
                break;
            case 'speedRelease':
                playTone(ctx, out, 300, 200, 0.036, 0.045, 'sine');
                break;
        }
    } catch {
        // Ignore audio synthesis failures on restricted contexts
    }
};

type HapticGamepad = Gamepad & {
    vibrationActuator?: {
        playEffect?: (
            type: string,
            params: {
                startDelay?: number;
                duration: number;
                weakMagnitude: number;
                strongMagnitude: number;
            },
        ) => Promise<string> | void;
    };
    hapticActuators?: Array<{ pulse?: (value: number, duration: number) => Promise<boolean> | void }>;
};

const sendRumbleRaw = (strong: number, weak: number, duration: number): void => {
    const linux = getLinuxBridge();
    if (linux) {
        try {
            linux.send?.('gamepad-rumble', [strong, weak, duration]);
        } catch {
            // Ignore IPC failures
        }
        return;
    }

    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    try {
        const pads = navigator.getGamepads();
        for (let i = 0; i < pads.length; i++) {
            const pad = pads[i] as HapticGamepad | null;
            if (!pad || !pad.connected) continue;

            if (pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
                const res = pad.vibrationActuator.playEffect('dual-rumble', {
                    startDelay: 0,
                    duration,
                    weakMagnitude: weak,
                    strongMagnitude: strong,
                });
                if (res && typeof (res as Promise<string>).catch === 'function') {
                    (res as Promise<string>).catch(() => undefined);
                }
            } else if (Array.isArray(pad.hapticActuators) && pad.hapticActuators[0]?.pulse) {
                const magnitude = Math.max(weak, strong);
                const res = pad.hapticActuators[0].pulse(magnitude, duration);
                if (res && typeof (res as Promise<boolean>).catch === 'function') {
                    (res as Promise<boolean>).catch(() => undefined);
                }
            }
        }
    } catch {
        // Silently ignore if controller does not expose haptics
    }
};

export const triggerGamepadHaptic = (kind: GamepadFeedbackKind): void => {
    if (!getSetting('gamepadHaptics')) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if ((kind === 'move' || kind === 'slider') && nowMs - lastHapticAt < 28) {
        return;
    }
    lastHapticAt = nowMs;

    const profile = HAPTIC_PROFILES[kind];
    if (!profile) return;
    sendRumbleRaw(profile.strong, profile.weak, profile.duration);
};

export const testGamepadRumble = (): void => {
    sendRumbleRaw(0.35, 0.55, 180);
    playGamepadSound('confirm');
};

export const probeGamepadRumbleStatus = (): GamepadRumbleState => {
    const linux = getLinuxBridge();
    if (linux) {
        try {
            linux.send?.('gamepad-rumble-probe');
        } catch {
            // Ignore IPC failures
        }
    }
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
        return 'none';
    }
    const pads = navigator.getGamepads();
    let connected = false;
    for (let i = 0; i < pads.length; i++) {
        const pad = pads[i] as HapticGamepad | null;
        if (!pad || !pad.connected) continue;
        connected = true;
        if (pad.vibrationActuator?.playEffect || pad.hapticActuators?.[0]?.pulse) {
            return 'supported';
        }
    }
    return connected ? 'no-rumble' : 'none';
};

export const emitGamepadFeedback = (kind: GamepadFeedbackKind, options: FeedbackOptions = {}): void => {
    playGamepadSound(kind, options);
    triggerGamepadHaptic(kind);
};

export const setGamepadInputMode = (active: boolean): void => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const targetMode = active ? 'gamepad' : 'pointer';
    if (root.dataset.inputMode !== targetMode) {
        root.dataset.inputMode = targetMode;
    }

    if (active && !inputModeListenerAttached && typeof window !== 'undefined') {
        inputModeListenerAttached = true;
        const onPointerMove = (event: MouseEvent) => {
            if (root.dataset.inputMode !== 'gamepad') {
                lastPointerPos = { x: event.clientX, y: event.clientY };
                return;
            }
            if (!lastPointerPos) {
                lastPointerPos = { x: event.clientX, y: event.clientY };
                return;
            }
            const dist = Math.hypot(event.clientX - lastPointerPos.x, event.clientY - lastPointerPos.y);
            if (dist >= 14) {
                lastPointerPos = { x: event.clientX, y: event.clientY };
                root.dataset.inputMode = 'pointer';
            }
        };
        const onPointerDown = () => {
            if (root.dataset.inputMode === 'gamepad') {
                root.dataset.inputMode = 'pointer';
            }
        };
        window.addEventListener('mousemove', onPointerMove, { passive: true });
        window.addEventListener('mousedown', onPointerDown, { passive: true });
    }
};
