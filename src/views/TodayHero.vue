<script setup lang="ts">
/**
 * 今日页首屏英雄区：按当天训练状态切换标题、摘要和主按钮。
 */
import { exerciseName } from '../content/exercises';
import { formatVolume, shortDate } from '../domain/units';
import { completedSetCount, plannedSetCount, sessionVolumeGrams } from '../domain/metrics';
import type { TodayTraining } from '../domain/today';
import { todayHeroPrimaryLabel, todayHeroSecondaryLabel } from './todayStatus';

interface PlanPreview {
  title: string;
  exercises: { exerciseId: string; sets: number }[];
}

const props = defineProps<{
  todayInfo: TodayTraining;
  todayPlan: PlanPreview | null;
  todayPlanSets: number;
  heroTitle: string;
  doneThisWeek: number;
  weekGoal: number;
  demoMode: boolean;
}>();

const emit = defineEmits<{
  (e: 'tap-head'): void;
  (e: 'continue-session'): void;
  (e: 'start-workout'): void;
  (e: 'go-plan'): void;
  (e: 'go-train'): void;
}>();

function onPrimary(): void {
  if (props.todayInfo.state === 'partial') emit('continue-session');
  else if (props.todayInfo.state === 'moved') emit('go-plan');
  else emit('start-workout');
}
</script>

<template>
  <section class="hero card card--ink">
    <div class="hero__head">
      <div
        class="hero__head-main"
        role="button"
        tabindex="0"
        :aria-label="todayInfo.session ? '打开今天的训练' : '去训练页选今天的计划'"
        @click="emit('tap-head')"
        @keydown.enter.prevent="emit('tap-head')"
        @keydown.space.prevent="emit('tap-head')"
      >
        <p class="hero__eyebrow">
          今天 · {{ todayPlan?.title ?? '休息日' }}<template v-if="demoMode"> · 示例数据</template>
        </p>
        <h1 class="hero__title">
          {{ heroTitle }}
          <span class="hero__go" aria-hidden="true">›</span>
        </h1>
      </div>
    </div>

    <div v-if="todayInfo.state === 'live' && todayInfo.session" class="hero__live">
      <span class="dot" />
      <span>{{ todayInfo.session.title }}</span>
      <span class="hero__live-time">{{ shortDate(todayInfo.session.businessDate) }} 开始</span>
    </div>

    <div
      v-else-if="(todayInfo.state === 'done' || todayInfo.state === 'partial') && todayInfo.session"
      class="hero__plan"
    >
      <div class="hero__plan-head">
        <span class="label">{{ todayInfo.state === 'partial' ? '今天部分完成' : '今天完成' }}</span>
        <span class="chip chip--sm hero__chip">{{ todayInfo.credited ? '已计入周目标' : '未计入周目标' }}</span>
      </div>
      <p class="hero__plan-title">{{ todayInfo.session.title }}</p>
      <div class="hero__exercises">
        <span class="hero__ex">{{ todayInfo.session.exercises.length }} 个动作</span>
        <span class="hero__ex">{{ completedSetCount(todayInfo.session) }}/{{ plannedSetCount(todayInfo.session) }} 组</span>
        <span class="hero__ex">{{ formatVolume(sessionVolumeGrams(todayInfo.session), 'kg') }} 容量</span>
      </div>
      <p v-if="todayInfo.state === 'partial'" class="tiny hero__plan-note">
        还没练完，可以继续这场把剩下的组记完。
      </p>
    </div>

    <div v-else-if="todayInfo.state === 'moved' && todayInfo.movedTo" class="hero__plan">
      <div class="hero__plan-head">
        <span class="label">今天原计划</span>
        <span class="chip chip--sm hero__chip">顺延至 {{ shortDate(todayInfo.movedTo) }}</span>
      </div>
      <p class="hero__plan-title">{{ todayInfo.occurrence?.title }}</p>
      <p class="tiny hero__plan-note">今天不用补，按新日期练即可；想加练可以开始一场空白训练。</p>
    </div>

    <div v-else-if="todayInfo.state === 'rest'" class="hero__plan">
      <div class="hero__plan-head">
        <span class="label">休息日</span>
        <span class="chip chip--sm hero__chip">本周 {{ doneThisWeek }}/{{ weekGoal }}</span>
      </div>
      <p class="hero__plan-title">休息也是训练的一部分</p>
      <p class="tiny hero__plan-note">想动的话，下面开一场自由训练；不计入周目标，也不会打乱计划。</p>
    </div>

    <div v-else-if="todayPlan" class="hero__plan">
      <div class="hero__plan-head">
        <span class="label">{{ todayInfo.occurrence ? '今日计划' : '按模板今天该练' }}</span>
        <span class="chip chip--sm hero__chip">{{ todayPlan.exercises.length }} 个动作 · {{ todayPlanSets }} 组</span>
      </div>
      <p class="hero__plan-title">{{ todayPlan.title }}</p>
      <div class="hero__exercises">
        <span v-for="ex in todayPlan.exercises.slice(0, 4)" :key="ex.exerciseId" class="hero__ex">
          {{ exerciseName(ex.exerciseId) }}
        </span>
      </div>
      <p v-if="!todayInfo.occurrence" class="tiny hero__plan-note">
        没排进本周计划，练了算加练，不影响周目标。
      </p>
    </div>

    <div class="hero__actions">
      <button
        class="btn btn--action btn--lg"
        data-testid="today-hero-primary"
        @click="onPrimary"
      >
        <svg
          v-if="todayInfo.state !== 'partial' && todayInfo.state !== 'done' && todayInfo.state !== 'moved'"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
        >
          <path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10" />
        </svg>
        {{ todayHeroPrimaryLabel(todayInfo.state) }}
      </button>
      <button class="btn btn--ghost btn--lg hero__ghost" @click="emit('go-train')">
        {{ todayHeroSecondaryLabel(todayInfo.state) }}
      </button>
    </div>

    <p v-if="todayInfo.state === 'done' && !todayInfo.credited" class="hero__hint">
      这场只记录了训练次数，没有计入本周目标（结束时可勾选「本次计入周目标」）。
    </p>
    <p v-else-if="todayInfo.state === 'partial' && !todayInfo.credited" class="hero__hint">
      没练完的场次默认不计入周目标；确认这次就练到这儿，可在记录里手动关联。
    </p>
  </section>
