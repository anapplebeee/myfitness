<script setup lang="ts">
/**
 * 新建或编辑自定义动作。
 *
 * 记录方式与内置库相同；创建后不可改（基线：有历史时换模式需新建动作）。
 */
import { computed, reactive, watch } from 'vue';
import { store } from '../store/appStore';
import { lookupExercise, MUSCLES } from '../content/exercises';
import {
  TRACKING_MODE_OPTIONS,
  type CustomExerciseDraft,
} from '../domain/custom-exercises';
import type { MuscleGroup, TrackingMode } from '../domain/types';
import ExerciseSheet from './ExerciseSheet.vue';
import { useToast } from '../composables/useToast';
import type { Exercise } from '../content/types';

const props = defineProps<{
  exerciseId?: string | null;
  confirmLabel?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved', exercise: Exercise): void;
}>();

const { push } = useToast();

const existing = computed(() => (props.exerciseId ? lookupExercise(props.exerciseId) ?? null : null));
const isEdit = computed(() => Boolean(existing.value));

const draft = reactive<CustomExerciseDraft>({
  name: '',
  mode: 'load_reps',
  group: 'core',
  equipment: '',
  cues: [],
  mistakes: [],
  breathing: '',
});

function resetDraft(): void {
  const ex = existing.value;
  draft.name = ex?.name ?? '';
  draft.mode = ex?.mode ?? 'load_reps';
  draft.group = ex?.group ?? 'core';
  draft.equipment = ex && ex.equipment !== '自定义' ? ex.equipment : '';
  draft.cues = [...(ex?.cues ?? [])];
  draft.mistakes = [...(ex?.mistakes ?? [])];
  draft.breathing = ex?.breathing ?? '';
}

watch(() => props.exerciseId, resetDraft, { immediate: true });

function save(): void {
  const payload = { ...draft };
  const result = isEdit.value && props.exerciseId
    ? store.updateCustomExercise(props.exerciseId, payload)
    : store.addCustomExercise(payload);
  if (!result.ok) {
    push(result.error, 'error');
    return;
  }
  push(isEdit.value ? '已更新动作' : '已创建自定义动作', 'success');
  emit('saved', result.exercise);
}

function remove(): void {
  if (!props.exerciseId) return;
  const error = store.removeCustomExercise(props.exerciseId);
  if (error) {
    push(error, 'error');
    return;
  }
  push('已从动作库移除，历史记录保留为「自定义动作」。');
  emit('close');
}

function modeLabel(mode: TrackingMode): string {
  return TRACKING_MODE_OPTIONS.find((o) => o.id === mode)?.label ?? mode;
}

function setGroup(value: string): void {
  draft.group = value as MuscleGroup;
}

function cuesText(values: string[] | undefined): string {
  return (values ?? []).join('\n');
}

function setCueList(field: 'cues' | 'mistakes', raw: string): void {
  draft[field] = raw.split('\n').map((item) => item.trim()).filter(Boolean);
}
</script>

<template>
  <ExerciseSheet :label="isEdit ? '编辑动作' : '新建动作'" @close="emit('close')">
    <div class="sheet__panel">
      <div class="sheet__head">
        <div>
          <p class="label">自定义动作</p>
          <h2 class="h2">{{ isEdit ? '编辑动作' : '新建动作' }}</h2>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭" @click="emit('close')">✕</button>
      </div>

      <label class="field">
        <span class="tiny">名称</span>
        <input
          v-model="draft.name"
          class="input"
          type="text"
          maxlength="40"
          placeholder="例如 地雷杆深蹲"
          data-testid="custom-ex-name"
        />
      </label>

      <div class="field" style="margin-top: 12px">
        <span class="tiny">记录方式</span>
        <p v-if="isEdit" class="small custom-ex__locked">
          {{ modeLabel(draft.mode) }} · 创建后不能改，换方式请新建动作
        </p>
        <div v-else class="custom-ex__modes">
          <button
            v-for="opt in TRACKING_MODE_OPTIONS"
            :key="opt.id"
            type="button"
            class="custom-ex__mode"
            :class="{ 'is-on': draft.mode === opt.id }"
            :aria-pressed="draft.mode === opt.id"
            @click="draft.mode = opt.id"
          >
            <span class="h3">{{ opt.label }}</span>
            <span class="tiny">{{ opt.hint }}</span>
          </button>
        </div>
      </div>

      <label class="field" style="margin-top: 12px">
        <span class="tiny">肌群</span>
        <select class="input" :value="draft.group" @change="setGroup(($event.target as HTMLSelectElement).value)">
          <option v-for="m in MUSCLES" :key="m.id" :value="m.id">{{ m.label }}</option>
        </select>
      </label>

      <label class="field" style="margin-top: 12px">
        <span class="tiny">器械（可选）</span>
        <input v-model="draft.equipment" class="input" type="text" placeholder="杠铃 / 哑铃 / 自重" />
      </label>

      <label class="field" style="margin-top: 12px">
        <span class="tiny">姿势要点（一行一条）</span>
        <textarea
          class="textarea"
          rows="3"
          :value="cuesText(draft.cues)"
          placeholder="例如 背保持中立"
          @input="setCueList('cues', ($event.target as HTMLTextAreaElement).value)"
        />
      </label>
      <label class="field" style="margin-top: 12px">
        <span class="tiny">常见错误（一行一条）</span>
        <textarea
          class="textarea"
          rows="3"
          :value="cuesText(draft.mistakes)"
          placeholder="例如 膝内扣"
          @input="setCueList('mistakes', ($event.target as HTMLTextAreaElement).value)"
        />
      </label>
      <label class="field" style="margin-top: 12px">
        <span class="tiny">呼吸</span>
        <input v-model="draft.breathing" class="input" type="text" placeholder="例如 下蹲吸气、起来呼气" />
      </label>

      <div class="row gap-10" style="margin-top: 18px">
        <button v-if="isEdit" class="btn btn--ghost btn--block" type="button" @click="remove">删除</button>
        <button class="btn btn--ghost btn--block" type="button" @click="emit('close')">取消</button>
        <button class="btn btn--action btn--block" type="button" data-testid="custom-ex-save" @click="save">
          {{ confirmLabel ?? (isEdit ? '保存' : '保存并选用') }}
        </button>
      </div>
    </div>
  </ExerciseSheet>
</template>

<style scoped>
.custom-ex__modes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 8px;
}

.custom-ex__mode {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 12px;
  border-radius: 14px;
  border: 0;
  background: rgba(var(--ink-rgb), 0.04);
  text-align: left;
  min-height: 64px;
}

.custom-ex__mode.is-on {
  background: var(--surface-ink);
  color: var(--text-inverse);
}

.custom-ex__mode.is-on .tiny {
  color: rgba(var(--inv-rgb), 0.62);
}

.custom-ex__locked {
  margin-top: 6px;
  color: var(--text-2);
}
</style>
