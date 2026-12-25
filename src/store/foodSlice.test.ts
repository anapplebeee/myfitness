import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00'));
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, val: string) => storage.set(key, val),
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('实际 store：饮食撤销删除', () => {
  it('同一餐次已补录实际饮食后，撤销删除按计划占位不能把这一餐算两遍', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.addFood({
      date: '2026-12-14', slot: 'lunch', label: '按计划午餐', kcal: 420, protein: 30, source: 'plan',
    });
    const placeholder = store.state.foods[0]!;
    store.removeFood(placeholder.id);
    store.addFood({
      date: '2026-12-14', slot: 'lunch', label: '实际午餐', kcal: 500, protein: 32, source: 'manual',
    });
    store.restoreFood(placeholder);
    expect(store.state.foods).toHaveLength(1);
    expect(store.state.foods[0]!.label).toBe('实际午餐');
    expect(store.state.foods.reduce((sum, f) => sum + f.kcal, 0)).toBe(500);
  });

  it('没有新补录时仍可正常撤销删除占位', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.addFood({
      date: '2026-12-14', slot: 'breakfast', label: '按计划早餐', kcal: 300, protein: 18, source: 'plan',
    });
    const entry = store.state.foods[0]!;
    store.removeFood(entry.id);
    expect(store.state.foods).toHaveLength(0);
    store.restoreFood(entry);
    expect(store.state.foods).toHaveLength(1);
    expect(store.state.foods[0]!.id).toBe(entry.id);
  });
});