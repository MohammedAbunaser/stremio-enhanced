// Copyright (C) 2017-2026 Smart code 203358507

export const createSharedRequest = <T>() => {
    const pending = new Map<string, { controller: AbortController; promise: Promise<T>; consumers: number }>();

    return (key: string, load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> => {
        if (signal?.aborted) return Promise.reject(signal.reason);
        let existing = pending.get(key);
        if (!existing) {
            const controller = new AbortController();
            const promise = Promise.resolve().then(() => load(controller.signal));
            const entry = { controller, promise, consumers: 0 };
            pending.set(key, entry);
            const clear = () => { if (pending.get(key) === entry) pending.delete(key); };
            void promise.then(clear, clear);
            existing = entry;
        }
        const entry = existing;
        entry.consumers++;
        return new Promise<T>((resolve, reject) => {
            const release = () => {
                signal?.removeEventListener('abort', cancel);
                entry.consumers--;
            };
            const cancel = () => {
                release();
                if (entry.consumers === 0 && pending.get(key) === entry) {
                    pending.delete(key);
                    entry.controller.abort();
                }
                reject(signal?.reason);
            };
            signal?.addEventListener('abort', cancel, { once: true });
            void entry.promise.then((value) => {
                if (signal?.aborted) return;
                release();
                resolve(value);
            }, (error) => {
                if (signal?.aborted) return;
                release();
                reject(error);
            });
        });
    };
};
