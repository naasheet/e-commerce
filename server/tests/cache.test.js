import './env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, describe, it } from 'node:test';

const { getOrSet, invalidateTags } = await import('../src/lib/cache.js');
const { closeRedis } = await import('../src/lib/redis.js');

after(() => closeRedis());

describe('cache-aside', () => {
  it('loads once for many simultaneous misses', async () => {
    const key = `t:${randomUUID()}`;
    let loads = 0;
    const loader = async () => {
      loads += 1;
      await sleep(50);
      return { n: loads };
    };
    const results = await Promise.all(Array.from({ length: 10 }, () => getOrSet(key, 30, loader)));
    assert.equal(loads, 1);
    assert.ok(results.every((r) => r.n === 1));
  });

  it('serves the stale copy past the soft expiry and refreshes it in the background', async () => {
    const key = `t:${randomUUID()}`;
    let version = 1;
    const loader = async () => version;
    assert.equal(await getOrSet(key, 1, loader), 1);
    version = 2;
    await sleep(1100);
    assert.equal(await getOrSet(key, 1, loader), 1, 'stale, while one refresh runs');
    await sleep(50);
    assert.equal(await getOrSet(key, 1, loader), 2);
  });

  it('drops keys built on a tag when the tag is invalidated', async () => {
    const key = `t:${randomUUID()}`;
    const tag = `t-${randomUUID()}`;
    let version = 1;
    const read = () => getOrSet(key, 30, async () => version, { tags: [tag] });
    assert.equal(await read(), 1);
    version = 2;
    assert.equal(await read(), 1);
    await invalidateTags(tag);
    assert.equal(await read(), 2);
  });

  it('does not cache a loader error', async () => {
    const key = `t:${randomUUID()}`;
    await assert.rejects(getOrSet(key, 30, async () => Promise.reject(new Error('boom'))), /boom/);
    assert.equal(await getOrSet(key, 30, async () => 'ok'), 'ok');
  });
});
