<script setup lang="ts">
import { formatWeightChange, weightTrendTone } from '../domain/weight';
import { computed, nextTick, onActivated, onMounted, ref } from 'vue';
import { store, derived } from '../store/appStore';
import {
  addDays,
  businessDate,
  formatVolume,
  shortDate,
  weekStartOf,
} from '../domain/units';
import {
  isValidCompleted,
  sessionVolumeGrams,
} from '../domain/metrics';
import Sparkline from '../components/Sparkline.vue';
import TodayHero from './TodayHero.vue';
import TodayWeek from './TodayWeek.vue';
import { startBlankWorkout } from './startBlankWorkout';
import { todayHeroTitle } from './todayStatus';
import { openSession, startLive } from '../composables/useOverlay';
import type { NavigatePayload } from '../types/nav';
import { peekIntent, takeIntent } from '../composables/useNavigation';
import { computeWeek, dayStatesForWeek } from '../domain/week';
import { todayTraining } from '../domain/today';
import { isPlaceholderDay } from '../domain/template';
import { useToast } from '../composables/useToast';
import { dayMacroSummary } from '../domain/food-macros';
import { useLoadUnit } from '../composables/useLoadUnit';
import {
  DEFAULT_WATER_GOAL_ML,
  WATER_QUICK_ADD,
  waterProgress,
  waterText,
  waterTotal,
} from '../domain/water';

const { push } = useToast();
const { unit } = useLoadUnit();
const emit = defineEmits<{ (e: 'navigate', payload: NavigatePayload): void }>();
withDefaults(defineProps<{ greetingName?: string }>(), { greetingName: '你' });

const today = businessDate();
const weekStart = weekStartOf(today);

/* 饮水：独立于训练/饮食，空状态也显示；目标可改，界面明确标"参考" */
const waterQuickAdd = WATER_QUICK_ADD;
const waterGoal = computed(() => store.state.waterGoalMl ?? DEFAULT_WATER_GOAL_ML);
const waterTotalMl = computed(() => waterTotal(store.state.water, today));
const waterPct = computed(() => waterProgress(waterTotalMl.value, waterGoal.value));
const waterHint = computed(() => waterText(waterTotalMl.value, waterGoal.value));

function addWater(ml: number): void {
  const entry = store.addWater(ml);
  if (!entry) return;
  push(`已记饮水 +${ml} ml`, 'success', {
    label: '撤销',
    onAction: () => {
      store.removeWater(entry.id);
      push('已撤销饮水记录');
    },
  });
}

const sessions = computed(() => store.state.sessions);

const weekResult = computed(() =>
  computeWeek({
    weekStart,
    goal: store.goalForWeek(weekStart),
    occurrences: [...store.state.occurrences],
    sessions: [...sessions.value],
    now: new Date(),
  }),
);

const template = computed(() =>
  store.state.activeTemplateId ? store.templateById(store.state.activeTemplateId) : null,
);

/**
 * 今天到底算"待训练 / 进行中 / 已完成 / 已顺延 / 休息"。
 *
 * 之前今日页只认模板的星期几，不看今天的计划项有没有被顺延、
 * 也不看今天是否已经练过，于是出现"练完了还让你开始训练"的矛盾。
 */
const todayInfo = computed(() =>
  todayTraining({
    today,
    occurrences: [...store.state.occurrences],
    sessions: [...sessions.value],
    result: weekResult.value,
  }),
);

const todayPlan = computed(() => {
  const tpl = template.value;
  const info = todayInfo.value;
  // 只开今天真实的发生项。不能拿同星期的模板课替代已经豁免、顺延的课。
  if (!tpl || info.state !== 'planned' || !info.occurrence) return null;
  const day = tpl.days.find((d) => `${tpl.id}-${d.id}` === info.occurrence?.slotId);
  return day && !isPlaceholderDay(day) && day.exercises.some((ex) => !ex.skip) ? day : null;
});

/** 今天预计的组数：给首屏一句话说明，替代整列动作清单。 */
const todayPlanSets = computed(() =>
  todayPlan.value?.exercises.reduce((sum, ex) => (ex.skip ? sum : sum + ex.sets), 0) ?? 0,
);

