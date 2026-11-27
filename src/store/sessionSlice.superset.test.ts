import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankTemplate, defaultPlanExercise, toggleDaySuperset } from '../domain/template';
import { isInSuperset } from '../domain/supersets';
import { sessionSlice } from './sessionSlice';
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
});

afterEach(() => {
  state.sessions = [...original.sessions];
  state.customTemplates = [...original.customTemplates];
  state.activeTemplateId = original.activeTemplateId;
  state.occurrences = [...original.occurrences];
  vi.unstubAllGlobals();
});

describe('会话超级组', () => {
  it('可在一场训练里标记超级组并保留在本机状态', () => {
    const session = sessionSlice.createSession({
      id: 's_ss_test',
      templateId: null,
      dayId: null,
      title: '空白训练',
      status: 'active',
      startedAt: '2026-11-27T10:00:00.000Z',
      endedAt: null,
      businessDate: '2026-11-27',
      restEndsAt: null,
      note: '',
      exercises: [
        {
          id: 'se_a',
          exerciseId: 'bb-bench',
          order: 0,
          targetSets: 3,
          repMin: 8,
          repMax: 12,
          restSeconds: 60,
          incrementGrams: 2500,
          sets: [],
        },
        {
          id: 'se_b',
          exerciseId: 'db-bench',
          order: 1,
          targetSets: 3,
          repMin: 10,
          repMax: 12,
          restSeconds: 90,
          incrementGrams: 2500,
          sets: [],
        },
      ],
    });
    sessionSlice.toggleSessionSuperset(session.id, 'se_b');
    const stored = state.sessions.find((s) => s.id === session.id);
    expect(stored).toBeTruthy();
    expect(isInSuperset(stored!.exercises, stored!.exercises[0])).toBe(true);
    expect(stored!.exercises[0]!.supersetId).toBe(stored!.exercises[1]!.supersetId);
    expect(stored!.exercises[0]!.supersetId).toBeTruthy();
  });

  it('从模板开练时带上超级组标记', () => {
    let tpl = blankTemplate('tpl_ss', '超级组测试');
    tpl = {
      ...tpl,
      days: [
        {
          ...tpl.days[0]!,
          exercises: [defaultPlanExercise('bb-bench'), defaultPlanExercise('db-bench')],
        },
      ],
    };
    tpl = toggleDaySuperset(tpl, tpl.days[0]!.id, 1);
    const groupId = tpl.days[0]!.exercises[0]!.supersetId;
    expect(groupId).toBeTruthy();

    state.customTemplates = [tpl];
    state.activeTemplateId = tpl.id;

    const session = sessionSlice.startSessionFromDay(tpl.days[0]!.id);
    expect(session).toBeTruthy();
    expect(session!.exercises).toHaveLength(2);
    expect(session!.exercises[0]!.supersetId).toBe(groupId);
    expect(session!.exercises[1]!.supersetId).toBe(groupId);
  });
});
