import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyState } from '../store/seed';
import { reviewId } from '../store/coach-reviews';
import { conversationRequest, newCoachTemplate, parseCoachReply, type TrainingReply } from './coach-conversation';
import { createBrowserCoach } from '../lib/browser-coach';
import { closedPeriod, previousPeriod, reviewJobs } from './coach-review';
import { useCoachRules } from './coach-rules';
import type { Session } from './types';

const template: TrainingReply = {
  kind: 'training', title: '每周练习', text: '草稿',
  days: [{ weekday: 3, name: '周三', movements: [{ id: 'pushup', sets: 2, low: 6, high: 8, rest: 90 }] }],
};
const today = '2026-12-16';
const state = () => ({ ...emptyState(), onboarded: true });
const completed: Session = {
  id: 's1', templateId: null, dayId: null, title: 'private-title', status: 'completed',
  startedAt: '2026-12-09T09:00:00Z', endedAt: '2026-12-09T09:30:00Z', businessDate: '2026-12-09',
  restEndsAt: null, note: 'private-note',
  exercises: [{ id: 'e1', exerciseId: 'pushup', order: 0, targetSets: 3, repMin: 6, repMax: 8, restSeconds: 80,
    incrementGrams: 2500, sets: [
      { id: 'warm', kind: 'warmup', status: 'completed', loadGrams: null, reps: 10, durationSeconds: null, distanceMeters: null, rpe: 5, completedAt: null },
      { id: 'work', kind: 'work', status: 'completed', loadGrams: null, reps: 8, durationSeconds: null, distanceMeters: null, rpe: 7, completedAt: null },
      { id: 'skip', kind: 'work', status: 'skipped', loadGrams: null, reps: 8, durationSeconds: null, distanceMeters: null, rpe: 8, completedAt: null },
    ] }],
};

