import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FIXTURE_PLAN_ID,
  buildTestCyclePlanTemplate,
  buildTestCycleCReferenceSession,
  testCycleDay,
} from '../domain/fixtures/synthetic-cycle';
import { sessionSlice } from './sessionSlice';
import { completionSummary } from '../domain/completion';
import { plannedSetCount } from '../domain/metrics';
import { cancelScheduledPersist, state } from './runtime';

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
  state.customTemplates = [buildTestCyclePlanTemplate()];
  state.activeTemplateId = FIXTURE_PLAN_ID;
});

afterEach(() => {
  cancelScheduledPersist();
  state.sessions = [...original.sessions];
  state.customTemplates = [...original.customTemplates];
  state.activeTemplateId = original.activeTemplateId;
  state.occurrences = [...original.occurrences];
  vi.unstubAllGlobals();
});

describe('从力量循环课表开训', () => {
  it('空训练日或占位日不能开一场空课', () => {
    const tpl = buildTestCyclePlanTemplate();
    tpl.days.push({ id: 'empty-day', title: '占位', slot: 0, placeholder: true, exercises: [] });
    state.customTemplates = [tpl];
    expect(sessionSlice.startSessionFromDay('empty-day')).toBeNull();
  });

  it('无历史记录时预填合成参考值和时长', () => {
    const day = testCycleDay('a')!;
    const session = sessionSlice.startSessionFromDay(day.id);
    expect(session).toBeTruthy();
    const goblet = session!.exercises.find((e) => e.exerciseId === 'goblet-squat')!;
    const work = goblet.sets.filter((s) => s.kind === 'work');
    expect(work).toHaveLength(3);
    expect(work.every((s) => s.status === 'planned' && s.loadGrams === 9000 && s.reps === 8)).toBe(true);
    expect(session!.exercises[1]!.exerciseId).toBe('db-rdl');
    const plank = session!.exercises.find((e) => e.exerciseId === 'plank')!;
    expect(plank.repMin).toBe(25);
    expect(plank.repMax).toBe(25);
    expect(plank.sets.filter((s) => s.kind === 'work').every((s) => s.durationSeconds === 25 && s.reps == null)).toBe(true);
  });

  it('使用历史组预填并区分热身与预跳过', () => {
    state.sessions = [buildTestCycleCReferenceSession()];
    const day = testCycleDay('c')!;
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
    expect(work).toHaveLength(2);
    expect(work.every((s) => s.loadGrams === 55000 && s.reps === 6)).toBe(true);
    expect(deadlift.sets.some((s) => s.kind === 'warmup')).toBe(true);
  });

  it('预跳过可恢复；随后手动跳过仍留在计划分母中', () => {
    const session = sessionSlice.startSessionFromDay(testCycleDay('c')!.id)!;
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
