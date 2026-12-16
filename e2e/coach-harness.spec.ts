import { expect, test, type Page } from '@playwright/test';
import { expectReady, goTab, readState, resetApp, startWorkoutFromToday } from './helpers';

type Trace = { calls: string[]; creates: number; destroyed: number; languages: string[] };
const trace = (page: Page) => page.evaluate(() => (window as typeof window & { coachTrace: Trace }).coachTrace);

const draft = {
  kind: 'training', title: '周末力量练习', text: '模拟端侧模型测试：先排两天，间隔恢复。还可以继续修改。',
  days: [
    { weekday: 2, name: '推与核心', movements: [{ id: 'pushup', sets: 2, low: 6, high: 8, rest: 90 }] },
    { weekday: 6, name: '臀腿', movements: [{ id: 'glute-bridge', sets: 2, low: 8, high: 10, rest: 60 }] },
  ],
};

async function simulate(page: Page, outputs: unknown[], status = 'available', options: { holdFirst?: boolean; hangProbe?: boolean } = {}) {
  await page.addInitScript(({ list, state, holdFirst, hangProbe }) => {
    const log: Trace = { calls: [], creates: 0, destroyed: 0, languages: [] };
    Object.assign(window, { coachTrace: log });
    Object.defineProperty(window, 'LanguageModel', { configurable: true, value: {
      availability: async (options: { expectedInputs: { languages: string[] }[] }) => {
        log.languages.push(...options.expectedInputs[0]!.languages);
        if (hangProbe) return await new Promise<string>(() => {});
        return state;
      },
      create: async () => {
        log.creates++;
        return {
          prompt: async (raw: string) => {
            log.calls.push(raw);
            const reply = JSON.stringify(list.shift());
            if (holdFirst && log.calls.length === 1) {
              return await new Promise<string | undefined>(resolve => {
                Object.assign(window, { releaseCoachTestReply: () => resolve(reply) });
              });
            }
            return reply;
          },
          destroy: () => log.destroyed++,
        };
      },
    } });
  }, { list: outputs, state: status, ...options });
}

async function prepare(page: Page, dark = false, priorWeek = false) {
  await page.setViewportSize({ width: dark ? 320 : 390, height: dark ? 720 : 844 });
  await page.clock.setFixedTime(new Date('2026-12-16T10:00:00+08:00'));
  await resetApp(page);
  await page.evaluate(async ({ night, priorWeek }) => {
    const key = 'lianji.v2.state';
    const s = JSON.parse(localStorage.getItem(key)!);
    Object.assign(s.profile, {
      name: 'PRIVATE-FIXTURE-NAME', heightCm: 175, sex: 'male', birthYear: 1995, activity: 1.375, equipment: 'home',
    });
    Object.assign(s, {
      demoMode: false, activeTemplateId: null, activeTemplateSince: null, occurrences: [], weekGoals: [],
      targetKcal: 2200, targetProtein: 90, customTemplates: [], bodyGoalGrams: null,
      weights: [{ id: 'private-w', grams: 70000, date: '2026-12-15', note: 'PRIVATE-FIXTURE-WEIGHT' }],
      sessions: [],
      foods: ['manual','plan'].map((source, i) => ({
        id: 'private-f-' + i, source, label: 'PRIVATE-FIXTURE-MEAL', slot: i ? 'breakfast' : 'lunch',
        date: '2026-12-15', createdAt: '2026-12-15T03:00:00Z', kcal: i ? 900 : 480, protein: i ? 50 : 24,
      })),
    });
    if (priorWeek) s.foods.push({ ...s.foods[0], id: 'prior-week-f', date: '2026-12-12' });
    localStorage.setItem('lianji.theme', night ? 'dark' : 'light');
    localStorage.setItem(key, JSON.stringify(s));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(s, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });
  }, { night: dark, priorWeek });
  await page.reload();
  await expectReady(page);
  await goTab(page, '教练');
  await expect(page.getByRole('region', { name: '教练工作区' })).toBeVisible();
}

