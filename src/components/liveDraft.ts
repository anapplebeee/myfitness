import type { SetRecord, TrackingMode } from '../domain/types';
import { displayLoad, gramsFromDisplay } from '../domain/units';
import type { LoadUnit } from '../composables/useLoadUnit';

export interface DraftSet {
  load: string;
  reps: string;
  duration: string;
  distance: string;
  /** 未编辑的重量保留精确克数，切换 kg/lb 不反复舍入。 */
  originalGrams?: number;
}

export function loadDraft(grams: number, unit: LoadUnit): Pick<DraftSet, 'load' | 'originalGrams'> {
  return { load: String(unit === 'kg' ? grams / 1000 : displayLoad(grams, unit)), originalGrams: grams };
}

export function draftFromSet(set: SetRecord, unit: LoadUnit): DraftSet {
  return {
    ...(set.loadGrams == null ? { load: '' } : loadDraft(set.loadGrams, unit)),
    reps: set.reps ? String(set.reps) : '',
    duration: set.durationSeconds ? String(set.durationSeconds) : '',
    distance: set.distanceMeters ? String(set.distanceMeters) : '',
  };
}

function decimal(raw: string): number {
  const text = raw.trim().replace(',', '.');
  return /^(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
}

function integer(raw: string): number {
  const n = /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : NaN;
}

export function draftGrams(draft: DraftSet, unit: LoadUnit): number | null {
  const grams = draft.originalGrams ?? gramsFromDisplay(decimal(draft.load), unit);
  return Number.isSafeInteger(grams) && grams >= 0 ? grams : null;
}

/** 不用 parseInt / parseFloat 截去非法尾巴：用户输入“6.5 次”不能悄悄变成 6 次。 */
export function parseSetDraft(d: DraftSet, mode: TrackingMode, unit: LoadUnit): Partial<SetRecord> | null {
  if (mode === 'reps' || mode === 'load_reps') {
    const reps = integer(d.reps);
    if (!reps) return null;
    if (mode === 'reps') return { reps, rpe: null };
    const loadGrams = draftGrams(d, unit);
    return loadGrams === null ? null : { loadGrams, reps, rpe: null };
  }
  const durationSeconds = integer(d.duration);
  if (!durationSeconds) return null;
  if (mode === 'duration') return { durationSeconds, rpe: null };
  const distanceMeters = Math.round(decimal(d.distance));
  return Number.isSafeInteger(distanceMeters) && distanceMeters > 0
    ? { distanceMeters, durationSeconds, rpe: null }
    : null;
}
