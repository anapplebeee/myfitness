<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { store } from '../store/appStore';
import { lookupExercise, MUSCLES, exerciseName } from '../content/exercises';
import { DEMO_ATTRIBUTION, demoFrames, demoImage } from '../content/demo';
import { EPLEY_FORMULA_TEXT } from '../domain/personal-record';
import { volumeEligible } from '../domain/tracking';
import { useBackLayer } from '../composables/useBackLayer';
import { useLoadUnit } from '../composables/useLoadUnit';
import { formCuesOf, hasStructuredCues } from '../domain/exercise-cues';
import { movement } from './movement/poses';
import { previousEffort } from './movement/previousEffort';
import MotionPlayer from './movement/MotionPlayer.vue';

const props = defineProps<{ exerciseId: string; restText?: string }>();
const emit = defineEmits<{ (e: 'close'): void }>();
useBackLayer(() => emit('close'));

const def = computed(() => lookupExercise(props.exerciseId));
const name = computed(() => exerciseName(props.exerciseId));
const motion = computed(() => movement(props.exerciseId));
const frames = computed(() => demoFrames(props.exerciseId));
const photo = ref(false);
const photoIndex = ref(0);
const failed = ref(false);
const primary = computed(() => demoImage(props.exerciseId));
const image = computed(() => frames.value?.[photoIndex.value] ?? primary.value);
const muscle = computed(() => MUSCLES.find((m) => m.id === def.value?.group)?.label);
const cues = computed(() => formCuesOf(def.value));
const mistakes = computed(() => def.value?.mistakes ?? []);
const breathing = computed(() => def.value?.breathing?.trim());
const hasCues = computed(() => hasStructuredCues(def.value));
const { unit } = useLoadUnit();
const mode = computed(() => {
  if (def.value?.load === 'assistance') return '辅助重量 × 次数';
  if (def.value?.mode === 'duration') return '计时';
  if (def.value?.mode === 'distance_duration') return '距离 + 时长';
  return def.value?.mode === 'reps' ? '自重次数' : '重量 × 次数';
});
const previous = computed(() => previousEffort(def.value, store.state.sessions, unit.value));
const showsEpley = computed(() => def.value?.mode === 'load_reps' && volumeEligible(def.value.load));
const showMotion = computed(() => !!motion.value && !photo.value);
watch(() => props.exerciseId, () => { photo.value = false; photoIndex.value = 0; });
watch(image, () => { failed.value = false; });

