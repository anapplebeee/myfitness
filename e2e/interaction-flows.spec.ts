import { expect, test } from '@playwright/test';
import { prepare } from './coach-fixture';
import { goSeg, goTab, readState, resetApp } from './helpers';

const startingTime = new Date('2026-12-14T10:00:00+08:00');
const draft = {
  kind: 'training', title: '训练入口验证 · 上下肢',
  text: '本地测试草稿。',
  days: [
    { name: '周二上肢', weekday: 2, movements: [{ id: 'pushup', sets: 3, low: 6, high: 10, rest: 60 }] },
    { name: '周六下肢', weekday: 6, movements: [{ id: 'goblet-squat', sets: 3, low: 8, high: 10, rest: 90 }] },
  ],
};

test('导入后准确定位新模板，可核对日程后显式启用，不自动覆盖', async ({ page }) => {
  await prepare(page, true);
  const before = await readState(page);
  await page.getByRole('button', { name: '导入结构化草稿' }).click();
  await page.getByRole('textbox', { name: '训练草稿 JSON' }).fill(JSON.stringify(draft));
  await page.getByRole('button', { name: '校验草稿' }).click();
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  await page.getByRole('button', { name: '保存为新计划' }).click();
  await expect(page.getByText(/尚未启用/).first()).toBeVisible();
  expect((await readState(page))?.activeTemplateId).toBe(before?.activeTemplateId);
  await page.getByRole('button', { name: '查看新计划' }).click();
  const selected = page.getByRole('region', { name: '刚保存的训练计划' });
  await expect(selected).toContainText(draft.title);
  await expect(selected).toContainText(draft.text);
  await expect(selected).toContainText(/周二.*周六/);
  expect((await readState(page))?.activeTemplateId).toBe(before?.activeTemplateId);
  const activate = selected.getByRole('button', { name: '使用这套计划' });
  // Do not let Playwright auto-scroll the button out from under the tab bar before this assertion.
  await expect.poll(() => activate.evaluate(node => {
    const box = node.getBoundingClientRect();
    const tab = document.querySelector('.tabbar')?.getBoundingClientRect();
    return !!tab && box.top >= 0 && box.bottom <= tab.top &&
      node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  })).toBe(true);
  await activate.click();
  await expect(selected).toContainText('正在使用');
  await expect.poll(async () => (await readState(page))?.activeTemplateId).toMatch(/^tpl_ai_/);
  expect((await readState(page))?.sessions).toEqual(before?.sessions);
});

test('手工导入保留计划说明、动作备注及参考重量；激活刷新后首组引用参考重量', async ({ page }) => {
  await prepare(page, true);
  const description = '周四深蹲，请先核对器材；15 kg 是合计。';
  const itemNote = '双手握住同一只哑铃';
  const input = { kind: 'training', title: '导入参考重量', text: description, days: [
    { name: '测试高脚杯深蹲', weekday: 4, movements: [
      { id: 'goblet-squat', sets: 3, low: 8, high: 10, rest: 90,
        loadGrams: 15000, loadKind: 'totalExternal', note: itemNote },
    ] },
  ] };
  await page.getByRole('button', { name: '导入结构化草稿' }).click();
  await page.getByRole('textbox', { name: '训练草稿 JSON' }).fill(JSON.stringify(input));
  await page.getByRole('button', { name: '校验草稿' }).click();
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  const review = page.getByRole('article', { name: '核对训练草稿' });
  await expect(review).toContainText(description);
  await expect(review).toContainText('参考外部总重量 15 kg');
  await expect(review).toContainText(itemNote);
  await review.getByRole('button', { name: '保存为新计划' }).click();
  await page.getByRole('button', { name: '查看新计划' }).click();
  const arrived = page.getByRole('region', { name: '刚保存的训练计划' });
  await expect(arrived).toContainText(description);
  await arrived.getByRole('button', { name: '使用这套计划', exact: true }).click();
  await expect(arrived).toContainText('正在使用');
  await page.clock.setFixedTime(new Date('2026-12-17T10:00:00+08:00'));
  await page.reload();
  await goTab(page, '训练');
  await expect(page.locator('.template__sub')).toHaveText(description);
  await page.getByRole('button', { name: /测试高脚杯深蹲/ }).first().click();
  if (!await page.locator('.live').count()) {
    const start = page.getByRole('button', { name: '开始训练', exact: true });
    if (await start.isVisible()) await start.click();
  }
  await expect(page.locator('.live')).toBeVisible();
  await expect(page.locator('.live__note')).toContainText(itemNote);
  await expect(page.locator('.set:not(.set--warmup)').first().locator('.set__input').first()).toHaveValue('15');
});

