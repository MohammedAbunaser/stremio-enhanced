// Copyright (C) 2017-2026 Smart code 203358507

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSharedRequest } from '../../src/enhancements/sharedRequest.ts';

test('a cancelling consumer leaves the shared request running for other consumers', async () => {
    const request = createSharedRequest<number>();
    const first = new AbortController();
    let calls = 0;
    let resolve: (value: number) => void = () => {};
    let sharedSignal: AbortSignal | undefined;
    const load = (signal: AbortSignal) => new Promise<number>((finish) => {
        calls++;
        sharedSignal = signal;
        resolve = finish;
    });

    const a = request('episode', load, first.signal);
    const b = request('episode', load);
    await Promise.resolve();
    first.abort();
    await assert.rejects(a, { name: 'AbortError' });
    assert.equal(sharedSignal?.aborted, false);
    resolve(7);
    assert.equal(await b, 7);
    assert.equal(calls, 1);
    assert.equal(await request('episode', async () => 8), 8);
});

test('the last cancellation ends the shared request and frees the key immediately', async () => {
    const request = createSharedRequest<number>();
    const consumer = new AbortController();
    const a = request('episode', (signal) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }), consumer.signal);
    await Promise.resolve();
    consumer.abort();
    await assert.rejects(a, { name: 'AbortError' });
    assert.equal(await request('episode', async () => 9), 9);
});
