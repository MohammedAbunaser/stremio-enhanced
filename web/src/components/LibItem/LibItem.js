// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const { useNavigate } = require('react-router');
const { useNavigateWithOrigin } = require('stremio-router');
const { default: toPath } = require('stremio-router/toPath');
const PropTypes = require('prop-types');
const { useCore } = require('stremio/core');
const { default: getMetaDetailsHref } = require('stremio/common/getMetaDetailsHref');
const MetaItem = require('stremio/components/MetaItem');
const { t } = require('i18next');

const LibItem = ({ _id, removable, notifications, watched, detailsVideosFirst, onResume, ...props }) => {
    const navigate = useNavigate();
    const { navigateWithOrigin } = useNavigateWithOrigin();
    const core = useCore();
    const [resuming, setResuming] = React.useState(false);
    const resumePending = React.useRef(false);
    const detailsHref = React.useMemo(() => getMetaDetailsHref(props.deepLinks, detailsVideosFirst), [props.deepLinks, detailsVideosFirst]);
    const playerHref = props.deepLinks && typeof props.deepLinks.player === 'string' ? props.deepLinks.player : null;
    const canPlay = playerHref !== null || typeof onResume === 'function';

    const newVideos = React.useMemo(() => {
        const count = notifications.items?.[_id]?.length ?? 0;
        return Math.min(Math.max(count, 0), 99);
    }, [_id, notifications]);

    const options = React.useMemo(() => {
        return [
            { label: 'LIBRARY_PLAY', value: 'play' },
            { label: 'LIBRARY_DETAILS', value: 'details' },
            { label: 'LIBRARY_RESUME_DISMISS', value: 'dismiss' },
            { label: watched ? 'CTX_MARK_UNWATCHED' : 'CTX_MARK_WATCHED', value: 'watched' },
            { label: 'LIBRARY_REMOVE', value: 'remove' },
        ].filter(({ value }) => {
            switch (value) {
                case 'play':
                    return canPlay;
                case 'details':
                    return typeof detailsHref === 'string';
                case 'watched':
                    return typeof watched !== 'undefined' && typeof detailsHref === 'string';
                case 'dismiss':
                    return typeof _id === 'string' && (typeof props.onDismissClick === 'function' || props.progress !== null && !isNaN(props.progress) && props.progress > 0);
                case 'remove':
                    return typeof _id === 'string' && removable;
            }
        }).map((option) => ({
            ...option,
            label: t(option.label)
        }));
    }, [_id, removable, props.progress, props.onDismissClick, canPlay, detailsHref, watched]);

    const play = React.useCallback(async () => {
        if (resumePending.current) return;
        resumePending.current = true;
        setResuming(true);
        try {
            if (onResume && await onResume()) return;
            if (playerHref !== null) {
                const path = toPath(playerHref);
                navigate(path + (onResume && path.startsWith('/player/') ? (path.includes('?') ? '&' : '?') + 'resume=1' : ''));
            } else if (detailsHref !== null) {
                navigateWithOrigin(detailsHref);
            }
        } finally {
            resumePending.current = false;
            setResuming(false);
        }
    }, [onResume, playerHref, detailsHref, navigate, navigateWithOrigin]);

    const optionOnSelect = React.useCallback(async (event) => {
        if (typeof props.optionOnSelect === 'function') {
            props.optionOnSelect(event);
        }

        if (!event.nativeEvent.optionSelectPrevented) {
            switch (event.value) {
                case 'play': {
                    await play();
                    break;
                }
                case 'details': {
                    if (typeof detailsHref === 'string') {
                        navigateWithOrigin(detailsHref);
                    }

                    break;
                }
                case 'watched': {
                    if (typeof _id === 'string') {
                        core.transport.dispatch({
                            action: 'Ctx',
                            args: {
                                action: 'LibraryItemMarkAsWatched',
                                args: {
                                    id: _id,
                                    is_watched: !watched
                                }
                            }
                        });
                    }

                    break;
                }
                case 'dismiss': {
                    if (typeof _id === 'string') {
                        core.transport.dispatch({
                            action: 'Ctx',
                            args: {
                                action: 'RewindLibraryItem',
                                args: _id
                            }
                        });
                        core.transport.dispatch({
                            action: 'Ctx',
                            args: {
                                action: 'DismissNotificationItem',
                                args: _id
                            }
                        });
                    }

                    break;
                }
                case 'remove': {
                    if (typeof _id === 'string') {
                        core.transport.dispatch({
                            action: 'Ctx',
                            args: {
                                action: 'RemoveFromLibrary',
                                args: _id
                            }
                        });
                    }

                    break;
                }
            }
        }
    }, [_id, detailsHref, navigateWithOrigin, props.optionOnSelect, watched, play]);

    const onPlayClick = React.useCallback((event) => {
        event.preventDefault();
        void play();
    }, [play]);
    const onCardClick = React.useCallback((event) => {
        if (typeof props.onClick === 'function') props.onClick(event);
        if (!event.defaultPrevented && onResume && event.button === 0 &&
            !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
            (!event.currentTarget.target || event.currentTarget.target === '_self')) {
            onPlayClick(event);
        }
    }, [props.onClick, onResume, onPlayClick]);

    return (
        <MetaItem
            {...props}
            href={detailsHref}
            watched={watched}
            resuming={resuming}
            newVideos={newVideos}
            options={options}
            optionOnSelect={optionOnSelect}
            onClick={onCardClick}
            onPlayClick={canPlay && props.progress > 0 ? onPlayClick : null}
        />
    );
};

LibItem.propTypes = {
    _id: PropTypes.string,
    removable: PropTypes.bool,
    progress: PropTypes.number,
    notifications: PropTypes.object,
    watched: PropTypes.bool,
    detailsVideosFirst: PropTypes.bool,
    actionMenu: PropTypes.bool,
    deepLinks: PropTypes.shape({
        metaDetailsVideos: PropTypes.string,
        metaDetailsStreams: PropTypes.string,
        player: PropTypes.string
    }),
    optionOnSelect: PropTypes.func,
    onClick: PropTypes.func,
    onDismissClick: PropTypes.func,
    onResume: PropTypes.func
};

module.exports = React.memo(LibItem);
