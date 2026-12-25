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

  it('没有新补录时仍可正常撤销删除占位，并明确返回恢复结果', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.addFood({
      date: '2026-12-14', slot: 'breakfast', label: '按计划早餐', kcal: 300, protein: 18, source: 'plan',
    });
    const entry = store.state.foods[0]!;
    store.removeFood(entry.id);
    expect(store.state.foods).toHaveLength(0);
    expect(store.restoreFood(entry)).toBe(true);
    expect(store.state.foods).toHaveLength(1);
    expect(store.state.foods[0]!.id).toBe(entry.id);
    expect(store.restoreFood(entry)).toBe(false);
  });

  it('计划占位被新实际饮食取代后撤销删除返回 false，不误报已恢复', async () => {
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
    expect(store.restoreFood(placeholder)).toBe(false);
    expect(store.state.foods).toHaveLength(1);
  });
});

describe('实际 store：体重目标起始体重回填', () => {
  it('先建目标后首次称重会自动补上起始体重，后续称重不改写基线', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.setGoal({
      kind: 'bodyweight', targetGrams: 65000, startGrams: null, targetDate: null, createdAt: '2026-12-14T00:00:00.000Z',
    });
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: null }]);
    store.addWeight(72000, '2026-12-14');
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: 72000 }]);
    store.addWeight(71000, '2026-12-15');
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: 72000 }]);
  });

  it('清空本机数据后再次称重，会用新记录重新建立起始体重', async () => {
    const { store } = await import('./appStore');
    await store.init();
    await store.flush();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.setGoal({
      kind: 'bodyweight', targetGrams: 65000, startGrams: 72000, targetDate: null, createdAt: '2026-12-14T00:00:00.000Z',
    });
    store.addWeight(72000, '2026-12-14');
    const wiped = await store.commitTransfer(store.wipeLocal);
    expect(wiped.ok).toBe(true);
    expect(store.state.weights).toHaveLength(0);
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: null }]);
    store.addWeight(70000, '2026-12-15');
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: 70000 }]);
  });

  it('已有称重记录时直接创建目标也会用最新体重补上起始体重', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.addWeight(72000, '2026-12-14');
    store.addWeight(71000, '2026-12-15');
    expect(store.setGoal({
      kind: 'bodyweight', targetGrams: 65000, startGrams: null, targetDate: null, createdAt: '2026-12-15T00:00:00.000Z',
    })).toBeNull();
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: 71000 }]);
  });

  it('撤销删除体重记录返回真实结果，并在清空后基线缺失时回填', async () => {
    const { store } = await import('./appStore');
    await store.init();
    await store.flush();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.addWeight(72000, '2026-12-14');
    const entry = { ...store.state.weights[0]! };
    store.setGoal({
      kind: 'bodyweight', targetGrams: 65000, startGrams: 72000, targetDate: null, createdAt: '2026-12-14T00:00:00.000Z',
    });
    // 清空本机数据后目标保留但起始体重被清掉，撤销刚删掉的体重记录应重新补上基线。
    expect((await store.commitTransfer(store.wipeLocal)).ok).toBe(true);
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: null }]);
    expect(store.restoreWeight(entry)).toBe(true);
    expect(store.state.goals).toMatchObject([{ kind: 'bodyweight', startGrams: 72000 }]);
    store.removeWeight(entry.date);
    store.addWeight(70000, entry.date);
    expect(store.restoreWeight(entry)).toBe(false);
    expect(store.state.weights[0]!.grams).toBe(70000);
  });
});