async function capture(page: Page, name: string) {
  const dir = process.env.COACH_CAPTURE;
  const desk = page.locator('.desk');
  const overflows = await desk.evaluate(root => Array.from(root.querySelectorAll('*')).filter(x =>
    x instanceof HTMLElement && !x.matches('.sr-only') && x.offsetWidth > 0 && x.scrollWidth > x.clientWidth + 2 &&
    !['INPUT', 'TEXTAREA', 'SELECT'].includes(x.tagName) && getComputedStyle(x).display !== 'inline',
  ).map(x => x.className));
  expect(overflows).toEqual([]);
  if (dir) {
    await expect(page.locator('.toast')).toHaveCount(0);
    if (name.includes('recap')) await desk.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled', scale: 'css' });
  }
}

async function send(page: Page, value: string) {
  await page.getByRole('textbox', { name: '给教练的消息' }).fill(value);
  await page.getByRole('button', { name: '发送消息' }).click();
}

test('真实环境检测：没有可用中文模型时，清楚标注本机规则，不自动下载', async ({ page }) => {
  await prepare(page);
  const capable = await page.evaluate(async () => {
    const api = (window as typeof window & { LanguageModel?: { availability(input: unknown): Promise<string> } }).LanguageModel;
    const opts = [{ type: 'text', languages: ['zh'] }];
    try { return await api?.availability({ expectedInputs: opts, expectedOutputs: opts }) === 'available'; }
    catch { return false; }
  });
  if (!capable) {
    await expect(page.getByText('中文端侧 AI 不可用')).toBeVisible();
    await expect(page.locator('.composer:visible')).toContainText('本机规则 · 非 AI');
    await capture(page, '01-no-model-390');
  }
});

test('端侧探测无响应时退回可用本机规则，不创建模型或转外部', async ({ page }) => {
  await simulate(page, [], 'available', { hangProbe: true });
  await prepare(page);
  const badge = page.locator('.desk .badge');
  await expect(badge).toHaveAttribute('data-capability', 'probe-timeout');
  await expect(badge).toHaveAttribute('data-destination', 'this-device');
  await expect(page.locator('.composer:visible')).toHaveAttribute('data-mode', 'rule');
  await send(page, '周三练自重，周六休息');
  await expect(page.locator('.proposal:visible')).toContainText('周三');
  expect((await trace(page)).creates).toBe(0);
});

test('设备忽略取消时也销毁会话；迟到回复不能替换新草稿或写入', async ({ page }) => {
  const first = { ...draft, title: '迟到的旧草稿' };
  const next = { ...draft, title: '当前可核对草稿' };
  await simulate(page, [first, next], 'available', { holdFirst: true });
  await prepare(page);
  await expect(page.locator('.composer:visible')).toHaveAttribute('data-mode', 'device');
  await send(page, '周二和周六，自重训练');
  await expect.poll(async () => (await trace(page)).calls.length).toBe(1);
  await page.getByRole('button', { name: '停止生成' }).click();
  await expect.poll(async () => (await trace(page)).destroyed).toBe(1);
  await expect(page.getByRole('button', { name: '核对并编辑计划' })).toHaveCount(0);
  await send(page, '周二和周六，自重训练');
  await expect(page.locator('.proposal:visible')).toContainText(next.title);
  await page.evaluate(() => {
    const release = (window as typeof window & { releaseCoachTestReply?: () => void }).releaseCoachTestReply;
    if (!release) throw new Error('缺少合成迟到回复');
    release();
  });
  await expect(page.locator('.feed')).not.toContainText(first.title);
  await expect(page.locator('.proposal:visible')).toContainText(next.title);
  expect((await readState(page))?.customTemplates).toHaveLength(0);
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  expect((await readState(page))?.customTemplates).toHaveLength(0);
  await page.getByRole('button', { name: '保存为新计划' }).click();
  await expect(page.locator('.proposal:visible')).toContainText('尚未启用');
  expect((await readState(page))?.customTemplates).toMatchObject([{ title: next.title }]);
  expect((await trace(page)).destroyed).toBe(2);
});

