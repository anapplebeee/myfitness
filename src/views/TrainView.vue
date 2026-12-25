<script lang="ts">
type TrainMode = 'plan' | 'history' | 'library';
/**
 * 打开全屏详情/编辑器时 App 会卸载整个 stage（含 KeepAlive 缓存），
 * 返回后 TrainView 会重新挂载。记住离开前所在分段，避免从「历史」点进
 * 一场训练、返回却被丢回「计划」。只用于紧邻的一次浮层返回，消费后清空。
 */
let restoreMode: TrainMode | null = null;
</script>

<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { store } from '../store/appStore';
import { isMissedPlanDay, trainDayChip } from './trainStatus';
import { startBlankWorkout } from './startBlankWorkout';
import { completionSummary } from '../domain/completion';
import { workoutCursor } from '../components/workoutCursor';
import { displayToKg, useLoadUnit } from '../composables/useLoadUnit';
import { mergeExercises, exerciseName, exerciseGroup, MUSCLES } from '../content/exercises';
import { isPlaceholderDay, startBlockReason } from '../domain/template';
import { isCustomExerciseId } from '../domain/custom-exercises';
import CustomExerciseSheet from '../components/CustomExerciseSheet.vue';
import { businessDate, formatDuration, formatVolume, shortDate, weekdayLabel, addDays } from '../domain/units';
import { hasSessionRecords, isUnfinishedSession, isValidCompleted, sessionVolumeGrams } from '../domain/metrics';
import { editingTemplateId, liveSessionId, openSession, openSessionId, openTemplateEditor } from '../composables/useOverlay';
import { useSheetBack } from '../composables/useBackLayer';
import { useToast } from '../composables/useToast';
import { computeWeek, statusLabel } from '../domain/week';
import { mondayOf, PREDEFINED_WEEKS } from '../domain/plan';
import { todayTraining } from '../domain/today';
import { monthCells, monthLabel, monthSummary, shiftMonth, type MonthCell } from '../domain/calendar';
import MonthCalendar from '../components/MonthCalendar.vue';
import ExerciseDemo from '../components/ExerciseDemo.vue';
import { movement } from '../components/movement/poses';
import type { NavigatePayload } from '../types/nav';
import { peekIntent, takeIntent } from '../composables/useNavigation';
import { daySchedule, isHistoryRecord } from '../domain/day-schedule';
import ScheduleDaySheet from '../components/ScheduleDaySheet.vue';
import ExerciseSheet from '../components/ExerciseSheet.vue';

const props = defineProps<{ greetingName?: string }>();
void props;
const { push } = useToast();
// 补录的重量输入跟随全局单位偏好，存库时统一换算成 kg
const { unit } = useLoadUnit();
const emit = defineEmits<{ (e: 'navigate', payload: NavigatePayload): void }>();
/*
 * 默认停在「计划」。
 *
 * 如果这次是从别处带意图跳来的（例如今日页点「最近训练 · 全部」），
 * 就直接落在「历史」——用户要看的本来就是历史列表，
 * 落到计划页再让他自己点一次，等于跳转没完成。
 */
const mode = ref<TrainMode>(restoreMode ?? 'plan');
restoreMode = null;
const highlightedTemplateId = ref<string | null>(null);
const highlightedHeading = ref<HTMLElement>();

/*
 * 消费导航意图。
 *
 * 必须挂在 onActivated 上，不能只在 onMounted：
 * App 用 <KeepAlive> 缓存标签页，第二次从今日点「最近训练 · 全部」时，
 * TrainView 只是被重新激活，不会再 mount —— 意图留在全局，
 * 页面仍停在上次的段落。
 *
 * takeIntent 取走即清空，两个钩子都注册也不会重复应用。
 */
function consumeIntent(): void {
  if (peekIntent()?.to !== 'train') return;
  const it = takeIntent();
  if (!it) return;
  if (it.focus?.kind === 'history') mode.value = 'history';
  else if (it.focus?.kind === 'library') mode.value = 'library';
  else if (it.focus?.kind === 'template') {
    mode.value = 'plan';
    highlightedTemplateId.value = it.focus.id;
    void nextTick(() => {
      highlightedHeading.value?.focus({ preventScroll: true });
      highlightedHeading.value?.closest('.template-arrival')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }
  if (it.focus?.kind === 'session') openSession(it.focus.id);
}
onMounted(consumeIntent);
onActivated(consumeIntent);
// 录制开关统一由 useOverlay 管理，避免本页与全局各持一套状态
const search = ref('');
const group = ref<string>('all');
const equipmentFilter = ref<string>('all');
const customOpen = ref(false);
const editingCustomId = ref<string | null>(null);
const library = computed(() => mergeExercises(store.state.customExercises ?? []));

/** 动作演示面板：非空时显示 */
const demoId = ref<string | null>(null);
/** 错过的计划项：非空时弹"补做 / 只加练"选择 */
const missedDay = ref<{ dayId: string; occurrenceId: string | null; title: string; date: string } | null>(null);

const sessions = computed(() => [...store.state.sessions].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1)));

const history = computed(() => sessions.value.filter(isHistoryRecord));
const countedHistory = computed(() => history.value.filter(isValidCompleted));
/** 已删除的墓碑记录不再出现在历史统计里，但必须保留可找回入口。 */
const deletedHistory = computed(() => sessions.value.filter((s) => Boolean(s.deletedAt)));
const showDeleted = ref(false);

/**
 * 今天的状态。训练页必须和今日页说同一句话：
 * 已经练完/已经顺延的，不要再摆一个"开始"让人重复开一场。
 */
const today = businessDate();
const olderDrafts = computed(() => sessions.value.filter(s => s.businessDate !== today && isUnfinishedSession(s)));
const weekResult = computed(() => {
  const weekStart = mondayOf(today);
  return computeWeek({
    weekStart,
    goal: store.goalForWeek(weekStart),
    occurrences: [...store.state.occurrences],
    sessions: [...store.state.sessions],
    now: new Date(),
  });
});

const todayInfo = computed(() =>
  todayTraining({
    today,
    occurrences: [...store.state.occurrences],
    sessions: [...store.state.sessions],
    result: weekResult.value,
  }),
);

