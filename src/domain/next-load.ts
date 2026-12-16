/**
 * 下次重量建议（支持 RPE / RIR 感知的双进阶引擎）。
 *
 * 只给"能解释、可拒绝"的建议，不做黑箱：
 * - 上次每组都到次数上限：
 *   - 若未记录 RPE，或顶组平均 RPE ≤ min(9.4, targetRpe + 0.9)（仍有余力）→ 加一个最小增量；
 *   - 若顶组平均 RPE ≥ 9.5（接近力竭硬顶上限）→ 先稳固当前重量，避免盲目加重引发代偿；
 * - 有组低于次数下限 → 降两个增量；
 * - 其余情况保持；
 * - 工作组少于 2 个 → 不给建议（样本不足，只展示记录）。
 */

export interface LoadSuggestion {
  grams: number;
  deltaGrams: number;
  reason: string;
}

/** 将 RPE（1–10）换算为保留次数 RIR（0–9）。 */
export function rpeToRir(rpe: number): number {
  return Math.max(0, Math.round((10 - rpe) * 10) / 10);
}

export function suggestNextLoad(input: {
  sets: Array<{ loadGrams: number | null; reps: number | null; rpe?: number | null }>;
  repMin: number;
  repMax: number;
  incrementGrams: number;
  /** 目标 RPE 上限，默认 8.5（约 1.5 RIR） */
  targetRpe?: number;
}): LoadSuggestion | null {
  const valid = input.sets.filter((s) => (s.loadGrams ?? 0) > 0 && (s.reps ?? 0) > 0);
  if (valid.length < 2) return null;

  const top = Math.max(...valid.map((s) => s.loadGrams!));
  const atTop = valid.filter((s) => s.loadGrams === top);
  const increment = input.incrementGrams > 0 ? input.incrementGrams : 2500;
  const maxComfortRpe = Math.min(9.4, (input.targetRpe ?? 8.5) + 0.9);

  const allHitMax = atTop.every((s) => (s.reps ?? 0) >= input.repMax);
  if (allHitMax) {
    const rpes = atTop
      .map((s) => s.rpe)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (rpes.length > 0) {
      const avgRpe = rpes.reduce((sum, v) => sum + v, 0) / rpes.length;
      if (avgRpe > maxComfortRpe) {
        return {
          grams: top,
          deltaGrams: 0,
          reason: `上次虽到 ${input.repMax} 次上限，但平均 RPE ${avgRpe.toFixed(1)}（RIR ${rpeToRir(avgRpe)}）偏高，先稳固再加重`,
        };
      }
    }
    return {
      grams: top + increment,
      deltaGrams: increment,
      reason: `上次每组都到 ${input.repMax} 次上限，可以加重`,
    };
  }

  const anyBelowMin = valid.some((s) => (s.reps ?? 0) < input.repMin);
  if (anyBelowMin) {
    const next = Math.max(0, top - increment * 2);
    return {
      grams: next,
      deltaGrams: next - top,
      reason: `上次有组低于 ${input.repMin} 次，先把重量降下来`,
    };
  }

  return { grams: top, deltaGrams: 0, reason: '上次落在目标次数区间内，先保持重量' };
}
