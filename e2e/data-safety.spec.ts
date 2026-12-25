import { expect, test, type Page } from '@playwright/test';
import type { Session } from '../src/domain/types';
import { goSeg, goTab, openDataPage, readState, resetApp, startWorkoutFromToday, withChecksum } from './helpers';

async function idbState(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('lianji', 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction('state', 'readonly').objectStore('state').get('app');
      get.onsuccess = () => { db.close(); resolve(get.result as Record<string, unknown> ?? null); };
      get.onerror = () => { db.close(); reject(get.error); };
    };
  }));
}

async function blockAppWrites(page: Page): Promise<void> {
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    const tx = IDBDatabase.prototype.transaction;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lianji.v2.state') throw new DOMException('full', 'QuotaExceededError');
      return set.call(this, key, value);
    };
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof tx>) {
      if (args[1] === 'readwrite') throw new DOMException('full', 'QuotaExceededError');
      return tx.apply(this, args);
    };
    Object.defineProperty(window, '__restorePersistence', { configurable: true, value: () => {
      Storage.prototype.setItem = set; IDBDatabase.prototype.transaction = tx;
    } });
  });
}

test('保存真实写入IndexedDB，移除LS副本后仍能恢复', async ({ page }) => {
  await resetApp(page);
  const before = await readState(page);
  expect((await idbState(page))?.datasetId).toBe(before?.datasetId);
  await page.evaluate(() => localStorage.removeItem('lianji.v2.state'));
  await page.reload();
  await expect(page.locator('.tabbar')).toBeVisible();
  expect((await idbState(page))?.datasetId).toBe(before?.datasetId);
  await expect(page.locator('.onb')).toHaveCount(0);
});

test('双存储写失败时录组不报成功，输入保留并可重试', async ({ page }) => {
  await resetApp(page);
  // 从今日页直接开始：训练页点过去的日卡片会先弹"补做/加练"，那是另一条路径
  await startWorkoutFromToday(page);
  await expect(page.locator('.set:not(.set--warmup) .set__input').first()).toBeVisible({ timeout: 10_000 });
  await page.locator('.set:not(.set--warmup) .set__input').nth(0).fill('100');
  await page.locator('.set:not(.set--warmup) .set__input').nth(1).fill('5');
  await blockAppWrites(page);
  await page.locator('.set:not(.set--warmup) .set__check').first().click();
  await expect(page.locator('.save-error')).toContainText('保存失败');
  await expect(page.locator('.set:not(.set--warmup) .set__input').first()).toHaveValue('100');
  const savedToast = page.locator('.toast', { hasText: /已保存本组|新的最大负荷|同负荷新纪录|估算 1RM 新高/ });
  await expect(savedToast).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { __restorePersistence: () => void }).__restorePersistence());
  await page.locator('.set:not(.set--warmup) .set__check').first().click();
  await expect(savedToast).toBeVisible();
  const stored = await idbState(page);
  const sessions = stored?.sessions as {
    status: string;
    exercises: { sets: { kind: string; status: string; loadGrams: number }[] }[];
  }[];
  // sets[0] 现在是热身组，取第一个工作组来断言用户输入被保留
  const work = sessions
    .find((s) => s.status === 'active')
    ?.exercises[0]?.sets.find((x) => x.kind === 'work');
  expect(work?.loadGrams).toBe(100000);
});

