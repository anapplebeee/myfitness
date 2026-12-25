<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, ref } from 'vue';
import { store } from '../store/appStore';
import { exerciseName } from '../content/exercises';
import { isPlaceholderDay } from '../domain/template';
import {
  addDays,
  businessDate,
  parseBusinessDate,
  shortDate,
  weekdayLabel,
} from '../domain/units';
import {
  computeWeek,
  computeHistoryStreak,
  dayStatesForWeek,
  daysLeftInWeek,
  isValidCompletedSession,
  statusLabel,
  targetNarrative,
  EXCUSE_REASONS,
  type DayCell,
  type PlannedOccurrence,
  type WeekResult,
} from '../domain/week';
import { mondayOf } from '../domain/plan';
import type { ShiftScope } from '../domain/shift';
import { useSheetBack } from '../composables/useBackLayer';
import { liveSessionId, openSession } from '../composables/useOverlay';
import { daySchedule, previewTemplateWeek } from '../domain/day-schedule';
import ScheduleDaySheet from '../components/ScheduleDaySheet.vue';
import { useToast } from '../composables/useToast';
import type { NavigatePayload } from '../types/nav';
import { peekIntent, takeIntent } from '../composables/useNavigation';

const emit = defineEmits<{ (e: 'navigate', payload: NavigatePayload): void }>();
defineProps<{ greetingName?: string }>();

const { push } = useToast();
const today = businessDate();
const thisWeek = mondayOf(today);

const weekOffset = ref(0);
const activeWeek = computed(() => addDays(thisWeek, weekOffset.value * 7));

const pageHeading = ref<HTMLElement>();
const activeTemplate = computed(() => store.state.activeTemplateId ? store.templateById(store.state.activeTemplateId) : null);

function selectWeek(start: string): void {
  const diff = parseBusinessDate(start).getTime() - parseBusinessDate(thisWeek).getTime();
  weekOffset.value = Math.round(diff / (86_400_000 * 7));
}

/** 每次带日期进入都按来源打开，而不是沿用上次翻到的历史周。 */
function consumeWeekIntent(): void {
  if (peekIntent()?.to !== 'plan') return;
  const focus = takeIntent()?.focus;
  if (focus?.kind !== 'week') return;
  selectWeek(focus.start);
  void nextTick(() => {
    const heading = pageHeading.value;
    if (!heading?.isConnected) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
    const day = days.value.find(cell => cell.date === focus.date);
    if (day) openDay(day);
    else heading.focus({ preventScroll: true });
  });
}
onMounted(consumeWeekIntent);
onActivated(consumeWeekIntent);

const occurrences = computed(() => store.state.occurrences);
const sessions = computed(() => [...store.state.sessions]);

const result = computed<WeekResult>(() =>
  computeWeek({
    weekStart: activeWeek.value,
    goal: store.goalForWeek(activeWeek.value),
    occurrences: [...occurrences.value],
    sessions: sessions.value,
    now: new Date(),
  }),
);

const weekOccurrences = computed(() =>
  occurrences.value
    .filter((o) => o.weekStart === activeWeek.value)
    .sort((a, b) => (a.scheduledDate < b.scheduledDate ? -1 : 1)),
);

const days = computed<DayCell[]>(() =>
  dayStatesForWeek(activeWeek.value, [...occurrences.value], sessions.value, result.value, today),
);

const goal = computed(() => store.goalForWeek(activeWeek.value));
const weekPreview = computed(() => weekOffset.value > 0 && !goal.value && !weekOccurrences.value.length && activeTemplate.value
  ? previewTemplateWeek(activeWeek.value, today, activeTemplate.value, store.state.activeTemplateSince) : []);
const previewDates = computed(() => new Set(weekPreview.value.map(o => o.scheduledDate)));


