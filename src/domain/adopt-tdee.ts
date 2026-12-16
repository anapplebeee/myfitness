/**
 * 把自适应 TDEE 采纳为当前热量目标。
 *
 * 只改"现在起"的 targetKcal，不动历史饮食日记，也不自动改过去的目标。
 * 结果不可信时拒绝采纳，把算法已经写好的原因原样交给界面。
 */
import { adaptiveTdeeHint, type AdaptiveTdeeResult } from './adaptive-tdee';

export interface TdeeAdoption {
  kcal: number;
  previousKcal: number | null;
  adoptedAt: string;
  spanDays: number;
  weeklyChangeKg: number;
}

export function canAdoptAdaptiveTdee(
  result: AdaptiveTdeeResult,
): result is AdaptiveTdeeResult & { maintenanceKcal: number; blocked: null } {
  return result.blocked === null && result.maintenanceKcal != null && Number.isFinite(result.maintenanceKcal) && result.maintenanceKcal > 0;
}

export type AdoptTdeeDecision =
  | { ok: true; adoption: TdeeAdoption }
  | { ok: false; error: string };

export function adoptAdaptiveTdee(args: {
  result: AdaptiveTdeeResult;
  currentKcal: number | null;
  adoptedAt: string;
}): AdoptTdeeDecision {
  if (!canAdoptAdaptiveTdee(args.result)) {
    return { ok: false, error: adaptiveTdeeHint(args.result) };
  }
  return {
    ok: true,
    adoption: {
      kcal: args.result.maintenanceKcal,
      previousKcal: args.currentKcal,
      adoptedAt: args.adoptedAt,
      spanDays: args.result.spanDays,
      weeklyChangeKg: args.result.weeklyChangeKg,
    },
  };
}

export type RevertTdeeDecision = { ok: true; nextKcal: number | null } | { ok: false; error: string };

/**
 * 撤销采纳：仅当当前热量仍是那次采纳写入的值时才恢复上一次目标。
 * 用户已经手改过，就不再覆盖，避免把后来的修改悄悄改回去。
 */
export function revertAdoptedTdee(
  adoption: TdeeAdoption | undefined,
  currentKcal: number | null,
): RevertTdeeDecision {
  if (!adoption) return { ok: false, error: '没有可撤销的采纳' };
  if (currentKcal !== adoption.kcal) {
    return { ok: false, error: '热量目标已改过，不能直接撤销这次采纳' };
  }
  return { ok: true, nextKcal: adoption.previousKcal };
}

export function isActiveTdeeAdoption(
  adoption: TdeeAdoption | undefined,
  currentKcal: number | null,
): boolean {
  return Boolean(adoption && currentKcal === adoption.kcal);
}
