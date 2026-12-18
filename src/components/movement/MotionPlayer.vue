<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import MotionFigure from './MotionFigure.vue';
import type { movement } from './poses';

const props = defineProps<{
  name: string;
  exerciseId: string;
  motion: NonNullable<ReturnType<typeof movement>>;
  inline?: boolean;
  suspended?: boolean;
}>();
const surface = ref<HTMLElement>();
const fraction = ref(0);
const halfSpeed = ref(false);
const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const playing = ref(!media?.matches);
const visible = ref(!document.hidden);
const inView = ref(true);
const returning = computed(() => fraction.value >= 0.5);
const phase = computed(() => props.motion.phases[returning.value ? 1 : 0]);
const pose = computed(() => props.motion.at(props.motion.fullCycle ? fraction.value : (1 - Math.cos(fraction.value * 2 * Math.PI)) / 2));
const track = computed(() => {
  if (props.motion.at(0).breath !== undefined) return '';
  return Array.from({ length: 21 }, (_, i) => {
    const p = props.motion.at(i / 20);
    return (p.marker ?? p.arm[1]).join(',');
  }).join(' ');
});

// 全程以实际时间插值；不停留在两张端点图。暂停、离屏或后台时不再请求帧或补播。
let frame: number | undefined;
let last: number | undefined;
let observer: IntersectionObserver | undefined;
function update(now: number): void {
  if (last !== undefined) {
    fraction.value = (fraction.value + Math.min(now - last, 100) / (halfSpeed.value ? 8400 : 4200)) % 1;
  }
  last = now;
  frame = requestAnimationFrame(update);
}
function stop(): void {
  if (frame !== undefined) cancelAnimationFrame(frame);
  last = frame = undefined;
}
function visibility(): void { visible.value = !document.hidden; }
function preference(): void { if (media?.matches) playing.value = false; }
function seek(value: number): void {
  playing.value = false;
  fraction.value = value;
}
function scrub(e: Event): void { seek((e.target as HTMLInputElement).valueAsNumber / 1000); }

onMounted(() => {
  if (typeof IntersectionObserver !== 'undefined' && surface.value) {
    observer = new IntersectionObserver(entries => {
      inView.value = entries[entries.length - 1]?.isIntersecting ?? true;
    });
    observer.observe(surface.value);
  }
  media?.addEventListener?.('change', preference);
  document.addEventListener('visibilitychange', visibility);
  watch(() => playing.value && visible.value && inView.value && !props.suspended, run => {
    stop();
    if (run) frame = requestAnimationFrame(update);
  }, { immediate: true, flush: 'sync' });
});
onBeforeUnmount(() => {
  stop();
  observer?.disconnect();
  document.removeEventListener('visibilitychange', visibility);
  media?.removeEventListener?.('change', preference);
});
</script>

<template>
  <div ref="surface" class="motion" :class="{ 'motion--inline': inline }"
    :data-movement="inline ? undefined : exerciseId" :data-inline-movement="inline ? exerciseId : undefined"
    :inert="suspended" :aria-hidden="suspended || undefined">
    <div class="motion__stage">
      <MotionFigure :pose="pose" :track="track" :name="name" :inline="inline"/>
      <div v-if="!inline" class="motion__phase" aria-hidden="true">
        <span>{{ returning ? '02' : '01' }}</span>{{ phase }}
      </div>
      <span v-if="!inline" class="motion__tag" aria-hidden="true">动作示意</span>
    </div>
    <div v-if="inline" class="motion__now">
      <p>动作参考 <span>{{ returning ? '02' : '01' }} / 02</span></p>
      <strong>{{ phase }}</strong>
      <div class="motion__track" aria-hidden="true"><i :style="{ transform: 'scaleX(' + fraction + ')' }"/></div>
    </div>
    <div class="motion__controls">
      <button type="button" class="motion__play" :aria-label="(playing ? '暂停' : '播放') + (inline ? '循环' : '演示')" @click="playing = !playing">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <path v-if="playing" d="M5 4h5v16H5zM14 4h5v16h-5z"/>
          <path v-else d="M6 3L21 12L6 21Z"/>
        </svg>
      </button>
      <input v-if="!inline" class="motion__seek" aria-label="演示进度" type="range" min="0" max="1000" step="1"
        :aria-valuetext="phase + '，' + Math.round(fraction * 100) + '%'" :value="Math.round(fraction * 1000)"
        :style="{ '--played': (fraction * 100) + '%' }" @input="scrub" />
      <button type="button" class="motion__speed" :aria-pressed="halfSpeed" :aria-label="inline ? '循环半速' : '半速播放'"
        @click="halfSpeed = !halfSpeed">{{ halfSpeed ? '0.5×' : '1×' }}</button>
    </div>
    <div v-if="!inline" class="motion__steps" role="group" aria-label="分步查看">
      <button type="button" @click="seek(0)">起始姿势</button>
      <button type="button" @click="seek(.25)">中间姿势</button>
      <button type="button" @click="seek(.5)">结束姿势</button>
    </div>
  </div>