const active = computed(() => todayInfo.value.state === 'live' ? todayInfo.value.session : null);
const resumePoint = computed(() => active.value && workoutCursor(active.value));
const resumeProgress = computed(() => active.value && completionSummary(active.value));

const weekStatusText = computed(() => ({
  label: statusLabel(weekResult.value.status),
  done: weekResult.value.completedOccurrences,
  target: weekResult.value.minimumTarget,
}));

const templates = computed(() => store.allTemplates());
const currentTemplate = computed(() =>
  store.state.activeTemplateId ? store.templateById(store.state.activeTemplateId) : null,
);
const highlightedTemplate = computed(() => highlightedTemplateId.value ? store.templateById(highlightedTemplateId.value) : null);
const highlightedDays = computed(() => (highlightedTemplate.value?.days ?? []).slice().sort((a, b) => a.slot - b.slot)
  .map(day => ({ day, label: weekdayLabel(addDays(mondayOf(today), day.slot)) })));
const pendingSwitch = ref<{ templateId: string; sessionId: string } | null>(null);
const switching = ref(false);
const switchSession = computed(() => active.value?.id === pendingSwitch.value?.sessionId ? active.value : null);
const switchTemplate = computed(() => pendingSwitch.value ? store.templateById(pendingSwitch.value.templateId) : null);

const selectedDate = ref<string | null>(null);
const selectedDay = computed(() => selectedDate.value ? daySchedule(selectedDate.value, today, store.state, currentTemplate.value) : null);
function inspectWeek(): void {
  const date = selectedDate.value;
  if (!date) return;
  selectedDate.value = null;
  emit('navigate', { to: 'plan', from: 'train', focus: { kind: 'week', start: mondayOf(date) } });
}
function fromCalendar(handler: () => void): void {
  selectedDate.value = null;
  handler();
}

/**
 * 训练日历（月）。
 *
 * 原来放在"周目标"页里，但它讲的是"这个月练了哪些天"，
 * 属于训练记录而不是周目标承诺——挪到历史里更符合用户找它的路径。
 */
const monthAnchor = ref(today);
const monthKey = computed(() => monthAnchor.value.slice(0, 7));
const plannedThrough = addDays(mondayOf(today), PREDEFINED_WEEKS * 7 - 1);

const calendarCells = computed<MonthCell[]>(() =>
  monthCells({
    anchor: monthAnchor.value,
    occurrences: store.state.occurrences,
    sessions: store.state.sessions,
    goalForWeek: (w) => store.goalForWeek(w),
    today,
  }),
);

const calendarStats = computed(() =>
  monthSummary({
    month: monthKey.value,
    cells: calendarCells.value,
    sessions: [...store.state.sessions],
    occurrences: [...store.state.occurrences],
  }),
);

function shiftMonthView(delta: number): void {
  monthAnchor.value = shiftMonth(monthKey.value, delta);
}

/** 单一历史记录继续一键打开；其余日期优先展示安排、休息或排期预览。 */
function openDaySessions(cell: MonthCell): void {
  const list = history.value.filter(s => s.businessDate === cell.date);
  if (cell.date < today && list.length === 1) openSession(list[0]!.id);
  else selectedDate.value = cell.date;
}

const equipmentOptions = computed(() => {
  const set = new Set<string>();
  for (const ex of library.value) {
    if (ex.equipment) set.add(ex.equipment);
  }
  return [...set];
});

const filteredExercises = computed(() => {
  const q = search.value.trim().toLowerCase();
  return library.value.filter((ex) => {
    if (group.value === 'custom' && !isCustomExerciseId(ex.id)) return false;
    if (group.value !== 'all' && group.value !== 'custom' && ex.group !== group.value) return false;
    if (equipmentFilter.value !== 'all' && ex.equipment !== equipmentFilter.value) return false;
    if (!q) return true;
    return ex.name.toLowerCase().includes(q) || (ex.alias ?? []).some((a) => a.includes(q));
  });
});

function openCustomCreate(): void {
  editingCustomId.value = null;
  customOpen.value = true;
}

function openCustomEdit(id: string): void {
  editingCustomId.value = id;
  customOpen.value = true;
}

function onLibraryRow(id: string): void {
  if (isCustomExerciseId(id)) openCustomEdit(id);
  else demoId.value = id;
}

function onCustomSaved(): void {
  customOpen.value = false;
  editingCustomId.value = null;
  if (mode.value === 'library') group.value = 'custom';
}

/**
 * 开始某个训练日。
 *
 * 之前这里自己拼一遍会话，和 store.startSessionFromDay 各写一份预填逻辑；
 * 现在统一走 store，并先看今天这一项的状态：
 * 已完成的直接打开记录，已顺延的明确告知会记为加练，
 * 避免"练完了还能再练一次，周目标却没动"。
 */
function daySummary(day: { title: string; exercises: Array<{ exerciseId: string; skip?: boolean }> }): string[] {
  if (isPlaceholderDay(day as never)) return ['动作清单待补充，不能开训'];
  const names = day.exercises.map((item) => {
    const name = exerciseName(item.exerciseId);
    return item.skip ? name + '（跳过）' : name;
  });
  return names.length <= 4 ? names : [...names.slice(0, 3), `等 ${names.length} 个动作`];
}

function openTemplateDay(dayId: string): void {
  const info = store.planStateForDay(dayId);
  if ((info.status === 'later' || info.status === 'moved') && info.movedTo && info.movedTo > today) {
    selectedDate.value = info.movedTo;
    return;
  }
  startFromTemplate(dayId);
}

