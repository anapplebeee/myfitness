<script setup lang="ts">
import { computed, onActivated, ref, watch } from 'vue';
import { reviewJobs, previousPeriod, describeFacts, reviewActions, summarizeReview, REVIEW_ACTIONS,
  type ReviewJob, type ReviewPreferences } from '../domain/coach-review';
import { businessDate } from '../domain/units';
import { store } from '../store/appStore';
import { liveBasis } from '../store/coach-write';
import { readBook, reviewId, saveBook, type ReviewBook, type ReviewEntry } from '../store/coach-reviews';
import type { RunCoach } from '../lib/coach-inference';

const props = defineProps<{ ready: boolean; working: boolean; run: RunCoach; external?: RunCoach }>();
const emit = defineEmits<{ pending: [value: number]; cancel: [] }>();
const dataset = computed(() => store.state.datasetId);
const today = ref(businessDate());
const book = ref(readBook(dataset.value));
const selected = ref('');
const error = ref('');
const jobs = computed(() => reviewJobs(store.state, today.value, book.value.prefs));
const previous = (job: ReviewJob) => {
  const id = reviewId(job), actions = reviewActions(job);
  return book.value.entries.find(r => r.id === id && actions.includes(r.action));
};
const pending = computed(() => jobs.value.filter(job => job.available && !previous(job)));
const active = computed(() =>
  jobs.value.find(j => j.key === selected.value) ?? pending.value[0] ?? jobs.value[0]);
const entry = computed(() => active.value && previous(active.value));
const summary = computed(() => active.value && entry.value && summarizeReview(active.value, entry.value.action));
const comparison = computed(() => active.value && entry.value && previousPeriod(store.state, active.value));
const hasPrefs = computed(() => Object.values(book.value.prefs).some(p => p !== 'off'));

watch(() => pending.value.length, n => emit('pending', n), { immediate: true });
function refresh() {
  today.value = businessDate();
  book.value = readBook(dataset.value);
  selected.value = '';
  error.value = '';
}
watch(dataset, refresh);
onActivated(refresh);

const options = [
  { area: 'training', label: '训练', items: [['off','关闭'],['session','每次练后'],['week','每周'],['month','每月']] },
  { area: 'nutrition', label: '饮食', items: [['off','关闭'],['day','每天'],['week','每周'],['month','每月']] },
] as const;

function commit(next: ReviewBook) {
  if (!saveBook(dataset.value, next)) {
    error.value = '无法保存本机复盘，请检查存储空间后重试。';
    return false;
  }
  book.value = next;
  error.value = '';
  return true;
}
function choose(area: keyof ReviewPreferences, frequency: string) {
  selected.value = '';
  commit({ ...book.value, prefs: { ...book.value.prefs, [area]: frequency } });
}

async function review(source: ReviewEntry['source']) {
  const job = active.value;
  if (!job?.available || props.working || entry.value?.source === source) return;
  const [first, ...rest] = reviewActions(job);
  if (!first) return;
  const options = [first, ...rest];
  const id = reviewId(job);
  selected.value = job.key;
  error.value = '';
  const runner = source === 'custom' ? props.external : props.run;
  if (!runner) return;
  const result = source !== 'rule'
    ? await runner(liveBasis(), {
      intent: job.area === 'training' ? 'training-review' : 'nutrition-review',
      context: { facts: job.facts, advice: options.map(action => [action, REVIEW_ACTIONS[action]]) },
    })
    : { ok: true as const, reply: { kind: 'review' as const, action: first } };
  if (!result) return;
  if (!result.ok) { error.value = result.error; return; }
  if (result.reply.kind !== 'review' || !active.value || reviewId(active.value) !== id) {
    error.value = '记录或周期已变化，请重新复盘。';
    return;
  }
  const row: ReviewEntry = { id, source, action: result.reply.action };
  commit({ prefs: book.value.prefs, entries: [row, ...book.value.entries.filter(r => r.id !== id)].slice(0, 48) });
}
</script>