// 仅关闭最上层，不丢训练输入和组间计时。键盘焦点不穿透到底下的完成/放弃按钮。
const panel = ref<HTMLElement>();
const close = ref<HTMLButtonElement>();
let origin: HTMLElement | null;
onMounted(() => {
  origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  close.value?.focus({ preventScroll: true });
});
onBeforeUnmount(() => { if (origin?.isConnected) origin.focus({ preventScroll: true }); });
function retainFocus(event: KeyboardEvent): void {
  const stops = panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)');
  if (!stops?.length) return;
  const first = stops[0]!, last = stops[stops.length - 1]!;
  if (document.activeElement === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
</script>

<template>
  <div class="sheet demo-layer" role="dialog" aria-modal="true" :aria-label="name"
    @click.self="emit('close')" @keydown.esc.stop.prevent="emit('close')" @keydown.tab="retainFocus">
    <div ref="panel" class="sheet__panel demo">
      <div class="sheet__head">
        <div class="demo__title">
          <p class="label">{{ [muscle, def?.equipment].filter(Boolean).join(' · ') || '动作要领' }}</p>
          <h2 class="h2">{{ name }}</h2>
        </div>
        <span v-if="restText" class="demo__rest" role="timer">{{ restText }}</span>
        <button ref="close" class="icon-btn" type="button" aria-label="关闭" @click="emit('close')">
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M4 4L16 16M4 16L16 4"/>
          </svg>
        </button>
      </div>
      <MotionPlayer v-if="motion && showMotion" :key="exerciseId" :motion="motion" :name="name" :exercise-id="exerciseId"/>
      <template v-else-if="image">
        <div class="demo__photo">
          <img v-if="!failed" :key="image" :src="image" :alt="name + ' 姿势参考图'" decoding="async" @error="failed = true"/>
          <p v-else class="small">参考图暂时无法加载</p>
        </div>
        <div v-if="frames" class="demo__photos" role="group" aria-label="参考图">
          <button v-for="(label,i) in ['图一','图二']" :key="label" type="button"
            :aria-pressed="photoIndex === i" @click="photoIndex = i">{{ label }}</button>
        </div>
      </template>
      <p v-else class="small demo__missing">该动作暂无演示{{ hasCues ? '，可参考下方要领' : '' }}。</p>
      <div v-if="previous || (motion && primary)" class="demo__options">
        <span class="small">{{ previous || mode }}</span>
        <button v-if="motion && primary" type="button" @click="photo = !photo">
          {{ photo ? '返回动画' : '查看参考图' }}
        </button>
      </div>
      <section v-if="cues.length" class="demo__cues">
        <h3 class="h3">姿势要点</h3>
        <ol class="demo__list">
          <li v-for="(c, i) in cues" :key="i"><span aria-hidden="true">{{ i+1 }}</span>{{ c }}</li>
        </ol>
      </section>
      <section v-if="mistakes.length" class="demo__cues">
        <h3 class="h3">常见错误</h3>
        <p class="small">{{ mistakes.join('、') }}</p>
      </section>
      <section v-if="breathing" class="demo__cues">
        <h3 class="h3">呼吸</h3>
        <p class="small">{{ breathing }}</p>
      </section>
      <p v-if="!hasCues" class="small demo__missing">这个动作没有内置要领。请控制动作幅度，如有疼痛立即停止。</p>
      <p v-if="showMotion" class="tiny demo__formula">图解仅作动作参考，幅度和节奏因人而异。</p>
      <p v-if="showsEpley && previous" class="tiny demo__formula">{{ EPLEY_FORMULA_TEXT }}</p>
      <p v-if="image && !showMotion && !failed" class="tiny demo__credit">{{ DEMO_ATTRIBUTION }}</p>
      <button class="btn btn--primary btn--block" type="button" @click="emit('close')">知道了</button>
    </div>
  </div>
</template>

<style scoped>
/* 进场首帧若 visibility:hidden，浏览器会拒绝把焦点从“演示”移到“关闭”。
   遮罩和面板仍按全局规则过渡；离场不改变全局时序。 */
.demo-layer.sheet-enter-from { visibility: visible; }
.demo { padding: 0 var(--sp-4) max(var(--sp-4),var(--workflow-safe-bottom)); }
.demo .sheet__head {
  align-items: center;
  background: var(--card);
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 14px 0;
  margin-bottom: 0;
}
.demo__title { min-width: 0; flex: 1; overflow-wrap: anywhere; }
.demo__title h2 { font-size: 21px; font-weight: var(--fw-bold); margin-top: 2px; }
.demo__rest {
  flex: none;
  padding: 6px 9px;
  border-radius: 9px;
  color: var(--success-ink);
  background: var(--success-soft);
  font-size: var(--fs-caption);
  font-weight: var(--fw-bold);
  font-variant-numeric: tabular-nums;
}
.demo__photo {
  display: grid;
  place-items: center;
  aspect-ratio: 3/2;
  background: var(--paper-card);
  overflow: hidden;
  border-radius: var(--radius-md);
}
.demo__photo img { width: 100%; height: 100%; object-fit: contain; min-height: 0; }
.demo__options, .demo__photos { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.demo__photos { margin-top: 8px; }
.demo__options { min-height: 44px; border-bottom: 1px solid var(--line); }
.demo button:not(.btn,.icon-btn) { font-size: var(--fs-label); font-weight: var(--fw-bold); min-height: 44px; }
.demo__options button { margin-left: auto; color: var(--action-ink); }
.demo__photos button { flex: 1; color: var(--text-2); background: var(--paper-card); border-radius: var(--radius-sm); }
.demo__photos button[aria-pressed=true] { background: var(--action-soft); color: var(--action-ink); }
.demo__cues { margin-top: 12px; overflow-wrap: anywhere; }
.demo__cues h3 { margin-bottom: 8px; font-weight: var(--fw-bold); }
.demo__list { margin: 0; padding: 0; display: grid; gap: 7px; }
.demo__list li { display: flex; gap: 9px; align-items: baseline; font-size: var(--fs-body); line-height: 1.55; }
.demo__list span {
  flex: none;
  display: grid;
  place-items: center;
  width: 21px;
  height: 21px;
  font-size: var(--fs-caption);
  font-weight: var(--fw-bold);
  border-radius: 50%;
  background: var(--paper-deep);
}
.demo__missing, .demo__formula, .demo__credit { margin-top: 12px; color: var(--text-3); line-height: 1.5; }
.demo .btn--block { margin-top: 16px; }
@media (max-width: 359px) {
  .demo .sheet__head { gap: 6px; }
  .demo__title h2 { font-size: 18px; }
  .demo { padding-inline: 12px; }
}
</style>
