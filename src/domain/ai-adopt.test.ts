import { describe, expect, it } from 'vitest';
import { computed, reactive } from 'vue';
import { previewWeekTarget, stateFingerprint as fingerprint } from './ai-adopt';
import type { AppState } from './types';


function baseState(over: Partial<AppState> = {}): AppState {
  return {
    version: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    profile: {
      name: '测试',
      experience: 'intermediate',
      equipment: 'gym',
      weeklyTarget: 4,
      heightCm: 175,
      sex: 'male',
      birthYear: 1995,
      activity: 1.5,
      restrictions: [],
      allergies: [],
      restrictionsConfirmed: true,
    },
    activeTemplateId: null,
    sessions: [],
    weights: [],
    foods: [],
    bodyGoalGrams: null,
    goals: [],
    targetKcal: null,
    targetProtein: null,
    weeklyGoal: 4,
    onboarded: true,
    occurrences: [],
    weekGoals: [],
    activeTemplateSince: null,
    customTemplates: [],
    datasetId: 'ds_test',
    lastBackupKey: null,
    ...over,
  };
}

const today = '2026-12-16';
const weekStart = '2026-12-14';
const stateFingerprint = (state: AppState) => fingerprint(state, today);
function scheduledState(): AppState {
  return baseState({
    weeklyGoal: 5,
    weekGoals: [{ id: 'g', weekStart, originalPlannedCount: 4, minimumTarget: 4, adjustments: [] }],
    occurrences: [14, 16, 18, 20].map((day) => ({
      id: 'o' + day, weekStart, scheduledDate: '2026-12-' + day, originalDate: '2026-12-' + day,
      slotId: 'slot' + day, planVersionId: 't@v1', title: '训练', exerciseIds: ['bb-bench'],
      disposition: 'scheduled',
    })),
  });
}

describe('AC-AI04 · 状态指纹', () => {
  it('相同状态指纹相同', () => {
    expect(stateFingerprint(baseState())).toBe(stateFingerprint(baseState()));
  });

  it('周目标变化会改变指纹', () => {
    const a = stateFingerprint(baseState());
    const b = stateFingerprint(baseState({ weeklyGoal: 5 }));
    expect(a).not.toBe(b);
  });

  it('新增训练会改变指纹', () => {
    const a = stateFingerprint(baseState());
    const b = stateFingerprint(
      baseState({
        sessions: [
          {
            id: 's1',
            templateId: null,
            dayId: null,
            title: 'x',
            status: 'completed',
            startedAt: '2026-10-24T10:00:00.000Z',
            endedAt: '2026-10-24T11:00:00.000Z',
            businessDate: '2026-10-24',
            restEndsAt: null,
            note: '',
            completionBasis: 'selfReported',
            exercises: [],
          },
        ],
      }),
    );
    expect(a).not.toBe(b);
  });

  it('体重记录变化会改变指纹', () => {
    const a = stateFingerprint(baseState());
    const b = stateFingerprint(baseState({ weights: [{ id: 'w1', date: '2026-10-24', grams: 78000 }] }));
    expect(a).not.toBe(b);
  });

  it('目标变化会改变指纹', () => {
    const a = stateFingerprint(baseState());
    const b = stateFingerprint(
      baseState({
        goals: [{ kind: 'bodyweight', targetGrams: 70000, startGrams: 80000, targetDate: null, createdAt: '' }],
      }),
    );
    expect(a).not.toBe(b);
  });

  it('删除的场次不计入指纹（墓碑不算有效数据）', () => {
    const live = stateFingerprint(baseState());
    const withDeleted = stateFingerprint(
      baseState({
        sessions: [
          {
            id: 's1',
            templateId: null,
            dayId: null,
            title: 'x',
            status: 'completed',
            startedAt: '2026-10-24T10:00:00.000Z',
            endedAt: '2026-10-24T11:00:00.000Z',
            businessDate: '2026-10-24',
            restEndsAt: null,
            note: '',
            exercises: [],
            deletedAt: '2026-10-25T00:00:00.000Z',
          },
        ],
      }),
    );
    expect(live).toBe(withDeleted);
  });

  it('只有 lastBackupKey 变化时指纹不变（避免无谓过期）', () => {
    const a = stateFingerprint(baseState());
    const b = stateFingerprint(baseState({ lastBackupKey: 'backup-123' }));
    expect(a).toBe(b);
  });
});

describe('AC-AI04 · 只读周目标预览', () => {
  it('周目标可单独预览，当前周下限和长期偏好不混淆', () => {
    const s = scheduledState();
    const before = structuredClone(s);
    expect(previewWeekTarget({ weeklyGoal: 3 }, s, today)).toEqual({
      status: 'change', weekStart, before: 4, after: 3, scheduled: 4,
    });
    expect(s).toEqual(before);
    expect(previewWeekTarget({}, s, today).status).toBe('none');
    expect(previewWeekTarget({ weeklyGoal: 4 }, s, today).status).toBe('same');
  });
  it('无计划、未达范围、豁免或演示状态拒绝复审入口', () => {
    const s = scheduledState();
    for (const weeklyGoal of [0, 2.5, 8, 999]) {
      expect(previewWeekTarget({ weeklyGoal }, s, today).status).toBe('unavailable');
    }
    expect(previewWeekTarget({ weeklyGoal: 3 }, s, '2026-12-21').status).toBe('unavailable');
    s.occurrences[0]!.disposition = 'excused';
    expect(previewWeekTarget({ weeklyGoal: 4 }, s, today).status).toBe('unavailable');
    s.demoMode = true;
    expect(previewWeekTarget({ weeklyGoal: 2 }, s, today).status).toBe('unavailable');
  });
  it('同 ID 数据、业务日期、装备与当前周最低目标变化触发响应式失效', () => {
    const s = reactive(scheduledState());
    const current = computed(() => stateFingerprint(s));
    let before = current.value;
    s.weights = [{ id: 'w', date: today, grams: 72000 }];
    expect(current.value).not.toBe(before);
    before = current.value;
    s.weights[0]!.grams += 1000;
    expect(current.value).not.toBe(before);
    before = current.value;
    s.profile.equipment = 'minimal';
    expect(current.value).not.toBe(before);
    before = current.value;
    s.weekGoals[0]!.minimumTarget = 3;
    expect(current.value).not.toBe(before);
    expect(fingerprint(s, '2026-12-17')).not.toBe(current.value);
  });
});