// 连续达标：从最早到当前周
const streak = computed(() => {
  const goals = new Map(store.state.weekGoals.map((g) => [g.weekStart, g]));
  return computeHistoryStreak({
    throughWeek: activeWeek.value,
    occurrences: occurrences.value,
    sessions: sessions.value,
    goalForWeek: (w) => goals.get(w) ?? null,
    now: new Date(),
  });
});

const isCurrentWeek = computed(() => weekOffset.value === 0);
const canGoNext = computed(() => weekOffset.value < 3);
const daysLeft = computed(() => daysLeftInWeek(today, activeWeek.value));

// --- 操作面板 ---
const acting = ref<PlannedOccurrence | null>(null);
const excuseReason = ref<string>(EXCUSE_REASONS[0]);
const postponeDate = ref('');
const showTargetEditor = ref(false);
const targetInput = ref(1);
const targetReason = ref('');

/** 跨周后移的确认：记录待处理的 scope 与超出项数。 */
const shiftAsk = ref<{ scope: ShiftScope; date: string; overflow: number } | null>(null);

function occurrenceSummary(o: PlannedOccurrence): string {
  const tplId = o.planVersionId.split('@')[0] ?? '';
  const tpl = store.templateById(tplId);
  const dayId = tplId && o.slotId.startsWith(tplId + '-') ? o.slotId.slice(tplId.length + 1) : '';
  const day = tpl?.days.find((d) => d.id === dayId);
  if (!day || isPlaceholderDay(day)) {
    const names = o.exerciseIds.slice(0, 3).map((id) => exerciseName(id)).join(' · ');
    return names || '动作清单待补充';
  }
  const names = day.exercises.map((pe) =>
    pe.skip ? exerciseName(pe.exerciseId) + '（跳过）' : exerciseName(pe.exerciseId),
  );
  if (names.length <= 4) return names.join(' · ');
  return names.slice(0, 3).join(' · ') + ' · 等 ' + String(names.length) + ' 个动作';
}

function openActions(o: PlannedOccurrence): void {
  acting.value = o;
  excuseReason.value = EXCUSE_REASONS[0];
  postponeDate.value = o.scheduledDate;
}

function closeActions(): void {
  acting.value = null;
}

function apply(kind: 'excuse' | 'cancel' | 'restore'): void {
  const o = acting.value;
  if (!o) return;
  const command =
    kind === 'excuse'
      ? { kind, id: o.id, reason: excuseReason.value }
      : kind === 'cancel'
        ? { kind, id: o.id, reason: '主动取消' }
        : { kind, id: o.id };
  const error = store.runPlanCommand(command);
  if (error) {
    push(error, 'error');
    return;
  }
  push(kind === 'excuse' ? `已豁免：${o.title}` : kind === 'cancel' ? '已取消这一项' : '已恢复安排', 'success');
  closeActions();
}

function applyPostpone(): void {
  const o = acting.value;
  if (!o) return;
  const error = store.runPlanCommand({ kind: 'postpone', id: o.id, date: postponeDate.value });
  if (error) {
    push(error, 'error');
    return;
  }
  push(`已顺延到 ${shortDate(postponeDate.value)}`, 'success');
  closeActions();
}

/**
 * 后移一天。
 *
 * 先预览：没跨周就直接执行；跨周则弹二选一（减少一天 / 加入下周），
 * 不擅自替用户决定"少练一次"还是"占下周的位置"。
 */
function requestShift(scope: ShiftScope): void {
  const o = acting.value;
  if (!o) return;
  const preview = store.previewPlanShift(scope, o.scheduledDate);
  if (preview.error) {
    push(preview.error, 'error');
    return;
  }
  if (preview.overflow.length) {
    shiftAsk.value = { scope, date: o.scheduledDate, overflow: preview.overflow.length };
    return;
  }
  const error = store.applyPlanShift(scope, o.scheduledDate, 'drop');
  if (error) {
    push(error, 'error');
    return;
  }
  push(
    preview.locked > 0
      ? `已后移 ${preview.moving.length} 项；${preview.locked} 项已完成，未移动`
      : `已后移 ${preview.moving.length} 项`,
    'success',
  );
  closeActions();
}

