import { EXERCISES, EXERCISE_BY_ID, TEMPLATE_BY_ID } from '../content/exercises';
import type { Template } from '../content/types';
import { EQUIPMENT_ALLOWED } from './ai-draft';
import { checkTrainingConstraints, equipmentPermitted, type TrainingConstraints } from './coach-constraints';
import type { CoachRequest, Intent, NutritionContext, PlanRow, TrainingContext, Turn } from './coach-protocol';
import { isReviewAction, nutritionFacts, trainingFacts, type ReviewAction } from './coach-review';
import { validateTemplate } from './template';
import { addDays } from './units';
import type { AppState, LoadConvention, Profile } from './types';

type ReferenceLoadKind = Exclude<LoadConvention, 'bodyweight'>;
export const REFERENCE_LOAD_LABEL: Record<ReferenceLoadKind, string> = {
  totalExternal: '外部总重量', perImplement: '单只重量', added: '额外负重', assistance: '辅助配重',
};
export interface Movement {
  id: string; sets: number; low: number; high: number; rest: number;
  loadGrams?: number;
  loadKind?: ReferenceLoadKind;
  note?: string;
}
export function referenceLoadKind(id: string): ReferenceLoadKind | undefined {
  const exercise = EXERCISE_BY_ID.get(id);
  return exercise?.mode === 'load_reps' && exercise.load !== 'bodyweight' ? exercise.load : undefined;
}
export interface CoachDay { name: string; weekday: number; movements: Movement[] }
export interface TrainingReply { kind: 'training'; title: string; text: string; days: CoachDay[] }
export interface NutritionReply { kind: 'nutrition'; text: string; basis: 'formula' | 'protein' }
export interface ReviewReply { kind: 'review'; action: ReviewAction }
export type CoachReply = { kind: 'question' | 'answer'; text: string } | TrainingReply | NutritionReply | ReviewReply;
export type Parsed = { ok: true; reply: CoachReply } | { ok: false; error: string };
const invalid = (error: string): Parsed => ({ ok: false, error });
const badFormat = () => invalid('回复格式不完整，未修改任何计划。可补充要求后重试。');
// 只兼容确认是同一动作的历史/用户粘贴 ID；模型输出仍须使用规范 ID。
const manualExerciseIds = new Map([
  ['bulgarian', 'bulgarian-split-squat'],
  ['bulgarian_split_squat', 'bulgarian-split-squat'],
]);
export { WEEK } from './coach-constraints';
export interface ReplyGuard { training?: TrainingConstraints; proteinOnly?: boolean; review?: readonly ReviewAction[]; manualImport?: boolean }

function exact(v: unknown, keys: string[]): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
}
const word = (s: unknown, max: number): s is string =>
  typeof s === 'string' && Boolean(s.trim()) && s.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);
