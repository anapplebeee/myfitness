<script setup lang="ts">
import { POLICY_EXCLUSIONS } from '../domain/nutrition-policy';

const checked = defineModel<boolean>({ required: true });
</script>

<template>
  <div class="nutrition-scope">
    <p class="nutrition-scope__title">适用范围</p>
    <p class="nutrition-scope__exclusions">以下情况不适用：{{ POLICY_EXCLUSIONS.join('、') }}。不确定时请只做记录。</p>
    <label class="nutrition-scope__check">
      <input v-model="checked" type="checkbox" />
      我已成年，确认不属于以上情况
    </label>
  </div>
</template>

<style scoped>
.nutrition-scope { padding: var(--sp-2); border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--card); }
.nutrition-scope__title { font-weight: var(--fw-bold); font-size: var(--fs-label); margin-bottom: 4px; }
.nutrition-scope__exclusions { color: var(--text-2); font-size: var(--fs-caption); line-height: 1.5; }
.nutrition-scope__check { display: flex; align-items: center; min-height: 44px; gap: 8px; font-size: var(--fs-label); cursor: pointer; }
.nutrition-scope__check input { width: 20px; height: 20px; flex: none; accent-color: var(--success-ink); margin: 0; }
[data-theme='dark'] .nutrition-scope__check input { accent-color: var(--action); }
</style>