function confirmShift(strategy: 'drop' | 'next-week'): void {
  const ask = shiftAsk.value;
  if (!ask) return;
  const error = store.applyPlanShift(ask.scope, ask.date, strategy);
  if (error) {
    push(error, 'error');
    return;
  }
  shiftAsk.value = null;
  push(
    strategy === 'drop' ? '已后移，超出的项已移除（本周少一天）' : '已后移，超出的项进入下周',
    'success',
  );
  closeActions();
}

function openTargetEditor(): void {
  const g = goal.value;
  if (!g) return;
  targetInput.value = result.value.minimumTarget;
  targetReason.value = '';
  showTargetEditor.value = true;
}

function saveTarget(): void {
  const error = store.setMinimumTarget(activeWeek.value, targetInput.value, targetReason.value || '未填写原因');
  if (error) {
    push(error, 'error');
    return;
  }
  push('最低目标已更新，保留调整记录', 'success');
  showTargetEditor.value = false;
}

const weekdayOfWeek = (i: number) => weekdayLabel(addDays(activeWeek.value, i));

function isSatisfied(o: PlannedOccurrence): boolean {
  // 以会话关联为唯一权威（09 号口径），不依赖当前周的统计结果——
  // 月视图里会点到别的周的项目，用周结果判断会串周。
  return sessions.value.some(
    (s) =>
      !s.deletedAt &&
      isValidCompletedSession(s) &&
      s.occurrenceId === o.id &&
      s.goalCreditConfirmed === true,
  );
}

/**
 * 恢复按钮只在"当前模板版本、非换模板取消、当天没有已开始/完成的别项"时显示。
 * 领域层 runOccurrenceCommand 还有同样的兜底校验，避免其他入口绕过 UI。
 */
function canRestoreOccurrence(o: PlannedOccurrence): boolean {
  if (o.disposition === 'scheduled') return false;
  if (o.cancelledByTemplateSwitch) return false;
  const version = activeTemplate.value ? `${activeTemplate.value.id}@v${activeTemplate.value.version}` : null;
  if (o.planVersionId !== version) return false;
  const startedIds = new Set(
    sessions.value
      .filter((s) => !s.deletedAt && s.occurrenceId &&
        (s.status === 'active' || s.status === 'paused' || s.status === 'completed'))
      .map((s) => s.occurrenceId),
  );
  return !occurrences.value.some((x) =>
    x.id !== o.id &&
    x.disposition === 'scheduled' &&
    x.scheduledDate === o.scheduledDate &&
    startedIds.has(x.id),
  );
}

const stateTone: Record<DayCell['primary'], string> = {
  done: 'is-done',
  in_progress: 'is-live',
  unfinished: 'is-partial',
  partial: 'is-partial',
  excused: 'is-excused',
  missed: 'is-missed',
  scheduled: 'is-scheduled',
  rest: 'is-rest',
};

const stateLabel: Record<DayCell['primary'], string> = {
  done: '完成',
  in_progress: '进行中',
  unfinished: '未结束',
  partial: '未完成',
  excused: '豁免',
  missed: '未达标',
  scheduled: '待训练',
  rest: '休息',
};

const tone: Record<WeekResult['status'], string> = {
  achieved: 'chip--success',
  notAchieved: 'chip--clay',
  ongoing: 'chip--sky',
  paused: '',
  upcoming: '',
  unplanned: '',
};

function occurrenceState(o: PlannedOccurrence): { text: string; cls: string } {
  if (o.disposition === 'excused') return { text: '豁免', cls: 'chip--sky' };
  if (o.disposition === 'cancelled') return { text: '已取消', cls: '' };
  if (isSatisfied(o)) return { text: '已完成', cls: 'chip--success' };
  if (o.scheduledDate < today) return { text: '未完成', cls: 'chip--clay' };
  if (o.originalDate !== o.scheduledDate) return { text: `顺延至 ${shortDate(o.scheduledDate)}`, cls: '' };
  return { text: shortDate(o.scheduledDate), cls: '' };
}

