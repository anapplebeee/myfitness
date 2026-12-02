/**
 * 侯启明 2026-11-26 自贴、健康师 2026-12-01 确认的力量循环课表。
 *
 * 2026-12-03～12-09 为减脂期第 1 周：4 次力量 + 3 次快走。
 * 力量日按具体日期排期（A/B/C/D 循环，不是永久固定星期）；
 * 休息日的快走与学习安排写进 progression，不伪装成可开训的训练日。
 */
import type { Template, PlanDay, PlanExercise } from '../content/types';
import type { AppState, Session, SetRecord } from './types';
import {
  clipOccurrencesToHorizon,
  ensureOccurrences,
  ensureWeekGoals,
  mondayOf,
  switchTemplate,
} from './plan';
import { isValidCompletedSession } from './week';

export const USER_CYCLE_PLAN_ID = 'plan-abcd-20261126';
export const USER_CYCLE_PLAN_SOURCE = 'user-2026-11-26';
export const USER_CYCLE_PLAN_VERSION = 3;
export const USER_CYCLE_EFFECTIVE_FROM = '2026-12-03';
export const USER_CYCLE_EFFECTIVE_TO = '2026-12-09';
export const USER_CYCLE_REFERENCE_SESSION_ID = 's_ref_2026-11-19_a-lower';
export const USER_CYCLE_REFERENCE_DATE = '2026-11-19';
export const USER_CYCLE_C_REFERENCE_SESSION_ID = 's_ref_2026-11-29_c-lower';
export const USER_CYCLE_C_REFERENCE_DATE = '2026-11-29';

export const BULGARIAN_SPLIT_SQUAT_ID = 'bulgarian-split-squat';
export const BODYWEIGHT_CALF_RAISE_ID = 'bw-calf-raise';
export const HACK_SQUAT_ID = 'hack-squat';
export const WALKING_LUNGE_ID = 'walking-lunge';
export const ASSISTED_PULLUP_ID = 'assisted-pullup';
export const CONVENTIONAL_DEADLIFT_ID = 'ext-barbell-deadlift';