function startFromTemplate(dayId: string): void {
  const day = currentTemplate.value?.days.find((item) => item.id === dayId);
  if (day && isPlaceholderDay(day)) {
    push(startBlockReason(day) ?? '这节课还没有动作清单，不能开一场空课。', 'error');
    return;
  }
  const info = store.planStateForDay(dayId);
  if (info.status === 'done') {
    push('今天这一项已经完成了', 'success');
    if (info.sessionId) openSession(info.sessionId);
    return;
  }
  if (active.value) {
    push('先继续未结束的训练，结束后再开始另一场。');
    resume();
    return;
  }
  if (isMissedPlanDay(info, today)) {
    /*
     * 错过的日子（含顺延后又错过的）：最高频的真实动作是"今天把这课补上"。
     * 以前只能先跑去周目标页顺延，再回来开始；这里直接给二选一。
     */
    missedDay.value = {
      dayId,
      occurrenceId: info.occurrenceId,
      title: store.templateById(store.state.activeTemplateId ?? '')?.days.find((d) => d.id === dayId)?.title ?? '',
      date: info.movedTo ?? '',
    };
    return;
  }
  if (info.status === 'moved') {
    push(`这项已顺延到 ${shortDate(info.movedTo ?? '')}，现在开始会记为加练`, 'error');
  } else if (info.status === 'excused') {
    push('这项本周已豁免，今天开始会记为加练');
  } else if (info.status === 'cancelled') {
    push('这项本周已取消，今天开始会记为加练');
  }
  const session = store.startSessionFromDay(dayId);
  if (!session) {
    push('模板不存在', 'error');
    return;
  }
  liveSessionId.value = session.id;
}

/** 错过项：补做（顺延到今天）或只加练。 */
function doMissed(action: 'makeup' | 'extra'): void {
  const target = missedDay.value;
  if (!target) return;
  missedDay.value = null;
  if (active.value) {
    resume();
    return;
  }
  if (action === 'makeup' && target.occurrenceId) {
    const error = store.runPlanCommand({ kind: 'postpone', id: target.occurrenceId, date: today });
    if (error) {
      push(error, 'error');
      return;
    }
  }
  const session = store.startSessionFromDay(target.dayId);
  if (!session) {
    push('模板不存在', 'error');
    return;
  }
  liveSessionId.value = session.id;
}

// 列表文本只依赖计划和记录。每秒刷新的计时器不应重新为每一日多次查询计划。
const orderedDays = computed(() => {
  const days = (currentTemplate.value?.days ?? []).map((day, index) => {
    const info = store.planStateForDay(day.id);
    const done = info.status === 'done';
    const isToday = info.status === 'open' || (done && info.occurrenceId === todayInfo.value.occurrence?.id);
    return {
      ...day, index, done, isToday, summary: daySummary(day),
      chip: trainDayChip(info, today, shortDate),
    };
  });
  const idx = days.findIndex((day) => day.isToday);
  if (idx > 0) days.unshift(...days.splice(idx, 1));
  return days;
});

function resumeCalendarDraft(id: string): void {
  const error = store.reopenSession(id);
  if (error) push(error, 'error');
  else liveSessionId.value = id;
}

function resume(): void {
  if (active.value) liveSessionId.value = active.value.id;
}

function chooseTemplate(id: string): void {
  if (switching.value || id === store.state.activeTemplateId) return;
  if (active.value) {
    pendingSwitch.value = { templateId: id, sessionId: active.value.id };
    return;
  }
  void activateTemplate(id);
}
async function activateTemplate(id: string, discardId?: string): Promise<void> {
  if (switching.value) return;
  switching.value = true;
  const result = await store.commitTransfer(() => store.applyTemplate(id, { requireInactive: true, discardDraftId: discardId }));
  switching.value = false;
  if (!result.ok) {
    push(result.error, 'error');
    return;
  }
  pendingSwitch.value = null;
  if (highlightedTemplateId.value !== id) push('已使用新计划，只更新今天起未开始的安排', 'success');
}
function closeSwitch(): void {
  if (!switching.value) pendingSwitch.value = null;
}
function resumeBeforeSwitch(): void {
  closeSwitch();
  resume();
}
function confirmDraftSwitch(): void {
  const request = pendingSwitch.value;
  if (request) void activateTemplate(request.templateId, request.sessionId);
}

function duplicate(id: string): void {
  const copy = store.duplicateTemplate(id);
  if (!copy) {
    push('复制失败', 'error');
    return;
  }
  push(`已复制为「${copy.title}」`, 'success');
  openTemplateEditor(copy.id);
}

function createNewTemplate(): void {
  const t = store.createTemplate();
  openTemplateEditor(t.id);
}

// ---- 补录 ----
const backfillOpen = ref(false);
// 只在本次查看历史时短暂置顶，退出后仍按实际训练日期排序。
const freshBackfillId = ref<string | null>(null);
watch(mode, (next) => { if (next !== 'history') freshBackfillId.value = null; });
onDeactivated(() => { freshBackfillId.value = null; });
const backfillDate = ref('');
const backfillTitle = ref('补录训练');
const backfillSelfReported = ref(false);
const backfillPicked = ref<string[]>([]);
const backfillSets = ref('3');
const backfillReps = ref('8');
const backfillLoad = ref('');
const backfillSearch = ref('');

/** 补录动作可搜全量，不再只给前 18 个 */
const backfillExercises = computed(() => {
  const kw = backfillSearch.value.trim().toLowerCase();
  const list = kw ? library.value.filter((e) => e.name.toLowerCase().includes(kw)) : library.value;
  return list.slice(0, 60);
});

function openBackfill(): void {
  backfillDate.value = businessDate();
  backfillTitle.value = '补录训练';
  backfillSelfReported.value = false;
  backfillPicked.value = [];
  backfillSets.value = '3';
  backfillReps.value = '8';
  backfillLoad.value = '';
  backfillSearch.value = '';
  backfillOpen.value = true;
}

function toggleBackfillExercise(id: string): void {
  backfillPicked.value = backfillPicked.value.includes(id)
    ? backfillPicked.value.filter((x) => x !== id)
    : [...backfillPicked.value, id];
}

function submitBackfill(): void {
  const num = (v: string): number | undefined => v.trim() ? Number(v.replace(',', '.')) : undefined;
  const load = num(backfillLoad.value);
  // backfillSession 成功时同步追加一条，不靠重名标题或日期反查。
  const insertAt = store.state.sessions.length;
  const error = store.backfillSession({
    date: backfillDate.value,
    title: backfillTitle.value,
    exerciseIds: backfillPicked.value,
    selfReported: backfillSelfReported.value,
    setsPerExercise: num(backfillSets.value),
    reps: num(backfillReps.value),
    loadKg: load === undefined ? undefined : displayToKg(load, unit.value),
  });
  if (error) {
    push(error, 'error');
    return;
  }
  freshBackfillId.value = store.state.sessions[insertAt]?.id ?? null;
  monthAnchor.value = backfillDate.value;
  mode.value = 'history';
  push('补录已保存', 'success');
  backfillOpen.value = false;
}