const dayDetail = ref<string | null>(null);
const selectedDay = computed(() => dayDetail.value ? daySchedule(dayDetail.value, today, store.state, activeTemplate.value) : null);
function openDay(cell: DayCell): void {
  dayDetail.value = cell.date;
}

function jumpToWeek(): void {
  const date = dayDetail.value;
  if (!date) return;
  selectWeek(mondayOf(date));
  dayDetail.value = null;
}

function actFromDay(o: PlannedOccurrence): void {
  dayDetail.value = null;
  openActions(o);
}

function startFromCalendar(dayId: string): void {
  const session = store.startSessionFromDay(dayId);
  if (!session) {
    push('暂不能开始，请核对是否已有未结束的训练', 'error');
    return;
  }
  dayDetail.value = null;
  liveSessionId.value = session.id;
}

function openRecord(id: string): void {
  dayDetail.value = null;
  openSession(id);
}

function resumeDay(id: string): void {
  const error = store.reopenSession(id);
  if (error) { push(error, 'error'); return; }
  dayDetail.value = null;
  liveSessionId.value = id;
}

// 返回键/边缘返回：先关面板，而不是离开周目标页
useSheetBack(computed(() => acting.value !== null), closeActions);
// 跨周确认叠在项目操作上，返回应保留底下那一层。
useSheetBack(() => shiftAsk.value !== null, () => { shiftAsk.value = null; });
useSheetBack(showTargetEditor, () => { showTargetEditor.value = false; });


</script>

