/**
 * 可复验的本地核心微基准：在已 npm ci 的项目根执行 node scripts/bench-core.mjs。
 * 同机器比较两个版本时，在两个检出目录分别运行同一份脚本。只从当前目录加载源码。
 * 全部是合成数据，localStorage 在内存中；不启动 HTTP 服务、不访问 AI 和真实存储。
 * Vue 开发态响应式计算，不是整页渲染、磁盘 I/O、Android 或生产环境的耗时。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { compileScript, parse } from 'vue/compiler-sfc';
import { createServer } from 'vite';

const sampleCount = 600;
const seed = 20261216;
const fixtureTime = '2026-12-16T10:00:00+08:00';
const fixed = Date.parse(fixtureTime);
const RealDate = Date;
const random = Math.random;
const storage = new Map();
const stateKey = 'lianji.v2.state';

function digest(data) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function stats(values) {
  const samples = values.slice().sort((a, b) => a - b);
  const quantile = (p) => Number(samples[Math.floor(samples.length * p)].toFixed(3));
  return { n: samples.length, medianMs: quantile(0.5), p90Ms: quantile(0.9) };
}

// 只编译真实 CoachView 的 setup，跳过子组件和 DOM，单独测首次求值的趋势与 PR。
const coachScript = resolve('src/views/CoachBench.ts');
const setupOnly = {
  name: 'bench-coach-setup',
  resolveId(id) { if (id === '/src/views/CoachBench.ts') return coachScript; },
  async load(id) {
    if (id === coachScript) {
      const filename = resolve('src/views/CoachView.vue');
      const source = await readFile(filename, 'utf8');
      return compileScript(parse(source, { filename }).descriptor, { id: 'coach-bench' }).content;
    }
    if (id.endsWith('.vue')) return 'export default {}';
  },
};

process.env.TZ = 'Asia/Shanghai';
const server = await createServer({
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  plugins: [setupOnly],
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});

try {
  globalThis.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
    key: (i) => Array.from(storage.keys())[i] ?? null,
    get length() { return storage.size; },
  };
  globalThis.window = { setTimeout, clearTimeout };
  globalThis.indexedDB = undefined;
  globalThis.Date = class FixedDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  };
  let r = seed;
  Math.random = () => ((r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296);
  const { seedState } = await server.ssrLoadModule('/src/store/seed.ts');
  const { state, cancelScheduledPersist } = await server.ssrLoadModule('/src/store/runtime.ts');
  const { store } = await server.ssrLoadModule('/src/store/appStore.ts');
  const { buildAiContext } = await server.ssrLoadModule('/src/domain/ai-context.ts');
  const { TEMPLATES } = await server.ssrLoadModule('/src/content/exercises.ts');
  const { default: Coach } = await server.ssrLoadModule('/src/views/CoachBench.ts');

  r = seed;
  const demo = seedState();
  const base = {
    ...demo, onboarded: true, demoMode: false, weeklyGoal: 2, activeTemplateId: 'full-2',
    profile: { ...demo.profile, weeklyTarget: 2 }, occurrences: [], weekGoals: [], weights: [], foods: [],
    sessions: [{ ...demo.sessions[0], id: 'synthetic' }],
  };
  console.log({ node: process.version, seed, fixtureTime, sessions: sampleCount });
  const blob = JSON.stringify(base);
  const startup = [];
  for (let n = -5; n < 31; n++) {
    storage.set(stateKey, blob);
    const t = performance.now();
    await store.init();
    const dt = performance.now() - t;
    assert.equal(store.initError.value, null);
    if (n >= 0) startup.push(dt);
    if (n === 0) {
      const recent = buildAiContext(store.state, '2026-12-16').actual.recentSessions.length;
      console.log('restore', {
        inMemory: state.sessions.length, recent, weeklyGoal: state.weeklyGoal,
        templateUnchanged: state.activeTemplateId === base.activeTemplateId,
        unrequestedTemplates: state.customTemplates.length, persisted: JSON.parse(storage.get(stateKey)).sessions.length,
      });
      store.updateProfile({ name: 'synthetic edit' });
      assert.equal(await store.flushPending(), true);
      console.log('persistedAfterEdit', JSON.parse(storage.get(stateKey)).sessions.length);
    }
    cancelScheduledPersist();
  }
  console.log('store.init (one session)', stats(startup));

  const payload = Array.from({ length: sampleCount }, (_, i) => ({
    ...structuredClone(demo.sessions[i % demo.sessions.length]), id: 's_test_' + i,
  }));
  const template = TEMPLATES[2];
  const day = template.days[0];
  Object.assign(state, { ...base, activeTemplateId: template.id, sessions: payload });
  state.occurrences = [{
    id: 'occ', planVersionId: template.id + '@v' + template.version, slotId: template.id + '-' + day.id,
    weekStart: '2026-12-14', scheduledDate: '2026-12-16', originalDate: '2026-12-16',
    disposition: 'scheduled', exerciseIds: day.exercises.map((e) => e.exerciseId), title: 'synthetic',
  }];
  const openedTimes = [];
  const planTimes = [];
  for (let n = -3; n < 15; n++) {
    let t = performance.now();
    const detail = store.planStateForDay(day.id);
    if (n >= 0) planTimes.push(performance.now() - t);
    assert.equal(detail.status, 'open');
    t = performance.now();
    const opened = store.startSessionFromDay(day.id);
    if (n >= 0) openedTimes.push(performance.now() - t);
    assert.equal(opened?.occurrenceId, 'occ');
    if (n === 0) {
      const values = opened.exercises.map(({ id, sets, ...rest }) => ({
        ...rest, sets: sets.map(({ id, ...s }) => s),
      }));
      console.log('prefill', { exercises: values.length, sha256: digest(values) });
    }
    state.sessions.pop();
    cancelScheduledPersist();
  }
  console.log('planStateForDay', stats(planTimes));
  console.log('startSessionFromDay', stats(openedTimes));

  const coachTimes = [];
  let projectionHash;
  for (let n = -1; n < 5; n++) {
    const model = Coach.setup({}, { expose() {}, emit() {} });
    const t = performance.now();
    const result = model.exercises.value;
    if (n >= 0) coachTimes.push(performance.now() - t);
    if (!projectionHash) projectionHash = digest(result);
    assert.equal(digest(result), projectionHash);
    if (n === 0) console.log('coachRows', { rows: result.length, sha256: projectionHash });
  }
  console.log('CoachView.exercises', stats(coachTimes));
} finally {
  globalThis.Date = RealDate;
  Math.random = random;
  await server.close();
}
