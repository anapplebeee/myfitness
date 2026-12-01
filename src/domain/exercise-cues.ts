/**
 * 动作要领分栏：姿势要点、常见错误、呼吸。
 *
 * 旧数据只有扁平 `cues[]`，继续当作姿势要点，避免已有条目失真。
 */

export interface ExerciseCueFields {
  cues?: string[];
  mistakes?: string[];
  breathing?: string;
}

export function normalizeCueList(values: string[] | undefined): string[] | undefined {
  const next = (values ?? []).map((item) => item.trim()).filter(Boolean);
  return next.length ? next : undefined;
}

export function normalizeBreathing(value: string | undefined): string | undefined {
  const next = value?.trim();
  return next ? next : undefined;
}

export function applyCueFields<T extends ExerciseCueFields>(
  target: T,
  draft: ExerciseCueFields,
): T {
  const cues = normalizeCueList(draft.cues);
  const mistakes = normalizeCueList(draft.mistakes);
  const breathing = normalizeBreathing(draft.breathing);
  const next = { ...target };
  if (cues) next.cues = cues;
  else delete next.cues;
  if (mistakes) next.mistakes = mistakes;
  else delete next.mistakes;
  if (breathing) next.breathing = breathing;
  else delete next.breathing;
  return next as T;
}

export function formCuesOf(fields: ExerciseCueFields | null | undefined): string[] {
  return fields?.cues ?? [];
}

export function cueSummaryLine(fields: ExerciseCueFields | null | undefined, limit = 2): string {
  return formCuesOf(fields).slice(0, limit).join(' · ');
}

export function hasStructuredCues(fields: ExerciseCueFields | null | undefined): boolean {
  if (!fields) return false;
  return Boolean(formCuesOf(fields).length || fields.mistakes?.length || fields.breathing?.trim());
}
