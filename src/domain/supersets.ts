/**
 * 超级组标记与成对休息。
 *
 * 行为对齐 Strong / Hevy：组间不休息（或立即切换到下一动作），
 * 同一轮里每个动作都完成（或跳过）对应工作组之后，再按该组休息秒数开始计时。
 * 休息时长取组内各动作 restSeconds 的最大值，这样把休息写在最后一个动作上也成立。
 *
 * 只做标记 + 计时，不做复杂编排编辑器。
 */
import type { SetRecord } from './types';

export const SUPERSET_PREFIX = 'ss-';

export function allocateSupersetId(existing: Iterable<string> = []): string {
  const used = new Set(existing);
  let id = '';
  do {
    id = `${SUPERSET_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  } while (used.has(id));
  return id;
}

export interface SupersetMark {
  supersetId?: string;
}

export interface RestPlan extends SupersetMark {
  restSeconds: number;
}

export interface SetBearing extends SupersetMark {
  exerciseId: string;
  restSeconds: number;
  sets: SetRecord[];
}

function groupCount<T extends SupersetMark>(exercises: readonly T[], id: string | undefined): number {
  if (!id) return 0;
  return exercises.filter((ex) => ex.supersetId === id).length;
}

/** 同一超级组、且至少两个动作时才算有效；否则按独立动作处理。 */
export function supersetMembers<T extends SupersetMark>(
  exercises: readonly T[],
  supersetId: string | undefined,
): T[] {
  if (!supersetId || groupCount(exercises, supersetId) < 2) return [];
  return exercises.filter((ex) => ex.supersetId === supersetId);
}

export function isInSuperset<T extends SupersetMark>(exercises: readonly T[], item: T | undefined): boolean {
  return Boolean(item && supersetMembers(exercises, item.supersetId).length >= 2);
}

export function canToggleSuperset<T extends SupersetMark>(exercises: readonly T[], index: number): boolean {
  const item = exercises[index];
  if (!item) return false;
  if (isInSuperset(exercises, item)) return true;
  return index > 0 || index < exercises.length - 1;
}

export function closedWorkRounds(ex: { sets: readonly SetRecord[] }): number {
  return ex.sets.filter((s) => s.kind !== 'warmup' && s.status !== 'planned').length;
}

/**
 * 完成或跳过一组之后是否应开始休息。调用方须在该组已经变为 completed/skipped 之后再问。
 *
 * - 热身组、或不在超级组里：与原来一样，完成后休息。
 * - 超级组中：只有这一轮（每个动作各一组）都结束后才休息。
 */
export function shouldStartRestAfterSet(exercises: readonly SetBearing[], exerciseId: string, setId: string): boolean {
  const ex = exercises.find((item) => item.exerciseId === exerciseId && item.sets.some(set => set.id === setId));
  const set = ex?.sets.find((item) => item.id === setId);
  if (!ex || !set) return false;
  if (set.kind === 'warmup') return true;
  const members = supersetMembers(exercises, ex.supersetId);
  if (members.length < 2) return true;
  const round = closedWorkRounds(ex);
  return members.every((member) => closedWorkRounds(member) >= round);
}

/** 成对休息取组内最大 restSeconds；独立动作用自己的 restSeconds。 */
export function restSecondsAfterSet(exercises: readonly SetBearing[], exerciseId: string, setId: string): number {
  const ex = exercises.find((item) => item.exerciseId === exerciseId && item.sets.some(set => set.id === setId));
  if (!ex) return 0;
  const members = shouldStartRestAfterSet(exercises, exerciseId, setId)
    ? supersetMembers(exercises, ex.supersetId)
    : [];
  if (members.length >= 2) return Math.max(...members.map((item) => item.restSeconds));
  return ex.restSeconds;
}

/**
 * 关闭一组之后应切到哪个动作：轮次未结束则切到本组下一个还没做完这一轮的动作；
 * 轮次结束（开始休息）则切到本组里还有计划工作组的第一个动作。
 */
export function nextExerciseIndexAfterSet(
  exercises: readonly SetBearing[],
  currentIndex: number,
): number {
  const curr = exercises[currentIndex];
  if (!curr) return currentIndex;
  const members = exercises
    .map((item, i) => (item.supersetId && item.supersetId === curr.supersetId ? i : -1))
    .filter((i) => i >= 0);
  if (members.length < 2) return currentIndex;
  const round = closedWorkRounds(curr);
  const pos = members.indexOf(currentIndex);
  const ordered = [...members.slice(pos + 1), ...members.slice(0, pos)];
  const pending = ordered.find((i) => closedWorkRounds(exercises[i]!) < round);
  if (pending !== undefined) return pending;
  const upcoming = members.find((i) =>
    exercises[i]!.sets.some((s) => s.kind !== 'warmup' && s.status === 'planned'),
  );
  return upcoming ?? currentIndex;
}

/** 人数不足 2 的标记清掉，避免留下孤立的超级组编号。 */
export function pruneSupersets<T extends SupersetMark>(exercises: readonly T[]): T[] {
  const counts = new Map<string, number>();
  for (const ex of exercises) {
    if (ex.supersetId) counts.set(ex.supersetId, (counts.get(ex.supersetId) ?? 0) + 1);
  }
  return exercises.map((ex) => {
    if (!ex.supersetId || (counts.get(ex.supersetId) ?? 0) >= 2) return ex;
    const next = { ...ex };
    delete next.supersetId;
    return next;
  });
}

/**
 * 与相邻动作组成或退出超级组：已在组内则退出；否则并入上一个（没有则下一个）的组，
 * 或给两者分配 newId。可连续把第三个动作并入已有组。
 */
export function toggleSupersetWithNeighbor<T extends SupersetMark>(
  exercises: readonly T[],
  index: number,
  newId: string,
): T[] {
  const curr = exercises[index];
  if (!curr) return exercises.map((ex) => ({ ...ex }));

  if (isInSuperset(exercises, curr)) {
    return pruneSupersets(
      exercises.map((ex, i) => {
        if (i !== index) return ex;
        const next = { ...ex };
        delete next.supersetId;
        return next;
      }),
    );
  }

  const neighborIndex = index > 0 ? index - 1 : index + 1;
  const neighbor = exercises[neighborIndex];
  if (!neighbor) return exercises.map((ex) => ({ ...ex }));
  const id = neighbor.supersetId ?? curr.supersetId ?? newId;
  return pruneSupersets(
    exercises.map((ex, i) => (i === index || i === neighborIndex ? { ...ex, supersetId: id } : ex)),
  );
}

/** 按首次出现顺序给有效超级组编号 A、B、C… */
export function supersetLetters<T extends SupersetMark>(exercises: readonly T[]): Map<string, string> {
  const letters = new Map<string, string>();
  let n = 0;
  for (const ex of exercises) {
    if (!ex.supersetId || groupCount(exercises, ex.supersetId) < 2) continue;
    if (!letters.has(ex.supersetId)) {
      letters.set(ex.supersetId, String.fromCharCode(65 + (n % 26)));
      n += 1;
    }
  }
  return letters;
}

export function pairRestSeconds<T extends RestPlan>(exercises: readonly T[], supersetId: string | undefined): number {
  const members = supersetMembers(exercises, supersetId);
  if (!members.length) return 0;
  return Math.max(...members.map((item) => item.restSeconds));
}

export function supersetHint<T extends RestPlan>(exercises: readonly T[], index: number): string | null {
  const item = exercises[index];
  if (!item || !isInSuperset(exercises, item)) return null;
  const letter = supersetLetters(exercises).get(item.supersetId!) ?? '';
  const rest = pairRestSeconds(exercises, item.supersetId);
  const prefix = letter ? `超级组 ${letter}` : '超级组';
  return `${prefix} · 组间不休息，成对后休息 ${rest} 秒`;
}
