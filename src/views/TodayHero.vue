<script setup lang="ts">
import { computed } from 'vue';
import { exerciseName } from '../content/exercises';
import { formatVolume, shortDate } from '../domain/units';
import { sessionVolumeGrams } from '../domain/metrics';
import { completionSummary } from '../domain/completion';
import type { TodayTraining } from '../domain/today';
import { todayStateLabel } from '../domain/today';
import { todayHeroPrimaryLabel, todayHeroSecondaryLabel } from './todayStatus';
import { useLoadUnit } from '../composables/useLoadUnit';
import { workoutCursor } from '../components/workoutCursor';

interface PlanPreview {
  exercises: { exerciseId: string; sets: number; skip?: boolean }[];
}

const props = defineProps<{
  todayInfo: TodayTraining;
  todayPlan: PlanPreview | null;
  todayPlanSets: number;
  heroTitle: string;
}>();

const emit = defineEmits<{
  (e: 'continue-session'): void;
  (e: 'start-workout'): void;
  (e: 'go-plan'): void;
  (e: 'go-train'): void;
}>();

const { unit } = useLoadUnit();
const session = computed(() => props.todayInfo.session);
const state = computed(() => props.todayInfo.state);
const progress = computed(() => session.value && completionSummary(session.value));
const next = computed(() => session.value && workoutCursor(session.value));
const volume = computed(() => session.value && sessionVolumeGrams(session.value));
const exercises = computed(() => props.todayPlan?.exercises.filter((ex) => !ex.skip) ?? []);
const skipped = computed(() => (props.todayPlan?.exercises.length ?? 0) - exercises.value.length);
// 模板标题的名称和重点分别排版。没有分隔符的自定义标题原样保留。
const titleBreak = computed(() => props.heroTitle.indexOf(' · '));
const label = computed(() => {
  if (state.value === 'planned') return '今日计划';
  if (state.value === 'live' && session.value?.status === 'paused') return '已暂停';
  return todayStateLabel(state.value);
});

function onPrimary(): void {
  if (state.value === 'partial') emit('continue-session');
  else if (state.value === 'moved') emit('go-plan');
  else emit('start-workout');
}
</script>

<template>
  <section class="hero card card--ink" :data-state="state">
    <div class="hero__head">
      <div class="hero__main">
        <p class="hero__eyebrow">
          <i aria-hidden="true" />
          {{ label }}
          <span v-if="state === 'live' && session">· {{ shortDate(session.businessDate) }} 开始</span>
        </p>
        <h1 class="hero__title">
          <template v-if="titleBreak > 0">
            {{ heroTitle.slice(0, titleBreak) }}<span class="hero__focus"><span class="hero__divider">{{ ' · ' }}</span>{{ heroTitle.slice(titleBreak + 3) }}</span>
          </template>
          <template v-else>{{ heroTitle }}</template>
        </h1>

        <p v-if="state === 'planned' && exercises.length" class="hero__summary">
          {{ exercises.length }} 个动作 · {{ todayPlanSets }} 个工作组
        </p>
        <p v-else-if="state === 'rest'" class="hero__summary">休息也是训练的一部分</p>
        <p v-else-if="state === 'moved' && todayInfo.movedTo" class="hero__summary">
          顺延至 {{ shortDate(todayInfo.movedTo) }}
        </p>
        <p v-else-if="progress?.plannedWorkSets" class="hero__summary" data-testid="hero-work-sets">
          工作组 {{ progress.text }}<template v-if="volume"> · {{ formatVolume(volume, unit) }}</template>
        </p>
        <p v-else-if="session" class="hero__summary">
          {{ state === 'live' ? '从添加第一个动作开始' : '自报训练，未记录逐组数据' }}
        </p>
      </div>

      <div v-if="progress?.plannedWorkSets" class="hero__ring" aria-hidden="true">
        <svg viewBox="0 0 104 104" fill="none" stroke-width="8">
          <circle cx="52" cy="52" r="45" stroke="currentColor" opacity=".16" />
          <circle
            cx="52" cy="52" r="45" stroke="var(--action)" stroke-linecap="round"
            pathLength="100" :stroke-dasharray="`${progress.ratio * 100} 100`"
            transform="rotate(-90 52 52)" v-if="progress.completedWorkSets"
          />
        </svg>
        <strong>{{ Math.round(progress.ratio * 100) }}<span>%</span></strong>
      </div>
      <img v-else class="hero__art" src="../components/TrainingArt.svg" width="220" height="180" alt="" />
    </div>

    <p v-if="state === 'planned' && exercises.length" class="hero__detail">
      <span v-for="(ex, i) in exercises.slice(0, 3)" :key="ex.exerciseId + i">{{ exerciseName(ex.exerciseId) }}</span>
      <span v-if="exercises.length > 3">等 {{ exercises.length }} 项</span>
      <span v-if="skipped">另有 {{ skipped }} 项按计划跳过</span>
    </p>
    <p v-else-if="state === 'live' || state === 'partial'" class="hero__detail" data-testid="hero-next-set">
      <template v-if="next">下一组 · {{ exerciseName(next.exerciseId) }} · 第 {{ next.number }} 组</template>
      <template v-else-if="progress?.completedWorkSets">已没有待记录的工作组，可回到现场确认结束。</template>
      <template v-else>进入训练后，可添加动作或恢复跳过的组。</template>
    </p>
    <p v-else-if="state === 'done'" class="hero__detail">
      {{ todayInfo.credited ? '已计入周目标' : '已保存训练记录，未计入周目标。' }}
    </p>
    <p v-else-if="state === 'rest'" class="hero__detail">想加练？从空白训练开始，不改变原计划。</p>
    <p v-else-if="state === 'moved'" class="hero__detail">今天不必补练，按新日期训练即可。</p>
    <p v-else class="hero__detail">暂时没有可用的动作清单，请在训练页选择。</p>

    <div class="hero__actions">
      <button type="button" class="btn btn--action btn--lg" data-testid="today-hero-primary" @click="onPrimary">
        <svg v-if="state !== 'done' && state !== 'moved'" aria-hidden="true" viewBox="0 0 20 20" width="19" height="19" fill="currentColor">
          <path d="M4 4c0-1.5 1.4-2.3 2.7-1.5L17 8.7c1 .6 1 2 0 2.6L6.7 17.5C5.4 18.3 4 17.5 4 16z" />
        </svg>
        {{ state === 'planned' && !exercises.length ? '选择训练' : todayHeroPrimaryLabel(state) }}
      </button>
      <button v-if="state === 'done' || state === 'partial'" class="hero__text-btn" type="button" @click="emit('go-train')">
        {{ todayHeroSecondaryLabel(state) }}
      </button>
    </div>

    <p v-if="state === 'partial'" class="hero__hint">
      {{ todayInfo.credited ? '这场已计入周目标。' : '部分完成默认不计入周目标，可在结束时手动关联。' }}
    </p>
  </section>
