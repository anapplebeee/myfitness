import type { Session } from '../domain/types';
import { nextExerciseIndexAfterSet } from '../domain/supersets';

/**
 * 从这场已保存的事实还原现场，不另存跨设备的 UI 游标。
 * 以最后完成的工作组为锚，优先接上超级组；无锚时从第一个待录动作开始。
 * 未录的热身不会让已经完成工作组的人退回上一个动作。
 */
export function workoutCursor(session: Session) {
  let anchor = -1;
  let latest = '';
  const pending = session.exercises.map((ex, index) => {
    let number = 0;
    let next = 0;
    for (const set of ex.sets) {
      if (set.kind === 'warmup') continue;
      number += 1;
      if (!next && set.status === 'planned') next = number;
      if (set.status === 'completed' && set.completedAt && set.completedAt >= latest) {
        anchor = index;
        latest = set.completedAt;
      }
    }
    return next;
  });

  const start = anchor >= 0 ? nextExerciseIndexAfterSet(session.exercises, anchor) : 0;
  for (let step = 0; step < pending.length; step++) {
    const index = (start + step) % pending.length;
    const exercise = session.exercises[index];
    const number = pending[index];
    if (exercise && number) {
      return { index, exerciseId: exercise.exerciseId, number };
    }
  }
  return null;
}
