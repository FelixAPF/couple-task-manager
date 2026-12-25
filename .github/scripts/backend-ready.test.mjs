import assert from 'node:assert/strict';
import test from 'node:test';
import { waitForBackend } from './backend-ready.mjs';

const expected = 'a'.repeat(64);
const stale = 'b'.repeat(64);
const pause = async () => {};

test('rejects missing build metadata before making a request', async () => {
  await assert.rejects(waitForBackend(undefined, { attempts: 1 }), /invalid backend revision/);
});

test('blocks stale, missing and unavailable backends even when the response contains the expected text', async () => {
  for (const request of [
    async () => new Response(stale),
    async () => new Response('local'),
    async () => new Response(expected, { status: 503 }),
    async () => { throw new Error('timeout'); },
  ]) {
    await assert.rejects(waitForBackend(expected, { request, pause, attempts: 2 }), /release blocked/);
  }
});

test('allows publication only when the correct build is live after a restart', async () => {
  let calls = 0;
  const request = async (url, options) => {
    calls++;
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    if (calls === 1) return new Response(stale);
    if (calls === 2) throw new Error('connection refused');
    return new Response(expected + '\n');
  };
  await waitForBackend(expected, { request, pause, attempts: 3 });
  assert.equal(calls, 3);
});
