// Copyright (C) 2017-2026 Smart code 203358507

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { Toggle } from 'stremio/components';
import { usePlatform, useToast } from 'stremio/common';
import { useCore } from 'stremio/core';
import {
    getSettings,
    setSetting,
    subscribeSettings,
    type IntegrationsSettings,
    type EnhancedSettings,
    type PosterRatingsProvider,
} from 'stremio/enhancements/config';
import { syncTraktLibrary } from 'stremio/enhancements/traktSync/traktLibrarySync';
import { Group, Row, RowButton } from '../components';
import styles from './Integrations.less';

type Props = {
    profile: Profile,
    trakt: {
        authenticated: boolean,
        toggle: () => void,
    },
};

type ApiKeyFieldProps = {
    value: string,
    placeholder: string,
    ariaLabel: string,
    onChange: (nextValue: string) => void,
};

const ApiKeyField = ({ value, placeholder, ariaLabel, onChange }: ApiKeyFieldProps) => {
    const { t } = useTranslation();
    const [revealed, setRevealed] = useState(false);

    return (
        <div className={styles['key-field']}>
            <input
                type={revealed ? 'text' : 'password'}
                className={styles['key-input']}
                aria-label={ariaLabel}
                placeholder={placeholder}
                autoComplete={'off'}
                spellCheck={false}
                value={value}
                onChange={(event) => onChange(event.target.value)}
            />
            {value.trim().length > 0 ? (
                <>
                    <span className={styles['saved-dot']} title={'Configured'} />
                    <button
                        type={'button'}
                        className={styles['key-action']}
                        onClick={() => setRevealed((prev) => !prev)}
                    >
                        {revealed
                            ? t('ENHANCED_HIDE', { defaultValue: 'Hide' })
                            : t('ENHANCED_SHOW', { defaultValue: 'Show' })}
                    </button>
                    <button
                        type={'button'}
                        className={styles['key-action']}
                        onClick={() => onChange('')}
                    >
                        {t('ENHANCED_CLEAR', { defaultValue: 'Clear' })}
                    </button>
                </>
            ) : null}
        </div>
    );
};

const POSTER_PROVIDERS: { value: PosterRatingsProvider, label: string }[] = [
    { value: 'off', label: 'Off' },
    { value: 'rpdb', label: 'RPDB' },
    { value: 'top_posters', label: 'Top Posters' },
];

