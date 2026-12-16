/** 仅供单元测试：日期、动作、负荷和记录全部是合成数据，不是训练建议。 */
import type { Template, PlanDay, PlanExercise } from '../../content/types';
import type { AppState, Session, SetRecord } from '../types';
import {
  clipOccurrencesToHorizon,
  ensureOccurrences,
  ensureWeekGoals,
  mondayOf,
  switchTemplate,
} from '../plan';
import { isValidCompletedSession } from '../week';

export const FIXTURE_PLAN_ID = 'fixture-cycle';
export const FIXTURE_PLAN_VERSION = 3;
export const FIXTURE_EFFECTIVE_FROM = '2030-01-03';
export const FIXTURE_EFFECTIVE_TO = '2030-01-09';
export const FIXTURE_REFERENCE_SESSION_ID = 's_ref_fixture_a';
export const FIXTURE_C_REFERENCE_SESSION_ID = 's_ref_fixture_c';
const FIXTURE_REFERENCE_DATE = '2029-12-20';
const FIXTURE_C_REFERENCE_DATE = '2029-12-23';
const BULGARIAN_SPLIT_SQUAT_ID = 'bulgarian-split-squat';
export const HACK_SQUAT_ID = 'hack-squat';
export const ASSISTED_PULLUP_ID = 'assisted-pullup';
export const CONVENTIONAL_DEADLIFT_ID = 'ext-barbell-deadlift';
export const FIXTURE_PROGRESSION = [
  '合成周期：以当前数值为准，下一次目标不自动应用。',
  '未达上限保持原值；连续两轮达到上限后才提示进阶。',
  '配重、辅助量和计时分别以 kg、kg 和秒表示。',
].join('\n');

function pe(
  exerciseId: string,
  sets: number,
  repMin: number,
  repMax: number,
  restSeconds: number,
  extra: Partial<PlanExercise> = {},
): PlanExercise {
  return {
    exerciseId,
    sets,
    repMin,
    repMax,
    restSeconds,
    incrementGrams: extra.incrementGrams ?? 2500,
    ...extra,
  };
}

function datedDay(id: string, title: string, date: string, exercises: PlanExercise[]): PlanDay {
  return { id, title, slot: weekdaySlot(date), date, exercises };
}

export function weekdaySlot(date: string): number {
  const day = new Date(`${date}T12:00:00`);
  return (day.getDay() + 6) % 7;
}

export function buildTestCyclePlanTemplate(): Template {
  return {
    id: FIXTURE_PLAN_ID,
    title: '测试周期',
    subtitle: '合成数据',
    daysPerWeek: 4,
    level: 'intermediate',
    equipment: 'gym',
    version: FIXTURE_PLAN_VERSION,
    progression: FIXTURE_PROGRESSION,
    effectiveFrom: FIXTURE_EFFECTIVE_FROM,
    effectiveTo: FIXTURE_EFFECTIVE_TO,
    days: [
      datedDay(`${FIXTURE_PLAN_ID}-a`, '测试 A', '2030-01-03', [
        pe('goblet-squat', 3, 8, 8, 75, { prescribedLoadGrams: 9000 }),
        pe('db-rdl', 2, 6, 8, 90, { prescribedLoadGrams: 16000 }),
        pe(BULGARIAN_SPLIT_SQUAT_ID, 2, 6, 8, 60, { perSide: true, prescribedLoadGrams: 6000 }),
        pe('glute-bridge', 2, 8, 12, 60),
        pe('hip-abduction', 2, 8, 12, 60),
        pe('plank', 2, 25, 25, 60, { prescribedDurationSeconds: 25, nextTargetDurationSeconds: 35 }),
      ]),
      datedDay(`${FIXTURE_PLAN_ID}-d`, '测试 D', '2030-01-05', [
        pe('db-bench', 2, 8, 12, 60),
        pe(ASSISTED_PULLUP_ID, 2, 5, 8, 90, { prescribedLoadGrams: 22000, nextTargetLoadGrams: 20000 }),
        pe('face-pull', 2, 10, 12, 60),
        pe('pushup', 2, 5, 10, 60),
        pe('seated-row', 2, 6, 8, 60),
        pe('bb-curl', 2, 6, 8, 60),
        pe('rear-delt-fly', 2, 6, 8, 60),
      ]),
      datedDay(`${FIXTURE_PLAN_ID}-c`, '测试 C', '2030-01-06', [
        pe(HACK_SQUAT_ID, 2, 5, 8, 90),
        pe(CONVENTIONAL_DEADLIFT_ID, 2, 6, 6, 90, { prescribedLoadGrams: 55000, nextTargetNote: '保留本轮参考值' }),
        pe('leg-press', 2, 8, 10, 60, { skip: true, skipNote: '测试场地无器械' }),
        pe('calf-raise', 2, 8, 12, 60),
        pe('ab-wheel', 2, 6, 8, 60),
      ]),
      datedDay(`${FIXTURE_PLAN_ID}-b`, '测试 B', '2030-01-08', [
        pe('bb-bench', 3, 6, 8, 90, { prescribedLoadGrams: 32000, nextTargetLoadGrams: 34000 }),
        pe('db-row', 2, 6, 8, 60),
        pe('hammer-curl', 2, 8, 10, 60),
        pe('incline-db', 2, 8, 10, 60),
        pe('cable-row', 2, 6, 8, 60),
        pe('lateral-raise', 2, 8, 10, 60),
        pe('db-shoulder-press', 2, 5, 10, 60),
        pe('triceps-pushdown', 2, 8, 10, 60),
      ]),
    ],
  };
}

