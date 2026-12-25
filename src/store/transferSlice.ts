/** 备份、导入导出与本机清空。 */
import type { AppState } from '../domain/types';
import { BACKUP_PREFIX, KEYS, SYNC_BACKUP_PREFIX, backupKey as makeBackupKey, pruneBackups, syncBackupKey as makeSyncBackupKey } from './storageKeys';
import {
  applyImport,
  buildExport,
  completeProfile,
  isValidWeeklyTarget,
  previewImport,
  recordsShapeIssue,
  type ImportMode,
  type ImportPreview,
} from '../domain/transfer';
import { snapshotShapeIssue } from '../domain/snapshot';
import { backfillBodyweightStarts } from '../domain/goals';
import { state, schedulePersist, ensureDatasetId, flush, generation, dataEpoch, ready, saveError, ensurePlanAheadImpl } from './runtime';

type TransferResult = { ok: true; generation: number } | { ok: false; error: string };
let committing = false;

/** state.weeklyGoal 是唯一事实来源；把镜像 profile.weeklyTarget 对齐，避免不同模块读到两个答案。 */
function normalizeWeeklyTarget(): void {
  const goal = state.weeklyGoal;
  if (typeof goal !== 'number' || !Number.isInteger(goal) || goal < 0 || goal > 7) return;
  if (state.profile.weeklyTarget !== goal) state.profile = { ...state.profile, weeklyTarget: goal };
}

/** 解析并校验一份本地自动备份；损坏或结构不完整的备份直接跳过，不能用来再次弄坏状态。 */
function parseStoredBackup(raw: string | null): AppState | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as AppState;
    if (!saved || typeof saved !== 'object' || saved.version !== 2 || !saved.profile
        || ![saved.sessions, saved.weights, saved.foods].every(Array.isArray)) return null;
    if (recordsShapeIssue(saved)) return null;
    return saved;
  } catch {
    return null;
  }
}

/**
 * 替换/恢复本机数据后，按当前活动模板补齐本周及未来排期与缺失周目标。
 * 只补周目标不够：旧备份/旧快照可能早于当前周，若不重建排期，本次会话里
 * 今日/训练/计划页看不到当前模板，刷新后才重新出现。
 */
function ensurePlanAfterRestore(): void {
  if (Array.isArray(state.goals) && Array.isArray(state.weights)) {
    state.goals = backfillBodyweightStarts(state.goals, state.weights);
  }
  ensurePlanAheadImpl(state);
}

/**
 * 这四类操作都只替换顶层字段，不在原数组/档案上原地修改。
 * 因此保留旧引用便可回滚，避免再复制整份训练历史。对外只确认实际提交的那一代。
 */
async function commitTransfer(change: () => string | null | void | (() => void)): Promise<TransferResult> {
  if (!ready.value || committing) return { ok: false, error: '本机数据正在读写，请稍后重试' };
  committing = true;
  const before = { ...state };
  const previous = generation.value;
  const previousEpoch = dataEpoch.value;
  try {
    const result = change();
    if (typeof result === 'string' && result) return { ok: false, error: result };
    const submitted = generation.value;
    if (await flush()) {
      // 只有日记成功落盘，才执行无法随内存对象回滚的本地清理。
      if (typeof result === 'function') result();
      return { ok: true, generation: submitted };
    }
    if (generation.value !== submitted) {
      // 另一路在写入期间产生了新记录，不能用旧快照抹掉它。
      return { ok: false, error: '保存失败，另有新修改尚未落盘，请重试保存或先导出' };
    }
    for (const key of Object.keys(state)) {
      if (!Object.hasOwn(before, key)) Reflect.deleteProperty(state, key);
    }
    Object.assign(state, before);
    generation.value = previous;
    dataEpoch.value = previousEpoch;
    return { ok: false, error: saveError.value ?? '保存失败，已回退到操作前' };
  } finally {
    committing = false;
  }
}

