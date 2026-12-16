import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  USER_CYCLE_PLAN_ID,
  buildUserCyclePlanTemplate,
  buildUserCycleCReferenceSession,
  userCyclePlanDay,
} from '../domain/user-cycle-plan';
import { sessionSlice } from './sessionSlice';
import { completionSummary } from '../domain/completion';
import { plannedSetCount } from '../domain/metrics';
import { state } from './runtime';

const original = {
  sessions: state.sessions,
  customTemplates: state.customTemplates,
  activeTemplateId: state.activeTemplateId,
  occurrences: state.occurrences,
};

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  state.sessions = [];
  state.occurrences = [];
  state.customTemplates = [buildUserCyclePlanTemplate()];
  state.activeTemplateId = USER_CYCLE_PLAN_ID;
});

afterEach(() => {
  state.sessions = [...original.sessions];
  state.customTemplates = [...original.customTemplates];
  state.activeTemplateId = original.activeTemplateId;
  state.occurrences = [...original.occurrences];
  vi.unstubAllGlobals();
});

describe('从力量循环课表开训', () => {
  it('空训练日或占位日不能开一场空课', () => {
    const tpl = buildUserCyclePlanTemplate();
    tpl.days.push({ id: 'empty-day', title: '占位', slot: 0, placeholder: true, exercises: [] });
    state.customTemplates = [tpl];
    expect(sessionSlice.startSessionFromDay('empty-day')).toBeNull();
  });

  it('A 下肢按计划预填重量，平板支撑预填 40 秒', () => {
    const day = userCyclePlanDay('a')!;
    const session = sessionSlice.startSessionFromDay(day.id);
    expect(session).toBeTruthy();
    const goblet = session!.exercises.find((e) => e.exerciseId === 'goblet-squat')!;
    const work = goblet.sets.filter((s) => s.kind === 'work');
    expect(work).toHaveLength(4);
    expect(work.every((s) => s.status === 'planned' && s.loadGrams === 15000 && s.reps === 10)).toBe(true);
    expect(session!.exercises[1]!.exerciseId).toBe('db-rdl');
    const plank = session!.exercises.find((e) => e.exerciseId === 'plank')!;
    expect(plank.repMin).toBe(40);
    expect(plank.repMax).toBe(40);
    expect(plank.sets.filter((s) => s.kind === 'work').every((s) => s.durationSeconds === 40 && s.reps == null)).toBe(true);
  });

  it('腿举按计划跳过，不生成热身，也不加替代动作', () => {
    state.sessions = [buildUserCycleCReferenceSession()];
    const day = userCyclePlanDay('c')!;
    const session = sessionSlice.startSessionFromDay(day.id)!;
    expect(session.exercises.map((e) => e.exerciseId)).toEqual(day.exercises.map((e) => e.exerciseId));
    const press = session.exercises.find((e) => e.exerciseId === 'leg-press')!;
    expect(press.sets.every((s) => s.kind === 'work' && s.status === 'skipped')).toBe(true);
    expect(press.sets.every((s) => s.loadGrams == null)).toBe(true);
    const target = day.exercises.reduce((sum, ex) => sum + (ex.skip ? 0 : ex.sets), 0);
    expect(press.sets.every((s) => s.skippedByPlan)).toBe(true);
    expect(completionSummary(session).plannedWorkSets).toBe(target);
    expect(plannedSetCount(session)).toBe(target);
    const deadlift = session.exercises.find((e) => e.exerciseId === 'ext-barbell-deadlift')!;
    const work = deadlift.sets.filter((s) => s.kind === 'work');
    expect(work).toHaveLength(3);
    expect(work.every((s) => s.loadGrams === 45000 && s.reps === 5)).toBe(true);
    expect(deadlift.sets.some((s) => s.kind === 'warmup')).toBe(true);
  });

  it('预跳过可恢复；随后手动跳过仍留在计划分母中', () => {
    const session = sessionSlice.startSessionFromDay(userCyclePlanDay('c')!.id)!;
    const press = session.exercises.find((e) => e.exerciseId === 'leg-press')!;
    const first = press.sets[0]!;
    const before = completionSummary(session).plannedWorkSets;
    expect(sessionSlice.undoSet(session.id, press.exerciseId, first.id)).toBeNull();
    expect(first.status).toBe('planned');
    expect(first.skippedByPlan).toBeUndefined();
    expect(completionSummary(session).plannedWorkSets).toBe(before + 1);
    sessionSlice.skipSet(session.id, press.exerciseId, first.id);
    expect(first.status).toBe('skipped');
    expect(plannedSetCount(session)).toBe(before + 1);
    expect(completionSummary(session).plannedWorkSets).toBe(before + 1);
  });
});