// 一个有序投影供次数、最近记录、容量趋势共用，避免同一列表过滤/排序三次。
const completed = computed(() =>
  sessions.value.filter(isValidCompleted).sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
);
const recent = computed(() => completed.value.slice(0, 4));
const totalTraining = computed(() => completed.value.length);
const volumeTrend = computed(() =>
  completed.value
    .filter((s) => s.completionBasis !== 'selfReported' && s.completionBasis !== 'legacyReported')
    .slice(0, 10)
    .reverse()
    .map((s) => sessionVolumeGrams(s) / 1000),
);

const weightTrend = computed(() => derived.weightSeries.value.map((w) => w.grams / 1000));
const latestWeight = computed(() => derived.latestWeight.value);

/**
 * 体重变化只看最近 6 周。
 *
 * 原来标签写"近 6 周"、算的却是全部记录（14 条约 4 周），标签和事实对不上。
 * 现在按窗口过滤；记录跨度不足 6 周时，标签改成真实天数。
 */
const weightWindow = computed(() => {
  const series = derived.weightSeries.value;
  const cutoff = addDays(today, -41);
  const inWindow = series.filter((w) => w.date >= cutoff);
  return inWindow.length >= 2 ? inWindow : series;
});

/*
 * 体重变化只相对目标方向评价。
 * 没设目标体重时不给颜色，因为 App 不知道你在增肌还是减脂。
 */
const weightTone = computed(() => {
  const last = weightWindow.value[weightWindow.value.length - 1]?.grams ?? 0;
  const goal = store.state.bodyGoalGrams;
  return weightTrendTone(weightDelta.value, last / 1000, goal === null ? null : goal / 1000);
});

const weightDelta = computed(() => {
  const series = weightWindow.value;
  if (series.length < 2) return 0;
  const first = series[0]!;
  const last = series[series.length - 1]!;
  return (last.grams - first.grams) / 1000;
});

/** 与身体页同一口径：较这段窗口的第一天，涨跌了多少。 */
const weightChangeLabel = computed(() => {
  const series = weightWindow.value;
  if (series.length < 2) return '';
  return formatWeightChange(weightDelta.value, series[0]!.date, series[series.length - 1]!.date);
});

const caloriesToday = computed(() =>
  dayMacroSummary(store.state.foods.filter((f) => f.date === today)),
);

/**
 * 真正的空状态：训练、体重、饮食一条都没有。
 *
 * 没数据时不能显示"累计 0 次""0 / 默认目标"——0 会被读成"没达标"，
 * 默认目标又会被当成用户自己设的（PM 评审 §3.2 / §4.3）。
 */
const hasAnyData = computed(
  () => sessions.value.length > 0 || store.state.weights.length > 0 || store.state.foods.length > 0,
);

const kcalTarget = computed(() => store.state.targetKcal ?? 0);
const proteinTarget = computed(() => store.state.targetProtein ?? 0);

const kcalPct = computed(() => (kcalTarget.value ? Math.min(100, Math.round((caloriesToday.value.kcal / kcalTarget.value) * 100)) : 0));
const proteinPct = computed(() => (proteinTarget.value ? Math.min(100, Math.round((caloriesToday.value.protein / proteinTarget.value) * 100)) : 0));

const weekDays = computed(() =>
  dayStatesForWeek(weekStart, [...store.state.occurrences], [...sessions.value], weekResult.value, today),
);

const heroTitle = computed(() =>
  todayHeroTitle(
    todayInfo.value.state,
    todayInfo.value.session?.title ?? todayInfo.value.occurrence?.title,
  ),
);

/** 部分完成时"继续这场"：把已结束的会话重新打开，数据不拆成两场。 */
function continueSession(): void {
  const info = todayInfo.value;
  if (!info.session) return;
  const error = store.reopenSession(info.session.id);
  if (error) {
    openSession(info.session.id);
    return;
  }
  startLive(info.session.id);
}

