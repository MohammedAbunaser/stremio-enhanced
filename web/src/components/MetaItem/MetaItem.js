// Copyright (C) 2017-2023 Smart code 203358507

const React = require('react');
const PropTypes = require('prop-types');
const classnames = require('classnames');
const { useTranslation } = require('react-i18next');
const { useHover } = require('react-aria/useHover');
const filterInvalidDOMProps = require('filter-invalid-dom-props').default;
const { useNavigateWithOrigin } = require('stremio-router');
const { default: Icon } = require('@stremio/stremio-icons/react');
const { default: ActionMenu } = require('stremio/components/ActionMenu');
const { default: Button } = require('stremio/components/Button');
const { default: Image } = require('stremio/components/Image');
const Multiselect = require('stremio/components/Multiselect');
const { default: WatchedBadge } = require('stremio/components/WatchedBadge');
const useBinaryState = require('stremio/common/useBinaryState');
const { default: getMetaDetailsHref } = require('stremio/common/getMetaDetailsHref');
const { preloadDetails } = require('stremio/router/loadRoutes');
const { ICON_FOR_TYPE } = require('stremio/common/CONSTANTS');
const {
    buildExternalPosterUrl,
    extractImdbId,
    extractInlineImdbRating,
} = require('stremio/enhancements/integrations/posterRatings');
const {
    useIntegrationsSettings,
    usePosterRating,
} = require('stremio/enhancements/integrations/usePosterRatings');
const styles = require('./styles');

const RATING_STAR = '\u2605';