export const USER_CYCLE_PROGRESSION = [
  '减脂期加重量规则：同一重量连续两次全组打满后再加。「下次目标」只是意向，不会自动跳档，今天也不必加重量。',
  '本周力量时间：12-03 A 下肢；12-05 D 上肢 2 18:30；12-06 C 下肢 2 16:00；12-08 B 上肢 19:00。',
  '休息日安排：12-04 / 12-07 / 12-09 19:00 快走 30 分钟；12-04 20:00 学习 1 小时。快走与学习不是训练日，不计入周目标。',
  '步进：大肌群 +2.5 kg，哑铃每只 +2.5 kg，辅助引体配重 −3 kg。',
  '传统硬拉 45 kg 是 11-29（周日 C）第一次做，按规则应先再做稳一次，12-06 不要直接上 50 kg。硬拉排在前蹲之后，用 85–90% 重量，别冲。',
  '卧推表上 35→40 是 +5 kg，与大肌群 +2.5 不一致；有 2.5 kg 的片应先考虑 37.5 kg。',
  '罗马尼亚硬拉 25→30 是两只一共 +5 kg；哑铃若只有 5 kg 档，需 25 kg 打满两次且仍轻松再上 30 kg。',
  '侧平举 5→7.5 相对增幅大，先把 5 kg×15 打满两次再加重。',
  '辅助引体规则是配重 −3 kg，表里目标是 42→40（−2）；优先按规则，或按器械实际档位。',
  '腿举无器械则跳过，不另外加替代动作补量。',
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

export function buildUserCyclePlanTemplate(): Template {
  return {
    id: USER_CYCLE_PLAN_ID,
    title: '力量循环 · A/B/C/D',
    subtitle: '减脂期第 1 周（12-03 ~ 12-09）。力量 4 次 + 快走 3 次；按具体日期排期，不是固定星期。',
    daysPerWeek: 4,
    level: 'intermediate',
    equipment: 'gym',
    version: USER_CYCLE_PLAN_VERSION,
    progression: USER_CYCLE_PROGRESSION,
    effectiveFrom: USER_CYCLE_EFFECTIVE_FROM,
    effectiveTo: USER_CYCLE_EFFECTIVE_TO,
    days: [
      datedDay(`${USER_CYCLE_PLAN_ID}-a`, 'A 下肢', '2026-12-03', [
        pe('goblet-squat', 4, 10, 10, 150, {
          prescribedLoadGrams: 15000,
          loadNote: '现在 15 kg',
          nextTargetLoadGrams: 17500,
          nextTargetNote: '下次意向 17.5 kg',
        }),
        pe('db-rdl', 3, 10, 10, 120, {
          prescribedLoadGrams: 25000,
          loadNote: '现在 25 kg（一对 12.5 kg）',
          nextTargetLoadGrams: 30000,
          nextTargetNote: '下次意向一对共 30 kg；若只有 5 kg 档，须 25 kg 打满两次且仍轻松再上',
        }),
        pe(BULGARIAN_SPLIT_SQUAT_ID, 3, 8, 8, 90, {
          prescribedLoadGrams: 10000,
          loadNote: '现在 10 kg/只',
          perSide: true,
          nextTargetLoadGrams: 12500,
          nextTargetNote: '下次意向每只 12.5 kg',
        }),
        pe('leg-curl', 3, 12, 12, 90, {
          prescribedLoadGrams: 30000,
          loadNote: '现在 30 kg',
          nextTargetLoadGrams: 35000,
          nextTargetNote: '下次意向 35 kg',
        }),
        pe(BODYWEIGHT_CALF_RAISE_ID, 3, 15, 15, 60, {
          incrementGrams: 2500,
          loadNote: '现在自重',
        }),
        pe('plank', 3, 40, 40, 60, {
          incrementGrams: 2500,
          prescribedDurationSeconds: 40,
          loadNote: '现在自重',
          nextTargetDurationSeconds: 45,
          nextTargetNote: '下次意向 45 秒',
        }),
      ]),
      datedDay(`${USER_CYCLE_PLAN_ID}-d`, 'D 上肢 2', '2026-12-05', [
        pe('incline-db', 4, 10, 10, 150, {
          prescribedLoadGrams: 15000,
          loadNote: '现在 15 kg/只',
          nextTargetLoadGrams: 17500,
          nextTargetNote: '下次意向每只 17.5 kg',
        }),
        pe(ASSISTED_PULLUP_ID, 4, 6, 8, 120, {
          incrementGrams: 3000,
          prescribedLoadGrams: 42000,
          loadNote: '现在配重 42 kg',
          nextTargetLoadGrams: 40000,
          nextTargetNote: '表上目标配重 40 kg（−2）；规则是配重 −3 kg，按规则或按器械实际档位',
        }),
        pe('db-shoulder-press', 3, 10, 10, 90, {
          prescribedLoadGrams: 10000,
          loadNote: '现在 10 kg/只',
          nextTargetLoadGrams: 12500,
          nextTargetNote: '下次意向每只 12.5 kg',
        }),
        pe('db-row', 3, 12, 12, 90, {
          prescribedLoadGrams: 12500,
          loadNote: '现在 12.5 kg',
          nextTargetLoadGrams: 15000,
          nextTargetNote: '下次意向 15 kg',
        }),
        pe('face-pull', 3, 15, 15, 60, {
          prescribedLoadGrams: 18000,
          loadNote: '现在 18 kg',
          nextTargetLoadGrams: 20000,
          nextTargetNote: '下次意向 20 kg',
        }),
        pe('db-curl', 3, 12, 12, 60, {
          prescribedLoadGrams: 7500,
          loadNote: '现在 7.5 kg/只',
          nextTargetLoadGrams: 10000,
          nextTargetNote: '下次意向每只 10 kg',
        }),
        pe('skull-crusher', 3, 12, 12, 60, {
          prescribedLoadGrams: 18000,
          loadNote: '现在 18 kg',
          nextTargetLoadGrams: 20000,
          nextTargetNote: '下次意向 20 kg',
        }),
      ]),
      datedDay(`${USER_CYCLE_PLAN_ID}-c`, 'C 下肢 2', '2026-12-06', [
        pe(HACK_SQUAT_ID, 4, 10, 10, 150, {
          prescribedLoadGrams: 30000,
          loadNote: '现在 30 kg',
          nextTargetLoadGrams: 35000,
          nextTargetNote: '下次意向 35 kg',
        }),
        pe(CONVENTIONAL_DEADLIFT_ID, 3, 5, 5, 150, {
          prescribedLoadGrams: 45000,
          loadNote: '现在 45 kg（杆 20 + 每边 12.5）',
          nextTargetLoadGrams: 50000,
          nextTargetNote: '表上目标 50 kg；11-29 第一次做，本周日先守 45 kg。排在哈克深蹲之后，用 85–90% 重量，别冲',
        }),
        pe('leg-press', 3, 12, 12, 90, {
          skip: true,
          skipNote: '无器械则跳过，不另外加替代动作补量',
          loadNote: '无器械，跳过',
        }),
        pe(WALKING_LUNGE_ID, 3, 10, 10, 90, {
          prescribedLoadGrams: 25000,
          loadNote: '现在 25 kg（12.5×2），3×10 步',
          nextTargetLoadGrams: 30000,
          nextTargetNote: '下次意向 30 kg',
        }),
        pe('hanging-leg-raise', 3, 12, 12, 90, {
          incrementGrams: 2500,
          loadNote: '现在自重',
        }),
      ]),
      datedDay(`${USER_CYCLE_PLAN_ID}-b`, 'B 上肢', '2026-12-08', [
        pe('bb-bench', 4, 8, 8, 150, {
          prescribedLoadGrams: 35000,
          loadNote: '现在 35 kg（杆 20 + 片 15）',
          nextTargetLoadGrams: 40000,
          nextTargetNote: '表上目标 40 kg；有 2.5 kg 的片应先考虑 37.5 kg',
        }),
        pe('lat-pulldown', 4, 10, 10, 120, {
          prescribedLoadGrams: 25000,
          loadNote: '现在 25 kg',
          nextTargetLoadGrams: 27500,
          nextTargetNote: '下次意向 27.5 kg',
        }),
        pe('db-shoulder-press', 3, 10, 10, 90, {
          prescribedLoadGrams: 12500,
          loadNote: '现在 12.5 kg/只',
          nextTargetLoadGrams: 15000,
          nextTargetNote: '下次意向每只 15 kg',
        }),
        pe('seated-row', 3, 12, 12, 90, {
          prescribedLoadGrams: 20000,
          loadNote: '现在 20 kg',
          nextTargetLoadGrams: 22500,
          nextTargetNote: '下次意向 22.5 kg',
        }),
        pe('lateral-raise', 3, 15, 15, 60, {
          prescribedLoadGrams: 5000,
          loadNote: '现在 5 kg/只',
          nextTargetLoadGrams: 7500,
          nextTargetNote: '下次意向每只 7.5 kg，相对增幅大，先把 5 kg×15 打满两次再加',
        }),
        pe('face-pull', 3, 15, 15, 60, {
          prescribedLoadGrams: 18000,
          loadNote: '现在 18 kg',
          nextTargetLoadGrams: 20000,
          nextTargetNote: '下次意向 20 kg',
        }),
        pe('db-curl', 3, 12, 12, 60, {
          prescribedLoadGrams: 7500,
          loadNote: '现在 7.5 kg/只',
          nextTargetLoadGrams: 10000,
          nextTargetNote: '下次意向每只 10 kg',
        }),
        pe('triceps-pushdown', 3, 12, 12, 60, {
          prescribedLoadGrams: 18000,
          loadNote: '现在 18 kg',
          nextTargetLoadGrams: 20000,
          nextTargetNote: '下次意向 20 kg',
        }),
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
    templateId: USER_CYCLE_PLAN_ID,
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

/** 用户自述的 2026-11-19 A 下肢记录，用于开训预填。不编造 RPE。 */
export function buildUserCycleReferenceSession(): Session {
  const day = userCyclePlanDay('a')!;
  return sessionFromDay(
    USER_CYCLE_REFERENCE_SESSION_ID,
    USER_CYCLE_REFERENCE_DATE,
    day,
    'A 下肢（补录 11-19）',
    '用户自述的 A 下肢当前重量，11-19 补录。未记 RPE。',
  );
}

/** 11-29 周日 C：传统硬拉第一次做 45 kg，按规则本周先守这个重量。 */
export function buildUserCycleCReferenceSession(): Session {
  const day = userCyclePlanDay('c')!;
  return sessionFromDay(
    USER_CYCLE_C_REFERENCE_SESSION_ID,
    USER_CYCLE_C_REFERENCE_DATE,
    day,
    'C 下肢 2（补录 11-29）',
    '11-29 周日 C。传统硬拉 45 kg 为第一次；腿举无器械已跳过。未记 RPE。',
  );
}

export interface AdoptUserCyclePlanOptions {
  today: string;
  recordedAt: string;
  idFactory: (prefix: string) => string;
}

export interface AdoptUserCyclePlanResult {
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

/**
 * 把完整 A/B/C/D 课表写入 customTemplates。
 * 不删除饮食、体重或历史训练。用户之后手动换了模板，不会在下次启动时被抢回去。
 */
export function adoptUserCyclePlan(state: AppState, options: AdoptUserCyclePlanOptions): AdoptUserCyclePlanResult {
  const stock = buildUserCyclePlanTemplate();
  const existingIndex = state.customTemplates.findIndex((t) => t.id === USER_CYCLE_PLAN_ID);
  const existing = existingIndex >= 0 ? state.customTemplates[existingIndex] : undefined;
  const shouldWriteStock = !existing || isIncompleteStock(existing) || existing.version < USER_CYCLE_PLAN_VERSION;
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

  const template = state.customTemplates.find((t) => t.id === USER_CYCLE_PLAN_ID) ?? stock;
  const firstTime = !existing;
  const alreadyActive = state.activeTemplateId === USER_CYCLE_PLAN_ID;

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
    state.activeTemplateId = USER_CYCLE_PLAN_ID;
    state.activeTemplateSince = options.today;
    state.weeklyGoal = 4;
    state.profile.weeklyTarget = 4;
    switched = true;
    changed = true;
  } else if (alreadyActive) {
    const nextOcc = clipOccurrencesToHorizon(
      ensureOccurrences(state.occurrences, {
        template,
        fromWeekStart: mondayOf(USER_CYCLE_EFFECTIVE_FROM),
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

  // 从空白开始的新账户不要写入别人的补录场次；有已有训练记录时再回填 11-19 / 11-29 以便预填。
  if (state.sessions.length > 0) {
    if (appendReferenceSession(state, buildUserCycleReferenceSession(), ['goblet-squat', BULGARIAN_SPLIT_SQUAT_ID])) {
      changed = true;
    }
    if (appendReferenceSession(state, buildUserCycleCReferenceSession(), [CONVENTIONAL_DEADLIFT_ID, HACK_SQUAT_ID])) {
      changed = true;
    }
  }

  return { changed, switched };
}

export function userCyclePlanDay(idSuffix: 'a' | 'b' | 'c' | 'd'): PlanDay | undefined {
  return buildUserCyclePlanTemplate().days.find((d) => d.id === `${USER_CYCLE_PLAN_ID}-${idSuffix}`);
}