/**
 * 开始训练。
 *
 * 原实现只 emit('navigate','train')——把用户丢到训练页，还得自己再点一次，
 * 与"开始训练"的字面承诺不符。现在按今日计划直接建会话并打开录制页；
 * 没有计划时才退回到训练页让用户选。
 */
function startWorkout(): void {
  const info = todayInfo.value;
  if (info.state === 'live' && info.session) {
    startLive(info.session.id);
    return;
  }
  if (info.state === 'done' || info.state === 'partial') {
    if (info.session) openSession(info.session.id);
    return;
  }
  if (info.state === 'rest') {
    startBlankWorkout();
    return;
  }
  const day = todayPlan.value;
  if (day) {
    const session = store.startSessionFromDay(day.id);
    if (session) {
      startLive(session.id);
      return;
    }
  }
  emit('navigate', 'train');
}

function openRecent(id: string): void {
  openSession(id);
}

/* 大卡片的目的地：点哪儿都比"没反应"强 */
const weekCard = ref<InstanceType<typeof TodayWeek>>();
function goPlan(date?: string): void {
  emit('navigate', { to: 'plan', from: 'today', focus: { kind: 'week', start: weekStart, date } });
}
function returnToWeekCard(): void {
  if (peekIntent()?.to !== 'today') return;
  const focus = takeIntent()?.focus;
  if (focus?.kind === 'today-week') void nextTick(() => weekCard.value?.focusContext());
}
onMounted(returnToWeekCard);
onActivated(returnToWeekCard);

function goHistory(): void {
  emit('navigate', { to: 'train', from: 'today', focus: { kind: 'history' } });
}

function goBody(): void {
  emit('navigate', { to: 'me', from: 'today' });
}

function goFood(): void {
  emit('navigate', { to: 'food', from: 'today' });
}
</script>

