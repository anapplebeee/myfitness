import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEMPLATES } from '../content/exercises';
import type { Template } from '../content/types';
import { KEYS } from './storageKeys';

const monday = '2026-12-14';
const base = TEMPLATES[0]!;
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(monday + 'T10:00:00'));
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

function oneOff(date: string, id = 'limited-once'): Template {
  return {
    ...base, id, daysPerWeek: 1,
    days: [{ ...base.days[0]!, id: id + '-a', date }],
  };
}

describe('实际 store：换课安全边界', () => {
  it('已启用常规模板时，限期模板和逾期模板均不动任何已有数据', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: 'full-2', weeklyGoal: 2, keepDemoData: false });
    expect(store.saveTemplate(oneOff(monday))).toBeNull();
    expect(store.saveTemplate(oneOff('2026-12-07', 'expired'))).toBeNull();
    const live = store.startSessionFromDay(base.days[0]!.id)!;
    expect(live.occurrenceId).toBeTruthy();
    expect(await store.flush()).toBe(true);
    const raw = storage.get(KEYS.state);
    const generation = store.generation.value;
    expect(store.applyTemplate('limited-once')).toContain('原计划');
    expect(store.applyTemplate('expired')).toContain('已结束');
    expect(store.generation.value).toBe(generation);
    expect(await store.flushPending()).toBe(true);
    expect(storage.get(KEYS.state)).toBe(raw);
    await store.init();
    expect(store.state.activeTemplateId).toBe('full-2');
    expect(store.state.sessions.map((s) => s.id)).toEqual([live.id]);
    expect(store.state.occurrences.filter((o) => o.disposition === 'scheduled').length).toBe(8);
  });

  it('一次性模板可作为空白用户的独立计划，重启不会变成每周循环', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    expect(store.saveTemplate(oneOff(monday))).toBeNull();
    expect(store.applyTemplate('limited-once')).toBeNull();
    expect(await store.flush()).toBe(true);
    await store.init();
    expect(store.state.activeTemplateId).toBe('limited-once');
    expect(store.state.occurrences.filter((o) => o.disposition === 'scheduled').map((o) => o.scheduledDate)).toEqual([monday]);
    const id = store.state.occurrences[0]!.id;
    expect(store.runPlanCommand({ kind: 'postpone', id, date: '2026-12-16' })).toBeNull();
    await store.flush();
    vi.setSystemTime(new Date('2026-12-16T10:00:00'));
    await store.init();
    expect(store.startSessionFromDay('limited-once-a')?.occurrenceId).toBe(id);
    expect(store.occurrencesForWeek('2026-12-21')).toEqual([]);
  });

  it('常规模板切换保留已开练的原项；当天替代项目取消，重启不会再出现', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: 'full-2', weeklyGoal: 2, keepDemoData: false });
    const live = store.startSessionFromDay(base.days[0]!.id)!;
    expect(live.occurrenceId).toBeTruthy();
    expect(store.applyTemplate('full-3')).toBeNull();
    expect(await store.flush()).toBe(true);
    await store.init();
    expect(store.state.sessions.map((s) => [s.id, s.occurrenceId])).toEqual([[live.id, live.occurrenceId]]);
    const today = store.occurrencesForWeek(monday).filter((o) => o.scheduledDate === monday);
    expect(today.filter((o) => o.disposition === 'scheduled').map((o) => o.id)).toEqual([live.occurrenceId]);
    expect(today.find((o) => o.planVersionId === 'full-3@v1')).toMatchObject({
      disposition: 'cancelled', dispositionReason: '当日已有开始或完成的计划训练',
    });
  });
});
