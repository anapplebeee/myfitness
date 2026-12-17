import type { Exercise } from '../../content/types';
import type { Session } from '../../domain/types';
import { guidanceHistory } from '../../domain/load-guidance';
import { lastExerciseSets } from '../../domain/metrics';
import { setSummary, volumeEligible } from '../../domain/tracking';

/** 仅用于演示面板。辅助重量越大不代表越强，非外部负重不做跨维度排名。 */
export function previousEffort(def: Exercise | undefined, sessions: readonly Session[], unit: 'kg' | 'lb'): string | null {
  if (!def) return null;
  const sets = lastExerciseSets(guidanceHistory(sessions), def.id, null);
  if (!sets.length) return null;
  const external = def.mode === 'load_reps' && volumeEligible(def.load);
  const top = external
    ? sets.reduce((a, b) => (b.loadGrams ?? 0) > (a.loadGrams ?? 0) ? b : a)
    : sets[sets.length - 1]!;
  return (external ? '上次最重 ' : '上次末组 ') + setSummary(def, top, unit);
}
