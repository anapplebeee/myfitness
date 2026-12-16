<script setup lang="ts">
import { computed, ref, watch, onDeactivated } from 'vue';
import {
  adaptiveTdeeHint, evaluateTdeeReview, prepareTdeeReview, requiredLoggedDays,
  type TdeeConfirmation,
} from '../domain/adaptive-tdee';
import { canAdoptAdaptiveTdee, isActiveTdeeAdoption } from '../domain/adopt-tdee';
import { businessDate, shortDate } from '../domain/units';
import NutritionScopeCheck from './NutritionScopeCheck.vue';
import { useToast } from '../composables/useToast';
import { store } from '../store/appStore';

const { push } = useToast();
const review = computed(() => prepareTdeeReview(store.state, businessDate()));
const baseline = computed(() => evaluateTdeeReview(review.value));
const available = computed(() => review.value.days.filter((day) => day.status === 'recorded'));
const minimum = computed(() => requiredLoggedDays(baseline.value.spanDays));
const selected = ref<string[]>([]);
const inScope = ref(false);
const confirmed = ref<TdeeConfirmation>();
const preview = computed(() => confirmed.value ? evaluateTdeeReview(review.value, confirmed.value) : baseline.value);
const active = computed(() => isActiveTdeeAdoption(store.state.tdeeAdoption, store.state.targetKcal));

const coverage = computed(() => {
  const days = review.value.days;
  if (!days.length) return '';
  const missing = days.filter((day) => day.status === 'missing').length;
  const plans = days.filter((day) => day.status === 'plan').length;
  const uncertain = days.filter((day) => day.status === 'uncertain').length;
  return [
    `${shortDate(days[0]!.date)}至${shortDate(days[days.length - 1]!.date)}`,
    `可核对 ${available.value.length}/${days.length} 天`,
    plans && `含计划估算 ${plans} 天`,
    missing && `未记 ${missing} 天`,
    uncertain && `待查 ${uncertain} 天`,
  ].filter(Boolean).join(' · ');
});

// 更换样本、修改目标或重新选择日期，之前预览的数字都不能继续采纳。
function clearReview(): void {
  selected.value = [];
  inScope.value = false;
  confirmed.value = undefined;
}
watch(() => review.value.revision, clearReview);
onDeactivated(clearReview);
watch([selected, inScope], () => { confirmed.value = undefined; });

function confirmDays(): void {
  if (!inScope.value || selected.value.length < minimum.value) return;
  confirmed.value = { revision: review.value.revision, completeDates: [...selected.value], inScope: true };
}

function adopt(): void {
  if (!confirmed.value) return;
  const result = store.adoptAdaptiveTdee(businessDate(), confirmed.value);
  if (!result.ok) {
    clearReview();
    push(result.error, 'error');
    return;
  }
  push(`已将当前热量目标设为 ${store.state.targetKcal} kcal`, 'success');
}

function undo(): void {
  const result = store.undoAdoptedAdaptiveTdee();
  if (!result.ok) push(result.error, 'error');
  else push('已恢复之前的热量目标', 'success');
}
</script>

<template>
  <div class="tdee">
    <p v-if="coverage" class="tiny" data-testid="tdee-coverage">{{ coverage }}</p>
    <template v-if="active">
      <p class="tiny" data-testid="tdee-adopted">当前目标来自上次采纳的估算，饮食记录未改变。</p>
      <button class="btn btn--ghost btn--sm" type="button" data-testid="tdee-undo" @click="undo">
        撤销采纳
      </button>
    </template>
    <template v-else>
      <details v-if="baseline.blocked === 'needs-review'" class="tdee__review">
        <summary>核对饮食，估算维持热量</summary>
        <p class="tiny">
          仅勾选已记全的日子。漏餐、只记了一部分或不确定时不要勾选。含计划估算的日期已排除，确认只用于本次估算。
        </p>
        <NutritionScopeCheck v-model="inScope" />
        <div class="tdee__days">
          <label v-for="day in available" :key="day.date" class="tdee__day">
            <input v-model="selected" type="checkbox" :value="day.date" :aria-label="`${day.date} 已记全`" />
            <span>{{ shortDate(day.date) }}</span>
            <span class="tiny">{{ day.slots }} 餐</span>
            <strong>{{ day.kcal }} kcal</strong>
          </label>
        </div>
        <button
          type="button"
          data-testid="tdee-confirm"
          class="btn btn--ghost btn--sm"
          :disabled="!inScope || selected.length < minimum || !!confirmed"
          @click="confirmDays"
        >
          确认已记全并估算（{{ selected.length }} 天，至少 {{ minimum }} 天）
        </button>
      </details>
      <p class="tiny" role="status" data-testid="tdee-hint">{{ adaptiveTdeeHint(preview) }}</p>
      <template v-if="confirmed && canAdoptAdaptiveTdee(preview)">
        <p class="tiny">体重波动和漏记会影响估算。只替换当前热量目标（{{ store.state.targetKcal ?? '未设置' }}），不改蛋白或历史记录。</p>
        <button class="btn btn--action btn--sm" type="button" data-testid="tdee-adopt" @click="adopt">
          采纳为热量目标
        </button>
      </template>
    </template>
  </div>
</template>

<style scoped>
.tdee { margin-top: 12px; display: grid; justify-items: start; gap: 8px; }
.tdee__review { width: 100%; min-width: 0; }
.tdee__review summary { cursor: pointer; font-size: 14px; font-weight: 600; padding: 12px 0; }
.tdee__days { margin: 8px 0; max-height: min(40vh, 260px); overflow-y: auto; }
.tdee__day { display: flex; align-items: center; gap: 8px; min-height: 44px; font-size: 13px; cursor: pointer; }
.tdee__day strong { margin-left: auto; font-variant-numeric: tabular-nums; }
.tdee__day input { width: 20px; height: 20px; flex: none; }
.tdee .btn { min-height: 44px; height: auto; max-width: 100%; white-space: normal; }
</style>