test('未来版本启动阻塞，原始记录不被种子覆盖', async ({ page }) => {
  await resetApp(page);
  const raw = await page.evaluate(async () => {
    const state = JSON.parse(localStorage.getItem('lianji.v2.state')!) as Record<string, unknown>;
    state.version = 999;
    const value = JSON.stringify(state);
    localStorage.setItem('lianji.v2.state', value);
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onsuccess = () => {
        const db = req.result, tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(state, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
    return value;
  });
  await page.reload();
  await expect(page.locator('.boot-error')).toContainText('不支持的版本');
  await expect(page.locator('.tabbar')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('lianji.v2.state'))).toBe(raw);
  expect((await idbState(page))?.version).toBe(999);
});

async function corruptLocalTemplates(page: Page): Promise<Record<string, unknown>> {
  const before = await readState(page);
  await page.evaluate(async (backup) => {
    const state = JSON.parse(localStorage.getItem('lianji.v2.state')!) as Record<string, unknown>;
    state.customTemplates = [{ id: 'broken', title: '坏模板', version: 1, daysPerWeek: 1, days: null }];
    localStorage.setItem('lianji.v2.state', JSON.stringify(state));
    localStorage.setItem('lianji.backup.1000', JSON.stringify(backup));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onsuccess = () => {
        const db = req.result, tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(state, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, before);
  return before!;
}

test('本地自定义模板损坏时错误页提供下载原始数据与从备份恢复', async ({ page }) => {
  await resetApp(page);
  const before = await corruptLocalTemplates(page);
  await page.reload();
  await expect(page.locator('.boot-error')).toContainText('本地自定义计划模板损坏');
  await expect(page.locator('.tabbar')).toHaveCount(0);

  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载原始数据' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/^myfit-raw-state-\d{4}-\d{2}-\d{2}\.json$/);

  await page.getByRole('button', { name: '从自动备份恢复' }).click();
  await expect(page.locator('.boot-error')).toHaveCount(0);
  await expect(page.locator('.tabbar')).toBeVisible();
  const recovered = await readState(page);
  expect(recovered?.datasetId).toBe(before.datasetId);
  expect(recovered?.customTemplates).toEqual([]);
  expect(recovered?.onboarded).toBe(true);
});

test('本地自定义模板损坏且无可用备份时可确认清空并重新进入引导', async ({ page }) => {
  await resetApp(page);
  const before = await corruptLocalTemplates(page);
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.includes('.backup.')) localStorage.removeItem(key);
    }
  });
  expect(before.customTemplates).toEqual([]);
  await page.reload();
  await expect(page.locator('.boot-error')).toContainText('本地自定义计划模板损坏');
  await page.getByRole('button', { name: '从自动备份恢复' }).click();
  await expect(page.locator('.boot-error')).toContainText('没有找到可用的自动备份');

  await page.getByRole('button', { name: '清空本机数据', exact: true }).click();
  await page.getByRole('button', { name: '确认清空并重新开始' }).click();
  await expect(page.locator('.onb')).toBeVisible();
  await expect(page.locator('.boot-error')).toHaveCount(0);
  const reset = await readState(page);
  expect(reset?.onboarded).toBe(false);
  expect(reset?.demoMode).toBe(true);
  expect(reset?.customTemplates).toEqual([]);
});

async function configureSync(page: Page): Promise<void> {
  await openDataPage(page);
  await page.locator('.syn input').nth(0).fill('http://sync.test');
  await page.locator('.syn input').nth(1).fill('test-token');
}

test('首次连接已有远端必须选择，确认之前不覆盖本地', async ({ page }) => {
  await resetApp(page);
  const original = await readState(page);
  const keys = ['profile', 'sessions', 'weights', 'foods', 'occurrences', 'weekGoals', 'customTemplates',
    'bodyGoalGrams', 'targetKcal', 'targetProtein', 'weeklyGoal', 'activeTemplateId', 'activeTemplateSince'];
  const records = Object.fromEntries(keys.map(k => [k, original?.[k]]));
  records.profile = { ...records.profile as Record<string, unknown>, name: '远端选择后的名字' };
  const remote = { schemaVersion: 1, ruleVersion: 1, datasetId: original?.datasetId,
    createdAt: original?.createdAt, accountingTimezone: 'Asia/Shanghai', records };
  let puts = 0;
  await page.route('http://sync.test/api/**', async route => {
    if (route.request().method() === 'PUT') puts += 1;
    const health = route.request().url().endsWith('/health');
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { ETag: '"1"' },
      body: JSON.stringify(health ? { ok: true, apiVersion: 1 } : remote) });
  });
  await configureSync(page);
  await page.getByRole('button', { name: '立即同步' }).click();
  await expect(page.locator('.syn__conflict')).toBeVisible();
  expect((await readState(page))?.profile).toEqual(original?.profile);
  expect(puts).toBe(0);
  await page.getByRole('button', { name: '保留远端', exact: true }).click();
  await expect(page.locator('.syn__msg')).toContainText('已用远端版本');
  expect(((await idbState(page))?.profile as { name: string }).name).toBe('远端选择后的名字');
});

