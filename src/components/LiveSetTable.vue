<script setup lang="ts">
import { computed } from 'vue';
import { exerciseName, lookupExercise } from '../content/exercises';
import { setSummary } from '../domain/tracking';
import { displayLoad } from '../domain/units';
import type { SessionExercise, SetRecord } from '../domain/types';
import type { LoadUnit } from '../composables/useLoadUnit';
import type { DraftSet } from './liveDraft';

const props = defineProps<{
  exercise: SessionExercise;
  history: readonly SetRecord[];
  unit: LoadUnit;
  saving: boolean;
  draftFor: (exerciseId: string, set: SetRecord) => DraftSet;
}>();
defineEmits<{
  (e: 'input', id: string, patch: Partial<DraftSet>): void;
  (e: 'complete', set: SetRecord): void;
  (e: 'skip', id: string): void;
  (e: 'undo', set: SetRecord): void;
  (e: 'rpe', set: SetRecord, value: number | null): void;
  (e: 'add'): void;
}>();

const definition = computed(() => lookupExercise(props.exercise.exerciseId));
const name = computed(() => exerciseName(props.exercise.exerciseId));
const mode = computed(() => definition.value?.mode ?? 'load_reps');
const quantity = computed(() => {
  if (mode.value === 'reps') return '次数';
  if (mode.value === 'duration') return '时长（秒）';
  if (mode.value === 'distance_duration') return '距离（米） / 秒';
  const load = definition.value?.load;
  const label = load === 'assistance' ? '辅助' : load === 'perImplement' ? '单只' : load === 'added' ? '额外' : '重量';
  return `${label} (${props.unit}) × 次数`;
});

// 每次变化只遍历当前动作一次；历史来自父组件的一次查询，不在每个输入框内扫全库。
const rows = computed(() => {
  let work = 0;
  let warm = 0;
  let found = false;
  return props.exercise.sets.map((set) => {
    const isWarm = set.kind === 'warmup';
    const number = isWarm ? ++warm : ++work;
    const current = !found && !isWarm && set.status === 'planned';
    if (current) found = true;
    const previous = isWarm ? null : props.history[number - 1];
    const grams = previous?.loadGrams ?? set.loadGrams;
    return {
      set, isWarm, number, current,
      label: `${isWarm ? '热身' : ''}第 ${number} 组`,
      loadHint: grams == null ? '—' : String(displayLoad(grams, props.unit)),
      repsHint: String(previous?.reps ?? props.exercise.repMin),
      summary: definition.value && set.status === 'completed' ? setSummary(definition.value, set, props.unit) : '—',
    };
  });
});

// 软键盘的“下一项”只移焦，不误提交。最后一个输入框按回车聚焦勾选键，再确认。
function advance(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const target = event.target as HTMLElement;
  const row = target.closest('.set');
  if (!row) return;
  const controls = Array.from(row.querySelectorAll<HTMLElement>('.set__input, .set__check'));
  controls[controls.indexOf(target) + 1]?.focus();
}
</script>

