/**
 * 内存滑动窗口限流。
 *
 * 单机有效；多实例需要放到共享存储（Redis/数据库），否则每台机器各限各的。
 * 键用邮箱/IP 的哈希，避免把明文邮箱留在内存快照或转储里。
 */
import { sha256Hex } from './domain/canonical.mjs';

export function createRateLimiter() {
  /** @type {Map<string, number[]>} */
  const buckets = new Map();
  /** 桶数量上限：防止攻击者用海量 IP/邮箱把内存打满。 */
  const MAX_BUCKETS = 20_000;

  function prune(list, windowMs, nowMs) {
    const cutoff = nowMs - windowMs;
    return list.filter((stamp) => stamp > cutoff);
  }

  return {
    /**
     * @param {string} key 已哈希的限流键
     * @param {number} limit 窗口内允许次数
     * @param {number} windowMs 窗口长度
     * @param {number} nowMs
     * @returns {{ allowed: boolean, retryAfterSeconds: number }}
     */
    hit(key, limit, windowMs, nowMs) {
      if (!buckets.has(key) && buckets.size >= MAX_BUCKETS) {
        // 先惰性清掉已完全过期的桶，避免误伤活跃限流记录
        for (const [k, stamps] of buckets) {
          const latest = stamps[stamps.length - 1] ?? 0;
          if (nowMs - latest > 86_400_000) buckets.delete(k);
        }
        // 仍达上限时按 LRU（Map 插入顺序）淘汰最久未命中的桶，而不是 clear() 清空全部活跃限流
        while (buckets.size >= MAX_BUCKETS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey === undefined) break;
          buckets.delete(oldestKey);
        }
      }
      const existing = prune(buckets.get(key) ?? [], windowMs, nowMs);
      // 刷新 LRU 位置，保证活跃键不会被最先淘汰
      buckets.delete(key);
      if (existing.length >= limit) {
        const oldest = existing[0];
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
        buckets.set(key, existing);
        return { allowed: false, retryAfterSeconds };
      }
      existing.push(nowMs);
      buckets.set(key, existing);
      return { allowed: true, retryAfterSeconds: 0 };
    },
    /** 测试用：清空所有桶。 */
    reset() {
      buckets.clear();
    },
    size() {
      return buckets.size;
    },
  };
}

/** 限流键：域名 + 摘要，避免键里出现明文邮箱。 */
export function rateKey(scope, value) {
  return `${scope}:${sha256Hex(String(value)).slice(0, 24)}`;
}
