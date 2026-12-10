// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSettings, setSetting, subscribeSettings } from '../config.ts';
import { buildNativeMpvSubtitleProps } from './applyCustomSubtitleStyle.ts';

type ShellTransport = {
    active?: boolean;
    send: (event: string, args: unknown) => void;
};

type VideoStateSlice = {
    stream: unknown;
    loaded: boolean | null;
    assSubtitlesStylingActive?: boolean;
    selectedSubtitlesTrackId: string | null;
    subtitlesTracks: { id: string; lang?: string | null; codec?: string | null; ass?: boolean }[];
    selectedExtraSubtitlesTrackId: string | null;
    extraSubtitlesTracks: { id: string; ass?: boolean }[];
    extraSubtitlesSize: number | null;
    extraSubtitlesOffset: number | null;
};

type UseNativeSubtitleStyleArgs = {
    platformShell: ShellTransport;
    videoState: VideoStateSlice;
    setEmbeddedSubtitleStyleOverride: (helperUrl: string | null) => void;
    settings: {
        subtitlesSize: number;
        subtitlesOffset?: number;
        subtitlesTextColor?: string;
        subtitlesBackgroundColor?: string;
        subtitlesOutlineColor?: string;
        subtitlesBold?: boolean;
        assSubtitlesStyling?: boolean;
    };
};

export const useNativeSubtitleStyle = ({
    platformShell,
    videoState,
    settings,
    setEmbeddedSubtitleStyleOverride,
}: UseNativeSubtitleStyleArgs) => {
    const selectedTrack = videoState.subtitlesTracks.find(({ id }) => id === videoState.selectedSubtitlesTrackId);
    const selectedExtra = videoState.extraSubtitlesTracks.find(({ id }) => id === videoState.selectedExtraSubtitlesTrackId);
    const nativeTextTrack = Boolean(platformShell.active && selectedTrack &&
        (selectedTrack.ass || /^(ass|ssa|subrip|srt|webvtt|mov_text|text)$/i.test(selectedTrack.codec ?? '')));
    const canOverrideStyle = selectedExtra ? selectedExtra.ass === true : nativeTextTrack || selectedTrack?.ass === true;
    const [customSubtitleStyle, setCustomSubtitleStyle] = useState(() => getSettings().subtitleStyle);
    const [overrideEmbeddedAssStyle, setOverrideEmbeddedAssStyle] = useState(() => getSettings().overrideEmbeddedAssStyle);
    const [helperUrl, setHelperUrl] = useState(() => getSettings().autoSyncHelperUrl);

    useEffect(() => subscribeSettings((next) => {
        setCustomSubtitleStyle(next.subtitleStyle);
        setOverrideEmbeddedAssStyle(next.overrideEmbeddedAssStyle);
        setHelperUrl(next.autoSyncHelperUrl);
    }), []);

    const ownStyle = canOverrideStyle && overrideEmbeddedAssStyle;

    const embeddedLanguage = selectedTrack?.lang;
    const localHelper = /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/i.test(helperUrl)
        ? helperUrl : 'http://127.0.0.1:11471';
    useEffect(() => {
        if (videoState.loaded) {
            setEmbeddedSubtitleStyleOverride(overrideEmbeddedAssStyle ? localHelper : null);
        }
    }, [videoState.loaded, videoState.stream, overrideEmbeddedAssStyle, localHelper, setEmbeddedSubtitleStyleOverride]);

    useEffect(() => {
        if (!platformShell.active || !videoState.loaded || !videoState.selectedSubtitlesTrackId ||
            ownStyle || videoState.assSubtitlesStylingActive) {
            return;
        }

        const props = buildNativeMpvSubtitleProps(customSubtitleStyle, {
            language: embeddedLanguage,
            stremioSettings: settings,
        });
        for (const pair of props) {
            platformShell.send('mpv-set-prop', pair);
        }

    }, [
        customSubtitleStyle,
        embeddedLanguage,
        ownStyle,
        platformShell,
        settings,
        videoState.assSubtitlesStylingActive,
        videoState.loaded,
        videoState.selectedSubtitlesTrackId,
    ]);

    const onToggleStyle = useCallback(() => {
        if (canOverrideStyle) setSetting('overrideEmbeddedAssStyle', !ownStyle);
    }, [canOverrideStyle, ownStyle]);

    const menuOverrideProps = useMemo(() => {
        if (!ownStyle) return {};
        return {
            assSubtitlesStylingActive: false,
            ...(videoState.selectedSubtitlesTrackId && {
                subtitlesSize: videoState.extraSubtitlesSize,
                subtitlesOffset: videoState.extraSubtitlesOffset,
            }),
        };
    }, [ownStyle, videoState.extraSubtitlesOffset, videoState.extraSubtitlesSize, videoState.selectedSubtitlesTrackId]);

    return {
        canOverrideStyle,
        canResizeNativeSubtitles: nativeTextTrack,
        useOwnStyle: ownStyle,
        onToggleStyle,
        menuOverrideProps,
    };
};