export const transferSlice = {
  commitTransfer,
  buildExportJson(): string {
    const env = buildExport(state, ensureDatasetId());
    return JSON.stringify(env, null, 2);
  },

  previewImportJson(raw: string): ImportPreview {
    return previewImport(raw, { currentDatasetId: ensureDatasetId(), currentState: state });
  },

  applyImportPreview(preview: ImportPreview, mode: ImportMode): string | null {
    if (!preview.ok || !preview.envelope) return '文件未通过校验，没有写入任何数据';
    const records = preview.envelope.records;
    if (mode === 'merge' && records.demoMode !== undefined && records.demoMode !== !!state.demoMode) {
      return '示例数据和个人记录不能合并，请核对后选择替换';
    }
    if (mode === 'replace' && ![records.sessions, records.weights, records.foods, records.occurrences,
      records.weekGoals, records.customTemplates].every(Array.isArray)) {
      return '文件缺少部分记录，不能替换全部本地数据，请检查备份或选择合并';
    }
    if (mode === 'replace' && preview.issues.some((i) => i.code === 'checksum_mismatch')) {
      return '文件校验和不匹配，只能合并导入；请重新导出后再替换，未写入任何数据';
    }
    const result = applyImport(preview, state, mode);
    let backupKey: string | null = null;
    if (result.backup) {
      // 替换模式：先把旧状态另存为备份，失败可回滚
      backupKey = makeBackupKey(Date.now());
      try {
        pruneBackups(BACKUP_PREFIX, 2);
        localStorage.setItem(backupKey, JSON.stringify(result.backup));
      } catch {
        return '无法写入备份（存储空间不足），已取消替换';
      }
    }
    /*
     * 先记下备份键，再整体替换。
     *
     * result.state 是从 current 派生的，其中的 lastBackupKey 还是替换前的旧值；
     * 若无条件 Object.assign，刚写好的备份键会被旧值覆盖掉，
     * localStorage 里明明有备份，latestBackup() 却永远返回 null，
     * "恢复到替换前"入口从此消失（备份写了却找不回来）。
     */
    Object.assign(state, result.state);
    if (backupKey) state.lastBackupKey = backupKey;
    normalizeWeeklyTarget();
    ensurePlanAfterRestore();
    schedulePersist();
    dataEpoch.value += 1;
    return null;
  },

  /**
   * 应用远端快照（快进场景）。
   *
   * 只替换快照覆盖的业务字段，保留本机设备私有配置（datasetId 除外——
   * 快照里的 datasetId 才是权威值）。应用前把当前状态存为备份，
   * 避免用户误点后无法回退。
   */
  applyExternalSnapshot(snapshot: unknown): string | null {
    const shapeIssue = snapshotShapeIssue(snapshot);
    if (shapeIssue) return shapeIssue;
    const snap = snapshot as { datasetId: string; createdAt: string; records: Record<string, unknown> };
    const r = snap.records;
    if (r.demoMode !== undefined && typeof r.demoMode !== 'boolean') return '远端示例数据标记无效，未替换本机记录';
    if (r.weeklyGoal !== undefined && !isValidWeeklyTarget(r.weeklyGoal)) return '远端每周目标无效，未替换本机记录';
    const backupKey = makeSyncBackupKey(Date.now());
    try {
      pruneBackups(SYNC_BACKUP_PREFIX, 2);
      localStorage.setItem(backupKey, JSON.stringify(state));
      state.lastBackupKey = backupKey;
    } catch {
      return '无法写入本地备份，已取消应用远端数据';
    }

    const assign = <K extends keyof AppState>(key: K, value: unknown): void => {
      if (value !== undefined) state[key] = value as AppState[K];
    };
    assign('datasetId', snap.datasetId);
    assign('createdAt', snap.createdAt);
    assign('demoMode', r.demoMode);
    // 早期快照档案可能缺少后加的字段；补默认值，避免视图读取 allergies 等时抛错。
    if (r.profile !== undefined) state.profile = completeProfile(r.profile);
    assign('sessions', r.sessions);
    assign('weights', r.weights);
    assign('foods', r.foods);
    assign('occurrences', r.occurrences);
    assign('weekGoals', r.weekGoals);
    assign('customTemplates', r.customTemplates);
    assign('customFoods', r.customFoods);
    assign('customExercises', r.customExercises);
    assign('bodyGoalGrams', r.bodyGoalGrams);
    // 目标列表此前没进快照：换机后体重卡有目标、目标面板却说没设。旧快照缺字段时保留本地。
    assign('goals', r.goals);
    assign('targetKcal', r.targetKcal);
    assign('targetProtein', r.targetProtein);
    // 旧快照缺字段时不动；新快照明确写 null 才表示清除撤销记录。
    if (r.tdeeAdoption === null) delete state.tdeeAdoption;
    else assign('tdeeAdoption', r.tdeeAdoption);
    /*
     * 饮水与提醒也要应用。
     * 之前快照里有 water、这里却漏了赋值：远端 900ml 应用成功后本机仍是 300ml，
     * "换机恢复"承诺不成立。
     */
    assign('water', r.water);
    assign('waterGoalMl', r.waterGoalMl);
    assign('reminders', r.reminders);
    assign('weeklyGoal', r.weeklyGoal);
    assign('activeTemplateId', r.activeTemplateId);
    assign('activeTemplateSince', r.activeTemplateSince);
    normalizeWeeklyTarget();
    ensurePlanAfterRestore();
    schedulePersist();
    dataEpoch.value += 1;
    return null;
  },

  /** 读取最近一次自动备份，用于误操作恢复。 */
  latestBackup(): { key: string; state: AppState } | null {
    if (!state.lastBackupKey) return null;
    try {
      const saved = parseStoredBackup(localStorage.getItem(state.lastBackupKey));
      return saved ? { key: state.lastBackupKey, state: saved } : null;
    } catch {
      return null;
    }
  },

  /** 启动失败时使用：扫描所有替换/同步备份，返回最新一份结构完整可启动的备份。 */
  latestRecoverableBackup(): { key: string; state: AppState } | null {
    const candidates: Array<{ key: string; at: number }> = [];
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        const prefix = key.startsWith(SYNC_BACKUP_PREFIX) ? SYNC_BACKUP_PREFIX
          : key.startsWith(BACKUP_PREFIX) ? BACKUP_PREFIX : null;
        if (!prefix) continue;
        const at = Number(key.slice(prefix.length));
        candidates.push({ key, at: Number.isFinite(at) ? at : 0 });
      }
    } catch {
      return null;
    }
    candidates.sort((a, b) => b.at - a.at);
    for (const { key } of candidates) {
      try {
        const saved = parseStoredBackup(localStorage.getItem(key));
        if (saved) return { key, state: saved };
      } catch {
        /* 该备份不可读，继续尝试更早的一份 */
      }
    }
    return null;
  },

  restoreBackup(): string | null {
    const backup = transferSlice.latestBackup();
    if (!backup) return '没有可恢复的备份';
    // 替换前未采纳过热量建议的旧备份不含这个可选字段。
    Object.assign(state, { tdeeAdoption: undefined, ...backup.state });
    normalizeWeeklyTarget();
    ensurePlanAfterRestore();
    dataEpoch.value += 1;
    schedulePersist();
    return null;
  },

  /**
   * 清空本机业务数据。
   *
   * 之前这里直接套 seedState()，于是"清空"之后又冒回 42 场示例训练、
   * 14 条体重、3 条饮食，还把 onboarded 打回 false —— 用户点的是
   * "清空本机数据"，看到的是"数据变多了"。
   *
   * 现在只清业务记录：
   * - 保留：profile（身高体重性别等是设置不是记录）、提醒、饮水目标、
   *   营养目标、目标列表、数据集 ID、当前模板
   * - 清掉：训练、体重、饮食、饮水记录、计划项、周目标、示例标记和示例身体参数
   */
  wipeLocal(): () => void {
    const reviewKey = KEYS.coachReviews + state.datasetId;
    if (state.demoMode) {
      // 和首次选择“从空白开始”一致，退出示例后不可用示例身体数据推算热量。
      state.profile = { ...state.profile, heightCm: null, sex: null, birthYear: null, activity: null };
    }
    // 保留目标值；起始体重来自刚删除的日记，不能继续用来计算进度。
    state.goals = state.goals.map(g => g.kind === 'bodyweight' ? { ...g, startGrams: null } : g);
    state.sessions = [];
    state.weights = [];
    state.foods = [];
    state.water = [];
    state.occurrences = [];
    state.weekGoals = [];
    state.demoMode = false;
    state.onboarded = true;
    /*
     * 清空排课和历周目标后，按保留的当前模板立即重建本周及未来排期。
     * 之前等下次启动 store.init() 才 ensurePlanAhead，导致清空后当前会话
     * 「今日/训练/周目标」全变成无计划，刷新后计划又冒出来——前后不一致。
     */
    ensurePlanAheadImpl(state);
    normalizeWeeklyTarget();
    schedulePersist();
    dataEpoch.value += 1;
    return () => {
      try { localStorage.removeItem(reviewKey); } catch { /* storage unavailable */ }
    };
  },
};