</template>

<style scoped>
.hero {
  position: relative;
  overflow: hidden;
  display: grid;
  gap: var(--sp-4);
  padding: clamp(16px, 5vw, 24px);
  background: radial-gradient(90% 120% at 94% -6%, #394a32, transparent 82%), var(--surface-ink);
  border-color: rgba(var(--inv-rgb), .12);
  border-radius: var(--radius-lg);
}
.hero__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.hero__main {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}
.hero__eyebrow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  color: var(--action);
}
.hero__eyebrow i {
  width: 6px;
  height: 12px;
  background: currentColor;
  transform: skewX(-18deg);
}
.hero__eyebrow span {
  color: rgba(var(--inv-rgb), .78);
  font-size: var(--fs-caption);
}
.hero__title {
  font-size: clamp(24px, 7vw, 34px);
  font-weight: var(--fw-bold);
  line-height: 1.22;
  letter-spacing: -.015em;
  text-wrap: balance;
  word-break: keep-all;
  margin: 9px 0 6px;
}
@media (max-width: 779px) {
  .hero__divider { color: var(--action); font-weight: var(--fw-bold); white-space: pre; }
  .hero__focus {
    display: inline-block;
    width: 100%;
    margin-top: 3px;
    color: rgba(var(--inv-rgb), .92);
    font-size: .78em;
    font-weight: var(--fw-medium);
    letter-spacing: .02em;
  }
}
.hero__summary {
  color: rgba(var(--inv-rgb), .86);
  font-size: var(--fs-label);
  line-height: 1.55;
}
.hero__art {
  flex: none;
  width: min(46%, 186px);
  height: auto;
  margin: -12px -4% -12px -4px;
  pointer-events: none;
}
.hero__ring {
  position: relative;
  width: min(29%, 100px);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
}
.hero__ring svg { position: absolute; inset: 0; }
.hero__ring strong { font-size: clamp(21px, 6vw, 28px); }
.hero__ring span { font-size: var(--fs-label); }
.hero__detail {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: rgba(var(--inv-rgb), .8);
  font-size: var(--fs-label);
  line-height: 1.55;
  overflow-wrap: anywhere;
  padding-top: var(--sp-3);
  border-top: 1px solid rgba(var(--inv-rgb), .16);
}
.hero__actions {
  display: flex;
  gap: var(--sp-3);
}
.hero__actions .btn {
  flex: 1;
  height: 52px;
  font-weight: var(--fw-bold);
  border-radius: var(--radius-control);
}
.hero__text-btn {
  min-height: 44px;
  padding-inline: var(--sp-2);
  font-size: var(--fs-body);
  color: var(--text-inverse);
}
.hero button:focus-visible { outline-color: var(--text-inverse); }
.hero__hint {
  margin-top: -4px;
  line-height: 1.5;
  color: rgba(var(--inv-rgb), .77);
  font-size: var(--fs-caption);
}
@media (max-width: 359px) {
  .hero__art { width: 40%; }
  .hero__detail { column-gap: 8px; font-size: var(--fs-caption); }
  .hero__actions { gap: 6px; }
}
</style>