test('端侧模型模拟：两轮调整、人工改名、明确保存、刷新后在普通计划列表可见', async ({ page, baseURL }) => {
  const next = { ...draft, title: '双日力量训练', text: '模拟端侧模型测试：已把周六移到周日。现在每周两练，不改变原计划。',
    days: [draft.days[0]!, { ...draft.days[1]!, weekday: 7 }] };
  await simulate(page, [draft, next]);
  const external: string[] = [];
  await page.route('**/*', async r => {
    if (new URL(r.request().url()).origin === new URL(baseURL!).origin) await r.continue();
    else { external.push(r.request().url()); await r.abort(); }
  });
  await prepare(page);
  const before = await readState(page);
  await send(page, '周二、周六，在家做自重训练');
  await expect(page.locator('.proposal')).toContainText('周末力量练习');
  await send(page, '把周六改到周日');
  await expect(page.locator('.proposal')).toContainText('周二、周日');
  await capture(page, '02-simulated-chat-390');
  const model = await trace(page);
  expect(model.creates).toBe(2);
  expect(model.destroyed).toBe(2);
  expect(model.languages.every(lang => lang === 'zh')).toBeTruthy();
  expect(model.calls.join(' ')).not.toContain('PRIVATE-FIXTURE');
  const followup = JSON.parse(model.calls[1]!);
  expect(followup.history).toHaveLength(1);
  expect(followup.context.draft).toHaveLength(2);
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  await capture(page, '03-plan-preview-390');
  await page.getByRole('button', { name: '编辑草稿' }).click();
  await page.getByRole('textbox', { name: '新计划名称' }).fill('自重力量 A');
  await page.getByRole('button', { name: '完成编辑' }).click();
  expect((await readState(page))?.customTemplates).toHaveLength(0);
  await page.getByRole('button', { name: '保存为新计划' }).click();
  await expect(page.locator('.proposal')).toContainText('已保存「自重力量 A」，尚未启用');
  await capture(page, '04-saved-plan-390');
  await page.reload();
  await expectReady(page);
  await goTab(page, '训练');
  const item = page.locator('.tpl', { hasText: '自重力量 A' });
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeVisible();
  await expect(item).not.toHaveClass(/is-on/);
  if (process.env.COACH_CAPTURE) await page.screenshot({ path: process.env.COACH_CAPTURE + '/05-plan-list-390.png', scale: 'css' });
  const after = await readState(page);
  expect(after?.customTemplates).toMatchObject([{ title: '自重力量 A', days: [{ slot: 1 }, { slot: 6 }] }]);
  for (const key of ['sessions','occurrences','activeTemplateId','weekGoals','foods','weights']) {
    expect(after?.[key]).toEqual(before?.[key]);
  }
  expect(external).toEqual([]);
});

test('仅可下载的模型不会被创建：本机规则可追问、修改并防止重复保存', async ({ page }) => {
  await simulate(page, [], 'downloadable');
  await prepare(page, true);
  await capture(page, '06-no-model-dark-320');
  await send(page, '我想训练');
  await expect(page.locator('.feed')).toContainText('哪几天');
  await send(page, '周二和周六，自重训练');
  await send(page, '把周六改到周日');
  await expect(page.locator('.proposal')).toContainText('周二、周日');
  await capture(page, '07-rule-chat-dark-320');
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  await page.getByRole('button', { name: '保存为新计划' }).click();
  await expect(page.locator('.proposal')).toContainText('尚未启用');
  await send(page, '周二和周日，自重训练');
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  await page.getByRole('button', { name: '保存为新计划' }).click();
  await expect(page.locator('.issue')).toContainText('已有相同训练安排');
  expect((await readState(page))?.customTemplates).toHaveLength(1);
  expect((await trace(page)).creates).toBe(0);
});

test('本机规则保留明确休息日：周三练自重，周六休息，只排周三', async ({ page }) => {
  await simulate(page, [], 'unavailable');
  await prepare(page, true);
  await send(page, '周三练自重，周六休息');
  const preview = page.locator('.proposal:visible');
  await expect(preview).toContainText('周三');
  await expect(preview).not.toContainText('周六');
  await expect(page.getByLabel('本轮训练约束')).toContainText('休息 周六');
  await expect.poll(async () => (await trace(page)).creates).toBe(0);
  await capture(page, '11-rule-rest-320');
});