// 返回键/边缘返回：先关补录面板
useSheetBack(backfillOpen, () => { backfillOpen.value = false; });
useSheetBack(computed(() => missedDay.value !== null), () => { missedDay.value = null; });

function groupLabel(id: string): string {
  return MUSCLES.find((m) => m.id === id)?.short ?? id;
}

function sessionDuration(startedAt: string): string {
  return formatDuration((nowTick.value - new Date(startedAt).getTime()) / 1000);
}

/*
 * 「有一场未结束」旁的计时，原来只在重新渲染时算一次：
 * 用户练了 40 分钟回到列表，徽标还写着开练时的 00:00，
 * 看上去像计时没生效/这场已经卡住。
 * 这里用 1s tick 驱动重算，页面被 KeepAlive 挂起时停止，避免后台空转。
 */
const nowTick = ref(Date.now());
let clockTick: number | null = null;

function startClock(): void {
  if (clockTick !== null || !active.value) return;
  nowTick.value = Date.now();
  clockTick = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
}

function stopClock(): void {
  if (clockTick === null) return;
  window.clearInterval(clockTick);
  clockTick = null;
}

onMounted(startClock);
onActivated(startClock);
onDeactivated(stopClock);
onBeforeUnmount(() => {
  stopClock();
  // 只有被全屏浮层顶掉时才记住分段；普通切标签/跨天重挂仍回到默认计划页。
  if (openSessionId.value || editingTemplateId.value || liveSessionId.value) restoreMode = mode.value;
});

/*
 * 历史默认只铺 20 条。
 *
 * 原来直接 `history.slice(0, 20)`，第 21 场之后既看不到、也没有任何提示，
 * 用户会以为旧记录丢了（这是最伤信任的一类"看不见的数据丢失"）。
 * 现在保留首屏长度，但有明确的"继续加载 + 还剩多少场"。
 */
const historyLimit = ref(20);
const visibleHistory = computed(() => {
  const rows = history.value.slice(0, historyLimit.value);
  if (!freshBackfillId.value) return rows;
  const index = history.value.findIndex((s) => s.id === freshBackfillId.value);
  if (index <= 0) return rows;
  // 很久以前的补录也能直接点开；不一次渲染几千条，也不在翻页时重复展示。
  rows.splice(Math.min(index, rows.length - 1), 1);
  rows.unshift(history.value[index]!);
  return rows;
});
const hiddenHistoryCount = computed(() => Math.max(0, history.value.length - visibleHistory.value.length));

function loadMoreHistory(): void {
  historyLimit.value += 20;
}
</script>

