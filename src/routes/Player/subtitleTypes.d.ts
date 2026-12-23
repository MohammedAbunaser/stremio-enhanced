// Copyright (C) 2017-2026 Smart code 203358507

export type SubtitleTrack = {
    id: string,
    lang: string,
    label?: string | null,
    origin?: string,
    url?: string | null,
    fallbackUrl?: string | null,
    embedded?: boolean,
    local?: boolean,
    exclusive?: boolean,
    videoHash?: string,
    unverifiedEpisode?: boolean,
    ass?: boolean,
    codec?: string | null,
    format?: string,
    buffer?: ArrayBuffer,
};

export type SubtitleSource = 'embedded' | 'external';

type RawSubtitle = {
    startTime: number,
    endTime: number,
    text: string,
    isCurrent: boolean,
};

type VideoSubtitleState = {
    stream: unknown | null,
    videoParams?: { filename?: string | null; hash?: string | null } | null,
    time: number | null,
    subtitlesTracks: SubtitleTrack[],
    selectedSubtitlesTrackId: string | null,
    subtitlesOffset: number | null,
    subtitlesSize: number | null,
    extraSubtitlesTracks: SubtitleTrack[],
    selectedExtraSubtitlesTrackId: string | null,
    extraSubtitlesOffset: number | null,
    extraSubtitlesDelay: number | null,
    extraSubtitlesSize: number | null,
    extraSubtitlesPreview: RawSubtitle[],
    assSubtitlesStylingActive: boolean,
};

type VideoEvents = {
    on: (event: string, listener: (...args: any[]) => void) => void,
    off: (event: string, listener: (...args: any[]) => void) => void,
};

type VideoController = {
    events: VideoEvents,
    state: VideoSubtitleState,
    addExtraSubtitlesTracks: (tracks: SubtitleTrack[]) => void,
    addLocalSubtitles: (filename: string, buffer: ArrayBuffer) => void,
    setSubtitlesTrack: (id: string | null) => void,
    setExtraSubtitlesTrack: (id: string | null) => void,
    setSubtitlesDelay: (delay: number) => void,
    setSubtitlesSize: (size: number) => void,
    setSubtitlesOffset: (offset: number) => void,
    setSubtitlesTextColor: (color: string) => void,
    setSubtitlesBackgroundColor: (color: string) => void,
    setSubtitlesOutlineColor: (color: string) => void,
    setSubtitlesBold: (bold: boolean) => void,
};

export type UseSubtitlesArgs = {
    player: Player,
    videoId?: string | null,
    seriesTitle?: string | null,
    absoluteEpisode?: number | null,
    video: VideoController,
    settings: Settings,
    streamStateChanged: (state: Partial<StreamState>) => void,
    menusOpen: boolean,
    closeMenus: () => void,
    closeSubtitlesMenu: () => void,
    toggleSubtitlesMenu: () => void,
    closeButtonsMenu: () => void,
    openLiveSyncMenu: () => void,
    onCaptionsToggle?: (enabled: boolean) => void,
};

type SubtitlesMenuProps = {
    subtitlesLanguage: string | null,
    interfaceLanguage: string,
    subtitlesTracks: SubtitleTrack[],
    selectedSubtitlesTrackId: string | null,
    subtitlesOffset: number | null,
    subtitlesSize: number | null,
    extraSubtitlesTracks: SubtitleTrack[],
    selectedExtraSubtitlesTrackId: string | null,
    extraSubtitlesOffset: number | null,
    extraSubtitlesDelay: number | null,
    extraSubtitlesSize: number | null,
    hasExtraSubtitlesPreview: boolean,
    assSubtitlesStylingActive: boolean,
    loadingTrackId?: string | null,
    autoSyncEnabled: boolean,
    autoSyncStatus: string | null,
    onAutoSyncChanged: (enabled: boolean) => void,
    onAutoSyncRetry: () => void,
    onSubtitlesTrackSelected: (track: SubtitleTrack | null) => void,
    onExtraSubtitlesTrackSelected: (track: SubtitleTrack | null) => void,
    onSubtitlesOffsetChanged: (offset: number) => void,
    onSubtitlesSizeChanged: (size: number) => void,
    onExtraSubtitlesOffsetChanged: (offset: number) => void,
    onExtraSubtitlesDelayChanged: (delay: number) => void,
    onExtraSubtitlesSizeChanged: (size: number) => void,
    onOpenLiveSync: () => void,
};

type LiveSyncMenuProps = {
    subtitles: RawSubtitle[],
    videoTime: number,
    delay: number,
    onDelayChanged: (delay: number) => void,
};

export type UseSubtitlesResult = {
    streamUrl: string | null,
    streamSubtitles: SubtitleTrack[],
    allSubtitleTracks: SubtitleTrack[],
    extraSubtitleTracks: SubtitleTrack[],
    selectedExtraSubtitleTrackId: string | null,
    subtitlesMenuProps: SubtitlesMenuProps,
    liveSyncMenuProps: LiveSyncMenuProps,
};
