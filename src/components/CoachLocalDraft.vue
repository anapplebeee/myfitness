<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Template } from '../content/types';
import { draftCoachTemplate } from '../domain/coach-template';
import { useToast } from '../composables/useToast';
import { store } from '../store/appStore';

const emit = defineEmits<{ (e: 'preview', draft: Template): void }>();
const { push } = useToast();
const expanded = ref(false);
const slots = ref<number[]>([]);
const gymConfirmed = ref(false);
const ready = computed(() => gymConfirmed.value && (slots.value.length === 2 || slots.value.length === 3));
const days = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function preview(): void {
  if (!ready.value) return;
  const result = draftCoachTemplate(store.newId('tpl'), slots.value, gymConfirmed.value);
  if (!result.ok) push(result.message, 'error');
  else emit('preview', result.template);
}
</script>

<template>
  <section class="card local-draft">
    <p class="label">本机训练草稿</p>
    <p class="tiny">不需要模型或 Key。从内置健身房模板和你选的训练日生成草稿，先审阅，不自动启用。</p>
    <button
      v-if="!expanded"
      class="btn btn--ghost btn--sm"
      type="button"
      @click="expanded = true"
    >选择训练日</button>
    <template v-else>
      <fieldset class="local-draft__days">
        <legend class="tiny">选择 2 或 3 个每周可以训练的日子</legend>
        <label v-for="(day, index) in days" :key="day">
          <input v-model="slots" type="checkbox" :value="index" />
          {{ day }}
        </label>
      </fieldset>
      <label class="small local-draft__confirm">
        <input v-model="gymConfirmed" type="checkbox" />
        我可以使用健身房器材，会在审阅时核对动作
      </label>
      <button class="btn btn--action btn--sm" type="button" :disabled="!ready" @click="preview">预览训练草稿</button>
    </template>
  </section>
</template>

<style scoped>
.local-draft { display: grid; justify-items: start; gap: 9px; }
.local-draft__days { border: 0; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 2px 12px; }
.local-draft__days label, .local-draft__confirm { min-height: 32px; display: inline-flex; align-items: center; gap: 5px; }
</style>
