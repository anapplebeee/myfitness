import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAiContext } from '../domain/ai-context';
import { buildSnapshot } from '../domain/snapshot';
import { FIXTURE_PLAN_ID, FIXTURE_REFERENCE_SESSION_ID } from '../domain/fixtures/synthetic-cycle';
import { seedState } from './seed';
import { KEYS } from './storageKeys';

const TODAY = '2026-12-16';
const data = new Map<string, string>();
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(TODAY + 'T10:00:00'));
  data.clear();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() { return data.size; },
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function existingState() {
  const state = seedState();
  state.onboarded = true;
  state.demoMode = false;
  state.sessions = [{ ...state.sessions[0]!, id: 'synthetic', title: '自建的第一场' }];
  state.weights = [];
  state.foods = [];
  state.occurrences = [];
  state.weekGoals = [];
  state.weeklyGoal = state.profile.weeklyTarget = 2;
  state.activeTemplateId = 'full-2';
  return state;
}

describe('真实 store 与持久化边界：启动不创建个人课表或参考训练', () => {
  it.each([false, true])('尊重引导选择，刷新后不变（保留示例：%s）', async (keepDemoData) => {
    const { store } = await import('./appStore');
    await store.init();
    const count = keepDemoData ? store.state.sessions.length : 0;
    const datasetId = store.state.datasetId;
    store.completeOnboarding({ templateId: 'full-2', weeklyGoal: 2, keepDemoData });
    expect(await store.flush()).toBe(true);
    await store.init();
    expect(store.initError.value).toBeNull();
    expect(store.state).toMatchObject({
      datasetId, onboarded: true, demoMode: keepDemoData,
      activeTemplateId: 'full-2', weeklyGoal: 2, profile: { weeklyTarget: 2 }, customTemplates: [],
    });
    expect(store.state.sessions).toHaveLength(count);
    const next = store.occurrencesForWeek('2026-12-21').filter((o) => o.disposition === 'scheduled');
    expect(next.map((o) => o.planVersionId)).toEqual(['full-2@v1', 'full-2@v1']);
    expect(store.goalForWeek('2026-12-21')?.minimumTarget).toBe(2);
    if (!keepDemoData) expect(store.state.profile).toMatchObject({ heightCm: null, activity: null });
  });

  it('自定不排课，不因重启或重复提交引导而丢失已录入数据', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    store.createSession(existingState().sessions[0]!);
    store.completeOnboarding({ templateId: 'full-2', weeklyGoal: 2, keepDemoData: false });
    await store.flush();
    await store.init();
    expect(store.state).toMatchObject({ activeTemplateId: null, weeklyGoal: 0, occurrences: [], weekGoals: [] });
    expect(store.state.sessions.map((s) => s.id)).toEqual(['synthetic']);
  });

  it.each([false, true])('无引导或示例标记的旧档保留已有训练与删除标记（已删除：%s）', async (deleted) => {
    const state = existingState();
    if (deleted) state.sessions[0]!.deletedAt = '2026-12-15T12:00:00Z';
    data.set(KEYS.state, JSON.stringify({
      ...state, onboarded: undefined, demoMode: undefined,
    }));
    const { store } = await import('./appStore');
    await store.init();
    expect(store.state.onboarded).toBe(true);
    expect(store.state.demoMode).toBe(false);
    store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
    expect(await store.flush()).toBe(true);
    await store.init();
    expect(store.state.sessions).toEqual(state.sessions);
    expect(store.state.activeTemplateId).toBe('full-2');
    expect(store.state.weeklyGoal).toBe(2);
  });

  it('同模板重复启用不重写启用日；切回先前模板并重启后仍使用原安排', async () => {
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: 'full-2', weeklyGoal: 2, keepDemoData: false });
    await store.flush();
    const next = '2026-12-21';
    const ids = store.occurrencesForWeek(next).map((o) => o.id);
    expect(ids).toHaveLength(2);
    vi.setSystemTime(new Date('2026-12-17T10:00:00'));
    const generation = store.generation.value;
    expect(store.applyTemplate('full-2')).toBeNull();
    expect(store.state.activeTemplateSince).toBe(TODAY);
    expect(store.generation.value).toBe(generation);
    expect(store.applyTemplate('full-3')).toBeNull();
    await store.flush();
    await store.init();
    expect(store.applyTemplate('full-2')).toBeNull();
    await store.flush();
    await store.init();
    expect(store.initError.value).toBeNull();
    expect(store.occurrencesForWeek(next).filter((o) => o.disposition === 'scheduled').map((o) => o.id)).toEqual(ids);
    expect(store.goalForWeek(next)?.minimumTarget).toBe(2);
    expect(store.goalForWeek(next)?.adjustments).toHaveLength(2);
  });

  it('旧库后续编辑、JSON 替换导入、恢复备份均不夹带参考记录', async () => {
    const state = existingState();
    data.set(KEYS.state, JSON.stringify(state));
    const { store } = await import('./appStore');
    await store.init();
    const check = () => {
      expect(store.initError.value).toBeNull();
      expect(store.state.sessions).toEqual(state.sessions);
      expect(store.state.activeTemplateId).toBe('full-2');
      expect(store.state.customTemplates).toEqual([]);
      const context = buildAiContext(store.state, TODAY);
      expect(context.actual.sessionCount).toBe(1);
      expect(context.actual.recentSessions.map((s) => s.businessDate)).toEqual([state.sessions[0]!.businessDate]);
      expect(JSON.stringify(context)).not.toContain('自建的第一场');
    };
    check();
    store.updateProfile({ name: '编辑昵称' });
    expect(await store.flushPending()).toBe(true);
    expect(JSON.parse(data.get(KEYS.state)!).sessions).toEqual(state.sessions);
    const preview = store.previewImportJson(store.buildExportJson());
    expect(preview.ok).toBe(true);
    expect(store.applyImportPreview(preview, 'replace')).toBeNull();
    await store.flush();
    await store.init();
    check();
    expect(store.restoreBackup()).toBeNull();
    await store.flush();
    await store.init();
    check();
  });

  it('仅有删除标记时快照与重启不复活；JSON 不携带删除项也不补录', async () => {
    const state = existingState();
    state.sessions[0]!.deletedAt = '2026-12-15T10:00:00.000Z';
    const snapshot = buildSnapshot(state, { ruleVersion: 1, accountingTimezone: 'Asia/Shanghai' });
    const { store } = await import('./appStore');
    await store.init();
    store.completeOnboarding({ templateId: 'full-2', weeklyGoal: 2, keepDemoData: false });
    expect(store.applyExternalSnapshot(snapshot)).toBeNull();
    await store.flush();
    await store.init();
    expect(store.state.sessions).toEqual(state.sessions);
    expect(buildAiContext(store.state, TODAY).actual.recentSessions).toEqual([]);
    const preview = store.previewImportJson(store.buildExportJson());
    expect(preview.ok).toBe(true);
    expect(store.applyImportPreview(preview, 'replace')).toBeNull();
    await store.flush();
    await store.init();
    expect(store.state.sessions).toEqual([]);
  });

  it('已有同 ID 的自定义模板、修改过的同 ID 训练保持原样，不凭 ID 删除或升级', async () => {
    const state = existingState();
    state.sessions[0]!.id = FIXTURE_REFERENCE_SESSION_ID;
    state.activeTemplateId = FIXTURE_PLAN_ID;
    state.customTemplates = [{
      id: FIXTURE_PLAN_ID, version: 1, title: '自己改过的模板', subtitle: '', daysPerWeek: 0,
      level: 'beginner', equipment: 'gym', progression: '', days: [],
    }];
    data.set(KEYS.state, JSON.stringify(state));
    const { store } = await import('./appStore');
    await store.init();
    expect(store.initError.value).toBeNull();
    expect(store.state.customTemplates).toEqual(state.customTemplates);
    expect(store.state.sessions).toEqual(state.sessions);
    expect(store.state.weeklyGoal).toBe(2);
  });

  it('旧档缺少身体资料或排课字段时，不能从演示数据继承身高、年龄、体重与历史安排', async () => {
    const state = existingState();
    data.set(KEYS.state, JSON.stringify({
      ...state, profile: { name: 'synthetic', weeklyTarget: 2 },
      activeTemplateId: null, occurrences: undefined, weekGoals: undefined,
    }));
    const { store } = await import('./appStore');
    await store.init();
    expect(store.initError.value).toBeNull();
    expect(store.state.profile).toMatchObject({ heightCm: null, sex: null, birthYear: null, activity: null });
    expect(store.state).toMatchObject({ weights: [], occurrences: [], weekGoals: [], sessions: state.sessions });
  });
});
