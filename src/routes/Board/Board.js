// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const classnames = require('classnames');
const useTranslate = require('stremio/common/useTranslate');
const { default: useVisibleCatalogs } = require('stremio/common/useVisibleCatalogs');
const { useStreamingServer, useNotifications, withCoreSuspender, useProfile } = require('stremio/common');
const { ContinueWatchingItem, EventModal, LiveTvContinueWatchingItem, MainNavBars, MetaItem, MetaRow } = require('stremio/components');
const useBoard = require('./useBoard');
const useContinueWatchingPreview = require('./useContinueWatchingPreview');
const { default: useLiveTvContinueWatching } = require('./useLiveTvContinueWatching');
const { default: Spotlight, Placeholder: SpotlightPlaceholder } = require('./Spotlight');
const { default: useScrolledPast } = require('./Spotlight/useScrolledPast');
const styles = require('./styles');
const { default: StreamingServerWarning } = require('./StreamingServerWarning');
const { default: WelcomeSupportersModal } = require('stremio/components/WelcomeSupportersModal');
const { default: RemoteNotification } = require('stremio/components/RemoteNotification');

const THRESHOLD = 5;

const Board = () => {
    const t = useTranslate();
    const streamingServer = useStreamingServer();
    const continueWatchingPreview = useContinueWatchingPreview();
    const liveTvContinueWatching = useLiveTvContinueWatching();
    const [board, loadBoardRows] = useBoard();
    const notifications = useNotifications();
    const profile = useProfile();
    const liveTvCatalog = React.useMemo(() => ({
        items: (Array.isArray(liveTvContinueWatching.items) ? liveTvContinueWatching.items : [])
            .map((item) => ({ ...item, posterShape: 'landscape' })),
    }), [liveTvContinueWatching.items]);
    const sessionSeedRef = React.useRef(Math.floor(Math.random() * 1_000_000));
    const rawSpotlight = board.spotlight?.type === 'Ready' ? board.spotlight.content : [];
    const spotlightItems = React.useMemo(() => {
        const poolById = new Map();
        const addIfEligible = (item) => {
            if (!item || !item.id || poolById.has(item.id)) return;
            if (typeof item.background !== 'string' || !item.background.trim()) return;
            poolById.set(item.id, item);
        };

        // Gather diverse candidates across all loaded Board catalogs (movies, series, anime, etc.)
        const catalogPools = [];
        for (const catalog of board.catalogs) {
            if (catalog?.content?.type === 'Ready' && Array.isArray(catalog.content.content)) {
                const eligible = catalog.content.content.filter(
                    (item) => item && item.id && typeof item.background === 'string' && item.background.trim().length > 0
                );
                if (eligible.length > 0) {
                    catalogPools.push(eligible);
                }
            }
        }

        // Round-robin pick from each catalog so movies, series, and anime are evenly represented
        const maxPerRound = 4;
        for (let round = 0; round < maxPerRound && poolById.size < 20; round++) {
            for (const list of catalogPools) {
                if (list[round]) {
                    addIfEligible(list[round]);
                }
            }
        }
        for (const item of rawSpotlight) {
            addIfEligible(item);
        }

        const candidates = Array.from(poolById.values());
        if (candidates.length <= 1) return candidates;

        // Deterministic session shuffle (stable while on Home, fresh each visit)
        let seed = sessionSeedRef.current;
        const nextRand = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 0x100000000;
        };
        for (let i = candidates.length - 1; i > 0; i--) {
            const j = Math.floor(nextRand() * (i + 1));
            [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
        }
        return candidates.slice(0, 8);
    }, [rawSpotlight, board.catalogs]);
    const spotlightVisible = spotlightItems.length > 0 || board.spotlight?.type === 'Loading';
    const boardCatalogsOffset =
        (spotlightVisible ? 1 : 0) +
        (continueWatchingPreview.items.length > 0 ? 1 : 0) +
        (liveTvCatalog.items.length > 0 ? 1 : 0);
    const showStreamingServerWarning = React.useMemo(() => {
        return streamingServer.settings !== null && streamingServer.settings.type === 'Err' && (
            isNaN(profile.settings.streamingServerWarningDismissed.getTime()) ||
            profile.settings.streamingServerWarningDismissed.getTime() < Date.now());
    }, [profile.settings, streamingServer.settings]);
    const { catalogRows, scrollContainerRef, onScroll } = useVisibleCatalogs({
        catalogs: board.catalogs,
        loadRange: loadBoardRows,
        leadingRows: boardCatalogsOffset,
        preloadRows: THRESHOLD,
    });
    const spotlightSentinelRef = React.useRef(null);
    const scrolledPastSpotlight = useScrolledPast(spotlightSentinelRef, scrollContainerRef, spotlightItems.length > 0);
    return (
        <div className={styles['board-container']}>
            <EventModal />
            <RemoteNotification catalogs={board.catalogs} watching={continueWatchingPreview.items} />
            <MainNavBars className={classnames(styles['board-content-container'], { [styles['with-spotlight']]: spotlightVisible, [styles['scrolled']]: scrolledPastSpotlight })} route={'board'}>
                <div ref={scrollContainerRef} className={styles['board-content']} onScroll={onScroll}>
                    {
                        spotlightItems.length > 0 ?
                            <Spotlight
                                key={spotlightItems[0].id}
                                className={styles['board-spotlight']}
                                items={spotlightItems}
                                sentinelRef={spotlightSentinelRef}
                                offscreen={scrolledPastSpotlight}
                            />
                            :
                            spotlightVisible ?
                                <SpotlightPlaceholder className={styles['board-spotlight']} />
                                :
                                null
                    }
                    {
                        continueWatchingPreview.items.length > 0 ?
                            <MetaRow
                                className={classnames(styles['board-row'], styles['continue-watching-row'], 'animation-fade-in')}
                                title={t.string('BOARD_CONTINUE_WATCHING')}
                                catalog={continueWatchingPreview}
                                itemComponent={ContinueWatchingItem}
                                notifications={notifications}
                            />
                            :
                            null
                    }
                    {
                        liveTvCatalog.items.length > 0 ?
                            <MetaRow
                                className={classnames(styles['board-row'], styles['board-row-landscape'], 'animation-fade-in')}
                                title={t.string('BOARD_CONTINUE_WATCHING_LIVE')}
                                catalog={liveTvCatalog}
                                itemComponent={LiveTvContinueWatchingItem}
                                notifications={notifications}
                            />
                            :
                            null
                    }
                    {catalogRows.map(({ catalog, index }) => {
                        switch (catalog.content?.type) {
                            case 'Ready': {
                                return (
                                    <MetaRow
                                        key={index}
                                        className={classnames(styles['board-row'], styles[`board-row-${catalog.content.content[0].posterShape}`], 'animation-fade-in')}
                                        catalog={catalog}
                                        itemComponent={MetaItem}
                                    />
                                );
                            }
                            case 'Err': {
                                if (catalog.content.content !== 'EmptyContent') {
                                    return (
                                        <MetaRow
                                            key={index}
                                            className={classnames(styles['board-row'], 'animation-fade-in')}
                                            catalog={catalog}
                                            message={catalog.content.content}
                                        />
                                    );
                                }
                                return null;
                            }
                            default: {
                                return (
                                    <MetaRow.Placeholder
                                        key={index}
                                        className={classnames(styles['board-row'], styles['board-row-poster'], 'animation-fade-in')}
                                        catalog={catalog}
                                        title={t.catalogTitle(catalog)}
                                    />
                                );
                            }
                        }
                    })}
                </div>
            </MainNavBars>
            {
                showStreamingServerWarning ?
                    <StreamingServerWarning className={styles['board-warning-container']} />
                    :
                    null
            }
            <WelcomeSupportersModal />
        </div>
    );
};

const BoardFallback = () => (
    <div className={styles['board-container']}>
        <MainNavBars className={styles['board-content-container']} route={'board'} />
    </div>
);

module.exports = withCoreSuspender(Board, BoardFallback);