<template>
  <div class="plan">
    <header class="page-head">
      <div>
        <h1 ref="pageHeading" class="page-head__title" tabindex="-1">周目标</h1>
      </div>
      <div class="page-head__actions">
        <button class="btn btn--ghost btn--sm" @click="emit('navigate', { to: 'today', focus: { kind: 'today-week' } })">返回今日</button>
        <button class="btn btn--ghost btn--sm" @click="emit('navigate', { to: 'train', from: 'plan' })">去训练</button>
      </div>
    </header>

    <!-- 周切换 -->
    <div class="weeknav">
      <button class="icon-btn" aria-label="上一周" @click="weekOffset -= 1">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <div class="weeknav__label">
        <strong>{{ shortDate(activeWeek) }} – {{ shortDate(addDays(activeWeek, 6)) }}</strong>
        <span class="tiny">{{ isCurrentWeek ? `本周 · 还剩 ${daysLeft} 天` : weekOffset < 0 ? '历史周' : '未来周' }}</span>
        <button v-if="!isCurrentWeek" class="btn btn--ghost btn--sm" @click="weekOffset = 0">回本周</button>
      </div>
      <button class="icon-btn" aria-label="下一周" :disabled="!canGoNext" @click="weekOffset += 1">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6" /></svg>
      </button>
    </div>

    <!-- 目标卡 -->
    <section class="card card--ink stat-panel goalcard">
      <div class="goalcard__top">
        <div>
          <p class="label">{{ isCurrentWeek ? '本周目标' : '该周目标' }}</p>
          <p class="goalcard__value">
            {{ result.completedOccurrences }}<span>/{{ result.minimumTarget }}</span>
          </p>
        </div>
        <div class="goalcard__badge">
          <span class="chip" :class="tone[result.status]">{{ statusLabel(result.status) }}</span>
          <span v-if="result.targetReached && result.status === 'ongoing'" class="tiny goalcard__hint">已达标，进行中</span>
          <button v-if="goal" class="btn btn--ghost btn--sm goalcard__edit" @click="openTargetEditor">调整最低目标</button>
        </div>
      </div>
      <p class="goalcard__narr">{{ targetNarrative(result) }}</p>

      <div class="goalcard__bar">
        <div class="bar">
          <div
            class="bar__fill"
            :style="{ '--fill-ratio': result.minimumTarget ? Math.min(1, result.completedOccurrences / result.minimumTarget) : 0 }"
          />
        </div>
      </div>

      <div class="goalcard__stats">
        <div>
          <span class="goalcard__num">{{ result.actualSessionCount }}</span>
          <span class="tiny">训练次数</span>
        </div>
        <div>
          <span class="goalcard__num">{{ result.trainingDays }}</span>
          <span class="tiny">训练天数</span>
        </div>
        <div>
          <span class="goalcard__num">{{ streak }}</span>
          <span class="tiny">连续达标周</span>
        </div>
        <div v-if="result.excusedCount || result.cancelledCount">
          <span class="goalcard__num">{{ result.excusedCount }}<span class="goalcard__sub">/{{ result.cancelledCount }}</span></span>
          <span class="tiny">豁免 / 取消</span>
        </div>
      </div>

    </section>

    <p v-if="result.originalPlanned !== result.adjustedPlanned" class="tiny plan__note">
      原始计划 {{ result.originalPlanned }} 项，因豁免或取消调整为 {{ result.adjustedPlanned }} 项；原始承诺保留不变。
    </p>

    <!-- 日历 -->
    <section class="section">
      <div class="section__head">
        <h2 class="h2">{{ isCurrentWeek ? '本周安排' : '该周安排' }}</h2>
        <span class="tiny">{{ weekPreview.length ? '模板预览 · ' + weekPreview.length + ' 项' : weekOccurrences.length + ' 项' }}</span>
      </div>
      <div class="week">
        <button
          v-for="(cell, i) in days"
          :key="cell.date"
          class="day"
          :aria-current="cell.date === today ? 'date' : undefined"
          :class="[stateTone[previewDates.has(cell.date) ? 'scheduled' : cell.primary], { 'is-today': cell.date === today }]"
          @click="openDay(cell)"
        >
          <span class="day__label">{{ weekdayOfWeek(i) }}</span>
          <span class="day__num">{{ parseBusinessDate(cell.date).getDate() }}</span>
          <span class="day__badge">{{ previewDates.has(cell.date) ? '预览' : stateLabel[cell.primary] }}</span>
          <span v-if="cell.missedNote" class="day__note">{{ cell.missedNote }}</span>
          <span v-else-if="cell.movedCount" class="day__note">顺延 {{ cell.movedCount }}</span>
        </button>
      </div>
      <p class="tiny plan__legend">
        <span class="plan__legend-key">徽标优先</span>
        完成 › 进行中 › 未完成 › 未达标 › 待训练 › 豁免 › 休息
        <span class="plan__legend-note">一天完成一项漏一项时仍会标注漏项。</span>
      </p>
    </section>

    <!-- 明细 -->
    <section class="section">
      <div class="section__head">
        <h2 class="h2">项目明细</h2>
      </div>
      <div class="card items">
        <button
          v-for="o in weekOccurrences"
          :key="o.id"
          class="item"
          :class="{ 'is-disposed': o.disposition !== 'scheduled' }"
          @click="openActions(o)"
        >
          <span class="item__date">
            <strong>{{ parseBusinessDate(o.scheduledDate).getDate() }}</strong>
            <!-- 直接用日期算星期：跨月时"日号相减"会得到负数，显示错误的星期 -->
            <span>{{ weekdayLabel(o.scheduledDate) }}</span>
          </span>
          <span class="item__body">
            <span class="h3">{{ o.title }}</span>
            <span class="tiny">
              {{ occurrenceSummary(o) }}
              <template v-if="o.dispositionReason"> · {{ o.dispositionReason }}</template>
            </span>
          </span>
          <span class="chip chip--sm" :class="occurrenceState(o).cls">{{ occurrenceState(o).text }}</span>
        </button>
        <template v-if="weekPreview.length">
          <p class="empty">这一周尚未排期，下方是按当前模板预览。</p>
          <button v-for="o in weekPreview" :key="o.id" class="item" @click="dayDetail = o.scheduledDate">
            <span class="item__date">
              <strong>{{ parseBusinessDate(o.scheduledDate).getDate() }}</strong><span>{{ weekdayLabel(o.scheduledDate) }}</span>
            </span>
            <span class="item__body"><span class="h3">{{ o.title }}</span><span class="tiny">{{ occurrenceSummary(o) }}</span></span>
            <span class="chip chip--sm">仅预览</span>
          </button>
        </template>
        <p v-else-if="!weekOccurrences.length" class="empty">这一周还没有安排。</p>
      </div>
    </section>

    <p class="tiny plan__foot">
      豁免与取消无限额，不需要理由也会记录；跨周不搬训练债务，可豁免或保留原周未完成。
    </p>

    <!-- 项目操作 -->
    <Transition name="sheet">
      <div v-if="acting" class="sheet" @click.self="closeActions">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">{{ shortDate(acting.scheduledDate) }}</p>
              <h2 class="h2">{{ acting.title }}</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="closeActions">✕</button>
          </div>

          <p v-if="isSatisfied(acting)" class="tiny acts__locked">
            这一项已经由一场训练满足。改动计划不会抹掉训练事实；如需更正，请在训练记录里修改。
          </p>
          <div v-else class="acts">
            <template v-if="acting.disposition === 'scheduled' || acting.cancelledByTemplateSwitch === true">
              <button class="act" @click="apply('excuse')">
                <span class="act__title">豁免</span>
                <span class="tiny">不计入最低目标，保留原因</span>
              </button>
              <button class="act" @click="apply('cancel')">
                <span class="act__title">取消</span>
                <span class="tiny">从本周安排移除，保留审计</span>
              </button>
            </template>
            <button v-if="canRestoreOccurrence(acting)" class="act" @click="apply('restore')">
              <span class="act__title">恢复</span>
              <span class="tiny">重新计入最低目标</span>
            </button>
            <p v-else-if="acting.disposition !== 'scheduled'" class="tiny acts__locked">
              这项安排不能直接恢复（旧模板、换模板取消或当天已有开始/完成的安排）。
            </p>
          </div>

          <template v-if="!isSatisfied(acting) && (acting.disposition === 'scheduled' || acting.cancelledByTemplateSwitch === true)">
            <div class="divider" />

            <div class="field">
              <label class="tiny">豁免原因</label>
              <div class="scroll-x reasons">
                <button
                  v-for="r in EXCUSE_REASONS"
                  :key="r"
                  class="chip"
                  :class="{ 'chip--on': excuseReason === r }"
                  @click="excuseReason = r"
                >
                  {{ r }}
                </button>
              </div>
            </div>

            <template v-if="acting.disposition === 'scheduled'">
              <div class="field" style="margin-top: 14px">
                <label class="tiny">顺延到（仅限本周内）</label>
                <div class="row gap-8">
                  <input v-model="postponeDate" class="input" type="date" :min="activeWeek" :max="addDays(activeWeek, 6)" />
                  <button class="btn btn--primary btn--sm" @click="applyPostpone">顺延</button>
                </div>
              </div>

              <!-- 后移：整天的安排往后挪，冲突链式跟进 -->
              <div class="divider" />
              <div class="field">
                <label class="tiny">后移一天（按周计）</label>
                <div class="row gap-8">
                  <button class="btn btn--ghost btn--sm" @click="requestShift('day')">这一天后移</button>
                  <button class="btn btn--ghost btn--sm" @click="requestShift('tail')">本周剩余后移</button>
                </div>
                <p class="tiny" style="margin-top: 6px">
                  后面那天已有安排时会一起往后推；越过周日会让你选「减少一天」或「加入下周」。
                </p>
              </div>
            </template>
          </template>
        </div>
      </div>
    </Transition>

    <!-- 跨周后移：不替用户决定少练一次还是占下周 -->
    <Transition name="sheet">
      <div v-if="shiftAsk" class="sheet" @click.self="shiftAsk = null">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">跨周提示</p>
              <h2 class="h2">后移会超出本周</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="shiftAsk = null">✕</button>
          </div>
          <p class="small">
            有 {{ shiftAsk.overflow }} 项会越过周日。两种处理方式：
          </p>
          <button class="btn btn--ghost btn--block" style="margin-top: 14px" @click="confirmShift('drop')">
            减少一天训练（移除超出的项）
          </button>
          <button class="btn btn--primary btn--block" style="margin-top: 10px" @click="confirmShift('next-week')">
            加入下周
          </button>
        </div>
      </div>
    </Transition>

    <!-- 目标编辑 -->
    <Transition name="sheet">
      <div v-if="showTargetEditor" class="sheet" @click.self="showTargetEditor = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">最低目标</p>
              <h2 class="h2">{{ shortDate(activeWeek) }} 这一周</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="showTargetEditor = false">✕</button>
          </div>
          <p class="small">
            当前可执行 {{ result.adjustedPlanned }} 项，原始计划 {{ result.originalPlanned }} 项。
            调整会记录原值与原因，不做静默修改。
          </p>
          <div class="field" style="margin-top: 14px">
            <label class="tiny">新的最低目标</label>
            <input v-model.number="targetInput" class="input input--lg" type="number" :min="0" :max="result.adjustedPlanned" />
          </div>
          <div class="field" style="margin-top: 12px">
            <label class="tiny">原因（会写入调整记录）</label>
            <input v-model="targetReason" class="input" placeholder="如：这周出差，先保 2 次" />
          </div>
          <button class="btn btn--action btn--block btn--lg" style="margin-top: 16px" @click="saveTarget">保存目标</button>
        </div>
      </div>
    </Transition>

    <Transition name="sheet">
      <ScheduleDaySheet v-if="selectedDay" :schedule="selectedDay" can-manage
        @close="dayDetail = null" @session="openRecord" @resume="resumeDay"
        @start="startFromCalendar" @manage="actFromDay" @week="jumpToWeek" />
    </Transition>
  </div>
