<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { shortDate, weekdayLabel } from '../domain/units';
import { statusLabel, targetNarrative, type DayCell, type DayState, type WeekResult } from '../domain/week';

const props = defineProps<{ days: DayCell[]; result: WeekResult; today: string }>();
defineEmits<{ open: []; 'open-day': [date: string] }>();
const entry = ref<HTMLButtonElement>();
defineExpose({
  focusContext: () => {
    entry.value?.focus({ preventScroll: true });
    entry.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  },
});
const description = useId();
const stateNames: Record<DayState, string> = {
  rest: '休息', scheduled: '待练', in_progress: '进行中', done: '已练',
  missed: '未练', excused: '已豁免', partial: '未完成', unfinished: '未结束',
};
const notes = computed(() => props.days
  .filter((day) => day.missedNote)
  .map((day) => `${shortDate(day.date)}${day.missedNote}`).join('；'),
);
</script>

<template>
  <section class="week card tap-card">
    <div class="week__head">
      <h2 class="h2">本周训练</h2>
      <button
        ref="entry"
        type="button"
        :aria-describedby="description"
        aria-label="查看周目标"
        @click="$emit('open')"
      >
        周目标
        <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path d="m7 5 5 5-5 5" />
        </svg>
      </button>
    </div>
    <div class="week__strip">
      <button
        v-for="day in days"
        type="button"
        :key="day.date"
        class="week__day"
        :class="[`is-${day.primary}`, { 'is-today': day.date === today }]"
        :aria-current="day.date === today ? 'date' : undefined"
        :aria-label="shortDate(day.date) + ' ' + stateNames[day.primary]"
        @click="$emit('open-day', day.date)"
      >
        <span>{{ weekdayLabel(day.date) }}</span>
        <time :datetime="day.date">{{ Number(day.date.slice(-2)) }}</time>
        <span class="week__status">{{ stateNames[day.primary] }}</span>
      </button>
    </div>
    <div v-if="result.minimumTarget" class="bar week__progress" aria-hidden="true">
      <div class="bar__fill" :style="{ '--fill-ratio': Math.min(1, result.completedOccurrences / result.minimumTarget) }" />
    </div>
    <div :id="description" class="week__summary">
      <p v-if="result.minimumTarget" class="week__metric">
        <strong>{{ result.completedOccurrences }}</strong>
        <span> / {{ result.minimumTarget }} 项达成</span>
        <span class="week__badge">{{ statusLabel(result.status) }}</span>
      </p>
      <p v-else class="week__metric">{{ statusLabel(result.status) }}</p>
      <p v-if="result.originalPlanned !== result.adjustedPlanned" class="tiny">{{ targetNarrative(result) }}</p>
      <p v-else class="tiny">本周练了 {{ result.trainingDays }} 天 · 共 {{ result.actualSessionCount }} 次</p>
      <p v-if="notes" class="tiny">{{ notes }}</p>
    </div>
  </section>
</template>

<style scoped>
.week {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-4);
}
.week__head,
.week__head button {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.week__head h2 { font-weight: var(--fw-bold); }
.week__head button { color: var(--text-2); font-size: var(--fs-label); padding: 0; }
.week__head button::after { content: ''; position: absolute; inset: 0; border-radius: var(--radius-lg); }
.week__head button:focus-visible::after { outline: 2px solid var(--text); }
.week__strip { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; }
.week__day {
  position: relative;
  display: grid;
  border: 0;
  background: none;
  min-height: 48px;
  justify-items: center;
  gap: 4px;
  color: var(--text-3);
  font-size: var(--fs-micro);
  border-radius: var(--radius-sm);
  padding: var(--sp-2) 0;
  text-align: center;
}
.week__day time {
  color: var(--text);
  font-size: var(--fs-h2);
  font-weight: var(--fw-bold);
  font-variant-numeric: tabular-nums;
}
.week__status { line-height: 1.25; }
.is-done { background: var(--success-soft); color: var(--success-ink); }
.is-in_progress, .is-scheduled { background: rgba(var(--ink-rgb), .045); color: var(--text); }
.is-missed, .is-unfinished { color: var(--clay); }
.is-today { color: var(--text-inverse); background: var(--surface-ink); box-shadow: inset 0 0 0 1px var(--action); }
.is-today time, .is-today .week__status { color: var(--action); }
.week__progress { height: 5px; background: rgba(var(--ink-rgb), .08); }
.week__progress .bar__fill { background: var(--progress-ink); }
.week__summary { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 10px; }
.week__metric { font-size: var(--fs-label); color: var(--text-2); }
.week__metric strong { font-size: var(--fs-h2); color: var(--text); }
.week__badge { margin-left: 6px; font-size: var(--fs-caption); }
@media (min-width: 780px) {
  .week { padding: var(--sp-5); gap: var(--sp-4); }
  .week__strip { flex: 1; gap: 5px; }
  .week__day { align-content: center; gap: var(--sp-3); }
  .week__day time { font-size: 22px; }
}
/*
 * 窄屏下优先保证每个日期按钮的触控宽度不低于 44px：
 * 390px 视口默认布局每格只有约 43px，360px 更窄到约 39px。
 * 用收紧内边距和列间距把 360–400px 的 7 列压进 44px 下限；
 * 320px 级超窄屏一行放不下 7×44px，改为 4+3 两行，仍保持每格 ≥44px 且页面不横向溢出。
 */
@media (max-width: 400px) {
  .week { padding-inline: 10px; }
  .week__strip { gap: 2px; }
}
@media (max-width: 375px) {
  .week { padding-inline: 5px; }
  .week__strip { gap: 1px; }
}
@media (max-width: 359px) {
  .week { padding-inline: 10px; }
  .week__strip {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 3px;
  }
}
</style>
