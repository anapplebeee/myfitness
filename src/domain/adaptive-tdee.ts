/**
 * 维持热量估算：平均摄入 − 体重变化 kg × 7700 ÷ 间隔天数。
 * 这是以有限样本反推的估算，不是实测值。用户日志必须先经过完整度核对。
 */

import type { AppState, FoodEntry } from './types';
import { nutritionOutOfScope } from './nutrition-draft';
import { splitFoodDay } from './food-evidence';
import { addDays } from './units';

/** 1 kg 体重约对应 7700 kcal。 */
const KCAL_PER_KG = 7700;

/** 至少要覆盖这么多天才算。 */
const MIN_SPAN_DAYS = 14;
/** 至少要有这么多天记了饮食，否则平均摄入不可信。 */
const MIN_LOGGED_DAYS = 10;

/** 跨度内至少要有这么高比例的饮食记录，否则平均摄入不可信。 */
const MIN_COVERAGE = 0.7;
/** 体重净变化小于这个值视为噪声（水分波动级）。 */
const MIN_WEIGHT_DELTA_KG = 0.3;
/*
 * 每周体重变化超过这个值，基本可以断定数据有问题：
 * 自然状态下每周掉/涨 1.5 kg 以上，多半是水分、称重时间不一致，
 * 或者只记了部分饮食。用它反推 TDEE 会把误差放大好几倍。
 */
const MAX_WEEKLY_CHANGE_KG = 1.5;

/** 合理的维持热量区间（成人）。超出说明数据有问题。 */
const MIN_PLAUSIBLE_KCAL = 1200;
const MAX_PLAUSIBLE_KCAL = 6000;

export interface AdaptiveTdeeInput {
  /** 体重记录（按日期升序） */
  weights: Array<{ date: string; grams: number }>;
  /** 每日摄入 kcal，调用方仅传核对完整的日期（同一天一条汇总） */
  intakeByDate: Array<{ date: string; kcal: number }>;
  /** 统计窗口的最后一天（含） */
  endDate: string;
  /** 窗口长度，默认 28 天 */
  windowDays?: number;
}

export type AdaptiveTdeeBlocked =
  | 'span-too-short'
  | 'too-few-logged-days'
  | 'weight-flat'
  | 'rate-too-fast'
  | 'implausible'
  | 'no-weight-data'
  | 'needs-review'
  | 'records-changed'
  | 'invalid-sample'
  | 'out-of-scope';

export interface AdaptiveTdeeResult {
  /** 估算的维持热量；不可信时为 null */
  maintenanceKcal: number | null;
  /** 期间体重变化（kg，正=涨） */
  weightDeltaKg: number;
  /** 每周变化（kg/周） */
  weeklyChangeKg: number;
  /** 平均每日摄入 */
  avgIntakeKcal: number;
  /** 核对前为可核对天数，核对后为实际用于估算的完整天数。 */
  loggedDays: number;
  /** 数据覆盖天数 */
  spanDays: number;
  /** 不可信时说明原因 */
  blocked: AdaptiveTdeeBlocked | null;
}

export function requiredLoggedDays(spanDays: number): number {
  return Math.max(MIN_LOGGED_DAYS, Math.ceil(spanDays * MIN_COVERAGE));
}

function inWindow(date: string, from: string, end: string): boolean {
  return date >= from && date <= end && addDays(date, 0) === date;
}