function completedSet(id: string, date: string, patch: Partial<SetRecord>): SetRecord {
  return {
    id,
    kind: 'work',
    status: 'completed',
    loadGrams: null,
    reps: null,
    durationSeconds: null,
    distanceMeters: null,
    rpe: null,
    completedAt: `${date}T12:30:00.000Z`,
    ...patch,
  };
}

function setsForPlanExercise(sessionId: string, date: string, pe: PlanExercise, order: number): SetRecord[] {
  return Array.from({ length: pe.sets }, (_, i) => {
    const id = `${sessionId}-s${order}-${i}`;
    if (pe.skip) {
      return completedSet(id, date, { status: 'skipped', completedAt: null });
    }
    if (pe.exerciseId === 'plank') {
      return completedSet(id, date, { durationSeconds: pe.prescribedDurationSeconds ?? pe.repMin });
    }
    if (pe.prescribedLoadGrams == null) {
      return completedSet(id, date, { reps: pe.repMin });
    }
    return completedSet(id, date, { loadGrams: pe.prescribedLoadGrams, reps: pe.repMin });
  });
}

function sessionFromDay(
  sessionId: string,
  date: string,
  day: PlanDay,
  title: string,
  note: string,
): Session {
  return {
    id: sessionId,
    templateId: FIXTURE_PLAN_ID,
    dayId: day.id,
    title,
    status: 'completed',
    startedAt: `${date}T12:00:00.000Z`,
    endedAt: `${date}T13:00:00.000Z`,
    businessDate: date,
    restEndsAt: null,
    note,
    completionBasis: 'sets',
    backfilledAt: `${date}T13:05:00.000Z`,
    exercises: day.exercises.map((item, order) => ({
      id: `${sessionId}-se${order}`,
      exerciseId: item.exerciseId,
      order,
      targetSets: item.sets,
      repMin: item.repMin,
      repMax: item.repMax,
      restSeconds: item.restSeconds,
      incrementGrams: item.incrementGrams,
      sets: setsForPlanExercise(sessionId, date, item, order),
    })),
  };
}

export function buildTestCycleReferenceSession(): Session {
  return sessionFromDay(FIXTURE_REFERENCE_SESSION_ID, FIXTURE_REFERENCE_DATE, testCycleDay('a')!, '合成 A', '');
}

export function buildTestCycleCReferenceSession(): Session {
  return sessionFromDay(FIXTURE_C_REFERENCE_SESSION_ID, FIXTURE_C_REFERENCE_DATE, testCycleDay('c')!, '合成 C', '');
}