<template>
  <div class="today">
    <div class="today__lead">
      <TodayHero
        :today-info="todayInfo"
        :today-plan="todayPlan"
        :today-plan-sets="todayPlanSets"
        :hero-title="heroTitle"
        @continue-session="continueSession"
        @start-workout="startWorkout"
        @go-plan="goPlan"
        @go-train="emit('navigate', { to: 'train', from: 'today' })"
      />
      <TodayWeek ref="weekCard" :days="weekDays" :result="weekResult" :today="today" @open="goPlan()" @open-day="goPlan" />
    </div>

    <!-- 分组：下面两张是"回看趋势"，和上面的本周节奏、下面的今日记录分开 -->
    <div v-if="hasAnyData" class="group-head">
      <span class="group-head__label">趋势回看</span>
      <span class="group-head__rule" />
    </div>

    <!-- quick stats：没有数据时整块隐藏，改用引导卡 -->
    <section v-if="hasAnyData" class="grid-2 quick">
      <article
        class="card quick__card tap-card"
        role="button"
        tabindex="0"
        aria-label="查看训练历史"
        @click="goHistory"
        @keydown.enter.prevent="goHistory"
        @keydown.space.prevent="goHistory"
      >
        <p class="label">累计训练 <span class="tap-go" aria-hidden="true">›</span></p>
        <p class="stat__value">{{ totalTraining }}<span class="stat__unit">次</span></p>
        <p class="tiny">{{ volumeTrend.length > 1 ? `近 ${volumeTrend.length} 场容量趋势` : '记录多场后显示趋势' }}</p>
        <Sparkline v-if="volumeTrend.length > 1" :points="volumeTrend" :height="34" tone="ink" />
      </article>
      <article
        class="card quick__card tap-card"
        role="button"
        tabindex="0"
        aria-label="查看身体数据"
        @click="goBody"
        @keydown.enter.prevent="goBody"
        @keydown.space.prevent="goBody"
      >
        <p class="label">体重趋势 <span class="tap-go" aria-hidden="true">›</span></p>
        <p class="stat__value">
          {{ latestWeight ? (latestWeight.grams / 1000).toFixed(1) : '—' }}<span class="stat__unit">kg</span>
        </p>
        <p v-if="weightChangeLabel" class="tiny" :class="`tone-${weightTone}`">
          {{ weightChangeLabel }}
        </p>
        <p v-else class="tiny">{{ latestWeight ? '还需要一次称重' : '记录第一笔体重' }}</p>
        <Sparkline v-if="weightTrend.length > 1" :points="weightTrend" :height="34" tone="clay" />
      </article>
    </section>

    <!-- 分组：饮食与饮水同属"今天记了什么"，归到一条线下面 -->
    <div v-if="hasAnyData" class="group-head">
      <span class="group-head__label">今日记录</span>
      <span class="group-head__rule" />
    </div>

    <!-- nutrition -->
    <section v-if="hasAnyData" class="card nutrition">
      <div class="section__head">
        <div
          class="tap-head"
          role="button"
          tabindex="0"
          aria-label="打开饮食页"
          @click="goFood"
          @keydown.enter.prevent="goFood"
          @keydown.space.prevent="goFood"
        >
          <p class="label">今日饮食</p>
          <p class="h3">
            {{ caloriesToday.slots ? caloriesToday.kcal : '—' }}<span v-if="kcalTarget" class="tiny"> / {{ kcalTarget }} kcal</span><span v-else class="tiny"> kcal · 未设目标</span>
          </p>
        </div>
        <button class="btn btn--ghost btn--sm" @click="emit('navigate', { to: 'food', from: 'today' })">记录</button>
      </div>
      <div v-if="caloriesToday.slots" class="nutrition__bars">
        <div>
          <div class="row between nutrition__bar-head">
            <span class="tiny">热量</span>
            <span class="tiny">{{ kcalTarget ? `${kcalPct}%` : '—' }}</span>
          </div>
          <div class="bar"><div class="bar__fill" :class="{ 'bar__fill--neutral': !kcalTarget }" :style="{ '--fill-ratio': kcalPct / 100 }" /></div>
        </div>
        <div>
          <div class="row between nutrition__bar-head">
            <span class="tiny">蛋白质 {{ Math.round(caloriesToday.protein) }}g</span>
            <span class="tiny">{{ proteinTarget ? `${proteinPct}%` : '—' }}</span>
          </div>
          <div class="bar"><div class="bar__fill" :class="proteinTarget ? 'bar__fill--clay' : 'bar__fill--neutral'" :style="{ '--fill-ratio': proteinPct / 100 }" /></div>
        </div>
      </div>
      <p class="tiny nutrition__note">
        {{ caloriesToday.slots === 0 ? '尚无今日实录，未记录不等于 0。' : `已记录 ${caloriesToday.slots} 餐，部分记录不代表全天。` }}
        <template v-if="caloriesToday.plans">{{ caloriesToday.plans }} 笔计划估算未计入。</template>
        <template v-if="caloriesToday.uncertain">{{ caloriesToday.uncertain }} 笔待核对，未计入。</template>
      </p>
    </section>

    <!-- 首屏只有一个开练入口，空状态补充另外两个记录入口。 -->
    <section v-else class="card empty-guide">
      <h2 class="h2">先记一笔，之后才有趋势</h2>
      <p class="small empty-guide__lead">
        可以直接开始训练，也可以先记下今天的体重和饮食。
      </p>
      <div class="empty-guide__actions">
        <button class="btn btn--primary btn--block" @click="emit('navigate', { to: 'me', from: 'today' })">
          记体重
        </button>
        <button class="btn btn--ghost btn--block" @click="emit('navigate', { to: 'food', from: 'today' })">
          记饮食
        </button>
      </div>
    </section>

    <!-- 饮水：与训练/饮食解耦，即使还没有训练数据也显示 -->
    <section class="card water">
      <div class="section__head">
        <div
          class="tap-head"
          role="button"
          tabindex="0"
          aria-label="打开饮食页看饮水进度"
          @click="goFood"
          @keydown.enter.prevent="goFood"
          @keydown.space.prevent="goFood"
        >
          <p class="label">今日饮水</p>
          <p class="h3">
            {{ waterTotalMl }}<span class="tiny"> / {{ waterGoal }} ml</span>
          </p>
        </div>
        <span class="tiny">{{ waterHint }}</span>
      </div>
      <div class="bar">
        <div class="bar__fill bar__fill--water" :style="{ '--fill-ratio': (waterPct ?? 0) / 100 }" />
      </div>
      <div class="water__actions">
        <button v-for="ml in waterQuickAdd" :key="ml" class="btn btn--ghost btn--sm" @click="addWater(ml)">
          +{{ ml }} ml
        </button>
      </div>
      <p class="tiny water__note">
        参考目标 {{ waterGoal }} ml，可在「我的 → 设置」里改；记录按天保存。
      </p>
    </section>

    <!-- recent -->
    <section v-if="hasAnyData" class="section">
      <div class="section__head">
        <h2 class="h2">最近训练</h2>
        <!-- 点「全部」是要看历史列表，不是看计划；带 focus 直接落到历史段 -->
        <button
          class="btn btn--ghost btn--sm"
          @click="emit('navigate', { to: 'train', from: 'today', focus: { kind: 'history' } })"
        >
          全部
        </button>
      </div>
      <div class="card recent">
        <button
          v-for="s in recent"
          :key="s.id"
          class="list__row recent__row"
          @click="openRecent(s.id)"
        >
          <span class="recent__date">
            <strong>{{ shortDate(s.businessDate).split('月')[1]?.replace('日', '') }}</strong>
            <span>{{ shortDate(s.businessDate).split('月')[0] }}月</span>
          </span>
          <span class="recent__body">
            <span class="h3">{{ s.title }}</span>
            <span v-if="s.completionBasis === 'selfReported' || s.completionBasis === 'legacyReported'" class="tiny">自报训练</span>
            <span v-else class="tiny">{{ s.exercises.length }} 个动作 · {{ formatVolume(sessionVolumeGrams(s), unit) }} 容量</span>
          </span>
          <span class="chip chip--success chip--sm">完成</span>
        </button>
        <p v-if="!recent.length" class="empty">完成一次训练后，就能在这里回看。</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.today {
  /* 顶栏改实色加 hairline 后，紧贴的深色 hero 会像顶栏的一部分，留一口气 */
  padding-top: var(--sp-2);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 空状态引导卡：不用 0 和默认值填满屏幕 */
.empty-guide {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.empty-guide .h2 { font-weight: var(--fw-bold); }
.empty-guide__lead {
  margin-top: 4px;
  color: var(--text-2);
  line-height: 1.55;
}

.empty-guide__actions {
  margin-top: 14px;
  display: flex;
  gap: 8px;
}

.today__lead {
  display: grid;
  gap: var(--sp-3);
  grid-template-columns: minmax(0, 1fr);
}
@media (min-width: 780px) {
  .today {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .today > * { grid-column: 1 / -1; }
  .today > .nutrition, .today > .water, .today > .empty-guide { grid-column: auto; }
  .today__lead { grid-template-columns: 1.2fr 1fr; }
  .empty-guide__actions { margin-top: auto; padding-top: var(--sp-3); }
}
.quick__card .label {
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
}
.quick__card .tap-go { float: right; }
.quick__card svg { margin-top: auto; }
.quick__card .stat__value { line-height: 1.15; overflow-wrap: anywhere; }
@media (max-width: 359px) {
  .quick__card .stat__value { font-size: 24px; }
}
.quick__card .tiny { margin-bottom: var(--sp-1); }
.quick__card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
}

.down,
.tone-good {
  color: var(--success-ink);
}

.up,
.tone-bad {
  color: var(--clay);
}

.tone-neutral {
  color: var(--text-2);
}

.nutrition__bars {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 4px;
}

.nutrition__bar-head {
  margin-bottom: 5px;
}

.bar__fill--clay {
  background: var(--clay);
}

.nutrition__note {
  margin-top: 12px;
}

/* 饮水：用冷色区分于训练/饮食的酸橙与黏土 */
.bar__fill--water {
  background: var(--sky);
}

.water__actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.water__actions .btn {
  flex: 1;
  min-height: 44px;
  padding-inline: 4px;
}

.water__note {
  margin-top: 10px;
}

.recent {
  padding: 6px 16px;
}

.recent__row {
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
  overflow-wrap: anywhere;
}
</style>
