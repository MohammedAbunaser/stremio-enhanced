// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useRef, useState } from 'react';
import { languages } from 'stremio/common';
import { getSetting, subscribeSettings } from 'stremio/enhancements/config';
import { normalizeTrackLanguage } from 'stremio/enhancements/subtitleFilter/subtitleCatalog';
import {
    fetchOriginalLanguageFromCinemeta,
    getSeriesAudioOverride,
    type MetaLanguageInput,
    resolveOriginalLanguage,
    setSeriesAudioOverride,
} from 'stremio/enhancements/originalAudio/resolveOriginalLanguage';

type Args = {
    player: Player,
    video: {
        state: {
            stream: unknown | null,
            audioTracks: AudioTrack[],
            selectedAudioTrackId: string | null,
        },
        setAudioTrack: (id: string) => void,
    },
    settings: Settings,
    streamStateChanged: (state: Partial<StreamState>) => void,
    metaItem?: MetaLanguageInput | null,
};

const findTrackForLanguage = (
    tracks: AudioTrack[],
    selected: AudioTrack | undefined,
    languageCode: string | undefined,
) => {
    if (!languageCode) {
        return undefined;
    }

    return selected && normalizeTrackLanguage(selected.lang, languages.find) === languageCode ?
        selected
        :
        tracks.find((track) => normalizeTrackLanguage(track.lang, languages.find) === languageCode);
};

const findPreferredTrack = (
    tracks: AudioTrack[],
    selectedId: string | null,
    savedTrack: AudioTrackState | undefined,
    globalLanguage: string | null,
    seriesOverride?: string | null,
    originalLang?: string | null,
) => {
    const selected = tracks.find((track) => track.id === selectedId);
    const overrideTrack = findTrackForLanguage(tracks, selected, normalizeTrackLanguage(seriesOverride, languages.find));
    if (overrideTrack) {
        return overrideTrack;
    }

    const preferredLanguage = normalizeTrackLanguage(savedTrack?.language, languages.find);
    const saved = tracks.find((track) => track.id === savedTrack?.id);

    const originalTrack = findTrackForLanguage(tracks, selected, normalizeTrackLanguage(originalLang, languages.find));
    if (originalTrack) {
        return originalTrack;
    }

    if (saved && (!preferredLanguage || normalizeTrackLanguage(saved.lang, languages.find) === preferredLanguage)) {
        return saved;
    }

    const languageOrder = [
        preferredLanguage,
        normalizeTrackLanguage(globalLanguage, languages.find),
    ];
    for (const language of languageOrder) {
        const track = findTrackForLanguage(tracks, selected, language);
        if (track) {
            return track;
        }
    }

    return undefined;
};

const useAudio = ({ player, video, settings, streamStateChanged, metaItem }: Args) => {
    const videoRef = useRef(video);
    const trackSelectionLocked = useRef(false);
    const appliedTrack = useRef<string | null>(null);
    const [preferOriginalAudio, setPreferOriginalAudio] = useState<boolean>(
        () => getSetting('preferOriginalAudio')
    );
    const [fetchedOriginalLang, setFetchedOriginalLang] = useState<{ id: string; lang: string } | null>(null);

    videoRef.current = video;

    const metaId = typeof metaItem?.id === 'string' ? metaItem.id.trim() : '';
    const metaType = typeof metaItem?.type === 'string' ? metaItem.type.trim() : '';
    const syncOriginalLang = preferOriginalAudio ? resolveOriginalLanguage(metaItem ?? null) : null;
    const originalLang = preferOriginalAudio
        ? (syncOriginalLang ?? (fetchedOriginalLang?.id === metaId ? fetchedOriginalLang.lang : null))
        : null;

    useEffect(() => {
        return subscribeSettings((nextSettings) => {
            setPreferOriginalAudio((prev) =>
                prev === nextSettings.preferOriginalAudio ? prev : nextSettings.preferOriginalAudio
            );
        });
    }, []);

    useEffect(() => {
        if (!preferOriginalAudio || syncOriginalLang !== null || !metaId || !metaType) {
            return;
        }

        const controller = new AbortController();
        void fetchOriginalLanguageFromCinemeta(metaType, metaId, controller.signal).then((lang) => {
            if (!controller.signal.aborted && lang) {
                setFetchedOriginalLang({ id: metaId, lang });
            }
        });

        return () => {
            controller.abort();
        };
    }, [metaId, metaType, preferOriginalAudio, syncOriginalLang]);

    const selectTrack = useCallback((id: string) => {
        const currentVideo = videoRef.current;
        const track = currentVideo.state.audioTracks.find((track) => track.id === id);
        if (!track) {
            return;
        }

        const language = normalizeTrackLanguage(track.lang, languages.find);
        trackSelectionLocked.current = true;
        appliedTrack.current = id;
        currentVideo.setAudioTrack(id);
        streamStateChanged({ audioTrack: { id, ...(language ? { language } : {}) } });
        if (metaItem?.id && language) {
            setSeriesAudioOverride(metaItem.id, language);
        }
    }, [metaItem?.id, streamStateChanged]);

    useEffect(() => {
        trackSelectionLocked.current = false;
        appliedTrack.current = null;
    }, [video.state.stream]);

    useEffect(() => {
        if (trackSelectionLocked.current || video.state.stream === null) {
            return;
        }

        const seriesOverride = preferOriginalAudio ? getSeriesAudioOverride(metaItem?.id) : null;
        const track = findPreferredTrack(
            video.state.audioTracks,
            video.state.selectedAudioTrackId,
            player.streamState?.audioTrack,
            settings.audioLanguage,
            seriesOverride,
            originalLang,
        );
        if (!track) {
            appliedTrack.current = null;
            return;
        }

        if (appliedTrack.current === track.id) {
            return;
        }

        videoRef.current.setAudioTrack(track.id);
        appliedTrack.current = track.id;
    }, [
        metaItem?.id,
        originalLang,
        player.streamState,
        preferOriginalAudio,
        settings.audioLanguage,
        video.state.audioTracks,
        video.state.selectedAudioTrackId,
        video.state.stream,
    ]);

    return selectTrack;
};

export default useAudio;