test('已同步远端被删除后不复活，只有独立确认才可重建', async ({ page }) => {
  await resetApp(page);
  await page.evaluate(() => localStorage.setItem('lianji.sync.state', JSON.stringify({
    generation: 3, ackedGeneration: 3, remoteRevision: 7, lastSyncedHash: 'known-baseline', serviceEndpoint: 'http://sync.test',
  })));
  let puts = 0;
  await page.route('http://sync.test/api/**', async route => {
    const health = route.request().url().endsWith('/health');
    if (route.request().method() === 'PUT') {
      puts += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ revision: 1 }) });
    } else await route.fulfill({ status: health ? 200 : 404, contentType: 'application/json',
      body: JSON.stringify(health ? { ok: true, apiVersion: 1 } : { error: { code: 'DATASET_EMPTY' } }) });
  });
  await configureSync(page);
  await page.getByRole('button', { name: '立即同步' }).click();
  await expect(page.locator('.syn__msg')).toContainText('已停止上传');
  expect(puts).toBe(0);
  await expect(page.getByRole('button', { name: '重新建立远端', exact: true })).toBeDisabled();
  await page.locator('.syn__cleared input').check();
  await page.getByRole('button', { name: '重新建立远端', exact: true }).click();
  await expect(page.locator('.syn__msg')).toContainText('已上传');
  expect(puts).toBe(1);
});

test('普通404不触发初始化上传', async ({ page }) => {
  await resetApp(page); let puts = 0;
  await page.route('http://sync.test/api/**', async route => {
    if (route.request().method() === 'PUT') puts += 1;
    const health = route.request().url().endsWith('/health');
    await route.fulfill({ status: health ? 200 : 404, contentType: 'application/json',
      body: JSON.stringify(health ? { ok: true, apiVersion: 1 } : { error: { code: 'NOT_FOUND' } }) });
  });
  await configureSync(page); await page.getByRole('button', { name: '立即同步' }).click();
  await expect(page.locator('.syn__msg')).toContainText('未知错误'); expect(puts).toBe(0);
});

test('编辑过的内置模板按新组数执行，复制的自建模板可启用', async ({ page }) => {
  // 周一，上肢 A 未过期；计划页会把当日课程排在首位，按课名选择而非按顺序猜。
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00+08:00'));
  await resetApp(page); await goTab(page, '训练');
  await page.getByRole('button', { name: '编辑', exact: true }).first().click();
  await page.locator('.editor .ex__input').first().fill('5');
  await page.getByRole('button', { name: '保存为新版本' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page.locator('.editor')).toHaveCount(0);
  const editedDay = page.locator('.day', { hasText: '上肢 A · 水平推拉' });
  await editedDay.click();
  await expect(page.locator('.live__name h2')).toHaveText('杠铃卧推');
  await expect(page.locator('.set:not(.set--warmup) .set__check')).toHaveCount(5);
  // 只返回会保留原场次，不能用继续旧会话冒充从副本新开一场。
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('button', { name: '放弃这场训练' }).click();
  await page.getByRole('button', { name: '确认放弃' }).click();
  await expect(page.locator('.live')).toHaveCount(0);
  await page.locator('.tpl-wrap:has(.tpl.is-on)').getByRole('button', { name: '复制', exact: true }).click();
  await expect(page.locator('.editor')).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  const copy = page.locator('.tpl', { hasText: '副本' }).first();
  await copy.click();
  await expect(page.locator('.template__sub')).toBeVisible();
  await expect(copy).toHaveClass(/is-on/);
  await editedDay.click();
  await expect(page.locator('.live__name h2')).toHaveText('杠铃卧推');
  await expect(page.locator('.set:not(.set--warmup) .set__check')).toHaveCount(5);
  await expect.poll(async () => {
    const state = await idbState(page);
    const active = (state?.sessions as Session[]).filter((s) => s.status === 'active');
    return { id: state?.activeTemplateId, sessions: active.map((s) => s.templateId) };
  }).toEqual({ id: expect.stringMatching(/^tpl_/), sessions: [expect.stringMatching(/^tpl_/)] });
  const state = await idbState(page);
  const live = (state?.sessions as Session[]).find((s) => s.status === 'active');
  expect(live?.templateId).toBe(state?.activeTemplateId);
});

test('上传期间新增本地变更，旧响应不能确认新generation', async ({ page }) => {
  await resetApp(page);
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('http://sync.test/api/**', async route => {
    if (route.request().method() === 'PUT') {
      entered(); await gate;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ revision: 1 }) });
    } else {
      const health = route.request().url().endsWith('/health');
      await route.fulfill({ status: health ? 200 : 404, contentType: 'application/json',
        body: JSON.stringify(health ? { ok: true, apiVersion: 1 } : { error: { code: 'DATASET_EMPTY' } }) });
    }
  });
  await configureSync(page);
  await page.getByRole('button', { name: '立即同步' }).click();
  await waiting;
  await goTab(page, '我的'); await goSeg(page, '设置');
  // 设置段现在有两个数字输入（每周目标 + 饮水目标），必须按 max 区分
  await page.locator('.me input[type=number][max="7"]').fill('6');
  await page.locator('.me input[type=number][max="7"]').dispatchEvent('change');
  await expect.poll(async () => (await readState(page))?.weeklyGoal).toBe(6);
  release();
  await expect.poll(async () => page.evaluate(() => {
    const checkpoint = JSON.parse(localStorage.getItem('lianji.sync.state') ?? '{}') as { remoteRevision?: number };
    return checkpoint.remoteRevision;
  })).toBe(1);
  const checkpoint = await page.evaluate(() => JSON.parse(localStorage.getItem('lianji.sync.state')!) as { generation: number; ackedGeneration: number });
  expect(checkpoint.generation).toBeGreaterThan(checkpoint.ackedGeneration);
});

