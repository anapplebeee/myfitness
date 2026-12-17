import { splitFoodDay } from './food-evidence';
import { isValidCompleted, isWorkingSet } from './metrics';
import { addDays, weekStartOf } from './units';
import type { AppState, Session } from './types';
import { isLegacyReference } from './legacy-reference';

export type ReviewArea = 'training' | 'nutrition';
export type Period = 'day' | 'week' | 'month';
export type Frequency = 'off' | 'session' | Period;
export interface ReviewPreferences {
  training: 'off' | 'session' | 'week' | 'month';
  nutrition: 'off' | Period;
}

export interface WindowRange { start: string; end: string; days: number }
export type Facts = Record<string, number | null>;
export interface ReviewJob extends WindowRange {
  /** Only the numeric projection goes to the model; keys/dates/labels remain on this device. */
  key: string;
  label: string;
  area: ReviewArea;
  period?: Period;
  facts: Facts;
  available: boolean;
}

export function closedPeriod(today: string, period: Period): WindowRange {
  const exclusiveEnd = period === 'day' ? today : period === 'week' ? weekStartOf(today) : today.slice(0, 7) + '-01';
  const end = addDays(exclusiveEnd, -1);
  return {
    start: period === 'day' ? end : period === 'week' ? addDays(end, -6) : end.slice(0, 7) + '-01',
    end,
    days: period === 'day' ? 1 : period === 'week' ? 7 : Number(end.slice(-2)),
  };
}

function completed(state: Readonly<AppState>, end: string): Session[] {
  return state.demoMode ? [] : state.sessions.filter(s =>
    !isLegacyReference(s.id) && s.businessDate <= end && isValidCompleted(s),
  );
}

/** Neither a self-report nor an empty diary can supply a fictitious zero measurement. */
export function trainingFacts(state: Readonly<AppState>, range: WindowRange, one?: Session): Facts {
  const sessions = one ? [one] : completed(state, range.end).filter(s => s.businessDate >= range.start);
  let workSets = 0, selfReported = 0, ratedSets = 0, rating = 0, reps = 0, duration = 0;
  for (const session of sessions) {
    const before = workSets;
    for (const exercise of session.exercises) {
      for (const set of exercise.sets) {
        if (!isWorkingSet(set)) continue;
        workSets++;
        if (set.rpe != null && Number.isFinite(set.rpe) && set.rpe >= 1 && set.rpe <= 10) {
          ratedSets++;
          rating += set.rpe;
        }
        if (set.reps && set.reps > 0) reps += set.reps;
        if (set.durationSeconds && set.durationSeconds > 0) duration += set.durationSeconds;
      }
    }
    if (before === workSets) selfReported++;
  }
  const scheduled = !one && !state.demoMode ? state.occurrences.filter(o =>
    o.disposition === 'scheduled' && o.scheduledDate >= range.start && o.scheduledDate <= range.end,
  ).length : null;
  return {
    days: range.days, sessions: sessions.length, trainingDays: new Set(sessions.map(s => s.businessDate)).size,
    workSets: workSets || null, selfReported, plannedSessions: scheduled || null,
    ratedSets, averageRpe: ratedSets ? Math.round(rating * 10 / ratedSets) / 10 : null,
    reps: reps || null, durationSeconds: duration || null,
  };
}

export function nutritionFacts(state: Readonly<AppState>, range: WindowRange): Facts {
  const { recorded, plans, uncertain } = splitFoodDay(state.demoMode ? [] :
    state.foods.filter(f => f.date >= range.start && f.date <= range.end));
  return {
    days: range.days, recordedDays: new Set(recorded.map(f => f.date)).size, entries: recorded.length,
    planPlaceholders: plans, uncertain,
    recordedKcal: recorded.length ? Math.round(recorded.reduce((n, f) => n + f.kcal, 0)) : null,
    recordedProteinG: recorded.length ? Math.round(recorded.reduce((n, f) => n + f.protein, 0) * 10) / 10 : null,
  };
}

/** Recompute at entry/resume. Never sends a request or treats a missed period as a completed one. */
export function reviewJobs(state: Readonly<AppState>, today: string, prefs: ReviewPreferences): ReviewJob[] {
  if (state.demoMode) return [];
  const jobs: ReviewJob[] = [];
  for (const area of ['nutrition', 'training'] as const) {
    const frequency = prefs[area];
    if (frequency === 'off') continue;
    if (frequency === 'session') {
      const sessions = completed(state, today)
        .sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt)).slice(0, 30);
      for (const [i, s] of sessions.entries()) {
        const range = { start: s.businessDate, end: s.businessDate, days: 1 };
        jobs.push({ ...range, key: 'training:session:' + s.id, label: i ? '最近第 ' + (i + 1) + ' 次训练' : '最近一次训练',
          area, facts: trainingFacts(state, range, s), available: true });
      }
      continue;
    }
    const range = closedPeriod(today, frequency);
    const facts = area === 'training' ? trainingFacts(state, range) : nutritionFacts(state, range);
    const period = { day: '昨日', week: '上周', month: '上月' }[frequency];
    jobs.push({ ...range, key: [area, frequency, range.start].join(':'), area, period: frequency, facts,
      label: period + (area === 'nutrition' ? '饮食' : '训练'),
      available: Boolean(area === 'training' ? facts.sessions : facts.entries) });
  }
  return jobs;
}

