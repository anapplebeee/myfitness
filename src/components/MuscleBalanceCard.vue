<script setup lang="ts">
/**
 * 本周各部位有效组数、恢复度与中周期减载提示。
 *
 * - 展示主肌群工作组与含协同肌群（0.5×）的有效组数
 * - 按大肌群 72h / 小肌群 48h 展示当前恢复百分比
 * - 连续多周高疲劳累积时自动展示减载处方提示，平时保持界面克制整洁
 */
import { computed } from 'vue';
import { store } from '../store/appStore';
import { currentWeekStart } from '../domain/week';
import {
  muscleRecoveryStatus,
  totalMuscleSets,
  weeklyEffectiveMuscleSets,
  weeklyMuscleSets,
} from '../domain/muscle-volume';
import { evaluateDeloadNeed } from '../domain/deload';
import { mondayOf } from '../domain/plan';
import { isValidCompleted } from '../domain/metrics';
import { businessDate, shortDate } from '../domain/units';

const weekStart = computed(() => {
  const now = currentWeekStart();
  if (weeklyMuscleSets(store.state, now).length > 0) return now;
  const lastDate = store.state.sessions
    .filter((s) => isValidCompleted(s))
    .map((s) => s.businessDate)
    .sort()
    .pop();
  return lastDate ? mondayOf(lastDate) : now;
});

const rows = computed(() => weeklyEffectiveMuscleSets(store.state, weekStart.value));
const isCurrent = computed(() => weekStart.value === currentWeekStart());
const total = computed(() => totalMuscleSets(rows.value));
const max = computed(() => rows.value[0]?.effectiveSets ?? 0);

const recoveryMap = computed(() => {
  const map = new Map<string, number>();
  for (const item of muscleRecoveryStatus(store.state, new Date().toISOString())) {
    map.set(item.group, item.recoveryPct);
  }
  return map;
});

const deload = computed(() => evaluateDeloadNeed(store.state.sessions, businessDate()));
</script>

<template>
  <section v-if="rows.length" class="card mb">
    <div class="row between mb__title">
      <div>
        <p class="label">{{ isCurrent ? '本周部位分布' : '最近一周部位分布' }}</p>
        <p class="tiny mb__sub">
          {{ isCurrent ? '' : `${shortDate(weekStart)} 那一周 · ` }}含协同肌群 0.5 组折算，热身不计
        </p>
      </div>
      <span class="chip chip--sm">{{ total }} 组</span>
    </div>

    <div class="mb__rows">
      <div class="mb__row mb__head" aria-hidden="true">
        <span class="tiny">部位</span>
        <span />
        <span class="tiny mb__num">有效组</span>
        <span class="tiny mb__rec">恢复</span>
      </div>
      <div v-for="r in rows" :key="r.group" class="mb__row">
        <span class="tiny mb__name">{{ r.label }}</span>
        <span class="mb__bar">
          <span
            class="mb__fill"
            :class="{ 'mb__fill--warn': r.zone === 'over_mrv' }"
            :style="{ transform: `scaleX(${max > 0 ? r.effectiveSets / max : 0})` }"
          />
        </span>
        <span class="tiny mb__num tnum">{{ r.effectiveSets }}</span>
        <span class="tiny mb__rec tnum" :title="`预计恢复度 ${recoveryMap.get(r.group) ?? 100}%`">
          {{ recoveryMap.get(r.group) ?? 100 }}%
        </span>
      </div>
    </div>

    <div v-if="deload.recommended && deload.prescription" class="mb__deload">
      <p class="tiny mb__deload-title">建议安排减载周</p>
      <p class="tiny mb__deload-text">{{ deload.reason }}。{{ deload.prescription.summary }}。</p>
    </div>
  </section>
</template>

<style scoped>
.mb__title {
  align-items: flex-start;
  gap: 8px;
}
.mb__title .chip { flex: none; }

.mb__sub {
  color: var(--text-3);
  margin-top: 2px;
}

.mb__rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 14px;
}

.mb__row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 40px 38px;
  align-items: center;
  gap: 8px;
}

.mb__head {
  color: var(--text-3);
  margin-bottom: -4px;
}

.mb__head .mb__num {
  color: var(--text-3);
  font-weight: var(--fw-regular);
}

.mb__name {
  color: var(--text-2);
}

.mb__bar {
  height: 8px;
  border-radius: 999px;
  background: rgba(var(--ink-rgb), 0.07);
  overflow: hidden;
}

.mb__fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--progress);
  transform-origin: left center;
  transition: transform 180ms var(--ease-out);
}

.mb__fill--warn {
  background: var(--clay);
}

.mb__num {
  text-align: right;
  color: var(--text);
  font-weight: var(--fw-medium);
}

.mb__rec {
  text-align: right;
  color: var(--text-3);
}

.mb__deload {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--warn-soft);
  color: var(--warn-ink);
}

.mb__deload-title {
  font-weight: var(--fw-bold);
  color: var(--warn-ink);
}

.mb__deload-text {
  margin-top: 2px;
  color: var(--warn-ink);
  line-height: 1.5;
}
</style>