test('模拟 AI 不能在不可练日出草稿；手工编辑和保存也按同一限制', async ({ page }) => {
  const [tue, sat] = draft.days;
  const bad = { ...draft, days: [sat!] };
  const good = { ...draft, days: [{ ...tue!, weekday: 3 }] };
  await simulate(page, [bad, good]);
  await prepare(page);
  await send(page, '我只能周三练，安排一场自重训练。');
  await expect(page.locator('.issue')).toContainText('与已识别的训练日或休息日不符');
  await expect(page.getByRole('button', { name: '核对并编辑计划' })).toHaveCount(0);
  expect((await readState(page))?.customTemplates).toHaveLength(0);
  await capture(page, '12-conflict-390');
  await send(page, '照前面的限制重新安排');
  await expect(page.locator('.proposal:visible')).toContainText('周三');
  expect(JSON.parse((await trace(page)).calls[1]!).context.constraints.allowedDays).toEqual([3]);
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  await expect(page.getByLabel('待保存计划约束')).toContainText('可练 周三');
  await page.getByRole('button', { name: '编辑草稿' }).click();
  const weekday = page.getByRole('combobox', { name: '训练日 1' });
  await weekday.selectOption('6');
  await expect(page.locator('.issue')).toContainText('与已识别的训练日或休息日不符');
  await expect(page.getByRole('button', { name: '保存为新计划' })).toBeDisabled();
  await weekday.selectOption('3');
  await page.getByRole('button', { name: '完成编辑' }).click();
  await capture(page, '13-guarded-preview-390');
  await page.getByRole('button', { name: '保存为新计划' }).click();
  await expect(page.locator('.proposal')).toContainText('尚未启用');
  expect((await readState(page))?.customTemplates).toMatchObject([{ days: [{ slot: 2 }] }]);
});

test('白名单拒绝越权和未知动作；手工导入同样须校验、核对与确认', async ({ page }) => {
  await simulate(page, [{ ...draft, activate: true }]);
  await prepare(page);
  await send(page, '做个训练计划');
  await expect(page.locator('.issue')).toContainText('回复格式不完整');
  await page.getByRole('button', { name: '导入结构化草稿' }).click();
  const input = page.getByRole('textbox', { name: '训练草稿 JSON' });
  await input.fill(JSON.stringify(draft).replace('pushup', 'unknown-exercise'));
  await page.getByRole('button', { name: '校验草稿' }).click();
  await expect(page.locator('.issue')).toContainText('不在可选动作库');
  await input.fill(JSON.stringify(draft));
  await page.getByRole('button', { name: '校验草稿' }).click();
  await expect(page.locator('.feed')).toContainText('结构化导入 · 非 AI');
  expect((await readState(page))?.customTemplates).toHaveLength(0);
});