test('训练对话遇到不能校验的肌群分化会澄清，不给两天相同的通用草稿', async ({ page }) => {
  await prepare(page);
  const form = page.locator('.composer:visible');
  const rule = form.getByRole('button', { name: '改用本机规则' });
  if (await rule.count()) await rule.click();
  await form.locator('textarea').fill('周二练腿，周六练背，自重训练');
  await form.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByRole('log', { name: '本次对话' })).toContainText('暂不能保证按日期分配肌群');
  await expect(page.getByRole('button', { name: '核对并编辑计划' })).toHaveCount(0);
});
test('历史月历点未来日期先看到训练安排或休息，而非仅提示没有实录', async ({ page }) => {
  await page.clock.setFixedTime(startingTime);
  await resetApp(page); await goTab(page, '训练'); await goSeg(page, '历史');
  await page.getByRole('button', { name: '2026-12-21 待训练', exact: true }).click();
  const day = page.getByRole('dialog', { name: '12月21日 训练日程' });
  await expect(day).toContainText('上肢 A');
  await expect(day).toContainText('杠铃卧推');
  await expect(day.getByRole('button', { name: '看这一周' })).toBeVisible();
  await expect(day.getByRole('button', { name: '开始训练' })).toHaveCount(0);
  await day.getByRole('button', { name: '关闭', exact: true }).first().click();
  await page.getByRole('button', { name: '2026-12-20 休息日', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('休息日');
});

test('0 组时可以放弃未记录的开练，不需要伪造一组', async ({ page }) => {
  await page.clock.setFixedTime(startingTime);
  await resetApp(page); await goTab(page, '训练');
  await page.getByTestId('train-blank').click();
  await page.getByRole('button', { name: '结束训练' }).click();
  const ask = page.getByRole('dialog', { name: '结束未记录训练' });
  await expect(ask.getByRole('button', { name: '继续训练' })).toBeVisible();
  await ask.getByRole('button', { name: '放弃未记录草稿' }).click();
  await expect(page.locator('.live')).toHaveCount(0);
  await expect.poll(async () => ((await readState(page))?.sessions as { status: string }[]).at(-1)?.status).toBe('discarded');
});

test('主页从本周卡进入总回本周，返回归还焦点，减少动效时也可用', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(startingTime);
  await resetApp(page);
  const weekly = page.getByRole('button', { name: '查看周目标' });
  await weekly.click();
  await page.getByRole('button', { name: '上一周' }).click();
  await expect(page.locator('.weeknav')).toContainText('历史周');
  await page.getByRole('button', { name: '返回今日', exact: true }).click();
  await expect(weekly).toBeFocused();
  await weekly.click();
  await expect(page.locator('.weeknav')).toContainText('本周');
  await expect(page.getByRole('heading', { name: '周目标', exact: true })).toBeFocused();
});

test('换计划只在确认后放弃空草稿；落盘失败不丢草稿也不换模板', async ({ page }) => {
  await page.clock.setFixedTime(startingTime);
  await resetApp(page); await goTab(page, '训练');
  const before = await readState(page);
  await page.getByTestId('train-blank').click();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  const alternative = page.locator('.tpl:not(.is-on)', { hasText: '全身进阶' });
  await alternative.click();
  const dialog = page.getByRole('dialog', { name: '切换计划前处理未结束训练' });
  await expect(dialog.getByRole('button', { name: '继续这场训练', exact: true })).toBeVisible();
  expect((await readState(page))?.activeTemplateId).toBe(before?.activeTemplateId);

  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    const transaction = IDBDatabase.prototype.transaction;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lianji.v2.state') throw new DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof transaction>) {
      if (args[1] === 'readwrite') throw new DOMException('full', 'QuotaExceededError');
      return transaction.apply(this, args);
    };
    Object.assign(window, { allowMyFitWrite() {
      Storage.prototype.setItem = setItem;
      IDBDatabase.prototype.transaction = transaction;
    } });
  });
  await dialog.getByRole('button', { name: '放弃空草稿并切换' }).click();
  await expect(page.locator('.save-error')).toContainText('保存失败');
  await expect(dialog.getByRole('button', { name: '放弃空草稿并切换' })).toBeEnabled();
  expect((await readState(page))?.activeTemplateId).toBe(before?.activeTemplateId);
  expect(((await readState(page))?.sessions as { status: string }[]).at(-1)?.status).toBe('active');

  await page.evaluate(() => (window as unknown as { allowMyFitWrite(): void }).allowMyFitWrite());
  await dialog.getByRole('button', { name: '放弃空草稿并切换' }).click();
  await expect(alternative).toHaveCount(0);
  await expect.poll(async () => (await readState(page))?.activeTemplateId).toBe('full-3');
  const sessions = (await readState(page))?.sessions as { status: string; exercises: unknown[] }[];
  expect(sessions.at(-1)).toMatchObject({ status: 'discarded', exercises: [] });
  expect(sessions.slice(0, -1)).toEqual(before?.sessions);
  await page.reload();
  await expect(page.locator('.tpl.is-on')).toContainText('全身进阶');
});

