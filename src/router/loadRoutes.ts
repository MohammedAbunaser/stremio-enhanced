export const loadDetails = () => import(/* webpackChunkName: "route-details" */ 'stremio/routes/Details').then((m) => ({ default: m.default ?? m }));
export const loadDiscover = () => import(/* webpackChunkName: "route-discover" */ 'stremio/routes/Discover').then((m) => ({ default: m.default ?? m }));
export const loadLibrary = () => import(/* webpackChunkName: "route-library" */ 'stremio/routes/Library').then((m) => ({ default: m.default ?? m }));
export const loadCalendar = () => import(/* webpackChunkName: "route-calendar" */ 'stremio/routes/Calendar').then((m) => ({ default: m.default ?? m }));
export const loadSearch = () => import(/* webpackChunkName: "route-search" */ 'stremio/routes/Search').then((m) => ({ default: m.default ?? m }));
export const loadDownloads = () => import(/* webpackChunkName: "route-downloads" */ 'stremio/routes/Downloads').then((m) => ({ default: m.default ?? m }));
export const loadAddons = () => import(/* webpackChunkName: "route-addons" */ 'stremio/routes/Addons').then((m) => ({ default: m.default ?? m }));
export const loadSettings = () => import(/* webpackChunkName: "route-settings" */ 'stremio/routes/Settings').then((m) => ({ default: m.default ?? m }));
export const loadIntro = () => import(/* webpackChunkName: "route-intro" */ 'stremio/routes/Intro').then((m) => ({ default: m.default ?? m }));
export const loadUserProfiles = () => import(/* webpackChunkName: "route-profiles" */ 'stremio/routes/UserProfiles').then((m) => ({ default: m.default ?? m }));
export const loadManageProfiles = () => import(/* webpackChunkName: "route-manage-profiles" */ 'stremio/routes/ManageProfiles').then((m) => ({ default: m.default ?? m }));
export const loadNotFound = () => import(/* webpackChunkName: "route-notfound" */ 'stremio/routes/NotFound').then((m) => ({ default: m.default ?? m }));

let detailsPreloaded = false;
export const preloadDetails = () => {
    if (detailsPreloaded) return;
    detailsPreloaded = true;
    void loadDetails().catch(() => { detailsPreloaded = false; });
};

let commonPreloaded = false;
export const preloadCommonRoutes = () => {
    if (commonPreloaded) return;
    commonPreloaded = true;
    void loadDetails().catch(() => undefined);
    void loadLibrary().catch(() => undefined);
    void loadDiscover().catch(() => undefined);
};
