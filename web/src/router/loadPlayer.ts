// Copyright (C) 2017-2026 Smart code 203358507

let pending: ReturnType<typeof importPlayer> | undefined;
const importPlayer = () => import(/* webpackChunkName: "player" */ '../routes/Player/Player.js');

export const loadPlayer = () => {
    if (!pending) {
        pending = importPlayer().catch((error) => {
            pending = undefined;
            throw error;
        });
    }
    return pending;
};
