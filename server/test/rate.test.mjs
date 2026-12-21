import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../rate.mjs';

describe('限流器 LRU 淘汰 (rate)', () => {
  it('达到桶上限时按 LRU 淘汰最久未命中的桶，而不是清空全部活跃限流记录', () => {
    const limiter = createRateLimiter();
    const now = 1_000_000;
    const windowMs = 60_000;

    // 让 active-key 命中 1 次达到 limit=1
    assert.equal(limiter.hit('active-key', 1, windowMs, now).allowed, true);
    assert.equal(limiter.hit('active-key', 1, windowMs, now).allowed, false);

    // 灌入 20_000 个不同键（均在 24h 内）触发上限淘汰
    for (let i = 0; i < 20_000; i += 1) {
      // 中途再访问一次 active-key，使其保持在 LRU 热端
      if (i === 10_000) {
        assert.equal(limiter.hit('active-key', 1, windowMs, now + 100).allowed, false);
      }
      limiter.hit(`flood:${i}`, 1, windowMs, now + 200);
    }

    assert.equal(limiter.size(), 20_000);
    // 关键断言：active-key 未被一刀切 clear()，仍处于被限流状态
    assert.equal(limiter.hit('active-key', 1, windowMs, now + 300).allowed, false);
  });

  it('先清理超过 24 小时的过期桶', () => {
    const limiter = createRateLimiter();
    const start = 1_000_000;
    const dayMs = 86_400_000;

    for (let i = 0; i < 20_000; i += 1) {
      limiter.hit(`old:${i}`, 1, 60_000, start);
    }
    assert.equal(limiter.size(), 20_000);

    // 25 小时后新增一个键，旧桶应被惰性清掉
    assert.equal(limiter.hit('fresh', 1, 60_000, start + dayMs + 3_600_000).allowed, true);
    assert.equal(limiter.size(), 1);
  });
});