test('饮食只走本机估算，适用范围和采纳分开；原热量和日记保持不变', async ({ page }) => {
  await simulate(page, [{ kind: 'nutrition', basis: 'protein', text: '模拟端侧模型测试：只重新估算蛋白。' }]);
  await prepare(page);
  const before = await readState(page);
  await page.getByRole('button', { name: '饮食目标', exact: true }).click();
  await send(page, '只调整蛋白目标');
  await page.getByRole('button', { name: '核对目标差异' }).click();
  await expect(page.getByRole('button', { name: '确认更新目标' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /我已成年/ }).check();
  await expect(page.locator('.targets .row').filter({ hasText: '热量（保留）' }))
    .toContainText((before?.targetKcal ?? '未设') + ' → ' + (before?.targetKcal ?? '未设') + ' kcal');
  await expect(page.locator('.targets .row').filter({ hasText: '蛋白' })).toContainText((before?.targetProtein ?? '未设') + ' → ');
  await capture(page, '08-nutrition-preview-390');
  expect((await readState(page))?.targetProtein).toEqual(before?.targetProtein);
  await page.getByRole('button', { name: '确认更新目标' }).click();
  await expect(page.locator('.proposal')).toContainText('已更新每日目标');
  await page.reload();
  await expectReady(page);
  const after = await readState(page);
  expect(after?.targetProtein).not.toEqual(before?.targetProtein);
  expect(after?.targetKcal).toEqual(before?.targetKcal);
  expect(after?.foods).toEqual(before?.foods);
});

test('每次练后读取真实录制完成的场次；饮食实录排除计划，复盘去重并在重载后保留', async ({ page }) => {
  await simulate(page, [
    { kind: 'review', action: 'log-work-sets' },
    { kind: 'review', action: 'check-portions' },
  ]);
  await prepare(page);
  const recap = page.locator('.recaps');
  const training = recap.getByRole('group', { name: '训练复盘周期' });
  const food = recap.getByRole('group', { name: '饮食复盘周期' });
  await page.locator('.desk-nav button', { hasText: '复盘' }).click();
  for (const row of [training, food]) await expect(row.getByRole('button', { name: '关闭' })).toHaveAttribute('aria-pressed', 'true');
  await training.getByRole('button', { name: '每次练后' }).click();
  await expect(recap).toContainText('还没有可复盘');
  await goTab(page, '今日');
  await startWorkoutFromToday(page);
  const first = page.locator('.set:not(.set--warmup)').first();
  await first.locator('.set__input').first().fill('40');
  await first.locator('.set__input').nth(1).fill('6');
  await first.locator('.set__check').click();
  await page.getByRole('button', { name: '结束训练' }).click();
  await page.getByRole('button', { name: '确认结束' }).click();
  await expect(page.locator('.live')).toHaveCount(0);
  await goTab(page, '教练');
  await expect(page.locator('.desk-nav .count')).toHaveText('1');
  await page.locator('.desk-nav button', { hasText: '复盘' }).click();
  await expect(recap).toContainText('1 场 · 1 个工作组');
  expect((await trace(page)).creates).toBe(0);
  await recap.getByRole('button', { name: '用端侧 AI 复盘' }).click();
  await expect(recap.locator('.result')).toContainText('1 场 · 1 个工作组');
  await expect(recap.locator('.result')).toContainText('端侧 AI 选择的建议');
  await capture(page, '09-session-recap-390');
  await food.getByRole('button', { name: '每天' }).click();
  await expect(recap).toContainText('实录 1/1 天 · 1 条');
  await expect(recap).toContainText('未计入：1 条计划');
  await recap.getByRole('button', { name: '用端侧 AI 复盘' }).click();
  await expect(recap.locator('.result')).toContainText('已记录合计 480 kcal，蛋白 24 g。');
  await capture(page, '10-nutrition-recap-390');
  const sent = (await trace(page)).calls;
  expect(sent).toHaveLength(2);
  expect(sent.join('')).not.toContain('PRIVATE-FIXTURE');
  expect(JSON.parse(sent[1]!).context.facts.recordedKcal).toBe(480);
  await page.reload();
  await expectReady(page);
  await goTab(page, '教练');
  await page.locator('.desk-nav button', { hasText: '复盘' }).click();
  await expect(recap.locator('.result')).toContainText('已记录合计 480 kcal，蛋白 24 g。');
  await expect(recap.getByRole('button', { name: '用端侧 AI 复盘' })).toHaveCount(0);
  await food.getByRole('button', { name: '每周' }).click();
  await expect(recap).toContainText('2026-12-07 至 2026-12-13');
  await expect(recap).toContainText('缺少可用记录');
  await food.getByRole('button', { name: '每月' }).click();
  await expect(recap).toContainText('2026-11-01 至 2026-11-30');
  expect((await trace(page)).creates).toBe(0);
});

test('1/7 天饮食实录不接受模拟模型声称 7 天，失败后仍可查看真实本机统计', async ({ page }) => {
  await simulate(page, [{
    kind: 'review', observation: '上周有 7 天饮食记录。', missing: '份量可能未完整。', next: '继续记录。',
  }]);
  await prepare(page, false, true);
  const recap = page.locator('.recaps');
  await page.locator('.desk-nav button', { hasText: '复盘' }).click();
  await recap.getByRole('group', { name: '饮食复盘周期' }).getByRole('button', { name: '每周' }).click();
  await expect(recap).toContainText('实录 1/7 天 · 1 条');
  await recap.getByRole('button', { name: '用端侧 AI 复盘' }).click();
  await expect(recap.getByRole('alert')).toContainText('复盘建议不符合当前实录');
  await expect(recap).not.toContainText('上周有 7 天饮食记录。');
  await expect(recap.locator('.result')).toHaveCount(0);
  await recap.getByRole('button', { name: '查看本机统计' }).click();
  await expect(recap.locator('.result')).toContainText('记录覆盖 1/7 天');
  await expect(recap.locator('.result')).toContainText('本机建议 · 非 AI');
  await capture(page, '14-grounded-recap-390');
});

test('模拟模型若试图同时更新热量，不能违背仅改蛋白的要求或保留旧提案', async ({ page }) => {
  const formula = { kind: 'nutrition', basis: 'formula', text: '合成的两项目标草稿' };
  await simulate(page, [formula, formula]);
  await prepare(page);
  const before = await readState(page);
  await page.getByRole('button', { name: '饮食目标', exact: true }).click();
  await send(page, '估算热量和蛋白');
  await expect(page.getByRole('button', { name: '核对目标差异' })).toBeVisible();
  await send(page, '只调整蛋白目标');
  await expect(page.locator('.issue:visible')).toContainText('没有保留原热量目标');
  await expect(page.getByRole('button', { name: '核对目标差异' })).toHaveCount(0);
  await send(page, '只改热量，蛋白不变');
  await expect(page.locator('.feed:visible')).toContainText('暂不支持只改热量');
  await send(page, '蛋白质先不变，帮我调热量');
  const choice = page.getByRole('group', { name: '选择估算范围' });
  await expect(choice.getByRole('button')).toHaveCount(2);
  await choice.getByRole('button', { name: '只调整蛋白目标' }).click();
  await expect(page.getByRole('textbox', { name: '给教练的消息' })).toHaveValue('只调整蛋白目标');
  await expect(page.getByRole('button', { name: '核对目标差异' })).toHaveCount(0);
  expect((await trace(page)).calls).toHaveLength(2);
  const after = await readState(page);
  expect(after?.targetKcal).toEqual(before?.targetKcal);
  expect(after?.targetProtein).toEqual(before?.targetProtein);
  expect(after?.foods).toEqual(before?.foods);
});

test('取消两项估算再澄清为仅蛋白：迟到的回答不得重开旧草稿，返回重核后才可写入', async ({ page }) => {
  await simulate(page, [
    { kind: 'nutrition', basis: 'formula', text: '迟到的两项建议' },
    { kind: 'nutrition', basis: 'protein', text: '本次只估算蛋白' },
  ], 'available', { holdFirst: true });
  await prepare(page);
  const before = await readState(page);
  await page.getByRole('button', { name: '饮食目标', exact: true }).click();
  await expect(page.locator('.composer:visible')).toHaveAttribute('data-mode', 'device');
  await send(page, '估算热量和蛋白');
  await expect.poll(async () => (await trace(page)).calls.length).toBe(1);
  await page.getByRole('button', { name: '停止生成' }).click();
  await expect.poll(async () => (await trace(page)).destroyed).toBe(1);

  await send(page, '只改一下热量');
  const choices = page.getByRole('group', { name: '选择估算范围' });
  await choices.getByRole('button', { name: '只调整蛋白目标' }).click();
  expect((await trace(page)).calls).toHaveLength(1);
  await expect(page.getByRole('button', { name: '核对目标差异' })).toHaveCount(0);
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.locator('.proposal:visible')).toContainText('只调整蛋白');
  const log = await trace(page);
  expect(log.calls.map(raw => JSON.parse(raw).context.requestedBasis)).toEqual(['formula', 'protein']);
  expect(log.destroyed).toBe(2);
  await page.evaluate(() => {
    const release = (window as typeof window & { releaseCoachTestReply?: () => void }).releaseCoachTestReply;
    if (!release) throw new Error('缺少合成迟到回复');
    release();
  });
  await expect(page.locator('.feed:visible')).not.toContainText('迟到的两项建议');
  await expect(page.locator('.proposal:visible')).toContainText('只调整蛋白');
  const review = page.getByRole('button', { name: '核对目标差异' });
  const eligible = page.getByRole('checkbox', { name: /我已成年/ });
  const confirm = page.getByRole('button', { name: '确认更新目标' });
  await review.click();
  await eligible.check();
  await expect(confirm).toBeVisible();
  await page.getByRole('button', { name: '返回对话' }).click();
  await review.click();
  await expect(eligible).not.toBeChecked();
  await expect(confirm).toHaveCount(0);
  expect((await readState(page))?.targetProtein).toEqual(before?.targetProtein);
  await eligible.check();
  await expect(page.locator('.targets .row').filter({ hasText: '热量（保留）' }))
    .toContainText((before?.targetKcal ?? '未设') + ' → ' + (before?.targetKcal ?? '未设') + ' kcal');
  await confirm.click();
  await expect(page.locator('.proposal:visible')).toContainText('已更新每日目标');
  await page.reload();
  await expectReady(page);
  const after = await readState(page);
  expect(after?.targetKcal).toEqual(before?.targetKcal);
  expect(after?.targetProtein).not.toEqual(before?.targetProtein);
  expect(after?.foods).toEqual(before?.foods);
});
