import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson, stableHash } from '../domain/transfer';

/**
 * appStore 的导入/备份路径集成测试。
 *
 * 为什么单独做这个文件：视图层与 appStore 在单测里是 0% 覆盖
 * （依赖 DOM/IndexedDB/Vue 响应式），但"备份写了却找不回来"这类缺陷
 * 恰恰最容易在这里滋生——它不是纯函数，测不到就永远发现不了。
 *
 * 这里用最小 mock 把 node 环境撑起来：
 *   - localStorage：内存实现
 *   - indexedDB：故意让它不可用，强制走 localStorage 回落
 *   - window.setTimeout：直接用 Node 的
 *
 * 只测 applyImportPreview 这一条关键路径，不追求整体覆盖。
 */

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
    _map: map,
  };
}

let storage: ReturnType<typeof memoryStorage>;

beforeEach(() => {
  vi.resetModules();
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  // 强制 IndexedDB 不可用，走 localStorage 回落路径。
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('window', { setTimeout, clearTimeout });
});

afterEach(async () => {
  try {
    // resetModules 不会取消上一份 store 的 120 ms 防抖写入。趁它仍拥有自己的
    // 存储时排空队列，否则旧快照会在下一用例初始化期间写进新的 localStorage。
    const { store } = await import('./appStore');
    expect(await store.flushPending()).toBe(true);
    expect((await import('./runtime')).saveTimer).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

/** 造一份最小但合法的导出信封（含真实 checksum，替换模式要求校验和一致）。 */
function envelope(datasetId: string, sessionId: string, opts: { omitGoals?: boolean } = {}): string {
  const body = {
    format: 'lianji-export',
    schemaVersion: 1,
    exportedAt: '2026-10-25T00:00:00.000Z',
    datasetId,
    dataset: { createdAt: '2026-01-01T00:00:00.000Z', appStateVersion: 2, accountingTimezone: 'Asia/Shanghai' },
    records: {
      profile: {
        name: '测试',
        experience: 'intermediate',
        equipment: 'gym',
        weeklyTarget: 4,
        heightCm: 175,
        sex: 'male',
        birthYear: 1995,
        activity: 1.5,
        restrictions: [],
        allergies: [],
        restrictionsConfirmed: true,
      },
      sessions: [
        {
          id: sessionId,
          templateId: null,
          dayId: null,
          title: '导入的训练',
          status: 'completed',
          startedAt: '2026-10-24T10:00:00.000Z',
          endedAt: '2026-10-24T11:00:00.000Z',
          businessDate: '2026-10-24',
          restEndsAt: null,
          note: '',
          exercises: [
            {
              id: 'se1',
              exerciseId: 'bb-squat',
              order: 0,
              targetSets: 3,
              repMin: 5,
              repMax: 8,
              restSeconds: 120,
              incrementGrams: 2500,
              sets: [
                {
                  id: 'x1',
                  kind: 'work',
                  status: 'completed',
                  loadGrams: 100000,
                  reps: 5,
                  durationSeconds: null,
                  distanceMeters: null,
                  rpe: null,
                  completedAt: '2026-10-24T10:10:00.000Z',
                },
              ],
            },
          ],
        },
      ],
      weights: [],
      foods: [],
      occurrences: [],
      weekGoals: [],
      customTemplates: [],
      bodyGoalGrams: null,
      targetKcal: null,
      targetProtein: null,
      weeklyGoal: 4,
      activeTemplateId: null,
      activeTemplateSince: null,
      // 旧版导出没有 goals 字段；opts.omitGoals 用来模拟这一情况
      ...(opts.omitGoals ? {} : { goals: [] }),
    },
    contentRefs: [],
  };
  return JSON.stringify({
    ...body,
    checksum: stableHash(canonicalJson(body)),
  });
}

describe('applyImportPreview · 备份指针（HIGH：写了却找不回来）', () => {
  it('replace 模式成功后 lastBackupKey 指向真实存在的备份', async () => {
    const { store } = await import('./appStore');
    const { previewImport } = await import('../domain/transfer');
    await store.init();

    const preview = previewImport(envelope(store.datasetId(), 's_imported'), {
      currentDatasetId: store.datasetId(),
      currentState: store.state,
    });
    expect(preview.ok).toBe(true);

    const err = store.applyImportPreview(preview, 'replace');
    expect(err).toBeNull();

    // 关键断言：备份指针必须非空，且指向的键真实存在
    const key = store.state.lastBackupKey;
    expect(key).not.toBeNull();
    expect(storage.getItem(key!)).not.toBeNull();

    // 且能通过 latestBackup 取回（"恢复到替换前"入口可用）
    const backup = store.latestBackup();
    expect(backup).not.toBeNull();
  });

  it('备份内容包含替换前的数据', async () => {
    const { store } = await import('./appStore');
    const { previewImport } = await import('../domain/transfer');
    await store.init();
    const beforeCount = store.state.sessions.length;

    const preview = previewImport(envelope(store.datasetId(), 's_new'), {
      currentDatasetId: store.datasetId(),
      currentState: store.state,
    });
    store.applyImportPreview(preview, 'replace');

    const backup = store.latestBackup();
    // 显式收窄类型：expect().not.toBeNull() 不会让 TS 认为非空
    if (!backup) throw new Error('备份指针为空：lastBackupKey 被 Object.assign 覆盖了')
    expect(backup.state.sessions.length).toBe(beforeCount);
  });
});

describe('applyImportPreview · 目标不丢失（CRITICAL）', () => {
  it('replace 导入旧版无 goals 的文件时保留本地目标', async () => {
    const { store } = await import('./appStore');
    const { previewImport } = await import('../domain/transfer');
    await store.init();

    // 先设一个本地目标
    store.setGoal({
      kind: 'bodyweight',
      targetGrams: 72000,
      startGrams: 80000,
      targetDate: null,
      createdAt: '2026-10-01T00:00:00.000Z',
    });
    const goalsBefore = store.state.goals.length;
    expect(goalsBefore).toBeGreaterThan(0);

    // 导入一份**没有 goals 字段**的文件（旧版导出即如此）
    // 注意：不能传 goals: []——空数组是文件的明确声明，replace 模式清空属合理行为
    const preview = previewImport(envelope(store.datasetId(), 's_old', { omitGoals: true }), {
      currentDatasetId: store.datasetId(),
      currentState: store.state,
    });
    expect(preview.ok).toBe(true);
    store.applyImportPreview(preview, 'replace');

    // 旧版文件没有 goals，不应把用户已有目标清空
    expect(store.state.goals.length).toBe(goalsBefore);
  });

  it('merge 模式不会丢弃本地目标', async () => {
    const { store } = await import('./appStore');
    const { previewImport } = await import('../domain/transfer');
    await store.init();

    store.setGoal({
      kind: 'frequency',
      perWeek: 4,
      createdAt: '2026-10-01T00:00:00.000Z',
    });
    const before = store.state.goals.length;

    const preview = previewImport(envelope(store.datasetId(), 's_merge'), {
      currentDatasetId: store.datasetId(),
      currentState: store.state,
    });
    store.applyImportPreview(preview, 'merge');

    expect(store.state.goals.length).toBeGreaterThanOrEqual(before);
  });
});




describe('整份数据写入回滚', () => {
  it('清空失败恢复原引用和代次；重试保存不会偷偷清空', async () => {
    const { store } = await import('./appStore');
    await store.init();
    await store.flush();
    const original = store.state.sessions;
    const before = store.generation.value;
    const epoch = store.dataEpoch.value;
    const set = storage.setItem;
    storage.setItem = () => { throw new Error('full'); };
    const result = await store.commitTransfer(store.wipeLocal);
    expect(result.ok).toBe(false);
    expect(store.state.sessions).toBe(original);
    expect(store.generation.value).toBe(before);
    expect(store.dataEpoch.value).toBe(epoch);
    storage.setItem = set;
    expect(await store.flush()).toBe(true);
    await store.init();
    expect(store.state.sessions).toEqual(original);
  });

  it('旧文件缺必需数据块时不允许替换；坏备份不再暴露为可恢复项', async () => {
    const { store } = await import('./appStore');
    await store.init();
    const before = store.state.sessions;
    expect(store.state.lastBackupKey).toBeNull();
    const partial = JSON.parse(envelope(store.datasetId(), 's_incomplete'));
    delete partial.records.weights;
    const preview = store.previewImportJson(JSON.stringify(partial));
    expect(store.applyImportPreview(preview, 'replace')).toMatch(/缺少/);
    expect(store.state.sessions).toBe(before);
    expect(store.state.lastBackupKey).toBeNull();
    const valid = store.previewImportJson(envelope(store.datasetId(), 's_valid'));
    expect((await store.commitTransfer(() => store.applyImportPreview(valid, 'replace'))).ok).toBe(true);
    storage.setItem(store.state.lastBackupKey!, JSON.stringify({ version: 999 }));
    expect(store.latestBackup()).toBeNull();
    expect(store.restoreBackup()).toMatch(/没有可恢复/);
    expect(store.state.sessions[0]?.id).toBe('s_valid');
  });

  it('同一轮写入互斥，失败时不会用旧备份覆盖等待期间录入的新记录', async () => {
    const { store } = await import('./appStore');
    await store.init();
    await store.flush();
    const before = store.state.sessions[0]!;
    const set = storage.setItem;
    storage.setItem = () => { throw new Error('full'); };
    const first = store.commitTransfer(store.wipeLocal);
    const second = store.commitTransfer(store.wipeLocal);
    store.createSession({ ...before, id: 'new' });
    expect(await second).toMatchObject({ ok: false });
    expect(await first).toMatchObject({ ok: false, error: expect.stringContaining('另有新修改') });
    expect(store.state.sessions.map((s) => s.id)).toEqual(['new']);
    storage.setItem = set;
    await store.flush();
  });
});

it('清空保存失败不得删除复盘；成功退出示例后不能继续用示例身体数据估算', async () => {
  const { store } = await import('./appStore');
  const { KEYS } = await import('./storageKeys');
  await store.init();
  store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: true, bodyGoalKg: 72 });
  await store.flush();
  const k = KEYS.coachReviews + store.datasetId();
  storage.setItem(k, 'review');
  const set = storage.setItem;
  let result;
  try {
    storage.setItem = () => { throw new Error('quota'); };
    result = await store.commitTransfer(store.wipeLocal);
  } finally {
    storage.setItem = set;
  }
  expect(result.ok).toBe(false);
  expect(storage.getItem(k)).toBe('review');
  expect(store.state.profile.heightCm).toBe(176);
  expect((await store.commitTransfer(store.wipeLocal)).ok).toBe(true);
  await store.init();
  expect(storage.getItem(k)).toBeNull();
  expect(store.state).toMatchObject({
    demoMode: false, bodyGoalGrams: 72000, sessions: [], weights: [], foods: [],
    goals: [{ kind: 'bodyweight', startGrams: null, targetGrams: 72000 }],
    profile: { heightCm: null, sex: null, activity: null, birthYear: null },
  });
});

it('清空个人日记时保留个人档案与体重目标，但不保留已删除的起始体重', async () => {
  const { store } = await import('./appStore');
  await store.init();
  store.completeOnboarding({ templateId: '', weeklyGoal: 0, keepDemoData: false });
  store.updateProfile({ heightCm: 165, sex: 'female' });
  store.setGoal({ kind: 'bodyweight', targetGrams: 63000, startGrams: 69000, targetDate: null, createdAt: store.state.createdAt });
  expect((await store.commitTransfer(store.wipeLocal)).ok).toBe(true);
  await store.init();
  expect(store.state).toMatchObject({
    bodyGoalGrams: 63000, goals: [{ targetGrams: 63000, startGrams: null }],
    profile: { heightCm: 165, sex: 'female' },
  });
});

it('清空本机后立即按当前模板重建本周排期，且与刷新后一致；dataEpoch 递增', async () => {
  // 默认模板的 4 个训练日是周一到周四；不固定时间的话周五到周日运行会没有本周剩余排课。
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00'));
  try {
    const { store } = await import('./appStore');
    const { businessDate, weekStartOf } = await import('../domain/units');
    await store.init();
    const templateId = store.state.activeTemplateId!;
    expect(templateId).toBeTruthy();
    store.completeOnboarding({ templateId, weeklyGoal: 2, keepDemoData: false });
    await store.flush();
    const thisWeek = weekStartOf(businessDate());
    const before = store.state.occurrences.length;
    expect(before).toBeGreaterThan(0);
    const epoch = store.dataEpoch.value;
    expect((await store.commitTransfer(store.wipeLocal)).ok).toBe(true);
    const immediate = store.state.occurrences
      .filter((o) => o.weekStart === thisWeek && o.disposition === 'scheduled').map((o) => o.id);
    expect(immediate.length).toBeGreaterThan(0);
    expect(store.goalForWeek(thisWeek)).not.toBeNull();
    expect(store.state.activeTemplateId).toBe(templateId);
    expect(store.state.sessions).toEqual([]);
    expect(store.dataEpoch.value).toBe(epoch + 1);
    const snapshot = JSON.stringify(store.state.occurrences);
    await store.init();
    expect(JSON.stringify(store.state.occurrences)).toBe(snapshot);
  } finally {
    vi.useRealTimers();
  }
});

it('校验和不匹配的备份不能替换本机数据，只允许合并', async () => {
  const { store } = await import('./appStore');
  const { previewImport, buildExport } = await import('../domain/transfer');
  await store.init();
  await store.flush();
  const beforeSessions = store.state.sessions;
  const beforeProfile = store.state.profile;
  const exported = buildExport({ ...store.state, sessions: [] }, store.datasetId());
  const tampered = JSON.parse(JSON.stringify(exported)) as Record<string, unknown>;
  tampered.checksum = 'deadbeef';
  const preview = previewImport(JSON.stringify(tampered), {
    currentDatasetId: store.datasetId(),
    currentState: store.state,
  });
  expect(preview.ok).toBe(true);
  expect(store.applyImportPreview(preview, 'replace')).toMatch(/校验和/);
  expect(store.state.sessions).toBe(beforeSessions);
  expect(store.state.profile).toBe(beforeProfile);
  expect(store.state.lastBackupKey).toBeNull();
  // 合并模式仍可继续使用（同 ID 保留本地，不覆盖）
  expect(store.applyImportPreview(preview, 'merge')).toBeNull();
  expect(store.state.sessions.map((s) => s.id)).toEqual(beforeSessions.map((s) => s.id));
  expect(store.state.profile).toBe(beforeProfile);
});
