import { computed, readonly, toRaw } from 'vue';
import type { AppState, Profile, ReminderSettings, WeightEntry } from '../domain/types';
import { normalizeReminders } from '../domain/reminders';
import { validateGoal, type Goal } from '../domain/goals';
import { stateFingerprint } from '../domain/ai-adopt';
import { loadState } from './repository';
import { emptyState, seedState } from './seed';
import { normalizeActivityFactor } from '../domain/nutrition-policy';
import { businessDate, weekStartOf } from '../domain/units';
import {
  state,
  ready,
  saveError,
  savedAt,
  initError,
  generation,
  flush,
  flushPending,
  persist,
  schedulePersist,
  nextId,
  ensurePlanAheadImpl,
  cancelScheduledPersist,
  ensureDatasetId,
} from './runtime';
import { sessionSlice } from './sessionSlice';
import { foodSlice } from './foodSlice';
import { exerciseSlice } from './exerciseSlice';
import { planSlice } from './planSlice';
import { transferSlice } from './transferSlice';

/**
 * 应用状态门面。
 *
 * 领域变更落在 session / food / plan / transfer 切片里；
 * 这里保留启动、引导、档案与目标，并对外暴露原来的 `store` 形状，
 * 现有调用方不必一次性改导入路径。
 */

export const store = {
  state: readonly(state) as Readonly<AppState>,
  ready,
  saveError,
  savedAt,
  initError,
  generation,
  flush,
  flushPending,

  async init(): Promise<void> {
    cancelScheduledPersist();
    ready.value = false;
    initError.value = null;
    try {
      const loaded = await loadState();
      if (loaded && loaded.version !== 2) {
        throw new Error('数据来自不支持的版本，请更新应用或恢复备份；原始数据未改动');
      }
      if (loaded) {
        if (!loaded.profile || !Array.isArray(loaded.sessions) || !Array.isArray(loaded.weights) || !Array.isArray(loaded.foods)) {
          throw new Error('本地数据结构损坏，原始数据未改动，请恢复备份');
        }
        // 只补结构缺省值；旧档、导入和同步恢复均不采纳内置的个人计划或参考训练。
        const defaults = emptyState();
        const restored = { ...defaults, ...loaded, profile: { ...defaults.profile, ...loaded.profile } };
        restored.profile.restrictionsConfirmed = loaded.profile.restrictionsConfirmed === true;
        restored.profile.allergies = Array.isArray(loaded.profile.allergies) ? loaded.profile.allergies : [];
        restored.profile.restrictions = Array.isArray(loaded.profile.restrictions) ? loaded.profile.restrictions : [];
        restored.lastBackupKey ??= null;
        restored.customTemplates ??= [];
        restored.customFoods ??= [];
        restored.customExercises ??= [];
        restored.occurrences ??= [];
        restored.weekGoals ??= [];
        restored.goals ??= [];
        const loadedActivity = restored.profile.activity;
        restored.profile.activity = normalizeActivityFactor(loadedActivity);
        Object.assign(state, restored);
        // 旧种子 1.5 等非法档位要写回，硬刷新后下拉框才能对上「中度」。
        if (restored.profile.activity !== loadedActivity) {
          await persist();
        }
      } else {
        Object.assign(state, seedState());
        await persist();
      }
      ensurePlanAheadImpl(state);
      ready.value = true;
    } catch (error) {
      initError.value = error instanceof Error ? error.message : '读取失败，原始数据未改动';
      // 不播种、不补计划、不保存：保留未知版本或损坏数据供用户恢复。
    }
  },

  /**
   * 完成首次引导。
   *
   * 原实现把 onboarded 硬编为 true，等于宣称"用户已完成引导"却从未引导过；
   * 新用户会直接看到 42 场示例训练并误以为是自己的数据。
   */
  completeOnboarding(input: {
    templateId: string;
    weeklyGoal: number;
    keepDemoData: boolean;
    /** 可选：引导第四步设定的目标。允许为空。 */
    bodyGoalKg?: number | null;
    strengthGoal?: { exerciseId: string; targetKg: number } | null;
  }): void {
    // 防止重复点击再次清掉首次引导后录入的真实记录。
    if (state.onboarded) return;
    const today = businessDate();
    if (!input.keepDemoData) {
      // 清空示例业务数据，但保留 datasetId 与内容包
      state.sessions = [];
      state.weights = [];
      state.foods = [];
      state.water = [];
      state.occurrences = [];
      state.weekGoals = [];
      state.bodyGoalGrams = null;
      /*
       * 身体档案也要清。
       *
       * seedState() 给了一套假数据（176cm / 男 / 1994 年 / 活动系数 1.55），
       * 而引导从头到尾只问每周练几次。不清的话，选了"从空白开始"的人
       * 会看到一个按陌生人身体算出来的 BMI 和热量目标——
       * 而这恰恰是本产品最不该做的事：编数据。
       */
      state.profile = {
        ...state.profile,
        name: '',
        heightCm: null,
        sex: null,
        birthYear: null,
        activity: null,
      };
    } else if (state.demoMode && state.activeTemplateId !== input.templateId) {
      // 用户选择了另一种频率：不能把示例模板的预排和新模板叠加。
      // 只处理首次引导的示例日程，不动历史周及已关联场次的项目。
      const from = weekStartOf(today);
      const linked = new Set(state.sessions.map((s) => s.occurrenceId));
      state.occurrences = state.occurrences.filter((o) => o.weekStart < from || linked.has(o.id));
      state.weekGoals = state.weekGoals.filter((g) => g.weekStart < from);
    }
    // 示例数据标识跟着用户的选择走：顶栏会一直显示"示例数据"
    state.demoMode = input.keepDemoData;
    state.activeTemplateId = input.templateId || null;
    state.activeTemplateSince = today;
    state.weeklyGoal = input.weeklyGoal;
    state.profile.weeklyTarget = input.weeklyGoal;

    /*
     * 引导第四步的目标（可跳过）。
     * 体重目标需要起点：用当前最新体重作起点，没有记录则留空，
     * 由 goals 的进度计算显示"缺少起始体重"。
     */
    if (input.bodyGoalKg != null && input.bodyGoalKg > 0) {
      const latest = [...state.weights].sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null;
      state.goals = state.goals.filter((g) => g.kind !== 'bodyweight');
      state.goals.push({
        kind: 'bodyweight',
        targetGrams: Math.round(input.bodyGoalKg * 1000),
        startGrams: latest?.grams ?? null,
        targetDate: null,
        createdAt: new Date().toISOString(),
      });
      state.bodyGoalGrams = Math.round(input.bodyGoalKg * 1000);
    }
    if (input.strengthGoal && input.strengthGoal.targetKg > 0) {
      const sg = input.strengthGoal;
      state.goals = state.goals.filter(
        (g) => !(g.kind === 'strength' && g.exerciseId === sg.exerciseId),
      );
      state.goals.push({
        kind: 'strength',
        exerciseId: sg.exerciseId,
        targetGrams: Math.round(sg.targetKg * 1000),
        targetDate: null,
        createdAt: new Date().toISOString(),
      });
    }
    state.onboarded = true;

    /*
     * 选择"从零开始"时上面把 occurrences 清空了，必须立刻按新模板重建本周计划。
     * 之前只在 init() 里 ensurePlanAhead，于是新用户进来看到"本周没有设定计划 0/0"，
     * 刷新一次才正常——第一条路径就断在最核心的周目标上。
     */
    ensurePlanAheadImpl(state);

    /*
     * 立即落盘，不走 120ms 防抖。
     *
     * 引导是一生只写一次的关键状态（模板、周目标、计划）。
     * 防抖期间用户若立刻杀进程，计划和目标就丢了，
     * 下次打开会看到"没有设定计划"，而用户什么也没做错。
     */
    generation.value += 1;
    void flush();
  },

  // ---------- 目标 ----------

  /** 新增或替换同类型目标（体重/力量按 exerciseId 唯一，频率唯一）。 */
  setGoal(goal: Goal): string | null {
    const err = validateGoal(goal);
    if (err) return err;
    const existing = state.goals.findIndex((g) => {
      if (g.kind !== goal.kind) return false;
      if (g.kind === 'strength' && goal.kind === 'strength') return g.exerciseId === goal.exerciseId;
      return true;
    });
    if (existing >= 0) state.goals.splice(existing, 1, goal);
    else state.goals.push(goal);
    if (goal.kind === 'bodyweight') state.bodyGoalGrams = goal.targetGrams;
    schedulePersist();
    return null;
  },

  removeGoal(kind: Goal['kind'], exerciseId?: string): void {
    const idx = state.goals.findIndex((g) => {
      if (g.kind !== kind) return false;
      if (kind === 'strength' && g.kind === 'strength') return g.exerciseId === exerciseId;
      return true;
    });
    if (idx >= 0) state.goals.splice(idx, 1);
    if (kind === 'bodyweight') state.bodyGoalGrams = null;
    schedulePersist();
  },

  goalsOf(kind: Goal['kind']): Goal[] {
    return state.goals.filter((g) => g.kind === kind);
  },

  updateProfile(patch: Partial<Profile>): void {
    Object.assign(state.profile, patch);
    if (patch.activity !== undefined) {
      state.profile.activity = normalizeActivityFactor(patch.activity);
    }
    if (patch.weeklyTarget !== undefined) state.weeklyGoal = patch.weeklyTarget;
    schedulePersist();
  },

  // ---------- 提醒 ----------

  updateReminders(patch: Partial<ReminderSettings>): void {
    state.reminders = normalizeReminders({ ...state.reminders, ...patch });
    schedulePersist();
  },

  newId(prefix: string): string {
    return nextId(prefix);
  },

  // ---------- AI 教练 ----------

  /**
   * 当前状态指纹，用于判断 AI 建议是否已过期。
   *
   * 由 domain/ai-adopt 定义"哪些字段算相关"，
   * 商店只负责把当前状态交给它，不重复定义口径。
   */
  aiStateFingerprint(): string {
    return stateFingerprint(toRaw(state) as AppState);
  },

  /** 采纳 AI 建议：只改周目标与训练目标，不直接写训练记录。 */
  adoptAiWeeklyGoal(weeklyGoal: number): void {
    if (!Number.isInteger(weeklyGoal) || weeklyGoal < 1 || weeklyGoal > 21) return;
    state.weeklyGoal = weeklyGoal;
    state.profile.weeklyTarget = weeklyGoal;
    schedulePersist();
  },

  // ---------- 导出 / 导入 / 备份 ----------

  /** 稳定数据集 ID：首次导出时生成并持久化，之后不变。 */
  datasetId(): string {
    return ensureDatasetId();
  },

  ...sessionSlice,
  ...foodSlice,
  ...exerciseSlice,
  ...planSlice,
  ...transferSlice,
};


const weightSeries = computed<WeightEntry[]>(() =>
  [...store.state.weights].sort((a, b) => (a.date < b.date ? -1 : 1)),
);

const latestWeight = computed<WeightEntry | null>(
  () => weightSeries.value[weightSeries.value.length - 1] ?? null,
);

export const derived = { weightSeries, latestWeight };






