test('换文件需重新确认；替换或恢复落盘失败，保留原记录且可重试', async ({ page }) => {
  await resetApp(page);
  await openDataPage(page);
  const before = (await readState(page))!;
  const count = (before.sessions as Session[]).length;
  const upload = (name: string) => page.setInputFiles('input[type=file]', {
    name: name + '.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(withChecksum({
      format: 'lianji-export', schemaVersion: 1, exportedAt: before.createdAt, datasetId: before.datasetId,
      dataset: { createdAt: before.createdAt, appStateVersion: 2, accountingTimezone: 'Asia/Shanghai' },
      records: {
        profile: { ...before.profile as object, name, weeklyTarget: 0 },
        sessions: [], weights: [], foods: [], water: [], occurrences: [], weekGoals: [], customTemplates: [],
        activeTemplateId: null, activeTemplateSince: null, weeklyGoal: 0,
        bodyGoalGrams: null, targetKcal: null, targetProtein: null, goals: [],
      }, contentRefs: [],
    }))),
  });
  const submit = page.getByRole('button', { name: '确认替换', exact: true });
  const confirm = page.locator('.credit__box');
  const restore = page.getByRole('button', { name: '恢复到替换前' });
  const displayed = page.locator('.data__grid .data__num').first();
  const unblock = () => page.evaluate(() =>
    (window as unknown as { __restorePersistence: () => void }).__restorePersistence());

  await upload('第一份');
  await page.getByRole('button', { name: '替换', exact: true }).click();
  await confirm.check();
  await upload('第二份');
  await expect(page.locator('.upload__box')).toContainText('第二份.json');
  await expect(page.locator('.preview')).toBeVisible();
  await page.getByRole('button', { name: '替换', exact: true }).click();
  await expect(submit).toBeDisabled();
  await confirm.check();

  await blockAppWrites(page);
  await submit.click();
  await expect(page.locator('.save-error')).toContainText('保存失败');
  await expect(displayed).toHaveText(String(count));
  await expect(page.locator('.toast', { hasText: '已替换' })).toHaveCount(0);
  await expect(submit).toBeEnabled();
  expect((await idbState(page))?.sessions).toEqual(before.sessions);

  await unblock();
  await submit.click();
  await expect(restore).toBeVisible();
  await expect.poll(async () => (await idbState(page))?.sessions).toEqual([]);
  await page.reload();
  await expect(displayed).toHaveText('0');
  expect(await readState(page)).toMatchObject({
    datasetId: before.datasetId, profile: { name: '第二份', weeklyTarget: 0 },
    activeTemplateId: null, weeklyGoal: 0, bodyGoalGrams: null, targetKcal: null, targetProtein: null,
  });

  await blockAppWrites(page);
  await restore.click();
  await expect(page.locator('.save-error')).toContainText('保存失败');
  await expect(displayed).toHaveText('0');
  await expect(restore).toBeVisible();
  await expect(page.locator('.toast', { hasText: '已恢复' })).toHaveCount(0);
  await unblock();
  await restore.click();
  await expect.poll(async () => (await idbState(page))?.sessions).toEqual(before.sessions);
  await page.reload();
  await expect(displayed).toHaveText(String(count));
  const after = (await readState(page))!;
  for (const key of ['sessions', 'weights', 'foods', 'profile', 'reminders', 'water', 'goals', 'datasetId']) {
    expect(after[key]).toEqual(before[key]);
  }
});

