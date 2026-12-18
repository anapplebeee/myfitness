import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { seedState } from './seed';
import { cloneTemplate } from '../domain/template';
const KEY = 'lianji.v2.state';
let data: Map<string, string>;
let failWrites: boolean;
beforeEach(() => {
  vi.resetModules(); vi.useFakeTimers(); data = new Map(); failWrites = false;
  vi.stubGlobal('window', { setTimeout, clearTimeout }); vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { if (failWrites) throw new Error('quota'); data.set(k, v); },
    removeItem: (k: string) => data.delete(k),
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('数据安全与模板执行回归', () => {
  it('暂停后重复开课、空白开训及重开历史均不会新建第二场，恢复跳过后可落盘重读', async () => {
    const { store } = await import('./appStore');
    await store.init();
    const old = store.state.sessions[0]!;
    const dayId = store.templateById(store.state.activeTemplateId!)!.days[0]!.id;
    const current = store.startSessionFromDay(dayId)!;
    const ex = current.exercises[0]!;
    const set = ex.sets.find((s) => s.kind === 'work')!;
    store.updateSession(current.id, { status: 'paused' });
    store.skipSet(current.id, ex.exerciseId, set.id);
    expect(set.status).toBe('skipped');
    expect(store.startSessionFromDay(dayId)).toBeNull();
    expect(store.createSession({ ...current, id: 'second' }).id).toBe(current.id);
    expect(store.reopenSession(old.id)).toContain('先结束');
    expect(store.state.sessions.filter((s) => s.status === 'active' || s.status === 'paused')).toHaveLength(1);
    expect(store.undoSet(current.id, ex.exerciseId, set.id)).toBeNull();
    expect(await store.flushPending()).toBe(true);
    await store.init();
    expect(store.findSession(current.id)?.exercises[0]!.sets.find((s) => s.id === set.id)).toMatchObject({
      status: 'planned', loadGrams: set.loadGrams, reps: set.reps,
    });
  });

  it('未来版本不会播种、补计划或覆盖原始字节', async () => {
    const raw = JSON.stringify({ ...seedState(), version: 999 }); data.set(KEY, raw);
    const { store } = await import('./appStore'); await store.init();
    expect(store.initError.value).toContain('不支持的版本'); expect(store.ready.value).toBe(false);
    store.updateProfile({ name: '不应写入' }); expect(await store.flush()).toBe(false);
    expect(data.get(KEY)).toBe(raw);
  });
  it('损坏数据保持原样并提供重试，不转换成种子', async () => {
    data.set(KEY, '{broken'); const { store } = await import('./appStore'); await store.init();
    expect(store.initError.value).not.toBeNull(); expect(data.get(KEY)).toBe('{broken');
    data.set(KEY, JSON.stringify(seedState())); await store.init(); expect(store.ready.value).toBe(true);
    await store.flush();
  });
  it('录组失败不标完成；原有输入可重试，成功才更新保存状态', async () => {
    const { store } = await import('./appStore'); await store.init(); await store.flush();
    const tpl = store.templateById(store.state.activeTemplateId!)!;
    const session = store.startSessionFromDay(tpl.days[0]!.id)!;
    const ex = session.exercises[0]!; const set = ex.sets[0]!;
    failWrites = true;
    expect(await store.completeSet(session.id, ex.exerciseId, set.id, { loadGrams: 60000, reps: 8 })).toBe(false);
    expect(store.findSession(session.id)?.restEndsAt).toBeNull();
    expect(set.status).toBe('planned'); expect(store.saveError.value).toContain('保存失败');
    failWrites = false;
    expect(await store.completeSet(session.id, ex.exerciseId, set.id, { loadGrams: 60000, reps: 8 })).toBe(true);
    expect(store.findSession(session.id)?.restEndsAt).not.toBeNull();
    expect(JSON.parse(data.get(KEY)!).sessions.find((s: { id: string }) => s.id === session.id).exercises[0].sets[0].status).toBe('completed');
    expect(store.saveError.value).toBeNull();
  });
  it('整项记录拒绝混入其他动作和无效重量；失败整批回滚，成功保留原记录并只设一次休息', async () => {
    vi.setSystemTime(new Date('2026-12-17T02:00:00Z'));
    const { store } = await import('./appStore'); await store.init();
    const tpl = store.templateById(store.state.activeTemplateId!)!;
    const session = store.startSessionFromDay(tpl.days[0]!.id)!;
    const [ex, other] = session.exercises;
    const work = ex!.sets.filter(set => set.kind === 'work');
    expect(work.length).toBeGreaterThan(2);
    expect(await store.completeSet(session.id, ex!.exerciseId, work[0]!.id, { loadGrams: 42000, reps: 5 })).toBe(true);
    const pending = work.slice(1);
    const action = { kind: 'complete' as const, rows: pending.map((set, i) => ({
      id: set.id, values: { loadGrams: 43000 + i * 1000, reps: 6 + i },
    })) };
    const read = () => JSON.stringify(store.findSession(session.id));
    const before = read();
    const beforeDisk = data.get(KEY);
    const otherBefore = JSON.stringify(other);
    expect((await store.resolveExerciseWork(session.id, ex!.id, {
      kind: 'complete',
      rows: [{ ...action.rows[0]!, id: other!.sets[0]!.id }, ...action.rows.slice(1)],
    })).ok).toBe(false);
    expect((await store.resolveExerciseWork(session.id, ex!.id, {
      kind: 'complete',
      rows: [{ ...action.rows[0]!, values: { loadGrams: NaN, reps: 8 } }, ...action.rows.slice(1)],
    })).ok).toBe(false);
    expect(read()).toBe(before);
    failWrites = true;
    vi.setSystemTime(new Date('2026-12-17T02:01:00Z'));
    expect((await store.resolveExerciseWork(session.id, ex!.id, action)).ok).toBe(false);
    expect(read()).toBe(before);
    expect(data.get(KEY)).toBe(beforeDisk);
    failWrites = false;
    const first = store.resolveExerciseWork(session.id, ex!.id, action);
    const duplicate = store.resolveExerciseWork(session.id, ex!.id, action);
    expect((await duplicate).ok).toBe(false);
    expect(await first).toEqual({ ok: true, count: pending.length });
    expect(JSON.stringify(other)).toBe(otherBefore);
    expect(work[0]).toMatchObject({ status: 'completed', loadGrams: 42000, reps: 5 });
    expect(pending.map(({ loadGrams, reps }) => ({ loadGrams, reps }))).toEqual(action.rows.map(row => row.values));
    expect(new Set(pending.map(set => set.completedAt)).size).toBe(1);
    const deadline = new Date(Date.now() + ex!.restSeconds * 1000).toISOString();
    expect(store.findSession(session.id)?.restEndsAt).toBe(deadline);
    await store.init();
    expect(store.findSession(session.id)).toMatchObject({ status: 'active', restEndsAt: deadline });
  });

  it('超级组按动作记录不补同组别的动作；明确跳过缺项未变成完成或新休息', async () => {
    const { store } = await import('./appStore'); await store.init();
    const tpl = store.templateById(store.state.activeTemplateId!)!;
    const session = store.startSessionFromDay(tpl.days[0]!.id)!;
    const [ex, other] = session.exercises;
    store.toggleSessionSuperset(session.id, ex!.id);
    const active = store.findSession(session.id)!;
    const lead = active.exercises[0]!, partner = active.exercises[1]!;
    expect(lead.supersetId).toBeTruthy();
    expect(lead.supersetId).toBe(partner.supersetId);
    const rows = lead.sets.filter(set => set.kind === 'work').map(set => ({ id: set.id, values: { loadGrams: 41000, reps: 8 } }));
    expect(await store.resolveExerciseWork(session.id, lead.id, { kind: 'complete', rows }))
      .toEqual({ ok: true, count: rows.length });
    expect(active.restEndsAt).toBeNull();
    expect(partner.sets.every(set => set.status === 'planned')).toBe(true);
    const setIds = partner.sets.filter(set => set.kind === 'work').map(set => set.id);
    expect(await store.resolveExerciseWork(session.id, partner.id, { kind: 'skip', setIds }))
      .toEqual({ ok: true, count: setIds.length });
    expect(partner.sets.filter(set => set.kind === 'work').every(set => set.status === 'skipped' && set.completedAt === null))
      .toBe(true);
    expect(active.status).toBe('active');
    expect(active.restEndsAt).toBeNull();
    expect(other!.id).toBe(partner.id);
  });

  it('结束失败保持活动会话，恢复存储后可以再次结束', async () => {
    const { store } = await import('./appStore'); await store.init();
    const tpl = store.templateById(store.state.activeTemplateId!)!;
    const session = store.startSessionFromDay(tpl.days[0]!.id)!;
    failWrites = true; expect(await store.finishSession(session.id, 'not-committed-occurrence')).toBe(false);
    expect(session.status).toBe('active');
    expect(session.occurrenceId).not.toBe('not-committed-occurrence');
    failWrites = false; expect(await store.finishSession(session.id, null)).toBe(true);
    expect(session.status).toBe('completed');
  });
  it('自建副本可以启用、预建日程并开始训练，刷新后仍可执行', async () => {
    const { store } = await import('./appStore'); await store.init();
    const copy = store.duplicateTemplate(store.allTemplates()[0]!.id)!;
    expect(store.applyTemplate(copy.id)).toBeNull();
    expect(store.state.occurrences.some(o => o.planVersionId.startsWith(copy.id))).toBe(true);
    await store.flush(); await store.init();
    const session = store.startSessionFromDay(copy.days[0]!.id);
    expect(session?.templateId).toBe(copy.id); await store.flush();
  });
  it('编辑内置模板后，计划与新会话使用改后的组数，历史不变', async () => {
    const { store } = await import('./appStore'); await store.init();
    const id = store.state.activeTemplateId!;
    const tpl = cloneTemplate(store.templateById(id)!);
    const historical = JSON.stringify(store.state.sessions);
    tpl.version += 1; tpl.days[0]!.exercises[0]!.sets = 5;
    expect(store.saveTemplate(tpl)).toBeNull();
    const session = store.startSessionFromDay(tpl.days[0]!.id)!;
    // 新会话现在会在杠铃动作前插入热身组，这里只数工作组
    const work = session.exercises[0]!.sets.filter((s) => s.kind === 'work');
    expect(work).toHaveLength(5);
    // 同一次开训里，热身组必须存在且都排在工作组前面
    const warm = session.exercises[0]!.sets.filter((s) => s.kind === 'warmup');
    expect(warm.length).toBeGreaterThan(0);
    const firstWorkIdx = session.exercises[0]!.sets.findIndex((s) => s.kind === 'work');
    expect(session.exercises[0]!.sets.slice(0, firstWorkIdx).every((s) => s.kind === 'warmup')).toBe(true);
    expect(JSON.stringify(store.state.sessions.slice(0, -1))).toBe(historical); await store.flush();
  });
});



async function startRepeatedPress() {
  const { store } = await import('./appStore');
  const { defaultPlanExercise } = await import('../domain/template');
  await store.init();
  const template = cloneTemplate(store.templateById(store.state.activeTemplateId!)!);
  template.version++;
  const day = template.days[0]!;
  day.exercises = [defaultPlanExercise('bb-bench'), defaultPlanExercise('bb-bench')];
  expect(store.saveTemplate(template)).toBeNull();
  const session = store.startSessionFromDay(day.id)!;
  const [first, second] = session.exercises;
  const firstJson = JSON.stringify(first);
  const set = second!.sets.find(s => s.kind === 'work')!;
  const read = () => store.findSession(session.id)!.exercises;
  return { store, id: session.id, second: second!, firstJson, setId: set.id, read };
}

it('模板重复动作：第二段跳过、撤销、记组与更正按组定位，重启后仍在第二段', async () => {
  const { store, id, setId, read, firstJson } = await startRepeatedPress();
  const target = () => read()[1]!.sets.find(s => s.id === setId);
  store.skipSet(id, 'bb-bench', setId);
  expect(target()?.status).toBe('skipped');
  expect(store.undoSet(id, 'bb-bench', setId)).toBeNull();
  expect(target()?.status).toBe('planned');
  expect(await store.completeSet(id, 'bb-bench', setId, { loadGrams: 45000, reps: 9 })).toBe(true);
  expect(store.editSet(id, 'bb-bench', setId, { rpe: 7.5 })).toBeNull();
  expect(store.editSet(id, 'bb-squat', setId, { reps: 10 })).toBeTruthy();
  expect(await store.flushPending()).toBe(true);
  await store.init();
  expect(target()).toMatchObject({ status: 'completed', loadGrams: 45000, reps: 9, rpe: 7.5 });
  expect(JSON.stringify(read()[0])).toBe(firstJson);
});

it('模板重复动作：第二段加组、更新热身及换动作不改变第一段', async () => {
  const { store, id, second, firstJson, read } = await startRepeatedPress();
  store.addSet(id, 'bb-bench', second.id);
  expect(read()[1]!.targetSets).toBe(4);
  expect(store.replaceWarmups(id, 'bb-bench', 95000, second.id)).toBeNull();
  expect(read()[1]!.sets.some(s => s.kind === 'warmup')).toBe(true);
  store.replaceExerciseInSession(id, 'bb-bench', 'bb-squat', second.id);
  expect(read().map(ex => ex.exerciseId)).toEqual(['bb-bench', 'bb-bench', 'bb-squat']);
  expect(read()[1]!.sets.every(s => s.status === 'skipped')).toBe(true);
  expect(JSON.stringify(read()[0])).toBe(firstJson);
  await store.flush();
});