const MetaItem = React.memo(({ className, id, _id, type, name, poster, posterShape, posterChangeCursor, progress, newVideos, options, actionMenu, deepLinks, href: customHref, dataset, optionOnSelect, onDismissClick, onPlayClick, watched, live, resuming, imdbRating, links, ...props }) => {
    const { t } = useTranslation();
    const artwork = poster && typeof poster === 'object' ? poster : { src: poster, shape: posterShape, changeCursor: posterChangeCursor };
    const integrations = useIntegrationsSettings();
    const { navigateWithOrigin } = useNavigateWithOrigin();
    const [menuOpen, onMenuOpen, onMenuClose] = useBinaryState(false);
    const { hoverProps, isHovered } = useHover({
        onHoverStart: preloadDetails,
    });
    const href = React.useMemo(() => {
        return typeof customHref === 'string' ? customHref : getMetaDetailsHref(deepLinks);
    }, [customHref, deepLinks]);
    const imdbId = React.useMemo(() => {
        return extractImdbId({ id, _id, href, deepLinks });
    }, [id, _id, href, deepLinks]);
    const inlineRating = React.useMemo(() => {
        return extractInlineImdbRating({ imdbRating, links });
    }, [imdbRating, links]);
    const isStandardPoster = !artwork.shape || artwork.shape === 'poster';
    const externalPosterUrl = React.useMemo(() => {
        if (!isStandardPoster || live) return null;
        return buildExternalPosterUrl(
            imdbId,
            integrations.posterRatingsProvider,
            integrations.rpdbApiKey,
            integrations.topPostersApiKey
        );
    }, [isStandardPoster, live, imdbId, integrations.posterRatingsProvider, integrations.rpdbApiKey, integrations.topPostersApiKey]);
    const [externalPosterFailed, setExternalPosterFailed] = React.useState(false);
    React.useEffect(() => {
        setExternalPosterFailed(false);
    }, [externalPosterUrl]);
    const effectivePosterSrc = externalPosterUrl && !externalPosterFailed ? externalPosterUrl : artwork.src;
    const onPosterImageError = React.useCallback(() => {
        if (externalPosterUrl && !externalPosterFailed) {
            setExternalPosterFailed(true);
        }
    }, [externalPosterUrl, externalPosterFailed]);
    const posterRating = usePosterRating(
        imdbId,
        type,
        inlineRating,
        Boolean(integrations.showPosterRatings && !live),
        Boolean(integrations.mdblistApiKey)
    );
    const metaItemOnClick = React.useCallback((event) => {
        if (typeof props.onClick === 'function') {
            props.onClick(event);
        }

        if (
            !event.defaultPrevented &&
            event.button === 0 &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            (!event.currentTarget.target || event.currentTarget.target === '_self') &&
            typeof href === 'string'
        ) {
            event.preventDefault();
            navigateWithOrigin(href);
        }
    }, [href, navigateWithOrigin, props.onClick]);
    const dismissOnClick = React.useCallback((event) => {
        event.preventDefault();
        event.stopPropagation();
        onDismissClick(event);
    }, [onDismissClick]);
    const playOnClick = React.useCallback((event) => {
        event.preventDefault();
        event.stopPropagation();
        onPlayClick(event);
    }, [onPlayClick]);
    const menuOnSelect = React.useCallback((event) => {
        if (typeof optionOnSelect === 'function') {
            optionOnSelect({
                type: 'select-option',
                value: event.value,
                dataset: dataset,
                reactEvent: event.reactEvent,
                nativeEvent: event.nativeEvent
            });
        }
    }, [dataset, optionOnSelect]);
    const renderPosterFallback = React.useCallback(() => (
        <Icon
            className={styles['placeholder-icon']}
            name={ICON_FOR_TYPE.has(type) ? ICON_FOR_TYPE.get(type) : ICON_FOR_TYPE.get('other')}
        />
    ), [type]);
    const renderMenuLabelContent = React.useCallback(() => (
        <Icon className={styles['icon']} name={'more-vertical'} />
    ), []);
    const hasOptions = Array.isArray(options) && options.length > 0;
    const onContextMenu = React.useCallback((event) => {
        const menuLabel = hasOptions ? event.currentTarget.parentElement.querySelector(`.${styles['menu-label-container']}`) : null;
        if (menuLabel === null || event.ctrlKey || event.shiftKey) {
            return;
        }

        event.preventDefault();
        menuLabel.click();
    }, [hasOptions]);
    return (
        <div {...hoverProps} className={classnames(className, styles['meta-item-container'], styles['poster-shape-poster'], styles[`poster-shape-${artwork.shape}`], { 'active': menuOpen, 'hovered': isHovered, [styles['resuming']]: resuming })}>
            <Button title={name} href={href} {...filterInvalidDOMProps(props)} className={styles['meta-item-link']} onClick={metaItemOnClick} onContextMenu={onContextMenu}>
                <div className={classnames(styles['poster-container'], { 'poster-change-cursor': artwork.changeCursor })}>
                    {
                        onDismissClick ?
                            <div title={t('LIBRARY_RESUME_DISMISS')} className={styles['dismiss-icon-layer']} onClick={dismissOnClick}>
                                <Icon className={styles['dismiss-icon']} name={'close'} />
                                <div className={styles['dismiss-icon-backdrop']} />
                            </div>
                            :
                            null
                    }
                    {
                        watched ?
                            <WatchedBadge className={styles['watched-icon-layer']} />
                            :
                            null
                    }
                    <div className={styles['poster-image-layer']}>
                        <Image
                            className={styles['poster-image']}
                            src={effectivePosterSrc}
                            alt={' '}
                            onError={onPosterImageError}
                            renderFallback={renderPosterFallback}
                        />
                        {
                            live ?
                                <div className={styles['live-badge-layer']}>
                                    <div className={styles['live-badge-label']}>{t('PLAYER_LIVE', { defaultValue: 'Live' })}</div>
                                </div>
                                :
                                null
                        }
                        {
                            !live && posterRating ?
                                <div className={styles['rating-badge-layer']} aria-label={`Rating ${posterRating.primary}`}>
                                    <span className={styles['rating-star']}>{RATING_STAR}</span>
                                    <span className={styles['rating-value']}>{posterRating.primary}</span>
                                    {
                                        posterRating.secondary ?
                                            <span className={styles['rating-secondary']}>{posterRating.secondary}</span>
                                            :
                                            null
                                    }
                                </div>
                                :
                                null
                        }
                    </div>
                    {artwork.overlay}
                    {
                        onPlayClick ?
                            <div title={t('CONTINUE_WATCHING')} className={styles['play-icon-layer']} onClick={playOnClick}>
                                <Icon className={styles['play-icon']} name={'play'} />
                                <div className={styles['play-icon-outer']} />
                                <div className={styles['play-icon-background']} />
                            </div>
                            :
                            null
                    }
                    {
                        progress > 0 ?
                            <div className={styles['progress-bar-layer']}>
                                <div className={styles['progress-bar']} style={{ width: `${progress}%` }} />
                                <div className={styles['progress-bar-background']} />
                            </div>
                            :
                            null
                    }
                    {
                        newVideos > 0 ?
                            <div className={styles['new-videos']}>
                                <div className={styles['layer']} />
                                <div className={styles['layer']} />
                                <div className={styles['layer']}>
                                    <Icon className={styles['icon']} name={'add'} />
                                    <div className={styles['label']}>
                                        {newVideos}
                                    </div>
                                </div>
                            </div>
                            :
                            null
                    }
                </div>
                {
                    (typeof name === 'string' && name.length > 0) || hasOptions ?
                        <div className={classnames(styles['title-bar-container'], { [styles['has-menu']]: hasOptions })}>
                            <div className={styles['title-label']}>
                                {typeof name === 'string' && name.length > 0 ? name : ''}
                            </div>
                        </div>
                        :
                        null
                }
            </Button>
            {
                hasOptions ?
                    actionMenu ?
                        <ActionMenu
                            className={styles['menu-label-container']}
                            title={name}
                            options={options}
                            onOpen={onMenuOpen}
                            onClose={onMenuClose}
                            onSelect={menuOnSelect}
                            tabIndex={-1}
                        >
                            <Icon className={styles['icon']} name={'more-vertical'} />
                        </ActionMenu>
                        :
                        <Multiselect
                            className={styles['menu-label-container']}
                            renderLabelContent={renderMenuLabelContent}
                            options={options}
                            onOpen={onMenuOpen}
                            onClose={onMenuClose}
                            onSelect={menuOnSelect}
                            tabIndex={-1}
                        />
                    :
                    null
            }
        </div>
    );
});