<template>
  <section class="recaps" aria-label="复盘周期">
    <div>
      <h2 class="h3">什么时候回顾？</h2>
      <p class="tiny">进入教练页时检查，点开才分析。按已结束的昨天、上周或上月统计，不在后台运行。</p>
    </div>
    <div v-for="option in options" :key="option.area" class="cycle" role="group" :aria-label="option.label + '复盘周期'">
      <b>{{ option.label }}</b>
      <button v-for="[value,label] in option.items" :key="value" type="button" :disabled="working"
        :aria-pressed="book.prefs[option.area] === value" @click="choose(option.area, value)">{{ label }}</button>
    </div>
    <p class="tiny" v-if="book.prefs.training === 'session'">显示最近 30 场已完成训练。中止、未开始和示例不计入。</p>
    <p v-if="!hasPrefs" class="tiny">两项默认关闭，可单独选择周期。</p>
    <p v-else-if="!active" class="tiny">还没有可复盘的有效训练。完成训练后再来看看。</p>
    <template v-else>
      <label v-if="jobs.length > 1" class="select-job">
        <span class="tiny">选择记录 · {{ pending.length }} 项待复盘</span>
        <select v-model="selected" :disabled="working" aria-label="选择复盘记录">
          <option v-if="!selected" value="" disabled>{{ active.label }} · {{ active.start }}</option>
          <option v-for="job in jobs" :key="job.key" :value="job.key">
            {{ job.label }} · {{ job.start }} · {{ !job.available ? '暂无实录' : previous(job) ? '已复盘' : '待复盘' }}
          </option>
        </select>
      </label>
      <article class="recap-card">
        <div class="heading">
          <h3 class="h3">{{ active.label }}</h3>
          <span class="tiny">{{ !active.available ? '暂无实录' : entry ? '已复盘' : '待复盘' }}</span>
        </div>
        <span class="tiny">{{ active.start }}{{ active.end !== active.start ? ' 至 ' + active.end : '' }}</span>
        <b>{{ describeFacts(active) }}</b>
        <p v-if="active.area === 'nutrition'" class="tiny">
          未计入：{{ active.facts.planPlaceholders }} 条计划、{{ active.facts.uncertain }} 条待核对记录。未记不代表没吃。
        </p>
        <p v-else-if="active.facts.plannedSessions" class="tiny">同期计划 {{ active.facts.plannedSessions }} 场，不计作完成。</p>
        <p v-if="!active.available" class="tiny">这一期缺少可用记录，不生成推测性结论。</p>
        <template v-else>
          <div v-if="entry && summary" class="result" role="status">
            <strong>实录统计 · 本机</strong>
            <p>{{ summary.observation }}</p>
            <p class="tiny">{{ summary.missing }}</p>
            <div v-if="comparison" class="comparison" role="group" aria-label="本机前后期对照">
              <div><b>实录对照</b><span>前期</span><b>本期</b></div>
              <div v-for="[label, prior, latest] in comparison.values" :key="label">
                <span>{{ label }}</span><span>{{ prior }}</span><b>{{ latest }}</b>
              </div>
              <p class="tiny">前期 {{ comparison.start }}{{ comparison.start === comparison.end ? '' : ' 至 ' + comparison.end }}。只比记录，不推断变化原因。</p>
            </div>
            <p><b>{{ entry.source === 'custom' ? '自定义 AI 选择的建议' : entry.source === 'device' ? '端侧 AI 选择的建议' : '本机建议 · 非 AI' }}</b>　{{ summary.next }}</p>
          </div>
          <button v-if="working" type="button" class="btn btn--ghost" @click="emit('cancel')">停止分析</button>
          <button v-else-if="ready && entry?.source !== 'device'" type="button" class="btn btn--action" @click="review('device')">用端侧 AI 复盘</button>
          <button v-if="external && !working && entry?.source !== 'custom'" type="button" class="btn btn--ghost"
            @click="review('custom')">用自定义模型复盘</button>
          <button v-if="!entry && !working" type="button" class="btn" :class="ready ? 'btn--ghost' : 'btn--action'"
            @click="review('rule')">查看本机统计</button>
        </template>
      </article>
    </template>
    <p v-if="error" role="alert" class="tiny issue">{{ error }}</p>
    <p class="tiny">周期偏好及最近 48 份复盘摘要仅保存在本机，清空本机记录时一并移除。</p>
    <button v-if="book.entries.length" type="button" class="clear" :disabled="working" @click="commit({ prefs: book.prefs, entries: [] })">
      清除本机复盘摘要
    </button>
  </section>
</template>

<style scoped>
.recaps, .recap-card, .result, .select-job { display:grid; min-width:0; gap:12px; }
.recaps { font-size:14px; }
h2 { margin-bottom:6px; }
.cycle, .heading { display:flex; align-items:center; gap:4px; justify-content:space-between; }
.cycle b { font-size:13px; margin-right:4px; }
.cycle button { border-radius:12px; background:var(--paper); color:var(--text-2); font-size:13px; flex:1; min-height:42px; }
.cycle button:nth-child(3) { flex:1.5; }
.cycle button[aria-pressed=true] { color:var(--text-inverse); background:var(--surface-ink-2); font-weight:700; }
.recap-card { background:var(--paper); padding:14px; border-radius:18px; gap:8px; }
.select-job { gap:4px; }
select { min-width:0; width:100%; font-size:14px; padding:10px; min-height:44px; border:1px solid var(--line-strong); border-radius:12px; background:var(--card); color:var(--text); }
.result { border-top:1px solid var(--line-strong); padding-top:12px; overflow-wrap:anywhere; gap:6px; }
.comparison { display:grid; gap:6px; padding:10px; border-radius:12px; background:var(--card); font-size:12px; }
.comparison div { display:grid; grid-template-columns:1.4fr 1fr 1fr; gap:4px; font-variant-numeric:tabular-nums; }
.comparison div > :not(:first-child) { text-align:right; }
.result strong { font-size:13px; color:var(--success-ink); }
.clear { color:var(--text-2); text-decoration:underline; font-size:13px; min-height:36px; }
.issue { color:var(--clay); }
@media(max-width:354px) { .cycle button { font-size:12px; } }
</style>
