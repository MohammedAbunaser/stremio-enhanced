// Copyright (C) 2017-2025 Smart code 203358507

import React from 'react';
import Board from 'stremio/routes/Board';
import { PLAYER_PATH, META_DETAILS_PATH, LEGACY_META_DETAILS_PATH } from './getBackFallback';
import { loadPlayer } from './loadPlayer';
import {
    loadAddons,
    loadCalendar,
    loadDetails,
    loadDiscover,
    loadDownloads,
    loadIntro,
    loadLibrary,
    loadManageProfiles,
    loadNotFound,
    loadSearch,
    loadSettings,
    loadUserProfiles,
} from './loadRoutes';

const Player = React.lazy(loadPlayer);
const Details = React.lazy(loadDetails);
const Discover = React.lazy(loadDiscover);
const Library = React.lazy(loadLibrary);
const Calendar = React.lazy(loadCalendar);
const Search = React.lazy(loadSearch);
const Downloads = React.lazy(loadDownloads);
const Addons = React.lazy(loadAddons);
const Settings = React.lazy(loadSettings);
const Intro = React.lazy(loadIntro);
const UserProfiles = React.lazy(loadUserProfiles);
const ManageProfiles = React.lazy(loadManageProfiles);
const NotFound = React.lazy(loadNotFound);

const fallback = <div role="status" aria-busy="true" />;
const lazyElement = (Component: React.ComponentType) => (
    <React.Suspense fallback={fallback}>
        <Component />
    </React.Suspense>
);

export default [
    {
        id: 'intro',
        path: '/intro',
        view: 1,
        element: lazyElement(Intro),
    },
    {
        id: 'discover',
        path: '/discover/:transportUrl?/:type?/:catalogId?',
        view: 1,
        element: lazyElement(Discover),
    },
    {
        id: 'library',
        path: '/library/:type?',
        view: 1,
        element: lazyElement(Library),
    },
    {
        id: 'calendar',
        path: '/calendar/:year?/:month?',
        view: 1,
        element: lazyElement(Calendar),
    },
    {
        id: 'continue_watching',
        path: '/continuewatching/:type?',
        view: 1,
        element: lazyElement(Library),
    },
    {
        id: 'search',
        path: '/search',
        view: 1,
        element: lazyElement(Search),
    },
    {
        id: 'downloads',
        path: '/downloads',
        view: 1,
        element: lazyElement(Downloads),
    },
    {
        id: 'metadetails',
        path: META_DETAILS_PATH,
        view: 2,
        element: lazyElement(Details),
    },
    {
        id: 'metadetails',
        path: LEGACY_META_DETAILS_PATH,
        view: 2,
        element: lazyElement(Details),
    },
    {
        id: 'addons',
        path: '/addons/:type?/:transportUrl?/:catalogId?',
        view: 3,
        element: lazyElement(Addons),
    },
    {
        id: 'settings',
        path: '/settings/:page?/:profileId?/:section?',
        view: 3,
        element: lazyElement(Settings),
    },
    {
        id: 'profiles',
        path: '/user-profiles',
        view: 3,
        element: lazyElement(UserProfiles),
    },
    {
        id: 'manage_profiles',
        path: '/manage-profiles/:id?',
        view: 3,
        element: lazyElement(ManageProfiles),
    },
    {
        id: 'player',
        path: PLAYER_PATH,
        view: 4,
        element: lazyElement(Player),
    },
    {
        id: 'board',
        path: '/',
        view: 0,
        element: <Board />,
    },
    {
        id: '',
        path: '*',
        view: 1,
        element: lazyElement(NotFound),
    },
];