test('实际记了一组，模板切换不提供放弃空草稿；继续后记录完整', async ({ page }) => {
  await page.clock.setFixedTime(startingTime);
  await resetApp(page); await goTab(page, '训练');
  await page.locator('.day', { hasText: '上肢 A · 水平推拉' }).click();
  const group = page.locator('.set:not(.set--warmup)').first();
  await group.locator('.set__input').first().fill('40');
  await group.locator('.set__input').nth(1).fill('8');
  await group.locator('.set__check').click();
  await expect(page.getByTestId('live-work-sets')).toContainText('1/');
  await page.getByRole('button', { name: '返回', exact: true }).click();
  const activeDeadline = new Date(startingTime.getTime() + 180_000).toISOString();
  await expect.poll(async () => ((await readState(page))?.sessions as { status: string; restEndsAt: string | null }[])
    .find(s => s.status === 'active')?.restEndsAt).toBe(activeDeadline);
  const before = await readState(page);
  await page.locator('.tpl:not(.is-on)', { hasText: '全身进阶' }).click();
  const dialog = page.getByRole('dialog', { name: '切换计划前处理未结束训练' });
  await expect(dialog).toContainText('已有组记录或备注');
  await expect(dialog.getByRole('button', { name: '放弃空草稿并切换' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '继续这场训练' }).click();
  await expect(page.getByTestId('live-work-sets')).toContainText('1/');
  expect((await readState(page))?.activeTemplateId).toBe(before?.activeTemplateId);
  expect((await readState(page))?.sessions).toEqual(before?.sessions);
});

test('未来日期的入口打开日程不创建实录，月历进入同一周不会被返回栈拉回', async ({ page }) => {
  await page.clock.setFixedTime(startingTime);
  await resetApp(page);
  const before = await readState(page);
  await page.getByRole('button', { name: '12月15日 待练' }).click();
  const weekDay = page.getByRole('dialog', { name: '12月15日 训练日程' });
  await expect(weekDay).toContainText('下肢 A');
  await expect(weekDay.getByRole('button', { name: '管理安排' })).toBeVisible();
  await weekDay.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '返回今日', exact: true }).click();
  await goTab(page, '训练');
  await page.locator('.day', { hasText: '下肢 A · 蹲主导' }).click();
  await expect(weekDay).toContainText('杠铃深蹲');
  await expect(page.locator('.live')).toHaveCount(0);
  await weekDay.getByRole('button', { name: '关闭', exact: true }).click();
  await goSeg(page, '历史');
  await page.getByRole('button', { name: '2026-12-21 待训练', exact: true }).click();
  await page.getByRole('button', { name: '看这一周' }).click();
  await expect(page.locator('.weeknav')).toContainText('12月21日');
  await expect(page).toHaveURL(/#plan$/);
  await expect(page.getByRole('heading', { name: '周目标', exact: true })).toBeFocused();
  expect((await readState(page))?.sessions).toEqual(before?.sessions);
});

test('超出四周滚动范围时只投影当前模板，不写排期或历史', async ({ page }) => {
  await page.clock.setFixedTime(startingTime);
  await resetApp(page); await goTab(page, '训练'); await goSeg(page, '历史');
  const before = await readState(page);
  await page.getByRole('button', { name: '下个月' }).click();
  await page.getByRole('button', { name: '2027-01-18 尚未排期', exact: true }).click();
  const preview = page.getByRole('dialog', { name: '1月18日 训练日程' });
  await expect(preview).toContainText('正式安排尚未生成');
  await expect(preview).toContainText('上肢 A');
  await expect(preview.getByRole('button', { name: '开始训练' })).toHaveCount(0);
  expect((await readState(page))?.occurrences).toEqual(before?.occurrences);
  expect((await readState(page))?.sessions).toEqual(before?.sessions);
});
