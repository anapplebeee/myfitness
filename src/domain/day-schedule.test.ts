import { describe, expect, it } from 'vitest';
import { TEMPLATE_BY_ID } from '../content/exercises';
import { emptyState } from '../store/seed';
import { buildOccurrences } from './plan';
import { daySchedule, isHistoryRecord } from './day-schedule';
import { createSessionExercise, createSet, isValidCompleted } from './metrics';
import type { Session } from './types';

const today = '2026-12-14';
const template = TEMPLATE_BY_ID.get('full-2')!;
function when(active = true) {
  return { ...emptyState(), activeTemplateId: active ? template.id : null, activeTemplateSince: active ? today : null };
}
function sessions(status: Session['status'] = 'completed', warmup = true): Session {
  const exercise = createSessionExercise('ex', 'bb-bench', 0, 2, 5, 10, 90, 2500);
  exercise.sets = [{ ...createSet('set', 'warmup', 20000, 5), status: warmup ? 'completed' : 'planned' }];
  return { id: 'session', businessDate: today, status, templateId: null, dayId: null, title: '训练',
    startedAt: today + 'T10:00:00', endedAt: null, restEndsAt: null, note: '', exercises: [exercise] };
}

describe('训练日程的预览、实录和排期分离', () => {
  it('读取远期模板预览不写数据，也不给提前开练或管理的权限', () => {
    const state = when();
    const original = JSON.stringify(state);
    const next = daySchedule('2027-01-18', today, state, template);
    expect(next.ahead).toBe(true);
    expect(next.items.map(x => [x.stateLabel, x.occurrence.title, x.startDayId])).toEqual([
      ['模板预览', '全身 A', undefined],
    ]);
    expect(next.items[0]?.moves).toContain('杠铃深蹲');
    expect(JSON.stringify(state)).toBe(original);
  });

  it('今天可开始，旧草稿只按日期恢复，同日有未结束训练时挡住旧草稿恢复', () => {
    const state = when();
    state.occurrences = buildOccurrences({ template, fromWeekStart: today, weeks: 1, today, idFactory: () => 'o' });
    expect(daySchedule(today, today, state, template).items[0]?.startDayId).toBe(template.days[0]?.id);
    state.sessions = [{ ...sessions('paused', false), businessDate: '2026-12-13' }];
    expect(daySchedule(today, today, state, template).items[0]?.startDayId).toBe(template.days[0]?.id);
    expect(daySchedule('2026-12-13', today, state, template)).toMatchObject({ live: { status: 'paused' }, canResume: true });
    state.sessions.push({ ...sessions('active'), id: 'today-session' });
    expect(daySchedule('2026-12-13', today, state, template)).toMatchObject({ live: { status: 'paused' }, canResume: false });
    expect(daySchedule(today, today, state, template).items[0]?.startDayId).toBeUndefined();
    const next = daySchedule('2026-12-15', today, state, template);
    expect(next.items[0]).toMatchObject({ stateLabel: '待训练', startDayId: undefined });
  });

  it('换到更早的本地日期仍保存原始业务日期，不把已有草稿当今天的训练', () => {
    const state = when();
    state.sessions = [{ ...sessions('active'), businessDate: '2026-12-15' }];
    expect(daySchedule(today, today, state, template).live).toBeNull();
    expect(daySchedule('2026-12-15', today, state, template).live?.businessDate).toBe('2026-12-15');
  });

  it('不为模板未生效、过期、无模板、已有正式周的空日生成新安排', () => {
    const state = when();
    const date = '2027-01-18';
    expect(daySchedule(date, today, state, { ...template, effectiveFrom: '2027-01-20' }).items).toEqual([]);
    expect(daySchedule(date, today, state, { ...template, effectiveTo: '2027-01-16' }).items).toEqual([]);
    expect(daySchedule(date, today, when(false), null).empty).toContain('未启用');
    state.weekGoals.push({ id: 'empty', weekStart: date, minimumTarget: 0, originalPlannedCount: 0, adjustments: [] });
    expect(daySchedule(date, today, state, template).empty).toContain('休息日');
  });

  it('保留明确保存的热身或备注，但不会把它捏造成有效训练', () => {
    const warmup = sessions();
    const note = { ...sessions('completed', false), note: '现场备注' };
    for (const sample of [warmup, note]) {
      expect(isHistoryRecord(sample)).toBe(true);
      expect(isValidCompleted(sample)).toBe(false);
    }
    expect(isHistoryRecord(sessions('completed', false))).toBe(false);
    expect(isHistoryRecord({ ...warmup, status: 'discarded' })).toBe(false);
  });
});
