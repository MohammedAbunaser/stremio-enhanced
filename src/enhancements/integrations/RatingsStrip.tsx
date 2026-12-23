// Copyright (C) 2017-2026 Smart code 203358507

import React, { useEffect, useState } from 'react';
import classNames from 'classnames';
import { fetchMdblistDetails, fetchTmdbReviews } from './integrationsApi';
import type { MultiSourceScores } from './posterRatings';
import { useIntegrationsSettings } from './usePosterRatings';
import styles from './RatingsStrip.less';

type Props = {
    imdbId?: string | null;
    mediaType: 'movie' | 'series';
    fallbackImdb?: string | null;
    active?: boolean;
    className?: string;
};

const IMDB_MARK = 'IMDb';
const TMDB_TOP = 'TM';
const TMDB_BOT = 'DB';
const MC_MARK = 'm';
const MAL_MARK = 'MAL';

const ImdbLogo = () => (
    <svg className={styles['brand-icon']} viewBox={'0 0 38 18'} width={'38'} height={'18'} aria-hidden={'true'}>
        <rect x={'0'} y={'0'} width={'38'} height={'18'} rx={'3.5'} fill={'#f5c518'} />
        <text
            x={'19'}
            y={'13'}
            textAnchor={'middle'}
            fill={'#0b0d14'}
            fontSize={'11.5'}
            fontWeight={'900'}
            fontFamily={'Arial, Helvetica, sans-serif'}
            letterSpacing={'-0.4'}
        >
            {IMDB_MARK}
        </text>
    </svg>
);

const TmdbLogo = () => (
    <svg className={styles['brand-icon']} viewBox={'0 0 22 18'} width={'22'} height={'18'} aria-hidden={'true'}>
        <rect x={'0.5'} y={'0.5'} width={'21'} height={'17'} rx={'3'} fill={'#0d253f'} stroke={'#01b4e4'} strokeWidth={'1'} />
        <text x={'11'} y={'8.3'} textAnchor={'middle'} fill={'#90cea1'} fontSize={'6.6'} fontWeight={'900'} fontFamily={'Arial, sans-serif'}>
            {TMDB_TOP}
        </text>
        <text x={'11'} y={'15.2'} textAnchor={'middle'} fill={'#01b4e4'} fontSize={'6.6'} fontWeight={'900'} fontFamily={'Arial, sans-serif'}>
            {TMDB_BOT}
        </text>
    </svg>
);

const TraktLogo = () => (
    <svg className={styles['brand-icon']} viewBox={'0 0 18 18'} width={'18'} height={'18'} aria-hidden={'true'}>
        <circle cx={'9'} cy={'9'} r={'8.5'} fill={'#ed1c24'} />
        <path d={'M5.3 9.3l2.4 2.4 5-5.2'} fill={'none'} stroke={'#ffffff'} strokeWidth={'2.1'} strokeLinecap={'round'} strokeLinejoin={'round'} />
    </svg>
);

const LetterboxdLogo = () => (
    <svg className={styles['brand-icon']} viewBox={'0 0 28 16'} width={'28'} height={'16'} aria-hidden={'true'}>
        <circle cx={'7'} cy={'8'} r={'5.5'} fill={'#ff8000'} />
        <circle cx={'14'} cy={'8'} r={'5.5'} fill={'#00e054'} fillOpacity={'0.92'} />
        <circle cx={'21'} cy={'8'} r={'5.5'} fill={'#40bcf4'} fillOpacity={'0.92'} />
    </svg>
);

const RottenTomatoesLogo = ({ fresh }: { fresh: boolean }) => (
    <svg className={styles['brand-icon']} viewBox={'0 0 18 18'} width={'18'} height={'18'} aria-hidden={'true'}>
        {fresh ? (
            <>
                <circle cx={'9'} cy={'10.5'} r={'6.5'} fill={'#fa320a'} />
                <path d={'M6.2 4.6c1.5-.8 2.8-.2 2.8.8 0-1 1.4-1.6 2.8-.8-.9 1.2-1.9 1.5-2.8 1.5s-1.9-.3-2.8-1.5z'} fill={'#22c55e'} />
            </>
        ) : (
            <>
                <path
                    d={'M9 2.5l1.6 3.1 3.5-.7-1.5 3.1 2.9 2-3.4.9.6 3.5-3.2-1.8-2.9 2 .4-3.5-3.3-1.2 2.9-2-1.1-3.3 3.3.9z'}
                    fill={'#22c55e'}
                />
            </>
        )}
    </svg>
);

const PopcornLogo = () => (
    <svg className={styles['brand-icon']} viewBox={'0 0 18 18'} width={'18'} height={'18'} aria-hidden={'true'}>
        <circle cx={'6.5'} cy={'5.5'} r={'2.3'} fill={'#fde68a'} />
        <circle cx={'9.5'} cy={'4.5'} r={'2.4'} fill={'#fef3c7'} />
        <circle cx={'12.2'} cy={'5.8'} r={'2.1'} fill={'#fde68a'} />
        <path d={'M4.5 7.2h9l-1.1 8.8h-6.8z'} fill={'#ef4444'} />
        <path d={'M7.2 7.2h1.4l-.3 8.8h-1.1zM10.2 7.2h1.3l-.5 8.8h-1.1z'} fill={'#ffffff'} fillOpacity={'0.85'} />
    </svg>
);

const MetacriticLogo = () => (
    <svg className={styles['brand-icon']} viewBox={'0 0 18 18'} width={'18'} height={'18'} aria-hidden={'true'}>
        <circle cx={'9'} cy={'9'} r={'8'} fill={'#121622'} stroke={'#f5c518'} strokeWidth={'1.8'} />
        <text x={'9'} y={'12.5'} textAnchor={'middle'} fill={'#ffffff'} fontSize={'10.5'} fontWeight={'900'} fontFamily={'Arial, sans-serif'}>
            {MC_MARK}
        </text>
    </svg>
);