</template>

<style scoped>
.plan {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.weeknav {
  display: flex;
  align-items: center;
  gap: 12px;
}

.weeknav__label {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.weeknav__label strong {
  font-size: 14px;
  letter-spacing: -0.02em;
}

.plan > .section { margin-top: var(--sp-2); }
.plan > .section .h2 { font-weight: var(--fw-bold); }

.goalcard__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.goalcard__value {
  font-size: 46px;
  font-weight: 700;
  letter-spacing: -0.05em;
  line-height: 1;
  margin: 8px 0 6px;
}

.goalcard__value span {
  margin-left: 3px;
  font-size: 20px;
  color: var(--on-panel-muted);
  font-weight: 500;
}

.goalcard__narr {
  margin-top: 4px;
  font-size: var(--fs-caption);
  color: var(--on-panel-muted);
}

.goalcard__badge {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}

.goalcard__hint {
  color: rgba(201, 245, 63, 0.7);
}

.goalcard__bar {
  margin-top: 16px;
}

.goalcard__stats {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  margin-top: var(--sp-4);
}

.goalcard__stats > div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  align-items: center;
}

.goalcard__stats > div + div {
  border-left: 1px solid rgba(var(--inv-rgb), .16);
}

.goalcard__stats .tiny, .goalcard__sub {
  color: var(--on-panel-muted);
  font-size: var(--fs-micro);
  text-align: center;
}

.goalcard__num {
  font-size: var(--fs-h2);
  font-weight: var(--fw-bold);
  letter-spacing: -0.03em;
}

.goalcard__edit {
  min-height: 44px;
  background: rgba(var(--inv-rgb), 0.1);
  color: var(--text-inverse);
}

.plan__note {
  padding: 0 4px;
}

.week {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: clamp(3px, calc((100vw - 340px) / 6), 6px);
}

.day {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  min-height: 82px;
  min-width: 0;
  padding: 10px 0;
  border-radius: var(--radius-sm);
  background: var(--card);
  border: 1px solid var(--line);
  transition: transform 0.18s var(--ease-spring);
}

.day:active {
  transform: scale(0.96);
}

.day__label {
  font-size: 11px;
  color: var(--text-3);
}

.day__num {
  font-size: 16px;
  line-height: 1.15;
  font-weight: 700;
  letter-spacing: -0.03em;
}

.day__badge {
  font-size: 11px;
  line-height: 1;
  padding: 3px clamp(0px, (100vw - 360px) / 18, 5px);
  border-radius: 6px;
  background: rgba(var(--ink-rgb), 0.05);
  color: var(--text-2);
  white-space: nowrap;
}

.day__note {
  font-size: 11px;
  color: var(--clay);
  text-align: center;
  line-height: 1.1;
}

.day.is-done {
  background: var(--surface-ink);
  border-color: transparent;
  color: var(--success);
}

.day.is-done .day__label {
  color: rgba(201, 245, 63, 0.6);
}

.day.is-done .day__badge {
  background: rgba(201, 245, 63, 0.18);
  color: var(--success);
}

.day.is-live {
  background: var(--action);
  border-color: transparent;
}

.day.is-live .day__label,
.day.is-live .day__badge {
  color: var(--on-lime);
}

.day.is-live .day__badge {
  background: rgba(var(--ink-rgb), 0.1);
}

.day.is-partial {
  background: var(--clay-soft);
  border-color: rgba(226, 87, 44, 0.24);
}

.day.is-partial .day__badge {
  background: var(--clay-soft);
  color: var(--clay);
}

.day.is-missed {
  /* 虚线在 44px 的格子里边缘发毛，改成实线 + 更明确的描边 */
  border-color: var(--clay);
  border-style: solid;
}

.day.is-missed .day__badge {
  background: var(--clay-soft);
  color: var(--clay);
}

.day.is-excused {
  background: var(--sky-soft);
  border-color: transparent;
}

.day.is-excused .day__badge {
  background: rgba(79, 125, 240, 0.16);
  color: var(--sky-ink);
}

.day.is-today {
  box-shadow: inset 0 0 0 1px var(--text);
}

.day.is-today.is-scheduled, .day.is-today.is-rest {
  color: var(--action);
  background: var(--surface-ink);
  box-shadow: inset 0 0 0 1px var(--action);
}
.day.is-today:is(.is-scheduled, .is-rest) .day__label { color: var(--text-inverse); }
.day.is-today:is(.is-scheduled, .is-rest) .day__badge { color: var(--action); background: none; }

.plan__legend {
  margin-top: 10px;
  padding: 0 2px;
  line-height: 1.6;
}

.plan__legend-key {
  font-weight: var(--fw-medium);
  color: var(--text-2);
  margin-right: 6px;
}

.plan__legend-note {
  display: block;
  margin-top: 4px;
  color: var(--text-3);
}

.items {
  padding: 4px 16px;
}

.item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
  text-align: left;
}

.item:last-child {
  border-bottom: 0;
}

.item.is-disposed {
  opacity: 0.55;
}

.item__date {
  width: 34px;
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: none;
  line-height: 1.05;
}

.item__date strong {
  font-size: 17px;
  font-weight: 700;
}

.item__date span {
  font-size: 11px;
  color: var(--text-3);
}

.item__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.plan__foot {
  padding: 0 4px;
  line-height: 1.5;
}

.acts__locked {
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(201, 245, 63, 0.16);
  color: var(--on-lime);
}

.acts {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
}

.act {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 13px 15px;
  border-radius: 16px;
  background: rgba(var(--ink-rgb), 0.035);
  text-align: left;
}

.act:hover {
  background: rgba(var(--ink-rgb), 0.07);
}

.act__title {
  font-size: 14px;
  font-weight: 500;
}

.reasons {
  margin-top: 8px;
}
</style>















