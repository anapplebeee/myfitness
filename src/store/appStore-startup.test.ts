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

  it('本地自定义模板结构损坏时阻止启动并给出可操作错误，原始数据保留', async () => {
    const state = existingState();
    state.customTemplates = [{
      id: 'broken', version: 1, title: '坏模板', daysPerWeek: 1, level: 'beginner',
      equipment: 'gym', progression: '', days: null,
    }] as unknown as typeof state.customTemplates;
    const raw = JSON.stringify(state);
    data.set(KEYS.state, raw);
    const { store } = await import('./appStore');
    await store.init();
    expect(store.ready.value).toBe(false);
    expect(store.initError.value).toMatch(/本地自定义计划模板损坏/);
    expect(store.initError.value).toMatch(/自动备份恢复或清空本机数据/);
    expect(store.rawLocalState()).toBe(raw);
    expect(data.get(KEYS.state)).toBe(raw);
  });

  it('启动失败可从最新合法自动备份恢复，跳过损坏或较旧的备份', async () => {
    const good = existingState();
    data.set('lianji.backup.1000', JSON.stringify(good));
    data.set('lianji.syncbackup.1500', JSON.stringify({
      ...existingState(), customTemplates: [{ id: 'bad', title: 'bad', version: 1, daysPerWeek: 1, days: 'oops' }],
    }));
    data.set('lianji.backup.2000', '{not-json');
    data.set(KEYS.state, JSON.stringify({
      ...existingState(), customTemplates: [{ id: 'broken', title: '坏模板', version: 1, daysPerWeek: 1, days: null }],
    }));
    const { store } = await import('./appStore');
    await store.init();
    expect(store.initError.value).toMatch(/本地自定义计划模板损坏/);
    const error = await store.recoverFromLatestBackup();
    expect(error).toBeNull();
    expect(store.initError.value).toBeNull();
    expect(store.ready.value).toBe(true);
    expect(store.state.customTemplates).toEqual([]);
    expect(store.state.sessions.map((s) => s.id)).toEqual(['synthetic']);
    expect(store.state.weeklyGoal).toBe(2);
    expect(store.rawLocalState()).toContain('"id":"synthetic"');
  });

  it('启动失败时可清空损坏本机数据并重新进入引导', async () => {
    data.set(KEYS.state, JSON.stringify({
      ...existingState(), customTemplates: [{ id: 'broken', title: '坏模板', version: 1, daysPerWeek: 1, days: null }],
    }));
    const { store } = await import('./appStore');
    await store.init();
    expect(store.initError.value).toMatch(/本地自定义计划模板损坏/);
    await store.resetLocalData();
    expect(store.initError.value).toBeNull();
    expect(store.ready.value).toBe(true);
    expect(store.state.onboarded).toBe(false);
    expect(store.state.demoMode).toBe(true);
    expect(store.state.customTemplates).toEqual([]);
    expect(store.state.sessions.length).toBeGreaterThan(0);
  });

  it('引导目标走 validateGoal，非法体重或力量目标不写入且不完成引导', async () => {
    const { store } = await import('./appStore');
    await store.init();
    const before = { datasetId: store.state.datasetId, goals: store.state.goals.length };
    const badWeight = store.completeOnboarding({
      templateId: 'full-2', weeklyGoal: 2, keepDemoData: false, bodyGoalKg: 30,
    });
    expect(badWeight).toContain('35–250');
    expect(store.state.onboarded).toBe(false);
    expect(store.state.goals).toHaveLength(before.goals);
    expect(store.state.bodyGoalGrams).toBeNull();

    const badStrength = store.completeOnboarding({
      templateId: 'full-2', weeklyGoal: 2, keepDemoData: false,
      strengthGoal: { exerciseId: 'bb-squat', targetKg: 600 },
    });
    expect(badStrength).toContain('超出合理范围');
    expect(store.state.onboarded).toBe(false);
    expect(store.state.goals).toHaveLength(before.goals);

    const badWeekly = store.completeOnboarding({
      templateId: 'full-2', weeklyGoal: 8, keepDemoData: false,
    });
    expect(badWeekly).toContain('0–7');
    expect(store.state.onboarded).toBe(false);
    expect(store.state.datasetId).toBe(before.datasetId);

    const ok = store.completeOnboarding({
      templateId: 'full-2', weeklyGoal: 2, keepDemoData: false,
      bodyGoalKg: 72, strengthGoal: { exerciseId: 'bb-squat', targetKg: 100 },
    });
    expect(ok).toBeNull();
    expect(store.state.onboarded).toBe(true);
    expect(store.state.bodyGoalGrams).toBe(72000);
    expect(store.state.goals).toHaveLength(2);
  });

  it('updateProfile 拒绝非法每周目标且不破坏自身导出/导入往返', async () => {
    const { store } = await import('./appStore');
    await store.init();
    expect(store.completeOnboarding({ templateId: 'full-2', weeklyGoal: 3, keepDemoData: false })).toBeNull();
    await store.flush();
    const err = store.updateProfile({ weeklyTarget: 8 });
    expect(err).toContain('0–7');
    expect(store.state.profile.weeklyTarget).toBe(3);
    expect(store.state.weeklyGoal).toBe(3);
    expect(store.updateProfile({ weeklyTarget: 2.5 })).toContain('0–7');
    expect(store.updateProfile({ weeklyTarget: Number.NaN })).toContain('0–7');
    expect(store.state.profile.weeklyTarget).toBe(3);

    expect(store.updateProfile({ weeklyTarget: 4 })).toBeNull();
    expect(store.state.profile.weeklyTarget).toBe(4);
    await store.flush();
    const preview = store.previewImportJson(store.buildExportJson());
    expect(preview.ok).toBe(true);
    expect(store.applyImportPreview(preview, 'replace')).toBeNull();
    expect(store.state.profile.weeklyTarget).toBe(4);
  });
});
