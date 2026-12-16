/**
 * 本地月历与连续达标微基准：npm ci 后在仓库根执行 node scripts/bench-history.mjs。
 * 600 场、628 项、3 年合成数据。Vue 响应式计算，不是页面渲染或手机实测。
 * 要比较改动前后，把同一份脚本放到两个检出目录分别运行。
 */
import { createHash } from 'node:crypto';
import { reactive } from 'vue';
import { createServer } from 'vite';

process.env.TZ = 'Asia/Shanghai';
const date = '2026-11-15';
const now = new Date('2026-12-14T10:00:00+08:00');
const server = await createServer({
  configFile: false, appType: 'custom', logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null },
});
try {
  const { buildOccurrences, ensureWeekGoals } = await server.ssrLoadModule('/src/domain/plan.ts');
  const { TEMPLATES } = await server.ssrLoadModule('/src/content/exercises.ts');
  const { monthCells } = await server.ssrLoadModule('/src/domain/calendar.ts');
  const { computeWeek, foldStreak, computeHistoryStreak } = await server.ssrLoadModule('/src/domain/week.ts');
  const { createSessionExercise, createSet } = await server.ssrLoadModule('/src/domain/metrics.ts');
  let id = 0;
  const from = '2023-12-18';
  const plan = buildOccurrences({ template: TEMPLATES[2], fromWeekStart: from, weeks: 157, today: from, idFactory: () => String(++id) });
  const occurrences = reactive(plan);
  let reads = 0;
  const sessions = reactive(plan.slice(0, 600).map((occ, i) => {
    const date = occ.scheduledDate;
    const ex = createSessionExercise('ex-' + i, 'bb-bench', 0, 1, 5, 8, 90, 2500);
    ex.sets.push({ ...createSet('set-' + i, 'work', 50000, 6), status: 'completed' });
    return {
      id: 'sess-' + i, templateId: null, dayId: null, title: 'synthetic', status: 'completed',
      get businessDate() { reads++; return date; },
      startedAt: date + 'T08:00:00Z', endedAt: date + 'T09:00:00Z', restEndsAt: null,
      note: '', exercises: [ex], occurrenceId: occ.id, goalCreditConfirmed: true,
      ...(i % 10 === 0 ? { deletedAt: date + 'T11:00:00Z' } : {}),
    };
  }));
  const goals = new Map(ensureWeekGoals([], plan).map((g) => [g.weekStart, g]));
  const goalForWeek = (week) => goals.get(week) ?? null;
  const throughWeek = '2026-11-16';
  const compute = {
    month: () => monthCells({ anchor: date, today: '2026-12-14', now, occurrences, sessions, goalForWeek })
      // 只比较两个版本共有的字段；新漏做计数有单独回归测试。
      .map(({ missedCount, ...shared }) => shared),
    streak: () => computeHistoryStreak
      ? computeHistoryStreak({ throughWeek, occurrences, sessions, goalForWeek, now })
      : foldStreak([...goals.keys()].filter((w) => w <= throughWeek).map((weekStart) =>
        computeWeek({ weekStart, goal: goalForWeek(weekStart), occurrences: [...occurrences], sessions, now }))),
  };
  console.log({ node: process.version, sessions: sessions.length, occurrences: occurrences.length });
  for (const [name, fn] of Object.entries(compute)) {
    const ms = [];
    let output;
    for (let i = -3; i < 15; i++) {
      reads = 0;
      const t = performance.now();
      output = fn();
      if (i >= 0) ms.push(performance.now() - t);
    }
    ms.sort((a, b) => a - b);
    const sha256 = createHash('sha256').update(JSON.stringify(output)).digest('hex');
    console.log(name, { samples: ms.length, medianMs: Math.round(ms[7] * 1000) / 1000, businessDateReads: reads, sha256 });
  }
} finally {
  await server.close();
}