<template>
  <div class="sets">
    <template v-for="row in rows" :key="row.set.id">
      <div v-if="row.number === 1" class="sets__head">
        <span>{{ row.isWarm ? '热身' : '工作组' }}</span>
        <span>{{ quantity }}</span>
        <span>完成</span>
        <span>跳过</span>
      </div>

      <div
        class="set"
        role="group"
        :aria-label="row.label"
        :aria-current="row.current ? 'step' : undefined"
        :class="[`set--${row.set.status}`, { 'set--warmup': row.isWarm, 'is-current': row.current }]"
      >
        <span class="set__idx">
          <span v-if="row.isWarm">热</span>{{ row.number }}
        </span>
        <span v-if="row.set.status === 'completed'" class="set__done">
          <strong>{{ row.summary }}</strong>
          <select
            class="set__rpe-select"
            :aria-label="`${row.label}主观强度`"
            :disabled="saving"
            :value="row.set.rpe ?? ''"
            @change="$emit('rpe', row.set, ($event.target as HTMLSelectElement).value ? Number(($event.target as HTMLSelectElement).value) : null)"
          >
            <option value="">RPE</option>
            <option v-for="n in [6, 7, 8, 9, 10]" :key="n" :value="n">{{ n }}</option>
          </select>
        </span>
        <span v-else-if="row.set.status === 'skipped'" class="set__skip">已跳过</span>
        <div
          v-else
          class="set__inputs"
          :class="{ 'set__inputs--single': mode === 'reps' || mode === 'duration' }"
          @keydown.enter.prevent="advance"
        >
          <input
            v-if="mode === 'load_reps'"
            class="input set__input"
            inputmode="decimal"
            enterkeyhint="next"
            :aria-label="`${name} ${row.label} 重量（${unit}）`"
            :value="draftFor(exercise.exerciseId, row.set).load"
            :placeholder="row.loadHint"
            :disabled="saving"
            @input="$emit('input', row.set.id, { load: ($event.target as HTMLInputElement).value })"
          />
          <input
            v-if="mode === 'distance_duration'"
            class="input set__input"
            inputmode="decimal"
            enterkeyhint="next"
            :aria-label="`${row.label} 距离（米）`"
            :value="draftFor(exercise.exerciseId, row.set).distance"
            placeholder="米"
            :disabled="saving"
            @input="$emit('input', row.set.id, { distance: ($event.target as HTMLInputElement).value })"
          />
          <span v-if="mode === 'load_reps' || mode === 'distance_duration'" class="set__x" aria-hidden="true">
            {{ mode === 'load_reps' ? '×' : '/' }}
          </span>
          <input
            v-if="mode === 'load_reps' || mode === 'reps'"
            class="input set__input"
            inputmode="numeric"
            enterkeyhint="done"
            :aria-label="`${name} ${row.label} 次数`"
            :value="draftFor(exercise.exerciseId, row.set).reps"
            :placeholder="row.repsHint"
            :disabled="saving"
            @input="$emit('input', row.set.id, { reps: ($event.target as HTMLInputElement).value })"
          />
          <input
            v-else
            class="input set__input"
            inputmode="numeric"
            enterkeyhint="done"
            :aria-label="`${row.label} 时长（秒）`"
            :value="draftFor(exercise.exerciseId, row.set).duration"
            placeholder="秒"
            :disabled="saving"
            @input="$emit('input', row.set.id, { duration: ($event.target as HTMLInputElement).value })"
          />
        </div>

        <button
          v-if="row.set.status !== 'planned'"
          class="set__undo"
          :aria-label="`${row.set.status === 'completed' ? '撤销' : '恢复'}${row.label}`"
          :disabled="saving"
          @click="$emit('undo', row.set)"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
          </svg>
        </button>
        <template v-else>
          <button class="set__check" :disabled="saving" :aria-label="`完成${row.label}`" @click="$emit('complete', row.set)">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </button>
          <button class="set__skipbtn" :disabled="saving" :aria-label="`跳过${row.label}`" title="跳过" @click="$emit('skip', row.set.id)">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </template>
      </div>
    </template>
    <button class="addset" :disabled="saving" @click="$emit('add')">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
      加一组
    </button>
  </div>
</template>

<style scoped>
.sets {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  margin: 0 -6px;
}
.set,
.sets__head {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) 44px 44px;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border-radius: var(--radius-sm);
}
.sets__head {
  padding-block: 8px 0;
  font-size: var(--fs-caption);
  font-weight: var(--fw-medium);
  color: var(--text-2);
  text-align: center;
}
.set { background: rgba(var(--ink-rgb), .035); }
.set--completed { background: var(--success-soft); }
.set--completed .set__idx { color: var(--success-ink); }
.set--warmup:not(.set--completed) { background: var(--paper-card); }
.set.is-current {
  background: var(--action-soft);
  box-shadow: inset 3px 0 0 var(--action-ink);
}
.set__idx {
  min-width: 0;
  text-align: center;
  font-weight: var(--fw-bold);
  color: var(--text-2);
  font-size: var(--fs-h3);
}
.set--warmup .set__idx { font-size: var(--fs-caption); }
.set__inputs {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 12px minmax(0, 1fr);
  align-items: center;
  text-align: center;
  gap: 3px;
}
.set__inputs--single { grid-template-columns: minmax(0, 1fr); }
.set__input {
  height: 46px;
  padding: 0;
  width: 100%;
  min-width: 0;
  text-align: center;
  font-size: 18px;
  font-weight: var(--fw-bold);
  font-variant-numeric: tabular-nums;
  border-radius: 9px;
  background: var(--card);
  scroll-margin-block: 110px;
}
.set__input:focus { border-color: var(--text); }
.set__x, .set__skip { color: var(--text-2); font-size: var(--fs-label); }
.set__check, .set__skipbtn, .set__undo {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  color: var(--text-2);
}
.set__check { background: var(--card); border: 1px solid var(--line-strong); }
.is-current .set__check { background: var(--surface-ink); color: var(--action); }
.set__check:active { transform: scale(.95); }
.set__done, .set__skip { grid-column: 2 / 4; }
.set__done {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.set__done strong { font-size: 16px; overflow-wrap: anywhere; }
.set__rpe-select {
  min-width: 48px;
  height: 44px;
  border: 1px solid var(--line-strong);
  border-radius: 9px;
  background: var(--card);
  color: var(--text-2);
  font-size: var(--fs-label);
}
.addset {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 44px;
  color: var(--text-2);
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
}
@media (max-width: 365px) {
  .set, .sets__head { grid-template-columns: 34px minmax(0, 1fr) 44px 44px; padding-inline: 3px; gap: 3px; }
  .set__input { font-size: 16px; }
  .set__inputs { gap: 1px; }
  .sets__head { font-size: var(--fs-micro); }
}
</style>