function windowWeights(input: Pick<AdaptiveTdeeInput, 'weights' | 'endDate' | 'windowDays'>) {
  const from = addDays(input.endDate, 1 - (input.windowDays ?? 28));
  return input.weights.filter((w) => inWindow(w.date, from, input.endDate))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** 纯计算入口只接收完整日汇总；应用状态须经下方的本次核对。 */
export function estimateAdaptiveTdee(input: AdaptiveTdeeInput): AdaptiveTdeeResult {
  return calculateTdee(input, 'confirmed');
}

function calculateTdee(
  input: AdaptiveTdeeInput,
  readiness: 'confirmed' | 'needs-review' | 'records-changed' | 'out-of-scope',
): AdaptiveTdeeResult {
  const weights = windowWeights(input);

  const base: Omit<AdaptiveTdeeResult, 'blocked'> = {
    maintenanceKcal: null,
    weightDeltaKg: 0,
    weeklyChangeKg: 0,
    avgIntakeKcal: 0,
    loggedDays: 0,
    spanDays: 0,
  };

  if (readiness === 'records-changed' || readiness === 'out-of-scope') return { ...base, blocked: readiness };
  if (weights.some((w, i) => !Number.isFinite(w.grams) || w.grams <= 0 || weights[i - 1]?.date === w.date)) {
    return { ...base, blocked: 'invalid-sample' };
  }
  if (weights.length < 2) {
    return { ...base, blocked: 'no-weight-data' };
  }

  const first = weights[0]!;
  const last = weights[weights.length - 1]!;
  const spanDays = Math.max(1, daysBetween(first.date, last.date));
  const weightDeltaKg = (last.grams - first.grams) / 1000;

  // [首次称重日, 末次称重日)：不把末次称重当日尚未结束的摄入算进去。
  const intakeInSpan = input.intakeByDate.filter((d) => d.date >= first.date && d.date < last.date);
  if (new Set(intakeInSpan.map((d) => d.date)).size !== intakeInSpan.length ||
      intakeInSpan.some((d) => !inWindow(d.date, first.date, last.date) || !Number.isFinite(d.kcal) || d.kcal <= 0)) {
    return { ...base, spanDays, blocked: 'invalid-sample' };
  }

  const avgIntakeKcal =
    readiness === 'confirmed' && intakeInSpan.length > 0
      ? Math.round(intakeInSpan.reduce((s, d) => s + d.kcal, 0) / intakeInSpan.length)
      : 0;

  const filled: Omit<AdaptiveTdeeResult, 'blocked'> = {
    ...base,
    weightDeltaKg: round1(weightDeltaKg),
    weeklyChangeKg: round1((weightDeltaKg / spanDays) * 7),
    avgIntakeKcal,
    loggedDays: intakeInSpan.length,
    spanDays,
  };

  if (spanDays < MIN_SPAN_DAYS) {
    return { ...filled, blocked: 'span-too-short' };
  }
  if (intakeInSpan.length < requiredLoggedDays(spanDays)) {
    return { ...filled, blocked: 'too-few-logged-days' };
  }
  if (Math.abs(weightDeltaKg) < MIN_WEIGHT_DELTA_KG) {
    return { ...filled, blocked: 'weight-flat' };
  }

  const weekly = (weightDeltaKg / spanDays) * 7;
  if (Math.abs(weekly) > MAX_WEEKLY_CHANGE_KG) {
    return { ...filled, blocked: 'rate-too-fast' };
  }

  // 在用户勾选前只给覆盖情况，不计算平均摄入或维持热量。
  if (readiness === 'needs-review') return { ...filled, blocked: readiness };
  const dailyBalance = (weightDeltaKg * KCAL_PER_KG) / spanDays;
  const maintenanceKcal = Math.round(avgIntakeKcal - dailyBalance);

  if (!Number.isFinite(maintenanceKcal) || maintenanceKcal < MIN_PLAUSIBLE_KCAL || maintenanceKcal > MAX_PLAUSIBLE_KCAL) {
    return { ...filled, blocked: 'implausible' };
  }

  return { ...filled, maintenanceKcal, blocked: null };
}

/** 把结果翻成一句人话，供界面直接显示。 */
export function adaptiveTdeeHint(r: AdaptiveTdeeResult): string {
  switch (r.blocked) {
    case 'out-of-scope':
      return '当前资料或目标不在估算适用范围内，可继续手工记录';
    case 'records-changed':
      return '记录或目标已变化，请重新核对';
    case 'needs-review':
      return `可核对 ${r.loggedDays} 天饮食，确认完整后再估算维持热量`;
    case 'invalid-sample':
      return '记录有重复或异常，请先核对日期和数值';
    case 'no-weight-data':
      return '还需要至少两次体重记录';
    case 'span-too-short':
      return `记录跨度 ${r.spanDays} 天，至少需要 ${MIN_SPAN_DAYS} 天`;
    case 'too-few-logged-days':
      return `${r.loggedDays} 天记了饮食，估算需 ${requiredLoggedDays(r.spanDays)} 天完整记录（不少于 ${MIN_LOGGED_DAYS} 天且覆盖 ${MIN_COVERAGE * 100}%）`;
    case 'weight-flat':
      return '体重变化太小，暂时无法推算（继续记录即可）';
    case 'rate-too-fast':
      return `体重每周变化 ${Math.abs(r.weeklyChangeKg)} kg，超出可信范围，先检查称重与饮食记录`;
    case 'implausible':
      return '按现有数据推算出的数值不合理，先检查记录是否完整';
    default:
      return `按 ${r.spanDays} 天中已核对的 ${r.loggedDays} 天估算，维持热量约 ${r.maintenanceKcal} kcal`;
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function daysBetween(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00`).getTime();
  const b = new Date(`${to}T12:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}

export interface TdeeReviewDay {
  date: string;
  status: 'recorded' | 'missing' | 'plan' | 'uncertain';
  kcal: number | null;
  slots: number;
}

export interface TdeeConfirmation {
  /** 仅在本次界面核对和提交间比对；不保存、不发送。 */
  revision: string;
  completeDates: readonly string[];
  inScope: boolean;
}

type ReviewState = Pick<AppState, 'datasetId' | 'foods' | 'weights' | 'targetKcal' | 'targetProtein' | 'tdeeAdoption' | 'bodyGoalGrams'> & {
  profile: Pick<AppState['profile'], 'birthYear' | 'heightCm'>;
};

/** 只展示有依据的样本。含估算的混合日也整体排除，避免把剩下的几餐当全天。 */
export function prepareTdeeReview(state: ReviewState, endDate: string, windowDays = 28) {
  const weights = windowWeights({ weights: state.weights, endDate, windowDays });
  const first = weights[0]?.date;
  const last = weights.at(-1)?.date;
  const days: TdeeReviewDay[] = [];
  const foods = new Map<string, FoodEntry[]>();
  if (first && last) {
    for (const entry of state.foods) {
      if (entry.date < first || entry.date >= last) continue;
      const rows = foods.get(entry.date) ?? [];
      rows.push(entry);
      foods.set(entry.date, rows);
    }
    const span = daysBetween(first, last);
    for (let i = 0; i < span; i++) {
      const date = addDays(first, i);
      const { recorded, plans, uncertain } = splitFoodDay(foods.get(date) ?? []);
      const kcal = recorded.reduce((sum, entry) => sum + entry.kcal, 0);
      const status = uncertain ? 'uncertain' : plans ? 'plan' : !recorded.length ? 'missing'
        : Number.isFinite(kcal) && kcal > 0 ? 'recorded' : 'uncertain';
      days.push({ date, status, kcal: status === 'recorded' ? kcal : null, slots: new Set(recorded.map((e) => e.slot)).size });
    }
  }
  // 不能只比较天数或合计：同 ID 等热量换餐、换数据集及目标变化都必须失效。
  const { birthYear, heightCm } = state.profile ?? {};
  const excluded = nutritionOutOfScope({ birthYear, heightCm }, weights.at(-1)?.grams, state.bodyGoalGrams, endDate);
  const revision = JSON.stringify([
    state.datasetId, endDate, windowDays, state.targetKcal, state.targetProtein, state.tdeeAdoption,
    birthYear, heightCm, state.bodyGoalGrams, weights, [...foods.values()],
  ]);
  return { revision, weights, days, endDate, windowDays, excluded };
}

export function evaluateTdeeReview(
  review: ReturnType<typeof prepareTdeeReview>,
  confirmation?: TdeeConfirmation,
): AdaptiveTdeeResult {
  const selected = confirmation && new Set(confirmation.completeDates);
  const intakeByDate = review.days.flatMap(({ date, kcal }) =>
    kcal != null && (!selected || selected.has(date)) ? [{ date, kcal }] : [],
  );
  const input = { ...review, intakeByDate };
  if (review.excluded) return calculateTdee(input, 'out-of-scope');
  if (confirmation?.inScope !== true || !selected) return calculateTdee(input, 'needs-review');
  const changed = confirmation.revision !== review.revision || selected.size !== intakeByDate.length;
  return calculateTdee(input, changed ? 'records-changed' : 'confirmed');
}

export function adaptiveTdeeFromState(
  state: ReviewState,
  endDate: string,
  windowDays = 28,
  confirmation?: TdeeConfirmation,
): AdaptiveTdeeResult {
  return evaluateTdeeReview(prepareTdeeReview(state, endDate, windowDays), confirmation);
}

/**
 * 指数加权移动平均（EWMA）趋势体重：平滑单日水分/钠盐波动（对标 MacroFactor 趋势体重）。
 * @param weights 按日期排序或乱序的体重记录（克）
 * @param alpha 平滑系数，默认 0.15（约 12 天半衰期）
 */
export function computeWeightTrendEwma(
  weights: ReadonlyArray<{ date: string; grams: number }>,
  alpha = 0.15,
): Array<{ date: string; rawGrams: number; trendGrams: number }> {
  const sorted = weights
    .filter((w) => w.grams > 0)
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!sorted.length) return [];

  const clampedAlpha = Math.min(1, Math.max(0.05, alpha));
  let trend = sorted[0]!.grams;
  return sorted.map((w, idx) => {
    if (idx > 0) {
      trend = clampedAlpha * w.grams + (1 - clampedAlpha) * trend;
    }
    return {
      date: w.date,
      rawGrams: w.grams,
      trendGrams: Math.round(trend),
    };
  });
}

/** 使用 EWMA 趋势体重估算自适应 TDEE，降低起止日单次称重波动造成的误判。 */
export function estimateAdaptiveTdeeEwma(
  input: AdaptiveTdeeInput & { alpha?: number },
): AdaptiveTdeeResult {
  const trended = computeWeightTrendEwma(input.weights, input.alpha ?? 0.15);
  return estimateAdaptiveTdee({
    ...input,
    weights: trended.map((t) => ({ date: t.date, grams: t.trendGrams })),
  });
}
