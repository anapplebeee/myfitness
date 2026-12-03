/**
 * 按肌群统计的周组数。
 *
 * 为什么这个指标比"容量"有用：
 * 容量（sets × reps × kg）把胸背腿混成一个数，还奖励大重量复合动作。
 * 教练真正会问的是"这周胸做了多少组？背呢？后束呢？"——
 * 肌群组数是判断"练够没有 / 练偏没有"最直接的口径。
 *
 * 只数**已完成的工作组**：
 * - 热身组不算（它不产生训练刺激）
 * - 计划组、跳过组不算
 */

import type { AppState, MuscleGroup, Session } from './types';
import { lookupExercise, MUSCLES } from '../content/exercises';
import { isValidCompleted } from './metrics';
import { weekRange } from './week';

export interface MuscleSets {
  group: MuscleGroup;
  label: string;
  short: string;
  /** 本周完成的工作组数 */
  sets: number;
}

/** 单场训练里每个肌群各做了几组。 */
export function sessionMuscleSets(session: Session): Map<MuscleGroup, number> {
  const out = new Map<MuscleGroup, number>();
  for (const ex of session.exercises) {
    const meta = lookupExercise(ex.exerciseId);
    if (!meta) continue;
    const done = ex.sets.filter((s) => s.kind !== 'warmup' && s.status === 'completed').length;
    if (done === 0) continue;
    out.set(meta.group, (out.get(meta.group) ?? 0) + done);
  }
  return out;
}

/**
 * 某一周各肌群的组数。
 *
 * @param state 应用状态
 * @param weekStart 周一日期
 * @param options.includeZero 是否返回 0 组的肌群（默认 false，避免列表太长）
 */
export function weeklyMuscleSets(
  state: AppState,
  weekStart: string,
  options: { includeZero?: boolean } = {},
): MuscleSets[] {
  const { from, to } = weekRange(weekStart);
  const totals = new Map<MuscleGroup, number>();

  for (const s of state.sessions) {
    if (!isValidCompleted(s)) continue;
    if (s.businessDate < from || s.businessDate >= to) continue;
    for (const [g, n] of sessionMuscleSets(s)) {
      totals.set(g, (totals.get(g) ?? 0) + n);
    }
  }

  const rows: MuscleSets[] = MUSCLES.map((m) => ({
    group: m.id,
    label: m.label,
    short: m.short,
    sets: totals.get(m.id) ?? 0,
  }));

  const filtered = options.includeZero ? rows : rows.filter((r) => r.sets > 0);
  return filtered.sort((a, b) => b.sets - a.sets);
}

/** 合计组数，用于"本周共 N 组"。 */
export function totalMuscleSets(rows: MuscleSets[]): number {
  return rows.reduce((s, r) => s + r.sets, 0);
}


/** 肌群每周有效组数参考区间（近似 MEV / MRV 地标，按单周工作组计）。 */
export const MUSCLE_VOLUME_LANDMARKS: Record<MuscleGroup, { mev: number; mrv: number; recoveryHours: number }> = {
  chest: { mev: 8, mrv: 20, recoveryHours: 72 },
  back: { mev: 10, mrv: 22, recoveryHours: 72 },
  legs: { mev: 8, mrv: 20, recoveryHours: 72 },
  glutes: { mev: 6, mrv: 16, recoveryHours: 72 },
  shoulders: { mev: 8, mrv: 20, recoveryHours: 48 },
  arms: { mev: 6, mrv: 18, recoveryHours: 48 },
  core: { mev: 6, mrv: 16, recoveryHours: 48 },
  cardio: { mev: 2, mrv: 10, recoveryHours: 24 },
};

export interface EffectiveMuscleVolume extends MuscleSets {
  /** 含协同肌群 0.5 权重的有效组数 */
  effectiveSets: number;
  zone: 'below_mev' | 'productive' | 'over_mrv';
}

/** 计入协同肌群（0.5 组）后的每周有效肌群容量与 MEV/MRV 区间状态。 */
export function weeklyEffectiveMuscleSets(
  state: AppState,
  weekStart: string,
  options: { includeZero?: boolean } = {},
): EffectiveMuscleVolume[] {
  const { from, to } = weekRange(weekStart);
  const direct = new Map<MuscleGroup, number>();
  const effective = new Map<MuscleGroup, number>();

  for (const s of state.sessions) {
    if (!isValidCompleted(s)) continue;
    if (s.businessDate < from || s.businessDate >= to) continue;
    for (const ex of s.exercises) {
      const meta = lookupExercise(ex.exerciseId);
      if (!meta) continue;
      const done = ex.sets.filter((st) => st.kind !== 'warmup' && st.status === 'completed').length;
      if (done === 0) continue;
      direct.set(meta.group, (direct.get(meta.group) ?? 0) + done);
      effective.set(meta.group, (effective.get(meta.group) ?? 0) + done);
      for (const sec of meta.secondaryGroups ?? []) {
        if (sec === meta.group) continue;
        effective.set(sec, (effective.get(sec) ?? 0) + done * 0.5);
      }
    }
  }

  const rows: EffectiveMuscleVolume[] = MUSCLES.map((m) => {
    const eff = Math.round((effective.get(m.id) ?? 0) * 10) / 10;
    const lm = MUSCLE_VOLUME_LANDMARKS[m.id];
    const zone = eff < lm.mev ? 'below_mev' : eff > lm.mrv ? 'over_mrv' : 'productive';
    return {
      group: m.id,
      label: m.label,
      short: m.short,
      sets: direct.get(m.id) ?? 0,
      effectiveSets: eff,
      zone,
    };
  });

  const filtered = options.includeZero ? rows : rows.filter((r) => r.effectiveSets > 0);
  return filtered.sort((a, b) => b.effectiveSets - a.effectiveSets);
}

export interface MuscleRecovery {
  group: MuscleGroup;
  label: string;
  /** 0–100，100 表示完全恢复 */
  recoveryPct: number;
  hoursSinceLast: number | null;
}

/** 按距离最近一次该肌群有效刺激的时间估算当前恢复度（大肌群 72h / 小肌群 48h）。 */
export function muscleRecoveryStatus(state: AppState, nowIso: string): MuscleRecovery[] {
  const nowMs = new Date(nowIso).getTime();
  const lastHitMs = new Map<MuscleGroup, number>();

  for (const s of state.sessions) {
    if (!isValidCompleted(s)) continue;
    const ts = new Date(s.endedAt ?? s.startedAt).getTime();
    if (!Number.isFinite(ts) || ts > nowMs) continue;
    for (const ex of s.exercises) {
      const meta = lookupExercise(ex.exerciseId);
      if (!meta) continue;
      const done = ex.sets.some((st) => st.kind !== 'warmup' && st.status === 'completed');
      if (!done) continue;
      const prev = lastHitMs.get(meta.group) ?? 0;
      if (ts > prev) lastHitMs.set(meta.group, ts);
    }
  }

  return MUSCLES.map((m) => {
    const hit = lastHitMs.get(m.id);
    if (!hit) {
      return { group: m.id, label: m.label, recoveryPct: 100, hoursSinceLast: null };
    }
    const hours = Math.max(0, (nowMs - hit) / 3_600_000);
    const full = MUSCLE_VOLUME_LANDMARKS[m.id].recoveryHours;
    const pct = Math.min(100, Math.round((hours / full) * 100));
    return { group: m.id, label: m.label, recoveryPct: pct, hoursSinceLast: Math.round(hours) };
  });
}
