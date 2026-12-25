/**
 * 应用 store 的共享运行时：内存状态、落盘与 ID。
 *
 * 会话 / 饮食 / 计划 / 导入导出按领域拆到切片文件，
 * 这里只放它们共同依赖的可变状态和持久化原语。
 * appStore.ts 作为门面重新组装，调用方仍从那里导入 `store`。
 */
import { reactive, ref, watch } from 'vue';
import type { AppState, Session } from '../domain/types';
import { businessDate } from '../domain/units';
import { saveState } from './repository';
import { emptyState } from './seed';
import { loadSyncState, saveSyncState } from './syncStateStore';
import { TEMPLATE_BY_ID, syncCustomExercises } from '../content/exercises';
import type { Template } from '../content/types';
import { clipOccurrencesToHorizon, ensureOccurrences, ensureWeekGoals, mondayOf, PREDEFINED_WEEKS } from '../domain/plan';
import type { PlannedOccurrence } from '../domain/week';

export const state = reactive<AppState>(emptyState());

watch(
  () => state.customExercises,
  (list) => syncCustomExercises(list ?? []),
  { deep: true, immediate: true, flush: 'sync' },
);

export const ready = ref(false);
export const saveError = ref<string | null>(null);
export const savedAt = ref<string | null>(null);
export const initError = ref<string | null>(null);
export const generation = ref(loadSyncState().generation);
/**
 * 整份业务数据被替换/清空的代次（仅本会话有效）。
 * 普通编辑只动 generation；导入替换、云端/同步快照、恢复备份、清空本机会递增它，
 * 让依赖"当前数据"的会话级界面（如教练对话）知道自己已经过期、需要重置。
 */
export const dataEpoch = ref(0);
export let saveTimer: number | null = null;

export function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** 模块级 ID 生成，供不依赖 store 实例的构造逻辑复用。 */
export const nextId = uid;

/**
 * 纯构造：把一次训练加进 state 并返回。
 * 抽成模块级函数是为了避免在 reactive 对象里用 `this`——
 * 方法被解构或作为回调传递时 `this` 会丢，属于隐蔽 bug 源。
 */
export function createSessionRecord(session: Session): Session {
  state.sessions.push(session);
  schedulePersist();
  return session;
}

export async function persist(): Promise<boolean> {
  if (initError.value) return false;
  try {
    await saveState(state);
    const checkpoint = loadSyncState();
    if (checkpoint.generation !== generation.value) {
      saveSyncState({ ...checkpoint, generation: generation.value });
    }
    saveError.value = null;
    savedAt.value = new Date().toISOString();
    return true;
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : '保存失败';
    return false;
  }
}

export function resolveTemplate(id: string): Template | null {
  return state.customTemplates.find((t) => t.id === id) ?? TEMPLATE_BY_ID.get(id) ?? null;
}

/**
 * 预建未来 4 周的计划发生项。
 *
 * 提取为模块级函数而不是 store 方法，因为 init() 需要调用它，
 * 而 init 内用 this 访问其他方法会踩响应式代理的坑。
 */
export function ensurePlanAheadImpl(state: AppState): void {
  const template = state.activeTemplateId ? resolveTemplate(state.activeTemplateId) : null;
  let occ = state.occurrences;
  let occurrencesChanged = false;
  if (template) {
    const today = businessDate();
    const from = mondayOf(today);
    occ = clipOccurrencesToHorizon(
      ensureOccurrences(state.occurrences, {
        template,
        fromWeekStart: from,
        weeks: PREDEFINED_WEEKS,
        today,
        idFactory: uid,
      }),
      template,
      new Date().toISOString(),
    );
    occurrencesChanged =
      occ.length !== state.occurrences.length ||
      occ.some((item, i) => item !== state.occurrences[i]);
  }
  // 即使 occurrences 没有变化（或没有活动模板），也要补齐缺失的周目标：
  // 导入/远端快照可能带有安排却缺 weekGoals，否则周目标页永远无法补建。
  const goals = ensureWeekGoals([...state.weekGoals], occ);
  const goalsChanged =
    goals.length !== state.weekGoals.length ||
    goals.some((g, i) => g !== state.weekGoals[i]);
  if (!occurrencesChanged && !goalsChanged) return;
  if (occurrencesChanged) state.occurrences = occ;
  state.weekGoals = goals;
  schedulePersist();
}

export function schedulePersist(): void {
  if (initError.value) return;
  generation.value += 1;
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void persist();
  }, 120);
}

/**
 * 找出某个模板训练日在指定业务日期上的发生项。
 *
 * ignoreDate=true 时返回该周这一 slot 的项目，不管它被顺延到了哪天——
 * 训练页需要知道"今天这项被挪走了"，否则会当成新的一天重新开始。
 */
export function planOccurrenceForDay(
  state: AppState,
  templateId: string,
  dayId: string,
  date: string,
  options: { ignoreDate?: boolean; includeDisposed?: boolean } = {},
): PlannedOccurrence | null {
  const weekStart = mondayOf(date);
  const slotId = `${templateId}-${dayId}`;
  const template = resolveTemplate(templateId);
  const week = state.occurrences.filter(
    (o) =>
      o.weekStart === weekStart &&
      o.slotId === slotId &&
      (!template || o.planVersionId === `${templateId}@v${template.version}`) &&
      (options.includeDisposed || o.disposition === 'scheduled'),
  );
  if (!week.length) return null;
  const exactScheduled = week.find((o) => o.scheduledDate === date && o.disposition === 'scheduled');
  if (exactScheduled) return exactScheduled;
  if (!options.ignoreDate) return week.find((o) => o.scheduledDate === date) ?? null;

  /*
   * 同一周同一 slot 可能同时存在常规项与跨周顺延进来的额外项。
   * 当天优先显示 scheduled 项；当天没有时选最近的未来 scheduled 项，
   * 再退到最近的过去项，避免较早的顺延项一直遮蔽后面正常安排。
   */
  const scheduled = week.filter((o) => o.disposition === 'scheduled');
  if (!scheduled.length) {
    const exact = week.find((o) => o.scheduledDate === date);
    if (exact) return exact;
  }
  const pool = scheduled.length ? scheduled : week;
  const upcoming = pool
    .filter((o) => o.scheduledDate > date)
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
  if (upcoming.length) return upcoming[0]!;
  return [...pool].sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate))[0]!;
}

  /** 等待当前内存版本真正落盘；调用方据此决定是否展示成功。 */
export async function flush(): Promise<boolean> {
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = null;
    return persist();
  }

  /**
   * 切到后台时调用：只有存在未落盘的防抖写入，或上一次保存失败，才立刻再写。
   * 没有挂起的保存就跳过，避免每次切应用都重复写 IndexedDB。
   */
export async function flushPending(): Promise<boolean> {
    if (saveTimer === null && saveError.value === null) return true;
    return flush();
  }

export function cancelScheduledPersist(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = null;
}

/** 稳定数据集 ID：首次需要时生成并持久化，之后不变。 */
export function ensureDatasetId(): string {
  if (!state.datasetId) {
    state.datasetId = `ds_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    schedulePersist();
  }
  return state.datasetId;
}