<template>
  <div class="train">
      <header class="page-head train__head">
        <div>
          <h1 class="page-head__title">{{ active ? '有一场未结束' : '训练' }}</h1>
        </div>
        <button
          class="train__week"
          type="button"
          @click="emit('navigate', { to: 'plan', from: 'train' })"
        >
          周目标 · {{ weekStatusText.target ? `${weekStatusText.done}/${weekStatusText.target}` : weekStatusText.label }}
          <span aria-hidden="true">›</span>
        </button>
      </header>
      <div v-if="!active" class="train__quick">
        <button class="btn btn--primary" data-testid="train-blank" @click="startBlankWorkout">
          <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M12 4v16M4 12h16" />
          </svg>
          空白训练
        </button>
        <button class="btn btn--ghost" @click="openBackfill">补记训练</button>
      </div>

      <!-- 今天的真实状态：避免"已练完/已顺延"还摆着开始按钮 -->
      <button
        v-if="todayInfo.state === 'done' && todayInfo.session"
        class="card todaybar todaybar--done"
        @click="openSession(todayInfo.session.id)"
      >
        <span class="todaybar__badge">✓</span>
        <span class="todaybar__body">
          <span class="h3">今天已完成 · {{ todayInfo.session.title }}</span>
          <span class="tiny">
            {{ todayInfo.session.exercises.length }} 个动作 ·
            {{ todayInfo.credited ? '已计入本周目标' : '未计入周目标，只记次数' }}
          </span>
        </span>
        <span class="chip chip--action chip--sm">查看</span>
      </button>

      <div v-else-if="todayInfo.state === 'moved'" class="card todaybar todaybar--moved">
        <span class="todaybar__badge">↷</span>
        <span class="todaybar__body">
          <span class="h3">今天这项已顺延</span>
          <span class="tiny">改到 {{ shortDate(todayInfo.movedTo ?? '') }}；今天开始会记为加练，不占用原计划项。</span>
        </span>
      </div>

      <button v-if="active" class="card card--ink resume" @click="resume">
        <span class="resume__pulse" />
        <span class="resume__body">
          <span class="h3">{{ active.title }}</span>
          <span class="small">
            {{ shortDate(active.businessDate) }} 开始 · {{ sessionDuration(active.startedAt) }}
            <template v-if="resumeProgress?.plannedWorkSets"> · 工作组 {{ resumeProgress.text }}</template>
          </span>
          <span v-if="resumePoint" class="small">下一组 · {{ exerciseName(resumePoint.exerciseId) }} · 第 {{ resumePoint.number }} 组</span>
        </span>
        <span class="resume__go">继续</span>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>

      <div class="seg train__seg" role="tablist">
        <button class="seg__item" role="tab" :aria-selected="mode === 'plan'" :class="{ 'is-on': mode === 'plan' }" @click="mode = 'plan'">计划</button>
        <button class="seg__item" role="tab" :aria-selected="mode === 'history'" :class="{ 'is-on': mode === 'history' }" @click="mode = 'history'">历史</button>
        <button class="seg__item" role="tab" :aria-selected="mode === 'library'" :class="{ 'is-on': mode === 'library' }" @click="mode = 'library'">动作库</button>
      </div>

      <!-- plan mode -->
      <template v-if="mode === 'plan'">
        <section v-if="highlightedTemplate" class="card template-arrival" aria-label="刚保存的训练计划">
          <div class="row between gap-6">
            <p class="label">从教练打开的计划</p>
            <span class="chip chip--sm" role="status" :class="{ 'chip--success': store.state.activeTemplateId === highlightedTemplate.id }">
              {{ store.state.activeTemplateId === highlightedTemplate.id ? '正在使用' : '已保存 · 尚未启用' }}
            </span>
          </div>
          <h2 ref="highlightedHeading" class="h2" tabindex="-1">{{ highlightedTemplate.title }}</h2>
          <p class="small">
            {{ store.state.activeTemplateId === highlightedTemplate.id ? '新安排已生效，历史记录未改动。' : '这是新增模板，原来的训练安排还没改。' }}
          </p>
          <p class="small template__sub">{{ highlightedTemplate.subtitle }}</p>
          <ul class="template-arrival__days">
            <li v-for="{ day, label } in highlightedDays" :key="day.id" class="small">{{ label }} · {{ day.title }} · {{ day.exercises.length }} 个动作</li>
          </ul>
          <div class="row gap-6 wrap">
            <button v-if="store.state.activeTemplateId !== highlightedTemplate.id" class="btn btn--action btn--sm"
              :disabled="switching" @click="chooseTemplate(highlightedTemplate.id)">使用这套计划</button>
            <button class="btn btn--ghost btn--sm" @click="openTemplateEditor(highlightedTemplate.id)">编辑模板</button>
          </div>
        </section>

        <div v-if="currentTemplate" class="section">
          <div class="section__head">
            <h2 class="h2">{{ currentTemplate.title }}</h2>
            <div class="row gap-6">
              <button class="btn btn--ghost btn--sm" @click="openTemplateEditor(currentTemplate.id)">编辑</button>
            </div>
          </div>
          <p class="small template__sub">{{ currentTemplate.subtitle }}</p>

          <div class="stack gap-8 train__days">
            <button
              v-for="day in orderedDays"
              :key="day.id"
              class="card day"
              :class="{ 'day--done': day.done, 'day--today': day.isToday && !day.done }"
              @click="openTemplateDay(day.id)"
            >
              <span
                class="day__badge"
                :class="{ 'day__badge--done': day.done }"
                :aria-label="day.done ? '已完成' : `${day.exercises.length} 个动作`"
              >
                <svg v-if="day.done" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                  <path d="M5 13l4 4L19 7" />
                </svg>
                <template v-else>{{ String(day.index + 1).padStart(2, '0') }}</template>
              </span>
              <span class="day__body">
                <span class="h3">{{ day.title }}</span>
                <span class="tiny day__moves">
                  <span v-for="(name, index) in day.summary" :key="index">{{ name }}</span>
                </span>
              </span>
              <span v-if="day.chip" class="chip chip--sm" :class="day.chip.cls">
                {{ day.chip.text }}
              </span>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          </div>

          <div class="card card--flat template__policy">
            <p class="label">加重量规则</p>
            <p class="small template__policy-text">{{ currentTemplate.progression }}</p>
          </div>
        </div>

        <div class="section">
          <div class="section__head">
            <h2 class="h2">换一套模板</h2>
            <button class="btn btn--ghost btn--sm" @click="createNewTemplate">新建</button>
          </div>
          <div class="scroll-x">
            <div
              v-for="tpl in templates"
              :key="tpl.id"
              class="tpl-wrap"
            >
              <button
                class="card card--flat tpl"
                :class="{ 'is-on': tpl.id === store.state.activeTemplateId }"
                :disabled="switching"
                :aria-pressed="tpl.id === store.state.activeTemplateId"
                @click="chooseTemplate(tpl.id)"
              >
                <span class="label">{{ tpl.daysPerWeek }} 天 / 周</span>
                <span class="h3">{{ tpl.title.split(' · ')[0] }}{{ tpl.title.endsWith('（副本）') ? '（副本）' : '' }}</span>
                <span class="tiny">{{ tpl.id === store.state.activeTemplateId ? '正在使用' : '使用这套计划' }}</span>
              </button>
              <div class="tpl__tools">
                <button class="tpl__tool" @click="openTemplateEditor(tpl.id)">编辑</button>
                <button class="tpl__tool" @click="duplicate(tpl.id)">复制</button>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- history -->
      <template v-else-if="mode === 'history'">
        <!-- 训练日历：整月看"哪天练了、哪天断了" -->
        <section class="section">
          <div class="section__head">
            <h2 class="h2">训练日历</h2>
            <div class="row gap-6">
              <button class="icon-btn" aria-label="上个月" @click="shiftMonthView(-1)">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 6l-6 6 6 6" /></svg>
              </button>
              <span class="tiny">{{ monthLabel(monthKey) }}</span>
              <button class="icon-btn" aria-label="下个月" @click="shiftMonthView(1)">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6" /></svg>
              </button>
            </div>
          </div>
          <div class="card mcalcard">
            <MonthCalendar :cells="calendarCells" :today="today" :planned-through="plannedThrough" @select="openDaySessions" />
          </div>
          <div v-if="calendarStats.sessionCount > 0" class="mstat">
            <span><strong>{{ calendarStats.trainedDays }}</strong> 天有训练</span>
            <span><strong>{{ calendarStats.sessionCount }}</strong> 次</span>
            <span v-if="calendarStats.missedDays"><strong>{{ calendarStats.missedDays }}</strong> 天漏做</span>
          </div>
        </section>

        <section v-if="olderDrafts.length" class="card history__list" data-testid="older-workout-drafts" aria-label="其他日期未结束的训练">
          <div class="card__title h3">其他日期未结束的训练</div>
          <button v-for="s in olderDrafts" :key="s.id" class="list__row history__row history__btn" @click="openSession(s.id)">
            <span class="recent__body"><span class="h3">{{ s.title }}</span><span class="tiny">{{ shortDate(s.businessDate) }} · 工作组 {{ completionSummary(s).text }}</span></span>
            <span class="chip chip--sm">未结束</span>
          </button>
        </section>
        <!-- 草稿不会计入完成记录。 -->
        <div v-if="!history.length && !olderDrafts.length" class="card history__blank">
          <p class="label">还没有训练记录</p>
          <p class="h2" style="margin-top: 8px">第一次训练完成后，这里会有东西</p>
          <p class="small" style="margin-top: 8px">
            每场训练会记下动作、组数、重量与时长。之后可以按日期回看，也能看到同一动作的变化。
          </p>
          <button class="btn btn--action btn--block" style="margin-top: 16px" @click="mode = 'plan'">
            去计划页开始
          </button>
        </div>

        <template v-if="history.length">
        <div class="card card--ink history__summary">
          <p class="label">累计</p>
          <div class="row gap-28">
            <div class="stat">
              <span class="stat__value">{{ countedHistory.length }}<span class="stat__unit">次</span></span>
              <span class="stat__label">有效训练</span>
            </div>
            <div class="stat">
              <span class="stat__value">
                {{ formatVolume(countedHistory.reduce((s, x) => s + sessionVolumeGrams(x), 0), unit) }}
              </span>
              <span class="stat__label">总容量</span>
            </div>
          </div>
        </div>

        <div class="card history__list">
          <button
            v-for="s in visibleHistory"
            :key="s.id"
            class="list__row history__row history__btn"
            @click="openSession(s.id)"
          >
            <span class="recent__date">
              <strong>{{ shortDate(s.businessDate).split('月')[1]?.replace('日', '') }}</strong>
              <span>{{ shortDate(s.businessDate).split('月')[0] }}月</span>
            </span>
            <span class="recent__body">
              <span class="h3">{{ s.title }}</span>
              <span class="tiny">
                {{ s.exercises.length }} 个动作 · {{ formatVolume(sessionVolumeGrams(s), unit) }} · {{ s.endedAt ? formatDuration((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 1000) : '时长未记' }}
              </span>
            </span>
            <span v-if="!isValidCompleted(s)" class="chip chip--sm">未计入统计</span>
            <span v-else-if="s.completionBasis === 'selfReported'" class="chip chip--sky chip--sm">自报</span>
            <span v-else-if="s.backfilledAt" class="chip chip--sm">{{ s.id === freshBackfillId ? '刚补录' : '补录' }}</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
          <p v-if="!history.length" class="empty">还没有完成的训练，开始第一场吧。</p>
          <!-- 第 21 场及更早的记录：明确给出入口和剩余数量，而不是静默截断 -->
          <button v-if="hiddenHistoryCount" class="btn btn--ghost btn--sm history__more" @click="loadMoreHistory">
            继续加载更早的 {{ hiddenHistoryCount }} 场
          </button>
        </div>

        
        </template>

        <section v-if="deletedHistory.length" class="card history__list" data-testid="deleted-history" aria-label="已删除的训练">
          <button
            class="btn btn--ghost btn--block history__deleted-toggle"
            type="button"
            data-testid="deleted-history-toggle"
            :aria-expanded="showDeleted"
            @click="showDeleted = !showDeleted"
          >
            已删除的训练（{{ deletedHistory.length }}）· {{ showDeleted ? '收起' : '查看并恢复' }}
          </button>
          <template v-if="showDeleted">
            <button
              v-for="s in deletedHistory"
              :key="s.id"
              class="list__row history__row history__btn"
              @click="openSession(s.id)"
            >
              <span class="recent__body">
                <span class="h3">{{ s.title }}</span>
                <span class="tiny">{{ shortDate(s.businessDate) }} · 不计入统计，可恢复</span>
              </span>
              <span class="chip chip--clay chip--sm">已删除</span>
            </button>
          </template>
        </section>
      </template>

      <!-- library -->
      <template v-else>
        <div class="field">
          <input v-model="search" class="input" type="search" placeholder="搜索动作，如 深蹲 / 卧推" />
        </div>
        <button class="btn btn--ghost btn--block" type="button" style="margin-bottom: 10px" data-testid="custom-ex-open" @click="openCustomCreate">
          新建自定义动作
        </button>
        <div class="scroll-x lib__groups">
          <button class="chip" :class="{ 'chip--on': group === 'all' }" @click="group = 'all'">全部</button>
          <button class="chip" :class="{ 'chip--on': group === 'custom' }" @click="group = 'custom'">自定义</button>
          <button
            v-for="m in MUSCLES"
            :key="m.id"
            class="chip"
            :class="{ 'chip--on': group === m.id }"
            @click="group = m.id"
          >
            {{ m.label }}
          </button>
        </div>
        <div v-if="equipmentOptions.length" class="scroll-x lib__groups" style="margin-top: 6px">
          <button class="chip chip--sm" :class="{ 'chip--on': equipmentFilter === 'all' }" @click="equipmentFilter = 'all'">全部器械</button>
          <button
            v-for="eq in equipmentOptions"
            :key="eq"
            class="chip chip--sm"
            :class="{ 'chip--on': equipmentFilter === eq }"
            @click="equipmentFilter = eq"
          >
            {{ eq }}
          </button>
        </div>
        <div class="card lib__list">
          <button
            v-for="ex in filteredExercises"
            :key="ex.id"
            class="list__row lib__row lib__btn"
            @click="onLibraryRow(ex.id)"
          >
            <span class="lib__tag">{{ groupLabel(exerciseGroup(ex.id)) }}</span>
            <span class="recent__body">
              <span class="h3">{{ ex.name }}</span>
              <span class="tiny">{{ ex.equipment }}<template v-if="ex.cues?.length"> · {{ ex.cues.slice(0, 2).join(' / ') }}</template></span>
            </span>
            <span class="chip chip--sm">{{ isCustomExerciseId(ex.id) ? '编辑' : movement(ex.id) ? '演示' : '要领' }}</span>
          </button>
          <p v-if="!filteredExercises.length" class="empty">没有匹配的动作，试试其他关键词，或新建一个自定义动作。</p>
        </div>
      </template>


    <!-- 补录 -->
    <Transition name="sheet">
      <div v-if="backfillOpen" class="sheet" @click.self="backfillOpen = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">补录</p>
              <h2 class="h2">补录一次训练</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="backfillOpen = false">✕</button>
          </div>

          <div class="field">
            <label class="tiny" for="backfill-date">日期（不能是未来）</label>
            <input id="backfill-date" v-model="backfillDate" class="input" type="date" :max="businessDate()" />
          </div>
          <div class="field" style="margin-top: 12px">
            <label class="tiny" for="backfill-title">名称</label>
            <input id="backfill-title" v-model="backfillTitle" class="input" />
          </div>

          <label class="credit__row" style="margin-top: 14px">
            <input v-model="backfillSelfReported" type="checkbox" class="credit__box" />
            <span class="credit__text">
              <span class="h3">只确认练过，不记组</span>
              <span class="tiny">自报完成不计容量与 PR，但计入训练次数与周目标</span>
            </span>
          </label>

          <template v-if="!backfillSelfReported">
            <div class="divider" />
            <!-- 组数/次数/重量：填了才生成真实完成的组，否则记录会被统计过滤掉 -->
            <div class="row gap-8" style="margin-top: 4px">
              <div class="field" style="flex: 1">
                <label class="tiny" for="backfill-sets">每个动作几组</label>
                <input id="backfill-sets" v-model="backfillSets" class="input" inputmode="numeric" placeholder="3" />
              </div>
              <div class="field" style="flex: 1">
                <label class="tiny" for="backfill-reps">每组次数</label>
                <input id="backfill-reps" v-model="backfillReps" class="input" inputmode="numeric" placeholder="8" />
              </div>
              <div class="field" style="flex: 1">
                <label class="tiny" for="backfill-load">重量 {{ unit }}</label>
                <input id="backfill-load" v-model="backfillLoad" class="input" inputmode="decimal" placeholder="选填" />
              </div>
            </div>
            <p class="tiny" style="margin-top: 6px">
              不填组数就按"只确认练过"记（计入次数与周目标，不计容量）。
            </p>

            <div class="divider" />
            <label class="tiny" for="backfill-search">选择动作（{{ backfillPicked.length }} 个已选）</label>
            <input id="backfill-search" v-model="backfillSearch" class="input" type="search" placeholder="搜索动作" style="margin-bottom: 8px" />
            <div class="pick-grid pick-grid--scroll">
              <button
                v-for="ex in backfillExercises"
                :key="ex.id"
                class="chip"
                :class="{ 'chip--on': backfillPicked.includes(ex.id) }"
                @click="toggleBackfillExercise(ex.id)"
              >
                {{ ex.name }}
              </button>
            </div>
          </template>

          <button class="btn btn--action btn--block btn--lg" style="margin-top: 16px" @click="submitBackfill">
            保存补录
          </button>
        </div>
      </div>
    </Transition>

    <!-- 错过的计划项：补做还是只加练 -->
    <Transition name="sheet">
      <div v-if="missedDay" class="sheet" @click.self="missedDay = null">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">{{ shortDate(missedDay.date) }} · 没练</p>
              <h2 class="h2">{{ missedDay.title }}</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="missedDay = null">✕</button>
          </div>
          <p class="small">
            这一项排在那天但没完成。补做会把它顺延到今天，计入本周目标；只加练不改计划。
          </p>
          <div class="stack gap-8" style="margin-top: 14px">
            <button class="btn btn--action btn--block btn--lg" @click="doMissed('makeup')">
              补做这一项（顺延到今天）
            </button>
            <button class="btn btn--ghost btn--block" @click="doMissed('extra')">
              只加练，不改计划
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <Transition name="sheet">
      <ScheduleDaySheet v-if="selectedDay" :schedule="selectedDay"
        @close="selectedDate = null" @week="inspectWeek"
        @session="(id) => fromCalendar(() => openSession(id))"
        @resume="(id) => fromCalendar(() => resumeCalendarDraft(id))"
        @start="(id) => fromCalendar(() => startFromTemplate(id))" />
    </Transition>
    <Transition name="sheet">
      <ExerciseSheet v-if="pendingSwitch" label="切换计划前处理未结束训练" @close="closeSwitch">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div><p class="label">切换计划</p><h2 class="h2">还有一场训练没结束</h2></div>
            <button class="icon-btn" aria-label="关闭" :disabled="switching" @click="closeSwitch">✕</button>
          </div>
          <p v-if="switchSession && !hasSessionRecords(switchSession)" class="small">
            「{{ switchSession.title }}」还没有记录。可放弃这次开练并使用「{{ switchTemplate?.title }}」，不会添加或删除实录。
          </p>
          <p v-else class="small">这场已有组记录或备注，不能随切换丢弃。请回到训练，保存后再切换计划。</p>
          <div class="stack gap-8" style="margin-top: 12px">
            <button class="btn btn--ghost btn--block" :disabled="switching" @click="resumeBeforeSwitch">继续这场训练</button>
            <button v-if="switchSession && !hasSessionRecords(switchSession)" class="btn btn--action btn--block"
              :disabled="switching" @click="confirmDraftSwitch">放弃空草稿并切换</button>
          </div>
        </div>
      </ExerciseSheet>
    </Transition>
    <Transition name="sheet">
      <CustomExerciseSheet
        v-if="customOpen"
        :exercise-id="editingCustomId"
        confirm-label="保存"
        @close="customOpen = false; editingCustomId = null"
        @saved="onCustomSaved"
      />
    </Transition>

    <!-- 动作演示 -->
    <Transition name="sheet">
      <ExerciseDemo v-if="demoId" :exercise-id="demoId" @close="demoId = null" />
    </Transition>
  </div>
</template>

<style scoped>
.template-arrival { display: grid; gap: 9px; scroll-margin-block-start: calc(78px + env(safe-area-inset-top, 0px)); }
.template-arrival h2 { overflow-wrap: anywhere; }
.template-arrival__days { margin: 0; padding: 0 0 0 18px; display: grid; gap: 3px; }

.train {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.train__head {
  margin-bottom: 0;
  align-items: center;
  row-gap: 0;
}
.train__head > :first-child { flex-basis: auto; min-width: 0; }
.train__week {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 44px;
  font-size: var(--fs-label);
  color: var(--text-2);
}
.train__week span { font-size: var(--fs-h2); }
.train__quick {
  display: grid;
  gap: var(--sp-3);
  grid-template-columns: 1.2fr 1fr;
}
.train__quick .btn { min-height: 50px; padding-inline: 8px; }
.train__seg { margin-top: 4px; }
.train__seg + .section { margin-top: var(--sp-1); }
.train .section__head { align-items: center; margin-bottom: var(--sp-2); }
.train .section__head .btn { min-height: 44px; }
.train__seg .seg__item { min-height: 44px; }
.train .section__head h2 { font-weight: var(--fw-bold); overflow-wrap: anywhere; }

.resume {
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  width: 100%;
  border-color: var(--line);
  overflow-wrap: anywhere;
}

/* 今日状态条：把"已经练完 / 已经顺延"写在最上面 */
.todaybar {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  text-align: left;
  padding: 14px 16px;
}

.todaybar--done {
  border-color: rgba(201, 245, 63, 0.5);
  background: var(--success-soft);
}

.todaybar--moved {
  border-color: rgba(226, 87, 44, 0.26);
}

.todaybar__badge {
  width: 32px;
  height: 32px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  background: var(--surface-ink);
  color: var(--action);
  font-size: 14px;
  font-weight: 700;
  flex: none;
}

.todaybar--moved .todaybar__badge {
  background: var(--clay-soft);
  color: var(--clay);
}

.todaybar__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.resume__pulse {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--action);
  box-shadow: 0 0 0 4px rgba(201, 245, 63, .14);
}
.resume__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.resume__body .small { color: rgba(var(--inv-rgb), .8); }
.resume__go { color: var(--action); font-size: var(--fs-body); }

.template__sub { margin-bottom: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }

.day {
  display: flex;
  align-items: center;
  gap: 14px;
  text-align: left;
  width: 100%;
  padding: 15px 16px;
  transition: transform 0.2s var(--ease-spring), box-shadow 0.2s var(--ease-out);
}

@media (min-width: 780px) {
  .train__days { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (hover: hover) and (pointer: fine) {
  .day:hover {
    transform: translateY(-1px);
    box-shadow: var(--shadow-float);
  }
}
@media (prefers-reduced-motion: reduce) {
  .day:hover { transform: none; }
}

.day__badge {
  width: 36px;
  height: 40px;
  border-radius: var(--radius-sm);
  background: rgba(var(--ink-rgb), .05);
  color: var(--text-2);
  display: grid;
  place-items: center;
  font-size: var(--fs-h3);
  font-weight: var(--fw-bold);
  flex: none;
}
.day__badge--done { color: var(--success-ink); background: var(--success-soft); }
.day--today .day__badge { color: var(--on-action); background: var(--action); }
.day--today {
  background: linear-gradient(110deg, color-mix(in srgb, var(--action) 13%, transparent), transparent 88%), var(--card);
  border-color: color-mix(in srgb, var(--action-ink) 58%, var(--card));
}
.day__body .h3 { font-weight: var(--fw-bold); overflow-wrap: anywhere; }
.day__moves {
  display: flex;
  flex-wrap: wrap;
  column-gap: 8px;
  font-size: var(--fs-caption);
  overflow-wrap: anywhere;
}
.day > svg { flex: none; }
@media (max-width: 380px) {
  .day { padding-inline: 10px; gap: 8px; }
  .day > svg { display: none; }
}

.day__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.template__policy {
  margin-top: 12px;
}

.tpl {
  min-width: 168px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  text-align: left;
  padding: 14px;
  flex: none;
}

.tpl.is-on {
  background: var(--surface-ink);
  color: var(--text-inverse);
  border-color: transparent;
}

.tpl.is-on .label,
.tpl.is-on .tiny {
  color: rgba(var(--inv-rgb), 0.55);
}

/*
 * 编辑 / 复制：原来完全没有样式，按钮只有 22px 高（PM 深评 P1-12）。
 * 补到 44px 最小触控区，视觉上用描边按钮，不抢模板卡本身的注意力。
 */
.tpl__tools {
  display: flex;
  gap: 6px;
  margin-top: 4px;
}

.tpl__tool {
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--line-strong);
  border-radius: 12px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}

.tpl__tool:active {
  background: rgba(var(--ink-rgb), 0.06);
}

/* 选中的模板卡是深色底，描边与文字要反相，否则按钮看不见 */
.tpl.is-on .tpl__tool {
  border-color: rgba(var(--inv-rgb), 0.24);
  color: var(--text-inverse);
}

.history__summary {
  padding: 20px;
}

.history__list {
  padding: 6px 16px;
}

.history__more {
  width: 100%;
  margin: 8px 0 10px;
  justify-content: center;
}

.history__row {
  align-items: center;
}

.recent__date {
  width: 44px;
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.05;
  flex: none;
}

.recent__date strong {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.03em;
}

.recent__date span {
  font-size: 11px;
  color: var(--text-3);
}

.recent__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.lib__groups {
  margin-top: 2px;
}

.mcalcard {
  padding: 14px 12px;
}

.mstat {
  display: flex;
  gap: 14px;
  padding: 2px 4px 0;
  font-size: 12px;
  color: var(--text-2);
}

.mstat strong {
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
}

.lib__list {
  padding: 4px 16px;
}

.lib__row {
  align-items: center;
}

.lib__btn {
  width: 100%;
  text-align: left;
}

.lib__tag {
  width: 26px;
  height: 26px;
  border-radius: 9px;
  background: rgba(var(--ink-rgb), 0.05);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-2);
  flex: none;
}
</style>






<style>
.credit__row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  cursor: pointer;
  padding: 12px 14px;
  border-radius: 16px;
  background: rgba(var(--ink-rgb), 0.035);
}

.credit__box {
  width: 20px;
  height: 20px;
  margin-top: 1px;
  accent-color: var(--text);
  flex: none;
}

.credit__text {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.pick-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
  max-height: 30vh;
  overflow: auto;
}
</style>
