<script setup lang="ts">
/**
 * 饮食页的饮水进度与快捷添加。
 * 抽出来后可以不启动整页就验证进度文案和添加事件。
 */
withDefaults(
  defineProps<{
    totalMl: number;
    goalMl: number | null;
    pct: number | null;
    hint: string;
    amounts: readonly number[];
    isToday?: boolean;
  }>(),
  { isToday: true },
);

const emit = defineEmits<{ (e: 'add', ml: number): void }>();
</script>

<template>
  <section class="card water-card">
    <div class="water-card__main">
      <div class="water-card__text">
        <p class="label">{{ isToday ? '今日饮水' : '当日饮水' }}</p>
        <p class="h3">{{ totalMl || '—' }}<span class="tiny"> ml</span></p>
        <p v-if="goalMl" class="tiny">参考目标 {{ goalMl }} ml</p>
        <p class="tiny">{{ totalMl ? hint : '暂无记录' }}</p>
      </div>
      <div
        v-if="totalMl && goalMl && pct !== null"
        class="ring ring--water"
        :style="{ '--pct': pct ?? 0 }"
        role="img"
        :aria-label="`已记饮水 ${totalMl} 毫升，参考目标 ${goalMl} 毫升`"
      >
        <div class="ring__inner ring__inner--water">
          <svg
            class="water-drop"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3.2c3.2 4 5.4 6.7 5.4 9.6a5.4 5.4 0 1 1-10.8 0c0-2.9 2.2-5.6 5.4-9.6Z" />
          </svg>
          <span class="ring__num ring__num--water">{{ pct ?? 0 }}<span>%</span></span>
        </div>
      </div>
    </div>
    <div class="water-card__actions">
      <button v-for="ml in amounts" :key="ml" class="btn btn--ghost btn--sm" @click="emit('add', ml)">
        +{{ ml }} ml
      </button>
    </div>
  </section>
</template>

<style scoped>
.water-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.water-card__main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.water-card__text { min-width: 0; }
.water-card__actions { display: flex; gap: 8px; }
.water-card__actions .btn { flex: 1; }
.ring--water {
  --size: 84px;
  background:
    radial-gradient(closest-side, var(--card) 76%, transparent 77% 100%),
    conic-gradient(var(--sky) calc(var(--pct) * 1%), rgba(var(--ink-rgb), 0.08) 0);
}
.ring__inner--water { display: flex; flex-direction: column; align-items: center; gap: 1px; }
.water-drop { width: 20px; height: 20px; color: var(--sky); }
.ring__num--water { font-size: 12px; line-height: 1; }
.ring__num--water span { font-size: 11px; color: var(--text-3); }
</style>