test('清空退出示例；导回示例备份不能合并为个人记录，替换、回退和重启保留各自标记', async ({ page }) => {
  await resetApp(page);
  await openDataPage(page);
  const before = (await readState(page))!;
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载备份文件' }).click();
  const stream = await (await downloaded).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  expect(JSON.parse(buffer.toString()).records.demoMode).toBe(true);

  await page.getByRole('button', { name: '清空本机数据' }).click();
  await expect(page.locator('.sheet__panel')).toContainText('将退出示例模式');
  await page.getByRole('button', { name: '确认清空' }).click();
  await expect.poll(() => idbState(page)).toMatchObject({
    demoMode: false, sessions: [], profile: { heightCm: null, activity: null },
  });
  await page.setInputFiles('input[type=file]', { name: 'demo.json', mimeType: 'application/json', buffer });
  await expect(page.locator('.issues--warn', { hasText: '不能与当前记录合并' })).toBeVisible();
  await expect(page.getByRole('button', { name: '确认合并导入' })).toBeDisabled();
  await page.getByRole('button', { name: '替换', exact: true }).click();
  await page.locator('.credit__box').check();
  await page.getByRole('button', { name: '确认替换', exact: true }).click();
  await expect.poll(() => idbState(page)).toMatchObject({ demoMode: true, sessions: before.sessions });
  await page.reload();
  await expect(page.locator('.demo-banner')).toBeVisible();
  await page.getByRole('button', { name: '恢复到替换前' }).click();
  await expect.poll(() => idbState(page)).toMatchObject({ demoMode: false, sessions: [] });
  await page.reload();
  await expect(page.locator('.data__count')).toBeVisible();
  await expect(page.locator('.demo-banner')).toHaveCount(0);
});

test('切换同步配置须重新选择；取回副本落盘失败不会替换本机或丢失副本', async ({ page }) => {
  await resetApp(page);
  const before = (await readState(page))!;
  const count = (before.sessions as Session[]).length;
  const remote = { schemaVersion: 1, ruleVersion: 1, datasetId: before.datasetId,
    createdAt: before.createdAt, accountingTimezone: 'Asia/Shanghai', records: {
      profile: before.profile, sessions: [], weights: [], foods: [], occurrences: [], weekGoals: [],
      customTemplates: [], activeTemplateId: null, activeTemplateSince: null, weeklyGoal: 3,
      bodyGoalGrams: null, targetKcal: null, targetProtein: null,
    } };
  await page.route('http://sync.test/api/**', async route => {
    const health = route.request().url().endsWith('/health');
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { ETag: '"1"' },
      body: JSON.stringify(health ? { ok: true, apiVersion: 1 } : remote) });
  });
  await configureSync(page);
  await page.getByRole('button', { name: '立即同步' }).click();
  await expect(page.locator('.syn__conflict')).toBeVisible();
  await page.locator('.syn input').nth(0).fill('http://other.test');
  await expect(page.locator('.syn__conflict')).toHaveCount(0);

  const restore = page.getByRole('button', { name: '取回远端版本' }).first();
  const displayed = page.locator('.data__grid .data__num').first();
  await blockAppWrites(page);
  await restore.click();
  await expect(page.locator('.save-error')).toContainText('保存失败');
  await expect(displayed).toHaveText(String(count));
  expect((await idbState(page))?.sessions).toEqual(before.sessions);
  await page.evaluate(() => (window as unknown as { __restorePersistence: () => void }).__restorePersistence());
  await restore.click();
  await expect(page.locator('.syn__msg')).toContainText('已取回');
  await expect.poll(async () => (await idbState(page))?.sessions).toEqual([]);
  await page.reload();
  await expect(displayed).toHaveText('0');
});
