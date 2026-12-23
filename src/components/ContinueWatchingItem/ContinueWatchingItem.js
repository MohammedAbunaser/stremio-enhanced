// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const PropTypes = require('prop-types');
const { useCore } = require('stremio/core');
const { useNavigate } = require('react-router');
const useProfile = require('stremio/common/useProfile');
const { useRouteActive } = require('stremio/common/useRouteFocused');
const { default: toPath } = require('stremio-router/toPath');
const { loadPlayer } = require('stremio/router/loadPlayer');
const { resolveContinueWatchingRoute } = require('stremio/enhancements/bingeSync/matchBingeStream');
const LibItem = require('stremio/components/LibItem');

const ContinueWatchingItem = ({ _id, notifications, ...props }) => {
    const core = useCore();

    const profile = useProfile();
    const navigate = useNavigate();
    const active = useRouteActive();
    const pending = React.useRef(null);
    React.useEffect(() => () => pending.current?.abort(), [active, _id, profile.auth?.user?._id]);
    const encodeStream = React.useCallback((stream) => core.transport.encodeStream(stream), [core.transport]);
    const resume = React.useCallback(async () => {
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        void loadPlayer().catch(() => undefined);
        const routePath = await resolveContinueWatchingRoute({
            detailsDeepLink: props.deepLinks?.metaDetailsStreams ?? props.deepLinks?.metaDetailsVideos,
            seriesId: _id,
            videoId: props.state?.videoId ?? props.state?.video_id,
            profileId: profile.auth?.user?._id,
            bingeWatching: profile.settings.bingeWatching,
            addons: profile.addons,
            encodeStream,
            toPath,
            signal: controller.signal,
        });
        if (controller.signal.aborted) return true;
        if (!routePath) return false;
        // Prefer the core's existing direct playback link over a source-list fallback.
        if (!routePath.startsWith('/player/') && toPath(props.deepLinks?.player ?? '').startsWith('/player/')) return false;
        navigate(routePath);
        return true;
    }, [profile, _id, props.deepLinks, props.state, navigate, encodeStream]);
    const onPreloadPlayer = React.useCallback(() => {
        void loadPlayer().catch(() => undefined);
    }, []);

    const onDismissClick = React.useCallback((event) => {
        event.preventDefault();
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
    }, [_id]);

    return (
        <LibItem
            {...props}
            _id={_id}
            onResume={resume}
            onMouseEnter={onPreloadPlayer}
            actionMenu={true}
            posterChangeCursor={true}
            notifications={notifications}
            onDismissClick={onDismissClick}
        />
    );
};

ContinueWatchingItem.propTypes = {
    _id: PropTypes.string,
    notifications: PropTypes.object,
    state: PropTypes.object,
    deepLinks: PropTypes.shape({
        metaDetailsVideos: PropTypes.string,
        metaDetailsStreams: PropTypes.string,
        player: PropTypes.string
    }),
};

module.exports = ContinueWatchingItem;