export interface AdoptTestCycleOptions {
  today: string;
  recordedAt: string;
  idFactory: (prefix: string) => string;
}

export interface AdoptTestCycleResult {
  changed: boolean;
  switched: boolean;
}

function isIncompleteStock(template: Template): boolean {
  return template.days.some((day) => day.placeholder || !day.exercises.length);
}

function appendReferenceSession(state: AppState, session: Session, markerIds: string[]): boolean {
  if (state.sessions.some((item) => item.id === session.id)) return false;
  const clash = state.sessions.some(
    (item) =>
      !item.deletedAt &&
      isValidCompletedSession(item) &&
      item.businessDate === session.businessDate &&
      item.exercises.some((ex) => markerIds.includes(ex.exerciseId)),
  );
  if (clash) return false;
  state.sessions = [...state.sessions, session].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
  return true;
}

/** 仅复现旧版切换与补齐过程，验证排期、重复导入与历史数据处理。 */
export function adoptTestCycle(state: AppState, options: AdoptTestCycleOptions): AdoptTestCycleResult {
  const stock = buildTestCyclePlanTemplate();
  const existingIndex = state.customTemplates.findIndex((t) => t.id === FIXTURE_PLAN_ID);
  const existing = existingIndex >= 0 ? state.customTemplates[existingIndex] : undefined;
  const shouldWriteStock = !existing || isIncompleteStock(existing) || existing.version < FIXTURE_PLAN_VERSION;
  let changed = false;
  let switched = false;

  if (shouldWriteStock) {
    if (existingIndex >= 0) {
      state.customTemplates = state.customTemplates.map((t, i) => (i === existingIndex ? stock : t));
    } else {
      state.customTemplates = [...state.customTemplates, stock];
    }
    changed = true;
  }

  const template = state.customTemplates.find((t) => t.id === FIXTURE_PLAN_ID) ?? stock;
  const firstTime = !existing;
  const alreadyActive = state.activeTemplateId === FIXTURE_PLAN_ID;

  if (firstTime || (alreadyActive && shouldWriteStock)) {
    const result = switchTemplate({
      occurrences: [...state.occurrences],
      goals: [...state.weekGoals],
      next: template,
      effectiveFrom: options.today,
      sessions: [...state.sessions],
      idFactory: options.idFactory,
      recordedAt: options.recordedAt,
    });
    state.occurrences = clipOccurrencesToHorizon(result.occurrences, template, options.recordedAt);
    state.weekGoals = result.goals;
    state.activeTemplateId = FIXTURE_PLAN_ID;
    state.activeTemplateSince = options.today;
    state.weeklyGoal = 4;
    state.profile.weeklyTarget = 4;
    switched = true;
    changed = true;
  } else if (alreadyActive) {
    const nextOcc = clipOccurrencesToHorizon(
      ensureOccurrences(state.occurrences, {
        template,
        fromWeekStart: mondayOf(FIXTURE_EFFECTIVE_FROM),
        weeks: 1,
        today: options.today,
        idFactory: options.idFactory,
      }),
      template,
      options.recordedAt,
    );
    if (nextOcc !== state.occurrences && (nextOcc.length !== state.occurrences.length || nextOcc.some((item, i) => item !== state.occurrences[i]))) {
      state.occurrences = nextOcc;
      state.weekGoals = ensureWeekGoals([...state.weekGoals], nextOcc);
      changed = true;
    }
  }

  if (state.sessions.length > 0) {
    if (appendReferenceSession(state, buildTestCycleReferenceSession(), ['goblet-squat', BULGARIAN_SPLIT_SQUAT_ID])) {
      changed = true;
    }
    if (appendReferenceSession(state, buildTestCycleCReferenceSession(), [CONVENTIONAL_DEADLIFT_ID, HACK_SQUAT_ID])) {
      changed = true;
    }
  }

  return { changed, switched };
}

export function testCycleDay(idSuffix: 'a' | 'b' | 'c' | 'd'): PlanDay | undefined {
  return buildTestCyclePlanTemplate().days.find((d) => d.id === `${FIXTURE_PLAN_ID}-${idSuffix}`);
}