</template>

<style scoped>
.motion { background: #141b1a; color: #f4f8e8; border-radius: var(--radius-lg); overflow: hidden; }
.motion__stage {
  position: relative;
  background: radial-gradient(ellipse at 50% 78%, #334539, transparent 72%),
    linear-gradient(#efffde08 1px, transparent 1px) center / 26px 26px,
    linear-gradient(90deg, #efffde08 1px, transparent 1px) center / 26px 26px;
}
.motion__stage svg { display: block; width: 100%; height: auto; max-height: 32dvh; }
.motion__tag, .motion__phase {
  position: absolute;
  top: 12px;
  color: #bac7c2;
  line-height: 18px;
  font-size: var(--fs-caption);
}
.motion__tag { right: 14px; }
.motion__phase { left: 14px; display: flex; gap: 6px; color: #eef7ed; }
.motion__phase span { font: bold var(--fs-caption)/18px var(--mono); color: var(--lime); }
.motion__controls, .motion__steps { display: flex; align-items: center; gap: 12px; padding: 0 12px 8px; }
.motion button { color: inherit; min-height: 44px; min-width: 44px; border: 0; border-radius: 100px; background: transparent; }
.motion .motion__play { color: var(--on-lime); background: var(--lime); display: grid; place-items: center; }
.motion__speed { font-weight: var(--fw-bold); font-size: var(--fs-label); }
.motion__speed[aria-pressed=true] { color: var(--lime); }
.motion__seek {
  appearance: none;
  min-width: 0;
  width: 100%;
  height: 44px;
  border: 0;
  padding: 0;
  background: linear-gradient(90deg,var(--lime) var(--played),#505d54 var(--played)) center / 100% 4px no-repeat;
  cursor: pointer;
}
.motion__seek::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border-radius: 50%; background: var(--lime); }
.motion__seek::-moz-range-thumb { border: none; width: 14px; height: 14px; border-radius: 50%; background: var(--lime); }
.motion__steps { border-top: 1px solid #ffffff24; padding: 0 4px; gap: 0; }
.motion__steps button { font-size: var(--fs-label); flex: 1; padding: 0; color: #e2ebdf; }
.motion button:focus-visible, .motion input:focus-visible { outline: 2px solid #f4ffea; outline-offset: -3px; }
.motion button:active { opacity: .8; }
@media (max-height: 480px) {
  .motion__stage svg { max-height: none; height: 174px; }
}
@media (max-width: 359px) {
  .motion__tag { display: none; }
  .motion__phase { left: 9px; top: 6px; font-size: var(--fs-micro); }
}

/* 常驻区不增加整行控件；留足两个 44px 触控区。 */
.motion--inline {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(108px, 1fr);
  grid-template-rows: 1fr auto;
  align-items: center;
  margin: 8px 0 6px;
  border-radius: 16px;
  min-height: 134px;
  background: radial-gradient(ellipse at 28% 67%, #35473c 0, #141b1a 66%);
}
.motion--inline .motion__stage { grid-row: 1/3; align-self: stretch; min-width: 0; background: transparent; }
.motion--inline .motion__stage svg { position: absolute; inset: 0; height: 100%; max-height: none; }
.motion__now { padding: 4px 14px 0 0; min-width: 0; }
.motion__now p { display: flex; justify-content: space-between; font-size: var(--fs-caption); line-height: 18px; color: #c1cec8; }
.motion__now span { color: var(--lime); font: bold var(--fs-micro)/18px var(--mono); }
.motion__now strong { display: block; margin-top: 3px; font-size: var(--fs-h2); font-weight: var(--fw-bold); }
.motion__track { background: #495a52; height: 3px; border-radius: 3px; overflow: hidden; margin-top: 8px; }
.motion__track i { display: block; background: var(--lime); height: 100%; transform-origin: left center; }
.motion--inline .motion__controls { padding: 0 8px 8px 0; gap: 8px; }
.motion--inline .motion__speed { background: #ffffff14; padding-inline: 10px; }
.motion--inline .motion__speed[aria-pressed=true] { background: #c9f53f24; }
@media (max-height: 740px), (max-width: 359px) {
  .motion--inline { min-height: 110px; margin-block: 4px; }
  .motion__now { padding: 0 10px 0 0; }
  .motion__now strong { font-size: var(--fs-h3); margin-top: 1px; }
  .motion__now p { font-size: var(--fs-micro); }
  .motion__track { margin-top: 4px; }
  .motion--inline .motion__controls { gap: 6px; padding-bottom: 6px; }
}
</style>