describe('本机教练契约', () => {
  it('只接受已安装、支持中文的设备模型；不因状态改变而自动创建', async () => {
    const create = vi.fn();
    const availability = vi.fn().mockResolvedValueOnce('available').mockResolvedValue('downloadable');
    const port = createBrowserCoach(() => ({ availability, create }));
    const { signal } = new AbortController();
    expect(await port.probe(signal)).toBe('ready');
    const input = conversationRequest(state(), today, { intent: 'training' }, '测试', []);
    await expect(port.complete(input, signal)).resolves.toEqual({ ok: false, capability: 'not-installed' });
    expect(create).not.toHaveBeenCalled();
    expect(availability.mock.calls[0]?.[0]).toEqual(availability.mock.calls[1]?.[0]);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('拒绝写指令、动作越界、重复日、数字字符串、过量和跨域回执', () => {
    const profile = state().profile;
    profile.equipment = 'minimal';
    const ok = (value: unknown) => parseCoachReply(JSON.stringify(value), 'training', profile).ok;
    expect(ok(template)).toBe(true);
    expect(ok({ ...template, activate: true })).toBe(false);
    expect(ok({ ...template, days: [...template.days, ...template.days] })).toBe(false);
    const day = template.days[0]!;
    for (const bad of [{ id: 'bb-squat' }, { id: 'pullup' }, { low: '2' }, { rest: 1 }, { sets: 7 },
      { high: 2 }, { kg: 999 }, { id: 'plank', low: 1, high: 3 }]) {
      expect(ok({ ...template, days: [{ ...day, movements: [{ ...day.movements[0], ...bad }] }] })).toBe(false);
    }
    expect(parseCoachReply(JSON.stringify(template), 'nutrition', profile).ok).toBe(false);
    expect(parseCoachReply('{"kind":"nutrition","text":"test","basis":"formula","kcal":100}', 'nutrition', profile).ok).toBe(false);
    expect(parseCoachReply(JSON.stringify(template), 'training-review', profile).ok).toBe(false);
    expect(parseCoachReply('x'.repeat(16001), 'training', profile).ok).toBe(false);
  });

  it('仅本机导入能保存参考负重、动作备注和计划说明，拒绝跨口径', () => {
    const profile = state().profile;
    profile.equipment = 'gym';
    const m = template.days[0]!.movements[0]!;
    const payload = (movement: Record<string, unknown>) => ({
      ...template, text: '这是我的计划说明',
      days: [{ weekday: 2, name: '周二', movements: [{ ...m, ...movement }] }],
    });
    const parse = (value: unknown) => parseCoachReply(JSON.stringify(value), 'training', profile, { manualImport: true });
    const imported = payload({ id: 'assisted-pullup', loadGrams: 42000, loadKind: 'assistance', note: '辅助配重，不是额外负重' });
    const valid = parse(imported);
    expect(valid.ok && valid.reply.kind === 'training').toBe(true);
    if (!valid.ok || valid.reply.kind !== 'training') throw new Error('expected imported draft');
    const saved = newCoachTemplate(valid.reply, profile, 'tpl_ai_manual', {}, true)!;
    expect(saved.subtitle).toBe(imported.text);
    expect(saved.days[0]!.exercises[0]).toMatchObject({ prescribedLoadGrams: 42000, loadNote: '辅助配重，不是额外负重' });
    expect(newCoachTemplate(valid.reply, profile, 'tpl_ai_model')).toBeNull();
    expect(parseCoachReply(JSON.stringify(imported), 'training', profile).ok).toBe(false);
    for (const bad of [
      { id: 'assisted-pullup', loadGrams: 0, loadKind: 'assistance' },
      { id: 'assisted-pullup', loadGrams: 42000, loadKind: 'totalExternal' },
      { id: 'assisted-pullup', loadGrams: 42000.5, loadKind: 'assistance' },
      { id: 'assisted-pullup', loadGrams: 42000 },
      { id: 'db-shoulder-press', loadGrams: 12500, loadKind: 'perImplement' },
      { id: 'pushup', loadGrams: 2000, loadKind: 'totalExternal' },
      { note: 'a'.repeat(161) },
    ]) expect(parse(payload(bad)).ok).toBe(false);
    expect(parse(payload({ note: '单只 12.5 kg，仅备注' })).ok).toBe(true);
  });

  it('只在手工导入提示具体的动作 ID、周日编码和超出组数', () => {
    const profile = state().profile;
    profile.equipment = 'gym';
    const m = template.days[0]!.movements[0]!;
    const parse = (d: Record<string, unknown>) => parseCoachReply(
      JSON.stringify({ ...template, days: [{ ...template.days[0], ...d }] }), 'training', profile, { manualImport: true },
    );
    expect(parse({ weekday: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('周日是 7') });
    expect(parse({ movements: [{ ...m, id: 'bench_press' }] })).toMatchObject({
      ok: false, error: expect.stringContaining('bench_press'),
    });
    const moves = ['bb-bench','lat-pulldown','db-shoulder-press','seated-row','lateral-raise'].map((id, i) => ({
      ...m, id, sets: i === 0 ? 6 : 5,
    }));
    expect(parse({ movements: moves })).toMatchObject({ ok: false, error: expect.stringContaining('26 组，单日最多 24 组') });
  });

  it('只手工导入两个确认的保加利亚分腿蹲别名，重复检查用规范 ID', () => {
    const profile = { ...state().profile, equipment: 'gym' as const };
    const first = template.days[0]!;
    const withId = (id: string) => ({ ...first.movements[0]!, id });
    const parse = (ids: string[], manualImport: boolean) => parseCoachReply(JSON.stringify({
      ...template, days: [{ ...first, movements: ids.map(withId) }],
    }), 'training', profile, { manualImport });
    for (const alias of ['bulgarian', 'bulgarian_split_squat']) {
      expect(parse([alias], true)).toMatchObject({ ok: true, reply: { days: [{ movements: [{ id: 'bulgarian-split-squat' }] }] } });
      expect(parse([alias], false).ok).toBe(false);
      expect(parse([alias, 'bulgarian-split-squat'], true)).toMatchObject({ ok: false, error: expect.stringContaining('重复') });
    }
    expect(parse(['romanian_split_squat'], true).ok).toBe(false);
  });

  it('不能按肌群分化时追问，不把腿背安排默默替换成相同通用动作', () => {
    for (const text of ['周二练腿，周六练背，自重训练', '周二胸，周六腿', '只练上肢，自重训练']) {
      expect(useCoachRules(text, 'training', state())).toMatchObject({
        ok: true, reply: { kind: 'question', text: expect.stringContaining('按日期分配肌群') },
      });
    }
    expect(useCoachRules('周二和周六，自重训练', 'training', state())).toMatchObject({ ok: true, reply: { kind: 'training' } });
  });

  it('活动模板调整为独立草稿，不修改原计划和训练；上下文无原文或身份字段', () => {
    const s = state();
    const t = newCoachTemplate(template, s.profile, 'tpl_ai_x')!;
    s.customTemplates = [t];
    s.activeTemplateId = t.id;
    s.profile.name = 'private-name';
    s.sessions = [completed];
    const before = JSON.stringify(s);
    const updated = useCoachRules('当前计划，周三改到周五', 'training', s);
    expect(updated).toMatchObject({ ok: true, reply: { days: [{ weekday: 5 }] } });
    expect(JSON.stringify(s)).toBe(before);
    const context = JSON.stringify(conversationRequest(s, today, { intent: 'training' }, '测试', []).context);
    expect(context).not.toContain('private-');
    expect(context).not.toContain(s.datasetId);
    expect(useCoachRules('每周三次', 'training', s)).toMatchObject({ reply: { kind: 'question' } });
    expect(useCoachRules('由于受伤，周三改到周四', 'training', s)).toMatchObject({ reply: { kind: 'question' } });
  });

  it('跨年、闰月与周一使用前一完整自然周期', () => {
    expect(closedPeriod('2025-01-01', 'day')).toEqual({ start: '2024-12-31', end: '2024-12-31', days: 1 });
    expect(closedPeriod('2024-03-29', 'month')).toEqual({ start: '2024-02-01', end: '2024-02-29', days: 29 });
    expect(closedPeriod('2026-01-05', 'week')).toEqual({ start: '2025-12-29', end: '2026-01-04', days: 7 });
  });

  it('同日场次独立；仅统计有效完成和成功工作组，缺失不是零', () => {
    const s = state();
    s.sessions = [completed, { ...completed, id: 's2', completionBasis: 'selfReported', exercises: [] },
      { ...completed, id: 's3', status: 'discarded' }, { ...completed, id: 's4', status: 'active' },
      { ...completed, id: 's5', deletedAt: '2026-12-10T09:00:00Z' },
      { ...completed, id: 's6', exercises: [] }];
    const jobs = reviewJobs(s, today, { training: 'session', nutrition: 'off' });
    expect(jobs).toHaveLength(2);
    expect(reviewId(jobs[0]!)).not.toBe(reviewId(jobs[1]!));
    expect(jobs[0]!.facts).toMatchObject({ workSets: 1, reps: 8, averageRpe: 7, ratedSets: 1 });
    expect(jobs[1]!.facts).toMatchObject({ workSets: null, reps: null, averageRpe: null, selfReported: 1 });
    const week = reviewJobs(s, today, { training: 'week', nutrition: 'off' })[0]!;
    expect(week.facts).toMatchObject({ sessions: 2, trainingDays: 1, days: 7, workSets: 1, selfReported: 1 });
    expect(reviewId(week)).toBe(reviewId(reviewJobs(s, today, { training: 'week', nutrition: 'off' })[0]!));
    s.demoMode = true;
    expect(reviewJobs(s, today, { training: 'session', nutrition: 'week' })).toEqual([]);
  });

  it('本机前后期只读对照：自报不算零组，缺记与占位不算摄入，单场不硬配前一场', () => {
    const s = state();
    s.sessions = [completed, { ...completed, businessDate: '2026-12-03', id: 's2', completionBasis: 'selfReported', exercises: [] }];
    const training = reviewJobs(s, today, { training: 'week', nutrition: 'off' })[0]!;
    expect(previousPeriod(s, training)).toMatchObject({
      start: '2026-11-30', end: '2026-12-06', values: [['训练场次','1','1'], ['实录工作组','未记','1']],
    });
    const single = reviewJobs(s, today, { training: 'session', nutrition: 'off' })[0]!;
    expect(previousPeriod(s, single)).toBeNull();
    const f = { id: 'f1', slot: 'breakfast' as const, label: 'food', date: '2026-11-15', kcal: 450, protein: 20, createdAt: '2026-11-15T02:00:00Z' };
    s.foods = [{ ...f, source: 'manual' }, { ...f, id: 'f2', date: '2026-10-21', source: 'plan' }];
    const nutrition = reviewJobs(s, today, { training: 'off', nutrition: 'month' })[0]!;
    expect(previousPeriod(s, nutrition)).toBeNull();
    s.foods.push({ ...f, id: 'f3', date: '2026-10-15', source: 'manual', kcal: 600, protein: 26 });
    expect(previousPeriod(s, nutrition)).toMatchObject({
      start: '2026-10-01', end: '2026-10-31', values: [['记录天数','1/31','1/30'], ['实录 kcal','600','450'], ['实录蛋白 g','26','20']],
    });
  });

  it('缺记、来源不明、计划占位都不冒充当前实际摄入，补录后才有新复盘', () => {
    const s = state();
    const f = { id: 'f1', slot: 'breakfast' as const, label: 'food', date: '2026-12-09', kcal: 450, protein: 20, createdAt: '2026-12-09T02:00:00Z' };
    s.foods = [{ ...f, source: 'plan' }, { ...f, id: 'f2', protein: -2 }, { ...f, id: 'f3', date: today }];
    const week = () => reviewJobs(s, today, { training: 'off', nutrition: 'week' })[0]!;
    const missing = week();
    expect(missing).toMatchObject({ available: false, facts: { entries: 0, planPlaceholders: 1, uncertain: 1, recordedKcal: null } });
    s.foods.push({ ...f, id: 'f4', source: 'manual' });
    expect(week()).toMatchObject({ available: true, facts: { entries: 1, recordedDays: 1, recordedKcal: 450 } });
    expect(reviewId(week())).not.toBe(reviewId(missing));
    expect(reviewJobs(s, today, { training: 'off', nutrition: 'off' })).toEqual([]);
  });
});
