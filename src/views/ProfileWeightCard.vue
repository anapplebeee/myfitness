<script setup lang="ts">
/**
 * 我的页顶部体重卡：当前体重、相对目标的涨跌色、趋势折线。
 */
import Sparkline from '../components/Sparkline.vue';

const props = defineProps<{
  latestKg: number | null;
  changeLabel: string;
  goalKg: number | null;
  tone: string;
  points: number[];
  startDate?: string;
  endDate?: string;
}>();
void props;

const emit = defineEmits<{ (e: 'set-goal'): void }>();
</script>

<template>
  <section class="card card--ink stat-panel weight">
    <div class="weight__top">
      <div>
        <p class="label">当前体重</p>
        <p class="weight__value">
          {{ latestKg !== null ? latestKg.toFixed(1) : '—' }}<span>kg</span>
        </p>
        <p v-if="changeLabel" class="weight__delta" :class="`tone-${tone}`">
          {{ changeLabel }}
        </p>
      </div>
      <div class="weight__goal">
        <span class="tiny">目标</span>
        <strong v-if="goalKg">{{ goalKg.toFixed(1) }} kg</strong>
        <button v-else type="button" class="weight__unset" @click="emit('set-goal')">未设置目标</button>
      </div>
    </div>
    <template v-if="points.length > 1">
      <Sparkline :points="points" :height="64" tone="progress" />
      <div v-if="startDate && endDate" class="weight__dates">
        <span>{{ startDate }}</span>
        <span>{{ endDate }}</span>
      </div>
    </template>
    <p v-else class="weight__hint">
      {{ points.length ? '再记录一天，就能看到体重趋势。' : '点「记体重」，记录两天就能看到趋势。' }}
    </p>
  </section>
</template>

<style scoped>
.weight__hint {
  font-size: var(--fs-caption);
  line-height: 1.55;
  color: var(--on-panel-muted);
}

.weight__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.weight__value {
  font-size: 44px;
  font-weight: 700;
  letter-spacing: -0.05em;
  line-height: 1;
  margin-top: 6px;
}

.weight__value span {
  font-size: 15px;
  color: var(--on-panel-muted);
  margin-left: 4px;
  letter-spacing: 0;
}

.weight__delta {
  margin-top: 8px;
  font-size: 12px;
}

/*
 * 涨跌颜色只表达"是否朝目标走"，不再默认"掉秤=好"。
 * 没设目标体重时用中性灰：App 不知道你在增肌还是减脂。
 */
.weight__delta.tone-good {
  color: var(--success);
}

.weight__delta.tone-bad {
  color: var(--on-ink-warn);
}

.weight__delta.tone-neutral {
  color: var(--on-panel-muted);
}
.weight__goal {
  text-align: right;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.weight__goal .tiny { color: var(--on-panel-muted); }
.weight__goal strong {
  font-size: 16px;
}

.weight__unset {
  color: var(--text-inverse);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  padding-inline: var(--sp-3);
  border-radius: var(--radius-sm);
  background: rgba(var(--inv-rgb), .10);
  min-height: 44px;
}
.weight__dates {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 11px;
  color: var(--on-panel-muted);
}
</style>
