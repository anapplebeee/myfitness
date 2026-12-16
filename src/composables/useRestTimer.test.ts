// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRestTimer } from './useRestTimer';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-02T10:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('休息计时器 (useRestTimer)', () => {
  it('start/tick 自然走完后置 finished=true', () => {
    const timer = useRestTimer();
    timer.start(3);
    expect(timer.running.value).toBe(true);
    expect(timer.remaining.value).toBe(3);

    vi.advanceTimersByTime(3500);
    expect(timer.running.value).toBe(false);
    expect(timer.remaining.value).toBe(0);
    expect(timer.finished.value).toBe(true);
  });

  it('add 减时超过剩余秒数时立即完成而不停滞', () => {
    const timer = useRestTimer();
    timer.start(10);
    timer.add(-15);
    expect(timer.running.value).toBe(false);
    expect(timer.finished.value).toBe(true);
    expect(timer.endsAtMs()).toBeNull();
  });

  it('整秒文案不变时，进度仍可在半秒处更新', () => {
    const timer = useRestTimer();
    timer.start(180);
    vi.advanceTimersByTime(500);
    expect(timer.remaining.value).toBe(180);
    expect(timer.progress.value).toBeCloseTo(179.5 / 180 * 100);
  });

  it('restore 忽略过期时间戳，有效时间戳正常续跑', () => {
    const timer = useRestTimer();
    timer.restore(Date.now() - 1000);
    expect(timer.running.value).toBe(false);

    timer.restore(Date.now() + 30_000);
    expect(timer.running.value).toBe(true);
    expect(timer.remaining.value).toBe(30);
    timer.stop();
    expect(timer.running.value).toBe(false);
  });
});
