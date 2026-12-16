<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { exerciseName } from '../content/exercises';
import { supersetLetters } from '../domain/supersets';
import type { SessionExercise } from '../domain/types';

const props = defineProps<{ exercises: SessionExercise[]; active: number; saving: boolean }>();
defineEmits<{ (e: 'choose', index: number): void; (e: 'add'): void }>();

const tabs = computed(() => {
  const letters = supersetLetters(props.exercises);
  return props.exercises.map((ex) => {
    const work = ex.sets.filter((s) => s.kind !== 'warmup');
    const done = work.filter((s) => s.status === 'completed').length;
    const skipped = work.length && work.every((s) => s.status === 'skipped');
    const progress = skipped ? '已跳过' : done && done === work.length ? '✓' : done ? `${done}/${work.length}` : '';
    const letter = ex.supersetId && letters.get(ex.supersetId);
    return { id: ex.id, name: exerciseName(ex.exerciseId), progress, letter };
  });
});

// 只滚动横条；scrollIntoView 会连页面一起拉走，让正在操作的组失去位置。
const rail = ref<HTMLElement>();
const leftEdge = ref(false);
const rightEdge = ref(false);
let resize: ResizeObserver | undefined;

function updateEdges(): void {
  const el = rail.value;
  leftEdge.value = Boolean(el && el.scrollLeft > 2);
  rightEdge.value = Boolean(el && el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
}
function revealActive(): void {
  const parent = rail.value;
  const item = parent?.children[props.active] as HTMLElement | undefined;
  if (!parent || !item) return;
  const left = item.offsetLeft - parent.scrollLeft;
  if (left < 0 || left + item.offsetWidth > parent.clientWidth) {
    parent.scrollLeft = item.offsetLeft - Math.max(0, (parent.clientWidth - item.offsetWidth) / 2);
  }
  updateEdges();
}
onMounted(() => {
  revealActive();
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(updateEdges);
    if (rail.value) resize.observe(rail.value);
  }
});
watch(rail, (next, before) => {
  if (before) resize?.unobserve(before);
  if (next) resize?.observe(next);
  updateEdges();
}, { flush: 'post', immediate: true });
onUnmounted(() => resize?.disconnect());
watch(() => [props.active, tabs.value.length], revealActive, { flush: 'post' });
</script>

<template>
  <div class="live__exlist" role="group" aria-label="本场动作">
    <div v-if="tabs.length" ref="rail" class="scroll-x rail" :class="{ 'rail--left': leftEdge, 'rail--right': rightEdge }" @scroll.passive="updateEdges">
      <button
        v-for="(tab, i) in tabs"
        :key="tab.id"
        class="chip"
        :class="{ 'chip--on': i === active }"
        :aria-pressed="i === active"
        :disabled="saving"
        @click="$emit('choose', i)"
      >
        <span v-if="tab.letter">{{ tab.letter }}</span>
        <span class="rail__name">{{ tab.name }}</span>
        <span v-if="tab.progress" class="rail__badge">{{ tab.progress }}</span>
      </button>
    </div>
    <button
      class="chip rail__add"
      :class="{ 'rail__add--only': !tabs.length }"
      data-testid="live-add-exercise"
      :disabled="saving"
      @click="$emit('add')"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
      加动作
    </button>
  </div>
</template>

<style scoped>
.live__exlist { display: flex; gap: var(--sp-2); align-items: center; }
.rail {
  flex: 1;
  min-width: 0;
  position: relative;
  padding: 0;
  gap: 5px;
  --rail-start: #000;
  --rail-end: #000;
  mask-image: linear-gradient(to right, var(--rail-start), #000 12px, #000 calc(100% - 18px), var(--rail-end));
}
.rail--left { --rail-start: transparent; }
.rail--right { --rail-end: transparent; }
.rail:has(:focus-visible) { mask-image: none; }
.live__exlist .chip {
  flex: none;
  height: 44px;
  padding: 0 10px;
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  border-radius: var(--radius-sm);
}
.live__exlist .chip::after { display: none; }
.rail .chip:focus-visible { outline-offset: -3px; }
.rail .chip--on:focus-visible { outline-color: var(--action); }
.rail__name { max-width: 36vw; text-overflow: ellipsis; overflow: hidden; }
.rail__badge { font-size: var(--fs-caption); }
.rail__add { color: var(--text); background: var(--card); border: 1px solid var(--line-strong); }
.live__exlist .rail__add--only { width: 100%; height: 54px; justify-content: center; background: var(--action); color: var(--on-action); font-weight: var(--fw-bold); font-size: var(--fs-h3); }
</style>