const MalLogo = () => (
    <svg className={styles['brand-icon']} viewBox={'0 0 28 18'} width={'28'} height={'18'} aria-hidden={'true'}>
        <rect x={'0'} y={'0'} width={'28'} height={'18'} rx={'3.5'} fill={'#2e51a2'} />
        <text x={'14'} y={'12.8'} textAnchor={'middle'} fill={'#ffffff'} fontSize={'9.5'} fontWeight={'900'} fontFamily={'Arial, sans-serif'}>
            {MAL_MARK}
        </text>
    </svg>
);

const parseFallbackScore = (raw: string | null | undefined): string | null => {
    if (typeof raw !== 'string') return null;
    const match = /\b(\d(?:\.\d)?|10(?:\.0)?)\b/.exec(raw.trim());
    if (!match) return null;
    const num = Number.parseFloat(match[1]);
    return Number.isFinite(num) && num > 0 && num <= 10 ? num.toFixed(1) : null;
};

type RatingEntry = {
    key: string;
    icon: React.ReactNode;
    value: string;
    tone: string;
    title: string;
};

const RatingsStrip = ({ imdbId, mediaType, fallbackImdb = null, active = true, className }: Props) => {
    const integrations = useIntegrationsSettings();
    const [scores, setScores] = useState<MultiSourceScores | null>(null);
    const [tmdbVote, setTmdbVote] = useState<number | null>(null);

    const cleanId = typeof imdbId === 'string' && /^tt\d{5,12}$/.test(imdbId.trim()) ? imdbId.trim() : null;
    const shouldFetch = Boolean(
        active &&
        integrations.showRatingsOnDetails &&
        cleanId &&
        (integrations.mdblistApiKey || integrations.tmdbApiKey)
    );

    useEffect(() => {
        if (!shouldFetch || !cleanId) {
            return;
        }
        let cancelled = false;
        if (integrations.mdblistApiKey) {
            void fetchMdblistDetails(cleanId).then((res) => {
                if (!cancelled) setScores(res);
            });
        } else {
            setScores(null);
        }
        if (integrations.tmdbApiKey) {
            void fetchTmdbReviews({ imdbId: cleanId, mediaType }).then((res) => {
                if (!cancelled) setTmdbVote(res.voteAverage);
            });
        } else {
            setTmdbVote(null);
        }
        return () => {
            cancelled = true;
        };
    }, [shouldFetch, cleanId, mediaType, integrations.mdblistApiKey, integrations.tmdbApiKey]);

    if (!integrations.showRatingsOnDetails) {
        return null;
    }

    const entries: RatingEntry[] = [];
    const imdbValue = scores?.imdb ? scores.imdb.toFixed(1) : parseFallbackScore(fallbackImdb);
    if (imdbValue) {
        entries.push({ key: 'imdb', icon: <ImdbLogo />, value: imdbValue, tone: 'imdb', title: `IMDb ${imdbValue}` });
    }

    const rawTmdb = scores?.tmdb ?? (tmdbVote && tmdbVote > 0 ? tmdbVote : null);
    if (rawTmdb && rawTmdb > 0) {
        const tmdbPercent = rawTmdb <= 10 ? Math.round(rawTmdb * 10) : Math.round(rawTmdb);
        entries.push({ key: 'tmdb', icon: <TmdbLogo />, value: String(tmdbPercent), tone: 'tmdb', title: `TMDB ${tmdbPercent}%` });
    }

    if (scores?.trakt) {
        entries.push({ key: 'trakt', icon: <TraktLogo />, value: String(scores.trakt), tone: 'trakt', title: `Trakt ${scores.trakt}%` });
    }

    if (scores?.letterboxd) {
        entries.push({ key: 'lb', icon: <LetterboxdLogo />, value: scores.letterboxd.toFixed(1), tone: 'letterboxd', title: `Letterboxd ${scores.letterboxd.toFixed(1)}` });
    }

    if (scores?.tomatoes) {
        entries.push({
            key: 'rt',
            icon: <RottenTomatoesLogo fresh={scores.tomatoes >= 60} />,
            value: `${scores.tomatoes}%`,
            tone: scores.tomatoes >= 60 ? 'rt-fresh' : 'rt-rotten',
            title: `Rotten Tomatoes ${scores.tomatoes}%`,
        });
    }

    if (scores?.audience) {
        entries.push({ key: 'aud', icon: <PopcornLogo />, value: `${scores.audience}%`, tone: 'audience', title: `RT Audience ${scores.audience}%` });
    }

    if (scores?.metacritic) {
        entries.push({ key: 'mc', icon: <MetacriticLogo />, value: String(scores.metacritic), tone: 'metacritic', title: `Metacritic ${scores.metacritic}` });
    }

    if (scores?.mal) {
        entries.push({ key: 'mal', icon: <MalLogo />, value: scores.mal.toFixed(1), tone: 'mal', title: `MyAnimeList ${scores.mal.toFixed(1)}` });
    }

    if (entries.length === 0) {
        return null;
    }

    return (
        <div className={classNames(className, styles['ratings-strip'])} aria-label={'Multi-source ratings'}>
            {entries.map((entry) => (
                <div key={entry.key} className={classNames(styles['item'], styles[`tone-${entry.tone}`])} title={entry.title}>
                    {entry.icon}
                    <span className={styles['value']}>{entry.value}</span>
                </div>
            ))}
        </div>
    );
};

export default RatingsStrip;