const int = (n: unknown, lo: number, hi: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;

/** Static, known exercises only. Do not send user-created names or assume a pull-up bar at home. */
export function coachingCatalog(profile: Profile, constraints: TrainingConstraints = {}) {
  const allowed = EQUIPMENT_ALLOWED[profile.equipment] ?? EQUIPMENT_ALLOWED.minimal;
  return EXERCISES.filter(e => allowed.includes(e.equipment) && e.mode !== 'distance_duration'
    && (profile.equipment === 'gym' || !['pullup','dip','ab-wheel','hanging-leg-raise'].includes(e.id))
    && /^[a-z0-9_-]{1,96}$/i.test(e.id) && e.name.length <= 60).slice(0, 96)
    .filter(e => equipmentPermitted(e.equipment, constraints.equipment));
}

export function unitFor(id: string): '次' | '秒' {
  return EXERCISE_BY_ID.get(id)?.mode === 'duration' ? '秒' : '次';
}

export function activePlan(state: Readonly<AppState>): Template | null {
  return state.customTemplates.find(t => t.id === state.activeTemplateId) ??
    TEMPLATE_BY_ID.get(state.activeTemplateId ?? '') ?? null;
}

const conversationRange = (today: string) => ({ start: addDays(today, -27), end: today, days: 28 });

function nutritionContext(
  state: Readonly<AppState>, today: string, requestedBasis: NutritionContext['requestedBasis'],
): NutritionContext {
  return { requestedBasis, facts: { ...nutritionFacts(state, conversationRange(today)),
    targetKcal: state.targetKcal, targetProteinG: state.targetProtein } };
}

function trainingContext(
  state: Readonly<AppState>, today: string, existing: TrainingReply | undefined, constraints: TrainingConstraints,
): TrainingContext {
  const choices = coachingCatalog(state.profile, constraints);
  const ids = new Set(choices.map(e => e.id));
  const active = activePlan(state);
  const rows = active?.days.flatMap(d => d.exercises.filter(e => !e.skip && ids.has(e.exerciseId))
    .map((e): PlanRow => [d.slot + 1, e.exerciseId, e.sets, e.repMin, e.repMax, e.restSeconds])) ?? [];
  return {
    facts: { ...trainingFacts(state, conversationRange(today)), weeklyPreference: state.profile.weeklyTarget },
    equipment: state.profile.equipment, experience: state.profile.experience,
    constraints,
    catalog: choices.map(e => [e.id, e.name, unitFor(e.id), e.equipment]),
    active: rows.slice(0, 84),
    draft: existing?.days.flatMap(d => d.movements.map(e => [d.weekday, e.id, e.sets, e.low, e.high, e.rest])) ?? [],
  };
}

type ChatScope =
  | { intent: 'training'; previous?: TrainingReply; constraints?: TrainingConstraints }
  | { intent: 'nutrition'; requestedBasis: NutritionContext['requestedBasis'] };

export function conversationRequest(
  state: Readonly<AppState>, today: string, scope: ChatScope, question: string, history: readonly Turn[],
): CoachRequest {
  return scope.intent === 'training'
    ? { intent: scope.intent, context: trainingContext(state, today, scope.previous, scope.constraints ?? {}), question, history }
    : { intent: scope.intent, context: nutritionContext(state, today, scope.requestedBasis), question, history };
}

/** Only a single complete, intent-compatible result may become an action. No partial salvage. */
export function parseCoachReply(raw: string, intent: Intent, profile: Profile, guard: ReplyGuard = {}): Parsed {
  if (typeof raw !== 'string' || raw.length > 16000) return badFormat();
  let o: unknown;
  try {
    const value = raw.trim();
    const fenced = /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i.exec(value);
    o = JSON.parse(fenced?.[1] ?? value);
  } catch { return badFormat(); }

  if (intent.endsWith('-review')) {
    if (!exact(o, ['kind','action']) || o.kind !== 'review' || !isReviewAction(o.action) || !guard.review?.includes(o.action)) {
      return invalid('复盘建议不符合当前实录，未保存。可重试或查看本机统计。');
    }
    return { ok: true, reply: { kind: 'review', action: o.action } };
  }
  if (exact(o, ['kind','text']) && (o.kind === 'question' || o.kind === 'answer') && word(o.text, 800)) {
    return { ok: true, reply: { kind: o.kind, text: o.text } };
  }
  if (intent === 'nutrition') {
    if (!exact(o, ['kind','text','basis']) || o.kind !== 'nutrition' || !word(o.text, 480) ||
      (o.basis !== 'formula' && o.basis !== 'protein')) return badFormat();
    if (guard.proteinOnly && o.basis !== 'protein') {
      return invalid('草稿没有保留原热量目标，已拦截。请重试或使用本机规则。');
    }
    if (guard.proteinOnly === false && o.basis !== 'formula') {
      return invalid('草稿没有同时估算热量和蛋白，已拦截。请重试或使用本机规则。');
    }
    return { ok: true, reply: { kind: 'nutrition', text: o.text, basis: o.basis } };
  }
  if (!exact(o, ['kind','text','title','days']) || o.kind !== 'training' || !word(o.title, 40) ||
      !word(o.text, 480) || !Array.isArray(o.days) || !int(o.days.length, 1, 6)) return badFormat();
  const allowed = new Set(coachingCatalog(profile).map(e => e.id));
  const slots = new Set<number>();
  const days: CoachDay[] = [];
  for (const d of o.days) {
    if (!exact(d, ['weekday','name','movements']) || !word(d.name, 24) ||
        !Array.isArray(d.movements) || !int(d.movements.length, 1, 8)) return badFormat();
    if (!int(d.weekday, 1, 7)) {
      return invalid(guard.manualImport ? '「' + d.name + '」的 weekday 必须是 1–7（周日是 7）。' : '训练日必须在周一到周日之间。');
    }
    if (slots.has(d.weekday)) return invalid('同一周的训练日有重复，请重新调整。');
    slots.add(d.weekday);
    const seen = new Set<string>();
    const movements: Movement[] = [];
    let totalSets = 0;
    for (const item of d.movements) {
      const fields = ['id','sets','low','high','rest'];
      if (guard.manualImport && item && typeof item === 'object') {
        for (const key of ['loadGrams','loadKind','note']) if (Object.hasOwn(item, key)) fields.push(key);
      }
      if (!exact(item, fields) || !word(item.id, 96)) return badFormat();
      const id = guard.manualImport ? manualExerciseIds.get(item.id) ?? item.id : item.id;
      if (!allowed.has(id)) {
        if (!guard.manualImport) return invalid('计划包含不在可选动作库内的动作，请核对器材后重试。');
        const exercise = EXERCISE_BY_ID.get(id);
        return invalid(exercise
          ? '「' + d.name + '」的「' + exercise.name + '」不在当前档案的可选动作库内，请核对器材。'
          : '「' + d.name + '」中的动作 ID「' + item.id + '」不在可选动作库内，请使用应用的动作 ID。');
      }
      if (seen.has(id)) return invalid('同一天出现重复动作，请重新调整。');
      seen.add(id);
      const seconds = unitFor(id) === '秒';
      if (!int(item.sets, 1, 6) || !int(item.low, seconds ? 10 : 1, seconds ? 100 : 30) ||
          !int(item.high, item.low, seconds ? 100 : 30) || !int(item.rest, 15, 300)) {
        return invalid('请核对组数、次数、计时或休息。范围超出时不会导入。');
      }
      const movement: Movement = { id, sets: item.sets, low: item.low, high: item.high, rest: item.rest };
      if (fields.includes('loadGrams') || fields.includes('loadKind')) {
        const kind = referenceLoadKind(id);
        if (!kind || item.loadKind !== kind || !int(item.loadGrams, kind === 'assistance' ? 1 : 0, 1_000_000)) {
          return invalid('请核对参考重量的克数和动作口径。如不能换算，请仅填写动作备注。');
        }
        Object.assign(movement, { loadGrams: item.loadGrams, loadKind: kind });
      }
      if (fields.includes('note')) {
        if (!word(item.note, 160)) return invalid('动作备注应为 1–160 个字符。');
        movement.note = item.note.trim();
      }
      totalSets += item.sets;
      movements.push(movement);
    }
    if (totalSets > 24) return invalid(guard.manualImport
      ? '「' + d.name + '」计划 ' + totalSets + ' 组，单日最多 24 组，请减少后再试。'
      : '单日总组数超出草稿限制，请减少后再试。');
    days.push({ weekday: d.weekday, name: d.name.trim(), movements });
  }
  const reply: TrainingReply = { kind: 'training', title: o.title.trim(), text: o.text.trim(), days };
  const constraintError = guard.training && checkTrainingConstraints(reply, guard.training);
  return constraintError ? invalid(constraintError) : { ok: true, reply };
}

/** IDs, equipment, metadata and split fields are app-owned, not instructions from a provider. */
export function newCoachTemplate(reply: TrainingReply, profile: Profile, id: string, constraints?: TrainingConstraints, manualImport = false): Template | null {
  const result = parseCoachReply(JSON.stringify(reply), 'training', profile, { training: constraints, manualImport });
  if (!result.ok || result.reply.kind !== 'training') return null;
  const draft = result.reply;
  const next: Template = {
    id, title: draft.title, level: profile.experience === 'beginner' ? 'beginner' : 'intermediate',
    equipment: profile.equipment, version: 1, daysPerWeek: draft.days.length,
    subtitle: manualImport ? draft.text : '来自教练对话，启用前请核对训练日、器材与动作。',
    progression: '按实际训练记录调整，不自动加重。',
    days: [...draft.days].sort((a, b) => a.weekday - b.weekday).map((d, i) => ({
      id: id + '-d' + i, slot: d.weekday - 1, title: d.name,
      exercises: d.movements.map(item => ({
        exerciseId: item.id, sets: item.sets, repMin: item.low, repMax: item.high,
        restSeconds: item.rest, incrementGrams: 2500,
        ...(item.loadGrams !== undefined ? { prescribedLoadGrams: item.loadGrams } : {}),
        ...(item.note ? { loadNote: item.note } : {}),
        ...(unitFor(item.id) === '秒' ? { prescribedDurationSeconds: item.low } : {}),
      })),
    })),
  };
  return validateTemplate(next).length ? null : next;
}

export function scheduleSignature(t: Template): string {
  return JSON.stringify([...t.days].sort((a, b) => a.slot - b.slot).map(d =>
    [d.slot, d.exercises.map(e => [e.exerciseId, e.sets, e.repMin, e.repMax, e.restSeconds, e.prescribedLoadGrams ?? null, e.loadNote ?? null])]));
}