MetaItem.displayName = 'MetaItem';

MetaItem.propTypes = {
    className: PropTypes.string,
    id: PropTypes.string,
    _id: PropTypes.string,
    type: PropTypes.string,
    name: PropTypes.string,
    imdbRating: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    links: PropTypes.array,
    poster: PropTypes.oneOfType([
        PropTypes.string,
        PropTypes.shape({
            src: PropTypes.string,
            shape: PropTypes.oneOf(['poster', 'landscape', 'square']),
            changeCursor: PropTypes.bool,
            overlay: PropTypes.node,
        }),
    ]),
    posterShape: PropTypes.oneOf(['poster', 'landscape', 'square']),
    posterChangeCursor: PropTypes.bool,
    progress: PropTypes.number,
    newVideos: PropTypes.number,
    options: PropTypes.array,
    actionMenu: PropTypes.bool,
    href: PropTypes.string,
    deepLinks: PropTypes.shape({
        metaDetailsVideos: PropTypes.string,
        metaDetailsStreams: PropTypes.string,
        player: PropTypes.string
    }),
    dataset: PropTypes.object,
    optionOnSelect: PropTypes.func,
    onDismissClick: PropTypes.func,
    onPlayClick: PropTypes.func,
    onClick: PropTypes.func,
    watched: PropTypes.bool,
    live: PropTypes.bool,
    resuming: PropTypes.bool
};

module.exports = MetaItem;