const Integrations = ({ profile, trakt }: Props) => {
    const { t } = useTranslation();
    const platform = usePlatform();
    const toast = useToast();
    const core = useCore();
    const [syncingTrakt, setSyncingTrakt] = useState(false);
    const [enhancedSettings, setEnhancedSettings] = useState<EnhancedSettings>(() => getSettings());

    useEffect(() => {
        return subscribeSettings(setEnhancedSettings);
    }, []);

    const integrations = enhancedSettings.integrations;

    const updateIntegration = useCallback(<K extends keyof IntegrationsSettings>(key: K, value: IntegrationsSettings[K]) => {
        const current = getSettings().integrations;
        setSetting('integrations', {
            ...current,
            [key]: typeof value === 'string' ? value.trim() : value,
        });
    }, []);

    const onSyncTraktNow = useCallback(async () => {
        if (syncingTrakt) return;
        setSyncingTrakt(true);
        try {
            const result = await syncTraktLibrary({ profile, core, force: true });
            if (result.ok) {
                toast.show({
                    type: 'success',
                    title: result.added > 0 || result.markedWatched > 0
                        ? `Trakt synced: +${result.added} library, ${result.markedWatched} watched`
                        : `Trakt library is up to date (${result.totalTraktItems} items)`,
                    timeout: 4500,
                });
            } else {
                toast.show({
                    type: 'error',
                    title: 'Trakt sync failed — reconnect Trakt or check local helper',
                    timeout: 4500,
                });
            }
        } finally {
            setSyncingTrakt(false);
        }
    }, [syncingTrakt, profile, core, toast]);

    const traktDescription = useMemo(() => {
        if (profile.auth === null) {
            return t('SETTINGS_TRAKT_GUEST_DESC');
        }

        return trakt.authenticated
            ? 'Connected — powers watch sync, 1–10 ratings, and community comments on Details.'
            : t('SETTINGS_TRAKT_DESC');
    }, [t, profile.auth, trakt.authenticated]);

    const onCalendarSubscribe = useCallback(() => {
        if (!profile.auth) return;

        const protocol = platform.name === 'ios' ? 'webcal' : 'https';
        const url = `${protocol}://www.strem.io/calendar/${profile.auth.user._id}.ics`;
        platform.openExternal(url);

        toast.show({
            type: 'success',
            title: platform.name === 'ios' ?
                t('SETTINGS_SUBSCRIBE_CALENDAR_IOS_TOAST') :
                t('SETTINGS_SUBSCRIBE_CALENDAR_TOAST'),
            timeout: 25000
        });
    }, [profile.auth, platform, toast, t]);

    return (
        <div className={styles['integrations-groups']}>
            <div>
                <div className={styles['section-heading']}>{t('ENHANCED_SECTION_TRAKT', { defaultValue: 'Trakt & Account Sync' })}</div>
                <Group>
                    <Row rowId={'trakt'} label={t('SETTINGS_TRAKT')} description={traktDescription} icon={'trakt'} stackOnPhone={true}>
                        <RowButton
                            label={trakt.authenticated ? t('SETTINGS_TRAKT_DISCONNECT') : t('SETTINGS_TRAKT_AUTHENTICATE')}
                            external={!trakt.authenticated}
                            disabled={profile.auth === null}
                            onClick={trakt.toggle}
                        />
                    </Row>
                    {
                        trakt.authenticated ?
                            <Row
                                rowId={'trakt-library-sync'}
                                label={'Sync Trakt Library'}
                                description={'Import your Trakt watchlist, watched history, and progress into Stremio Library'}
                                icon={'trakt'}
                                stackOnPhone={true}
                            >
                                <RowButton
                                    label={syncingTrakt ? 'Syncing...' : 'Sync now'}
                                    disabled={syncingTrakt}
                                    onClick={onSyncTraktNow}
                                />
                            </Row>
                            :
                            null
                    }
                </Group>
            </div>

            <div>
                <div className={styles['section-heading']}>{t('ENHANCED_SECTION_POSTER_RATINGS', { defaultValue: 'Poster Ratings (Toggle Either or Both)' })}</div>
                <Group>
                    <Row
                        rowId={'poster-ratings-badge'}
                        label={'Native Glass Rating Badges on Posters'}
                        description={'Optional: show a corner rating pill on catalog posters (off by default — ratings appear on Hero & Details)'}
                    >
                        <Toggle
                            checked={integrations.showPosterRatings}
                            onClick={() => updateIntegration('showPosterRatings', !integrations.showPosterRatings)}
                        />
                    </Row>
                    <Row
                        rowId={'poster-ratings-provider'}
                        label={'Poster Artwork Provider (RPDB / Top Posters)'}
                        description={'Replace poster artwork with rating-stamped posters across Home, Discover, Library, and Search'}
                        stackOnPhone={true}
                    >
                        <div className={styles['segmented']} role={'radiogroup'} aria-label={'Poster Artwork Provider'}>
                            {POSTER_PROVIDERS.map((option) => (
                                <button
                                    key={option.value}
                                    type={'button'}
                                    role={'radio'}
                                    aria-checked={integrations.posterRatingsProvider === option.value}
                                    className={classNames(styles['segment-btn'], {
                                        [styles['active']]: integrations.posterRatingsProvider === option.value,
                                    })}
                                    onClick={() => updateIntegration('posterRatingsProvider', option.value)}
                                >
                                    {option.label}
                                </button>
                            ))}
                        </div>
                    </Row>
                    <Row
                        rowId={'rpdb-api-key'}
                        label={'RPDB API Key'}
                        description={'RatingPosterDB key (e.g. t0-free-rpdb or your paid tier key)'}
                        stackOnPhone={true}
                    >
                        <ApiKeyField
                            ariaLabel={'RPDB API Key'}
                            placeholder={'t0-free-rpdb or paid key'}
                            value={integrations.rpdbApiKey}
                            onChange={(val) => updateIntegration('rpdbApiKey', val)}
                        />
                    </Row>
                    <Row
                        rowId={'top-posters-api-key'}
                        label={'Top Posters API Key'}
                        description={'Your Top Posters API key for rating-overlaid posters'}
                        stackOnPhone={true}
                    >
                        <ApiKeyField
                            ariaLabel={'Top Posters API Key'}
                            placeholder={'Enter Top Posters API key'}
                            value={integrations.topPostersApiKey}
                            onChange={(val) => updateIntegration('topPostersApiKey', val)}
                        />
                    </Row>
                </Group>
            </div>

            <div>
                <div className={styles['section-heading']}>{t('ENHANCED_SECTION_RATINGS_REVIEWS', { defaultValue: 'Ratings & Reviews Enrichment' })}</div>
                <Group>
                    <Row
                        rowId={'mdblist-api-key'}
                        label={'MDBList API Key'}
                        description={'Enables multi-source ratings (IMDb, Rotten Tomatoes, Metacritic, Trakt, MAL, Letterboxd) on Details and batch poster enrichment'}
                        stackOnPhone={true}
                    >
                        <ApiKeyField
                            ariaLabel={'MDBList API Key'}
                            placeholder={'Enter MDBList API key'}
                            value={integrations.mdblistApiKey}
                            onChange={(val) => updateIntegration('mdblistApiKey', val)}
                        />
                    </Row>
                    <Row
                        rowId={'details-ratings-strip'}
                        label={'Show Ratings Strip on Hero & Details'}
                        description={'Display inline IMDb, TMDB, Trakt, Letterboxd, Rotten Tomatoes, Metacritic, and MAL ratings on Home Spotlight Hero and Details pages'}
                    >
                        <Toggle
                            checked={integrations.showRatingsOnDetails}
                            onClick={() => updateIntegration('showRatingsOnDetails', !integrations.showRatingsOnDetails)}
                        />
                    </Row>
                    <Row
                        rowId={'tmdb-api-key'}
                        label={'TMDB API Key / Read Access Token'}
                        description={'Supports both TMDB v3 API keys and v4 Bearer tokens for community reviews and rating enrichment'}
                        stackOnPhone={true}
                    >
                        <ApiKeyField
                            ariaLabel={'TMDB API Key'}
                            placeholder={'Enter TMDB v3 key or v4 token'}
                            value={integrations.tmdbApiKey}
                            onChange={(val) => updateIntegration('tmdbApiKey', val)}
                        />
                    </Row>
                    <Row
                        rowId={'details-comments-toggle'}
                        label={'Show Comments & Reviews on Details'}
                        description={'Enable the Comments & Reviews button on Details (Trakt comments + TMDB reviews with spoiler blur)'}
                    >
                        <Toggle
                            checked={integrations.showCommentsOnDetails}
                            onClick={() => updateIntegration('showCommentsOnDetails', !integrations.showCommentsOnDetails)}
                        />
                    </Row>
                </Group>
            </div>

            <div>
                <div className={styles['section-heading']}>{t('ENHANCED_SECTION_SKIP_PROVIDERS', { defaultValue: 'Skip Segments Providers (Intro / Outro / Recap)' })}</div>
                <Group>
                    <Row
                        rowId={'skip-aniskip'}
                        label={'AniSkip (Anime)'}
                        description={'Auto-maps multi-season & long-running anime (e.g. Detective Conan, One Piece) to absolute episode numbers'}
                    >
                        <Toggle
                            checked={integrations.useAniSkip}
                            onClick={() => updateIntegration('useAniSkip', !integrations.useAniSkip)}
                        />
                    </Row>
                    <Row
                        rowId={'skip-animeskip'}
                        label={'Anime-Skip'}
                        description={'Additional anime opening, ending, and recap timestamps via Anime-Skip GraphQL API'}
                    >
                        <Toggle
                            checked={integrations.useAnimeSkip}
                            onClick={() => updateIntegration('useAnimeSkip', !integrations.useAnimeSkip)}
                        />
                    </Row>
                    <Row
                        rowId={'animeskip-client-id'}
                        label={'Anime-Skip Client ID'}
                        description={'Your Anime-Skip Client ID (X-Client-ID) for opening/ending lookup'}
                        stackOnPhone={true}
                    >
                        <ApiKeyField
                            ariaLabel={'Anime-Skip Client ID'}
                            placeholder={'Enter Anime-Skip Client ID'}
                            value={integrations.animeSkipClientId}
                            onChange={(val) => updateIntegration('animeSkipClientId', val)}
                        />
                    </Row>
                    <Row
                        rowId={'skip-introdb'}
                        label={'IntroDB (TheIntroDB & IntroDB.app)'}
                        description={'Crowd-sourced intro, recap, and outro segments for TV shows and movies'}
                    >
                        <Toggle
                            checked={integrations.useIntroDb}
                            onClick={() => updateIntegration('useIntroDb', !integrations.useIntroDb)}
                        />
                    </Row>
                    <Row
                        rowId={'introdb-api-key'}
                        label={'IntroDB API Key'}
                        description={'Optional API key for authenticated TheIntroDB / IntroDB requests'}
                        stackOnPhone={true}
                    >
                        <ApiKeyField
                            ariaLabel={'IntroDB API Key'}
                            placeholder={'Optional IntroDB API key'}
                            value={integrations.introDbApiKey}
                            onChange={(val) => updateIntegration('introDbApiKey', val)}
                        />
                    </Row>
                </Group>
            </div>

            <div>
                <div className={styles['section-heading']}>{t('CALENDAR', { defaultValue: 'Calendar' })}</div>
                <Group>
                    <Row
                        rowId={'calendar'}
                        label={t('SETTINGS_SUBSCRIBE_CALENDAR')}
                        description={profile.auth === null ? t('SETTINGS_CALENDAR_GUEST_DESC') : t('SETTINGS_CALENDAR_DESC')}
                        icon={'calendar'}
                        stackOnPhone={true}
                    >
                        <RowButton
                            label={t('SETTINGS_CALENDAR_SUBSCRIBE')}
                            disabled={profile.auth === null}
                            onClick={onCalendarSubscribe}
                        />
                    </Row>
                </Group>
            </div>
        </div>
    );
};

export default Integrations;
