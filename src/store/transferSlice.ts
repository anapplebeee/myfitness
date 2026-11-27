/** 备份、导入导出与本机清空。 */
import type { AppState } from '../domain/types';
import { BACKUP_PREFIX, SYNC_BACKUP_PREFIX, backupKey as makeBackupKey, pruneBackups, syncBackupKey as makeSyncBackupKey } from './storageKeys';
import {
  applyImport,
  buildExport,
  previewImport,
  type ImportMode,
  type ImportPreview,
} from '../domain/transfer';
import { state, schedulePersist, ensureDatasetId } from './runtime';

export const transferSlice = {
  buildExportJson(): string {
    const env = buildExport(state, ensureDatasetId());
    return JSON.stringify(env, null, 2);
  },

  previewImportJson(raw: string): ImportPreview {
    return previewImport(raw, { currentDatasetId: ensureDatasetId(), currentState: state });
  },

  applyImportPreview(preview: ImportPreview, mode: ImportMode): string | null {
    const result = applyImport(preview, state, mode);
    let backupKey: string | null = null;
    if (result.backup) {
      // 替换模式：先把旧状态另存为备份，失败可回滚
    // 写新备份前先清旧的：只写不删会把 localStorage 配额撑满
    pruneBackups(BACKUP_PREFIX, 2);
      backupKey = makeBackupKey(Date.now());
      try {
        localStorage.setItem(backupKey, JSON.stringify(result.backup));
        state.lastBackupKey = backupKey;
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
    schedulePersist();
    return null;
  },

  /**
   * 应用远端快照（快进场景）。
   *
   * 只替换快照覆盖的业务字段，保留本机设备私有配置（datasetId 除外——
   * 快照里的 datasetId 才是权威值）。应用前把当前状态存为备份，
   * 避免用户误点后无法回退。
   */
  applyExternalSnapshot(snapshot: {
    datasetId: string;
    createdAt: string;
    records: Record<string, unknown>;
  }): string | null {
    const r = snapshot.records as Record<string, unknown>;
    pruneBackups(SYNC_BACKUP_PREFIX, 2);
    const backupKey = makeSyncBackupKey(Date.now());
    try {
      localStorage.setItem(backupKey, JSON.stringify(state));
      state.lastBackupKey = backupKey;
    } catch {
      return '无法写入本地备份，已取消应用远端数据';
    }

    const assign = <K extends keyof AppState>(key: K, value: unknown): void => {
      if (value !== undefined) state[key] = value as AppState[K];
    };
    assign('datasetId', snapshot.datasetId);
    assign('createdAt', snapshot.createdAt);
    assign('profile', r.profile);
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
    assign('tdeeAdoption', r.tdeeAdoption);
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
    schedulePersist();
    return null;
  },

  /** 读取最近一次自动备份，用于误操作恢复。 */
  latestBackup(): { key: string; state: AppState } | null {
    if (!state.lastBackupKey) return null;
    try {
      const raw = localStorage.getItem(state.lastBackupKey);
      if (!raw) return null;
      return { key: state.lastBackupKey, state: JSON.parse(raw) as AppState };
    } catch {
      return null;
    }
  },

  restoreBackup(): string | null {
    const backup = transferSlice.latestBackup();
    if (!backup) return '没有可恢复的备份';
    Object.assign(state, backup.state);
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
   * - 清掉：训练、体重、饮食、饮水记录、计划项、周目标、示例标记
   */
  wipeLocal(): void {
    state.sessions = [];
    state.weights = [];
    state.foods = [];
    state.water = [];
    state.occurrences = [];
    state.weekGoals = [];
    state.bodyGoalGrams = null;
    state.demoMode = false;
    state.onboarded = true;
    schedulePersist();
  },
};
