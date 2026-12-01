/**
 * 训练现场与计划卡的目标提示文案。
 *
 * 计时动作要写出秒数；「下次目标」只是意向，须服从加重量规则，不会自动跳档。
 */
import type { TrackingMode } from './types';

export function sessionTargetHint(input: {
  mode: TrackingMode | undefined;
  targetSets: number;
  repMin: number;
  repMax: number;
  nextTargetDurationSeconds?: number | null;
  perSide?: boolean;
}): string {
  const sets = input.targetSets;
  const mode = input.mode ?? 'load_reps';
  const side = input.perSide ? '/侧' : '';
  if (mode === 'duration') {
    const min = input.repMin;
    const max = input.repMax;
    const range =
      min > 0 && max > 0 && max !== min ? `${min}–${max}` : min > 0 ? `${min}` : max > 0 ? `${max}` : '';
    const base = range ? `目标 ${sets} 组 · 每组 ${range} 秒` : `目标 ${sets} 组 · 每组计时`;
    const next = input.nextTargetDurationSeconds;
    if (next && next > 0 && next !== min && next !== max) return `${base}（下次意向 ${next} 秒）`;
    return base;
  }
  if (mode === 'distance_duration') return `目标 ${sets} 组 · 每组记距离与时长`;
  if (mode === 'reps') return `目标 ${sets} 组 × ${input.repMin}–${input.repMax} 次${side}（自重）`;
  const reps = input.repMin === input.repMax ? `${input.repMin}` : `${input.repMin}–${input.repMax}`;
  return `目标 ${sets} 组 × ${reps} 次${side}`;
}

export function planExerciseCaption(input: {
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
  perSide?: boolean;
  loadNote?: string;
  nextTargetNote?: string;
  skip?: boolean;
  skipNote?: string;
  mode?: TrackingMode;
}): string {
  if (input.skip) {
    const reason = input.skipNote?.trim() || input.loadNote?.trim() || '按计划跳过';
    return `${exercisePattern(input)} · ${reason}`;
  }
  const rest = input.restSeconds > 0 ? ` · 休息 ${formatRest(input.restSeconds)}` : '';
  const note = input.loadNote?.trim() ? ` · ${input.loadNote.trim()}` : '';
  const next = input.nextTargetNote?.trim() ? ` · ${input.nextTargetNote.trim()}` : '';
  return `${exercisePattern(input)}${rest}${note}${next}`;
}

function exercisePattern(input: {
  sets: number;
  repMin: number;
  repMax: number;
  perSide?: boolean;
  mode?: TrackingMode;
}): string {
  const range =
    input.mode === 'duration'
      ? input.repMin === input.repMax
        ? `${input.repMin} 秒`
        : `${input.repMin}–${input.repMax} 秒`
      : input.repMin === input.repMax
        ? `${input.repMin}`
        : `${input.repMin}–${input.repMax}`;
  const side = input.perSide ? '/侧' : '';
  const unit = input.mode === 'duration' ? '' : input.mode === 'reps' ? ' 次' : ' 次';
  return `${input.sets}×${range}${unit}${side}`;
}

function formatRest(seconds: number): string {
  if (seconds % 60 === 0) return `${seconds / 60} 分钟`;
  if (seconds > 60) {
    const min = Math.floor(seconds / 60);
    const sec = seconds % 60;
    return `${min} 分 ${sec} 秒`;
  }
  return `${seconds} 秒`;
}