</template>

<style scoped>
.hero {
  padding: 22px;
  background: radial-gradient(120% 90% at 100% 0%, var(--ink-glow) 0%, var(--surface-ink) 55%);
  overflow: hidden;
}

.hero__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

/* 大块深色区域必须可点：之前整块没反应，用户会以为界面卡死 */
.hero__head-main {
  flex: 1;
  min-width: 0;
  cursor: pointer;
}

.hero__head-main:active {
  opacity: 0.72;
}

.hero__head-main:focus-visible {
  outline: 2px solid rgba(var(--inv-rgb), 0.5);
  outline-offset: 6px;
  border-radius: 12px;
}

.hero__go {
  display: inline-block;
  margin-left: 6px;
  font-size: 0.62em;
  opacity: 0.45;
  transform: translateY(-0.12em);
}

.hero__eyebrow {
  font-size: 12px;
  letter-spacing: 0.06em;
  color: rgba(var(--inv-rgb), 0.56);
  margin-bottom: 10px;
}

.hero__title {
  /* 真机 369px 宽时 6vw≈22px 偏小，但 clamp 下限 27px 又会把
     "把这一组，记下来" 顶成两行且断在词中间。用 8vw 让它在
     窄屏略小、宽屏仍受 38px 上限约束。 */
  font-size: clamp(24px, 7.6vw, 38px);
  line-height: 1.08;
  /* 中文不用负字距：负值会让行尾可断位置变怪，出现"记 / 下来" */
  letter-spacing: -0.02em;
  font-weight: 700;
  /* 优先在逗号处断行，别把词组拆开 */
  word-break: keep-all;
  overflow-wrap: break-word;
  text-wrap: balance;
}

.hero__live {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 16px;
  padding: 11px 14px;
  border-radius: 14px;
  background: rgba(201, 245, 63, 0.12);
  color: var(--action);
  font-size: 13px;
  font-weight: 500;
}

.hero__live-time {
  margin-left: auto;
  color: rgba(201, 245, 63, 0.62);
  font-weight: 500;
  font-size: 12px;
}

.hero__plan {
  margin-top: 18px;
  padding: 14px;
  border-radius: 18px;
  background: rgba(var(--inv-rgb), 0.055);
  border: 1px solid rgba(var(--inv-rgb), 0.08);
}

.hero__plan-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.hero__chip {
  background: rgba(201, 245, 63, 0.16);
  color: var(--action);
}

.hero__plan-title {
  font-size: 17px;
  font-weight: 500;
  letter-spacing: -0.025em;
}

.hero__plan-note {
  margin-top: 8px;
  color: rgba(var(--inv-rgb), 0.55);
  line-height: 1.5;
}

.hero__hint {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(var(--inv-rgb), 0.07);
  color: rgba(var(--inv-rgb), 0.7);
  font-size: 12px;
  line-height: 1.5;
}

.hero__exercises {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}

.hero__ex {
  font-size: 11px;
  padding: 4px 9px;
  border-radius: 999px;
  background: rgba(var(--inv-rgb), 0.08);
  color: rgba(var(--inv-rgb), 0.72);
}

.hero__actions {
  display: flex;
  gap: 10px;
  margin-top: 20px;
}

.hero__actions .btn--action {
  flex: 1;
}

.hero__ghost {
  /*
   * 深色 hero 上的次级按钮：浅色文字已经有了，但 8% 白的底
   * 在深色背景上边界只有 ~1.2:1，看起来像"浮着的一行字"。
   * 提到 14% 底 + 28% 亮描边，按钮形状可辨（PM 深评 P0-6）。
   */
  background: rgba(var(--inv-rgb), 0.14);
  color: var(--text-inverse);
  border-color: rgba(var(--inv-rgb), 0.28);
}

.hero .label {
  color: rgba(var(--inv-rgb), 0.5);
}
</style>
