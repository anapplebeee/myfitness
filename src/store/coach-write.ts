import { activePlan, newCoachTemplate, scheduleSignature, type TrainingReply } from '../domain/coach-conversation';
import type { TrainingConstraints } from '../domain/coach-constraints';
import type { CoachBasis } from '../domain/coach-protocol';
import { nutritionDraft, type NutritionChoice, type NutritionDraft } from '../domain/nutrition-draft';
import { snapshotFor } from '../domain/sync';
import { canonicalJson } from '../domain/transfer';
import { businessDate } from '../domain/units';
import { derived, store } from './appStore';
import { loadState } from './repository';

export type Basis = CoachBasis;
export type NutritionPreview = Extract<NutritionDraft, { ok: true }> & { choice: NutritionChoice };
type Result = { ok: false; error: string } | { ok: true; message: string; templateId?: string };
const failure = (error: string): Result => ({ ok: false, error });
export const staleMessage = '资料、日期或其他记录已改变，请重新生成后核对。';

export function liveBasis(): Basis {
  return { dataset: store.state.datasetId, date: businessDate(), generation: store.generation.value };
}

export function current(basis: Basis): boolean {
  return store.ready.value && !store.initError.value && !store.state.demoMode
    && basis.dataset === store.state.datasetId && basis.date === businessDate()
    && basis.generation === store.generation.value;
}

/** A second tab may change the durable dataset without bumping this tab's generation. */
export async function matchesStoredBasis(basis: Basis): Promise<boolean> {
  if (!current(basis)) return false;
  const disk = await loadState();
  return current(basis) && !!disk && !disk.demoMode &&
    canonicalJson(snapshotFor(disk)) === canonicalJson(snapshotFor(store.state));
}

/** Only UI confirmation calls this path. Existing store owns the actual write and rollback. */
async function confirmed(basis: Basis, change: () => string | null | void, message: string): Promise<Result> {
  if (!current(basis)) return failure(staleMessage);
  try {
    if (!await store.flushPending()) return failure('本机尚有未保存的记录，请先检查存储空间。');
    if (!await matchesStoredBasis(basis)) {
      return failure('本机数据已变化，请刷新后重新生成。');
    }
    const result = await store.commitTransfer(() => current(basis) ? change() : staleMessage);
    return result.ok ? { ok: true, message } : failure(result.error);
  } catch { return failure('未能确认本机保存，请检查存储空间并重试。'); }
}

export async function confirmPlan(basis: Basis, draft: TrainingReply, id: string, constraints: TrainingConstraints, manualImport = false): Promise<Result> {
  // Freeze the exact edit the user confirmed; do not read a mutable form after await.
  const next = newCoachTemplate(draft, store.state.profile, id, constraints, manualImport);
  if (!next || !id.startsWith('tpl_ai_')) return Promise.resolve(failure('草稿不完整，请核对后重试。'));
  const result = await confirmed(basis, () => {
    const signature = scheduleSignature(next);
    const active = activePlan(store.state);
    if (store.templateById(id) || (active && scheduleSignature(active) === signature) ||
        store.state.customTemplates.some(t => scheduleSignature(t) === signature)) {
      return '已有相同训练安排，请在训练页查看，或修改草稿再保存。';
    }
    return store.saveTemplate(next, { applyToPlan: false });
  }, '已保存「' + next.title + '」，尚未启用。');
  return result.ok ? { ...result, templateId: next.id } : result;
}

export function estimateTargets(choice: NutritionChoice) {
  return nutritionDraft(store.state, derived.latestWeight.value, businessDate(), choice);
}

export function confirmTargets(basis: Basis, draft: NutritionPreview, accepted: boolean): Promise<Result> {
  if (!accepted) return Promise.resolve(failure('请先核对适用范围。'));
  const { choice, revision, kcal, protein } = draft;
  return confirmed(basis, () => {
    const next = estimateTargets(choice);
    if (!next.ok || next.revision !== revision || next.kcal !== kcal || next.protein !== protein) return staleMessage;
    if (kcal === store.state.targetKcal && protein === store.state.targetProtein) return '与当前目标相同，无需更新。';
    store.setTargets(next.kcal, next.protein);
  }, '已更新每日目标，饮食日记未改动。');
}
