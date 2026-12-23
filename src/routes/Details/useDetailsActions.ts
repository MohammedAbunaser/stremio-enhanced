// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback } from 'react';
import { useCore } from 'stremio/core';
import { useProfile } from 'stremio/common';
import { pushTraktWatched, pushTraktWatchlist } from 'stremio/enhancements/traktSync/traktLibrarySync';

const useDetailsActions = (metaItem: MetaItemMetaDetails | null, libraryItem: LibraryItem | null) => {
    const core = useCore();
    const profile = useProfile();

    const toggleLibrary = useCallback(() => {
        if (metaItem === null) {
            return;
        }

        core.transport.dispatch({
            action: 'Ctx',
            args: metaItem.inLibrary ?
                { action: 'RemoveFromLibrary', args: metaItem.id }
                :
                { action: 'AddToLibrary', args: metaItem },
        });
        void pushTraktWatchlist({
            profile,
            type: metaItem.type,
            id: metaItem.id,
            add: !metaItem.inLibrary,
        });
    }, [core, metaItem, profile]);

    const toggleWatched = useCallback(() => {
        if (metaItem === null) {
            return;
        }

        const nextWatched = !metaItem.watched;
        core.transport.dispatch({
            action: 'MetaDetails',
            args: {
                action: 'MarkAsWatched',
                args: nextWatched,
            },
        });
        void pushTraktWatched({
            profile,
            type: metaItem.type,
            id: metaItem.id,
            watched: nextWatched,
        });
    }, [core, metaItem, profile]);

    const toggleNotifications = useCallback(() => {
        if (libraryItem === null) {
            return;
        }

        core.transport.dispatch({
            action: 'Ctx',
            args: {
                action: 'ToggleLibraryItemNotifications',
                args: [libraryItem._id, !libraryItem.state.noNotif],
            },
        });
    }, [core, libraryItem]);

    const markVideoWatched = useCallback((video: Pick<Video, 'id' | 'released'>, watched: boolean) => {
        core.transport.dispatch({
            action: 'MetaDetails',
            args: {
                action: 'MarkVideoAsWatched',
                args: [{ id: video.id, released: video.released }, watched],
            },
        });
        if (metaItem !== null) {
            void pushTraktWatched({
                profile,
                type: metaItem.type,
                id: metaItem.id,
                videoId: video.id,
                watched,
            });
        }
    }, [core, metaItem, profile]);

    const markSeasonWatched = useCallback((season: number, watched: boolean) => {
        core.transport.dispatch({
            action: 'MetaDetails',
            args: {
                action: 'MarkSeasonAsWatched',
                args: [season, watched],
            },
        });
        if (metaItem !== null) {
            void pushTraktWatched({
                profile,
                type: metaItem.type,
                id: metaItem.id,
                season,
                watched,
            });
        }
    }, [core, metaItem, profile]);

    return { toggleLibrary, toggleWatched, toggleNotifications, markVideoWatched, markSeasonWatched };
};

export default useDetailsActions;
