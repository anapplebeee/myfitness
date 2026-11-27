<script setup lang="ts">
/**
 * 我的页顶部体重卡：当前体重、相对目标的涨跌色、趋势折线。
 */
import Sparkline from '../components/Sparkline.vue';

const props = defineProps<{
  latestKg: number | null;
  deltaKg: number;
  recordCount: number;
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
  <section class="card card--ink weight">
    <div class="weight__top">
      <div>
        <p class="label">当前体重</p>
        <p class="weight__value">
          {{ latestKg !== null ? latestKg.toFixed(1) : '—' }}<span>kg</span>
        </p>
        <p class="weight__delta" :class="`tone-${tone}`">
          {{ deltaKg > 0 ? '+' : '' }}{{ deltaKg.toFixed(1) }} kg · 近 {{ recordCount }} 次记录
        </p>
      </div>
      <div class="weight__goal">
        <span class="tiny">目标</span>
        <strong v-if="goalKg">{{ goalKg.toFixed(1) }} kg</strong>
        <button v-else type="button" class="weight__unset" @click="emit('set-goal')">未设置目标</button>
      </div>
    </div>
    <Sparkline :points="points" :height="64" tone="progress" />
    <div v-if="startDate && endDate" class="weight__dates">
      <span>{{ startDate }}</span>
      <span>{{ endDate }}</span>
    </div>
  </section>
</template>

<style scoped>
.weight {
  padding: 20px;
  background: radial-gradient(120% 100% at 100% 0%, var(--ink-glow) 0%, var(--surface-ink) 58%);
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
  color: rgba(var(--inv-rgb), 0.5);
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
  color: rgba(var(--inv-rgb), 0.6);
}
.weight__goal {
  text-align: right;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.weight__goal strong {
  font-size: 16px;
}

.weight__unset {
  border: 0;
  background: transparent;
  color: rgba(var(--inv-rgb), 0.86);
  font-size: 14px;
  font-weight: 650;
  padding: 0;
  text-align: right;
  text-decoration: underline;
  text-underline-offset: 3px;
  min-height: 32px;
}
.weight__dates {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 11px;
  color: rgba(var(--inv-rgb), 0.5);
}
</style>
