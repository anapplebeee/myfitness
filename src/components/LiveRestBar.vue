<script setup lang="ts">
/**
 * 训练现场的组间休息：计时中与到点提示分成两张卡。
 */
defineProps<{
  running: boolean;
  finished: boolean;
  remainingText: string;
  progress?: number;
}>();

const emit = defineEmits<{
  (e: 'sub15'): void;
  (e: 'add30'): void;
  (e: 'skip'): void;
  (e: 'dismiss'): void;
}>();
</script>

<template>
  <Transition name="rest-feedback">
    <div v-if="running" class="rest card card--ink">
      <div class="rest__row">
        <div>
          <p class="label">组间休息</p>
          <p class="rest__time mono">{{ remainingText }}</p>
        </div>
        <div class="rest__controls">
          <button class="btn btn--ghost btn--sm rest__btn" type="button" @click="emit('add30')">+30s</button>
          <button class="btn btn--ghost btn--sm rest__btn" type="button" @click="emit('sub15')">-15s</button>
          <button class="btn btn--ghost btn--sm rest__skip" type="button" @click="emit('skip')">跳过</button>
        </div>
      </div>
      <div v-if="progress !== undefined" class="rest__track" aria-hidden="true">
        <div class="rest__fill" :style="{ transform: `scaleX(${progress / 100})` }" />
      </div>
    </div>
  </Transition>
  <Transition name="rest-feedback">
    <div v-if="!running && finished" class="rest rest--done card" role="status">
      <div class="rest__row">
        <div>
          <p class="label">休息结束</p>
          <p class="rest__done-text">可以开始下一组</p>
        </div>
        <button class="btn btn--ghost btn--sm" type="button" @click="emit('dismiss')">知道了</button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.rest {
  position: sticky;
  top: 8px;
  z-index: 15;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px var(--sp-3) var(--sp-2);
  border-radius: var(--radius-md);
}
.rest.card--ink {
  background: radial-gradient(100% 140% at 0 0, var(--ink-glow), transparent 70%), var(--surface-ink);
}
.rest__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.rest__controls { display: flex; flex-wrap: wrap; justify-content: end; gap: 4px; }
.rest .label { color: rgba(var(--inv-rgb), .76); font-size: var(--fs-micro); line-height: 1.3; }
.rest--done .label { color: var(--text-2); }
.rest .btn { min-height: 44px; min-width: 44px; padding-inline: 7px; border-radius: 10px; }
.rest .btn:focus-visible { outline-color: var(--text-inverse); }
.rest--done .btn:focus-visible { outline-color: var(--text); }
.rest__time {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.03em;
  color: var(--progress);
  line-height: 1.05;
}
.rest .rest__btn {
  background: rgba(var(--inv-rgb), 0.1);
  color: var(--text-inverse);
}
.rest .rest__skip { color: var(--text-inverse); border-color: rgba(var(--inv-rgb), .26); }
.rest__track {
  height: 3px;
  border-radius: 999px;
  background: rgba(var(--inv-rgb), 0.14);
  overflow: hidden;
}
.rest__fill {
  height: 100%;
  border-radius: 999px;
  background: var(--progress);
  transform-origin: left center;
  transition: transform 500ms linear;
}
.rest-feedback-enter-active {
  transition: opacity 160ms var(--ease-out), transform 160ms var(--ease-out);
}
.rest-feedback-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.rest--done {
  border: 1px solid rgba(201, 245, 63, 0.5);
  background: rgba(201, 245, 63, 0.16);
}
.rest__done-text {
  font-size: 17px;
  font-weight: 700;
  color: var(--text);
}
@media (max-width: 359px) {
  .rest { padding: 7px 8px; }
  .rest__row { gap: 6px; }
  .rest .btn { padding-inline: 8px; }
  .rest__time { font-size: 23px; }
}
@media (max-height: 480px) {
  .rest { position: static; }
}
</style>