/** A local-only comparison of adjacent closed periods. Never infer a trend from missing diary days. */
export function previousPeriod(state: Readonly<AppState>, job: ReviewJob) {
  if (state.demoMode || !job.available || !job.period) return null;
  const range = closedPeriod(job.start, job.period);
  if (job.area === 'training') {
    const prior = trainingFacts(state, range);
    if (!prior.sessions) return null;
    return { ...range, values: [
      ['训练场次', String(prior.sessions), String(job.facts.sessions)],
      ['实录工作组', String(prior.workSets ?? '未记'), String(job.facts.workSets ?? '未记')],
    ] };
  }
  const prior = nutritionFacts(state, range);
  if (!prior.entries) return null;
  return { ...range, values: [
    ['记录天数', prior.recordedDays + '/' + range.days, job.facts.recordedDays + '/' + job.days],
    ['实录 kcal', String(prior.recordedKcal), String(job.facts.recordedKcal)],
    ['实录蛋白 g', String(prior.recordedProteinG), String(job.facts.recordedProteinG)],
  ] };
}

export function describeFacts(job: ReviewJob): string {
  const f = job.facts;
  if (job.area === 'nutrition') {
    return '实录 ' + f.recordedDays + '/' + job.days + ' 天 · ' + f.entries + ' 条 · 未记 ' +
      (job.days - (f.recordedDays ?? 0)) + ' 天';
  }
  return (job.days > 1 ? '有记录 ' + f.trainingDays + '/' + job.days + ' 天 · ' : '') +
    f.sessions + ' 场 · ' + (f.workSets == null ? '无逐组记录' : f.workSets + ' 个工作组') +
    (f.selfReported ? ' · ' + f.selfReported + ' 场无明细' : '');
}

/** The model may choose an available next step, never supply factual prose or numbers. */
export const REVIEW_ACTIONS = {
  'log-work-sets': '下次记录工作组的次数或时长，便于比较同一个动作。',
  'log-effort': '下次可以补记工作组的主观用力评分，便于回顾。',
  'compare-like-sessions': '下次继续记录同类训练，便于比较相同动作。',
  'check-missing-meals': '先核对是否有漏记的餐次。未记日期不算零摄入。',
  'check-portions': '核对记录里的份量和单位，再比较不同天的摄入。',
  'check-food-source': '核对待确认的饮食条目，别把饮食安排当成实录。',
} as const;
export type ReviewAction = keyof typeof REVIEW_ACTIONS;
export function isReviewAction(value: unknown): value is ReviewAction {
  return typeof value === 'string' && Object.hasOwn(REVIEW_ACTIONS, value);
}

export function reviewActions(job: ReviewJob): ReviewAction[] {
  if (!job.available) return [];
  const f = job.facts;
  if (job.area === 'training') {
    const actions: ReviewAction[] = ['log-work-sets'];
    if (f.workSets && (f.ratedSets ?? 0) < f.workSets) actions.push('log-effort');
    if (f.workSets) actions.push('compare-like-sessions');
    return actions;
  }
  const actions: ReviewAction[] = [];
  if ((f.recordedDays ?? 0) < job.days) actions.push('check-missing-meals');
  if (f.uncertain || f.planPlaceholders) actions.push('check-food-source');
  actions.push('check-portions');
  return actions;
}

/** Used at render time against the same fingerprinted facts, including after reload. */
export function summarizeReview(job: ReviewJob, action: ReviewAction) {
  if (!reviewActions(job).includes(action)) return null;
  const f = job.facts;
  return job.area === 'training' ? {
    observation: describeFacts(job) + (f.reps ? '，合计 ' + f.reps + ' 次' : '') + '。',
    missing: f.averageRpe == null ? '没有有效的主观用力评分，不能推断恢复程度。' :
      '有 ' + f.ratedSets + ' 组记录了用力评分，平均 ' + f.averageRpe + '，不代表所有组。',
    next: REVIEW_ACTIONS[action],
  } : {
    observation: '已记录合计 ' + f.recordedKcal + ' kcal，蛋白 ' + f.recordedProteinG + ' g。',
    missing: '记录覆盖 ' + f.recordedDays + '/' + job.days + ' 天，不代表全天完整摄入。',
    next: REVIEW_ACTIONS[action],
  };
}
