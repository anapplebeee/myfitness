<script setup lang="ts">
import { computed, ref } from 'vue';
import { store } from '../store/appStore';
import FoodWaterCard from '../components/FoodWaterCard.vue';
import { FOOD_GROUPS, nutritionFor, portionText, searchFoods, unitOf, type Food } from '../content/foods';
import { entriesToCopy, frequentFoodLists, type FrequentFood } from '../domain/food-log';
import { dayMacroSummary, formatFoodEntryMacros, formatMacroGrams, macroPartialHint } from '../domain/food-macros';
import { addDays, businessDate, shortDate } from '../domain/units';
import { adaptiveTdeeFromState, adaptiveTdeeHint } from '../domain/adaptive-tdee';
import { isActiveTdeeAdoption } from '../domain/adopt-tdee';
import { nutritionNumber, portionGrams } from '../domain/nutrition-input';
import { foodEvidence } from '../domain/food-evidence';
import {
  DEFAULT_WATER_GOAL_ML,
  WATER_QUICK_ADD,
  waterProgress,
  waterText,
  waterTotal,
} from '../domain/water';
import { useToast } from '../composables/useToast';
import { useSheetBack } from '../composables/useBackLayer';
import { filterFoods } from '../domain/allergens';
import { ALLERGEN_CODES, FOOD_ALLERGENS } from '../content/allergens';
import type { DietRestriction, FoodEntry } from '../domain/types';
import type { Slot } from '../domain/types';
import { buildMealPlan, planForSlot, type MealPlanItem } from '../domain/meal-plan';
import { monthLabel, monthRange, shiftMonth } from '../domain/calendar';
import type { NavigatePayload } from '../types/nav';


const { push } = useToast();
const emit = defineEmits<{ (e: 'navigate', payload: NavigatePayload): void }>();

/**
 * 当前查看/记录的日期。
 *
 * 原来写死 `businessDate()`，只能记今天——"昨晚忘了记"这条最高频的真实路径
 * 直接走不通（PM 深评 §3.7）。现在可以往回翻并补记，不允许记未来。
 */
const selectedDate = ref(businessDate());
const isToday = computed(() => selectedDate.value === businessDate());

function shiftDate(days: number): void {
  const next = addDays(selectedDate.value, days);
  if (next > businessDate()) return;
  selectedDate.value = next;
}

function goToday(): void {
  selectedDate.value = businessDate();
}

/*
 * 饮食日历。
 *
 * 只有"前一天/后一天"两个按钮时，补记三天前的早饭要点六下，
 * 而且完全看不出哪几天漏记了。月历直接回答"这个月我记了哪几天"。
 * 复用 domain/calendar 的 monthRange，避免自己算月份边界和首格偏移。
 */
const showCalendar = ref(false);
const calAnchor = ref(selectedDate.value);
const calRange = computed(() => monthRange(calAnchor.value));
const loggedDates = computed(() => new Set(store.state.foods.filter((f) => foodEvidence(f) === 'recorded').map((f) => f.date)));
const otherDates = computed(() => new Set(store.state.foods.filter((f) => foodEvidence(f) !== 'recorded').map((f) => f.date)));

interface FoodCalCell {
  date: string;
  inMonth: boolean;
  hasLog: boolean;
  isToday: boolean;
  selected: boolean;
  future: boolean;
}

const calCells = computed<FoodCalCell[]>(() => {
  const range = calRange.value;
  const today = businessDate();
  const cells: FoodCalCell[] = [];
  /*
   * 按格数迭代，不用 while(日期 <= 结束)。
   *
   * 日期一旦算坏（比如 NaN-NaN-01），`d <= to` 永远成立、addDays 又不前进，
   * 主线程会直接锁死——这条路径已经踩过一次（shiftMonth 传错参数格式）。
   * 用 rows*7 当上限，坏数据最多是"格子渲染不对"，不会把页面挂住。
   */
  for (let i = 0; i < range.rows * 7; i += 1) {
    const d = addDays(range.from, i);
    cells.push({
      date: d,
      inMonth: d.slice(0, 7) === range.month,
      hasLog: loggedDates.value.has(d),
      isToday: d === today,
      selected: d === selectedDate.value,
      future: d > today,
    });
  }
  return cells;
});

const monthLoggedCount = computed(() => calCells.value.filter((c) => c.inMonth && c.hasLog).length);

function openCalendar(): void {
  calAnchor.value = selectedDate.value;
  showCalendar.value = true;
}

function pickDate(cell: FoodCalCell): void {
  if (cell.future) return;
  selectedDate.value = cell.date;
  showCalendar.value = false;
}

useSheetBack(showCalendar, () => {
  showCalendar.value = false;
});

const slots: Array<{ id: Slot; label: string; time: string }> = [
  { id: 'breakfast', label: '早餐', time: '08:00' },
  { id: 'lunch', label: '午餐', time: '12:00' },
  { id: 'dinner', label: '晚餐', time: '18:30' },
  { id: 'snack', label: '加餐', time: '21:00' },
];

const sheet = ref<{ slot: Slot } | null>(null);
const keyword = ref('');
const group = ref<Food['group'] | 'all'>('all');
const selected = ref<Food | null>(null);
/** 按克录入的数值。 */
const amount = ref<number | string>(100);
/** 按份数录入的数值（个/根/片…）。 */
const count = ref<number | string>(1);
const byCount = ref(true);
const manualKcal = ref('');
const manualProtein = ref('');
const manualCarb = ref('');
const manualFat = ref('');
const creatingCustom = ref(false);
const customDraft = ref({
  name: '',
  group: 'protein' as Food['group'],
  kcal: '100',
  protein: '0',
  carb: '0',
  fat: '0',
  portionLabel: '一份',
  portionGrams: '100',
});

function resetCustomDraft(): void {
  customDraft.value = {
    name: '',
    group: 'protein',
    kcal: '100',
    protein: '0',
    carb: '0',
    fat: '0',
    portionLabel: '一份',
    portionGrams: '100',
  };
}

function closeSheet(): void {
  if (creatingCustom.value) {
    creatingCustom.value = false;
    return;
  }
  if (selected.value) {
    selected.value = null;
    return;
  }
  sheet.value = null;
}

// 返回键/边缘返回先关面板（自定义表单、确认份量再关面板）
useSheetBack(computed(() => sheet.value !== null), closeSheet);

const foodsOnDate = computed(() => store.state.foods.filter((f) => f.date === selectedDate.value));
const macros = computed(() => dayMacroSummary(foodsOnDate.value));


/*
 * 饮水：与饮食共用同一个 selectedDate，补记昨天时水量也落在昨天。
 * 环形进度用冷色，和热量环的酸橙分开，避免两个环看起来是同一个指标。
 */
const waterQuickAdd = WATER_QUICK_ADD;
const waterGoal = computed(() => isToday.value ? store.state.waterGoalMl ?? DEFAULT_WATER_GOAL_ML : null);
const waterTotalMl = computed(() => waterTotal(store.state.water, selectedDate.value));
const waterPct = computed(() => waterProgress(waterTotalMl.value, waterGoal.value));
const waterHint = computed(() => isToday.value ? waterText(waterTotalMl.value, waterGoal.value) : '仅显示当日记录');

function addWater(ml: number): void {
  const entry = store.addWater(ml, selectedDate.value);
  if (!entry) return;
  push(`已记饮水 +${ml} ml`, 'success', {
    label: '撤销',
    onAction: () => {
      store.removeWater(entry.id);
      push('已撤销饮水记录');
    },
  });
}

/*
 * 饮食计划：把每日目标拆到四个餐次。
 * 用户按计划吃完就勾完成；吃的不一样就走手动录入——
 * store.addFood 会自动移除同餐次的"按计划"占位，避免重复计数。
 */
const mealPlan = computed(() => buildMealPlan(targetKcal.value, targetProtein.value));

function slotEntries(slot: Slot): FoodEntry[] {
  return foodsOnDate.value.filter((f) => f.slot === slot);
}

function slotPlan(slot: Slot): MealPlanItem | null {
  return planForSlot(mealPlan.value, slot);
}

function completeByPlan(slot: Slot): void {
  const plan = slotPlan(slot);
  if (!plan || selectedDate.value !== businessDate() || slotEntries(slot).length) return;
  store.addFood({
    date: selectedDate.value,
    slot,
    label: '按计划',
    kcal: plan.kcal,
    protein: plan.protein,
    source: 'plan',
  });
  push('已记计划估算，不计入实录', 'success');
}

/**
 * 目标只能来自用户设置。
 *
 * 原来这里回落到写死的 2350 kcal / 165 g：55kg 的用户也看到 2350，
 * "目标"变成假数字（PM 评审 §4.3 数据诚实）。没设置就如实说没设置，
 * 不画进度环，也不编一个默认值。
 */
// v2 没有目标版本，不把今天的尺子套回过去，也不能拿当前目标补过去的计划。
const targetKcal = computed(() => isToday.value ? store.state.targetKcal : null);
const targetProtein = computed(() => isToday.value ? store.state.targetProtein : null);
const adaptive = computed(() => adaptiveTdeeFromState(store.state, businessDate()));
const canReview = computed(() => adaptive.value.blocked === 'needs-review' &&
  !isActiveTdeeAdoption(store.state.tdeeAdoption, store.state.targetKcal));

const kcalPct = computed(() =>
  macros.value.entryCount && targetKcal.value && targetKcal.value > 0
    ? Math.min(100, Math.round((macros.value.kcal / targetKcal.value) * 100))
    : null,
);

/** 用户已确认的过敏原限制；未确认时为空，此时不隐藏食物但界面提示确认。 */
const restrictions = computed<DietRestriction[]>(() =>
  store.state.profile.allergies.map((code) => ({
    id: `r_${code}`,
    kind: 'allergen' as const,
    code,
    label: ALLERGEN_CODES.find((c) => c.code === code)?.label ?? code,
    severity: 'strict' as const,
    source: '用户设置',
  })),
);

const filterResult = computed(() =>
  filterFoods(searchFoods(keyword.value, store.state.customFoods ?? []), FOOD_ALLERGENS, restrictions.value),
);

const results = computed(() => {
  const list = filterResult.value.allowed;
  return group.value === 'all' ? list : list.filter((f) => f.group === group.value);
});

/** 被过敏原排除的数量，用于给出可解释提示。 */
const excludedCount = computed(() => filterResult.value.excluded.length);

/** 当前食物的计数单位（鸡蛋=个、面包=片…），没有可数单位时返回 null。 */
const unit = computed(() => (selected.value ? unitOf(selected.value) : null));

// 不用 v-model.number：它会把 "2xx" 截成 2，也不能把空输入写成默认 1 份。
const grams = computed(() => byCount.value && unit.value
  ? portionGrams(count.value, unit.value.grams)
  : portionGrams(amount.value));
const preview = computed(() => {
  if (!selected.value || !grams.value) return null;
  const macros = nutritionFor(selected.value, grams.value);
  return Object.values(macros).every((value) => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER)
    ? macros : null;
});

function openSheet(slot: Slot): void {
  sheet.value = { slot };
  keyword.value = '';
  group.value = 'all';
  selected.value = null;
  amount.value = 100;
  count.value = 1;
  byCount.value = true;
  creatingCustom.value = false;
  resetCustomDraft();
}

function addFromFood(): void {
  if (!selected.value || !sheet.value || !preview.value || !grams.value) return;
  const food = selected.value;
  const u = unit.value;
  const label =
    byCount.value && u
      ? `${food.name} ${nutritionNumber(count.value)}${u.label}（${grams.value}g）`
      : `${food.name} ${grams.value}g`;
  store.addFood({
    date: selectedDate.value,
    slot: sheet.value.slot,
    label,
    kcal: preview.value.kcal,
    protein: preview.value.protein,
    carb: preview.value.carb,
    fat: preview.value.fat,
    foodId: food.id,
    grams: grams.value,
    source: 'manual',
  });
  push('已记录', 'success');
  sheet.value = null;
}

function addManual(): void {
  const kcal = nutritionNumber(manualKcal.value);
  const protein = nutritionNumber(manualProtein.value);
  const carb = manualCarb.value.trim() ? nutritionNumber(manualCarb.value) : undefined;
  const fat = manualFat.value.trim() ? nutritionNumber(manualFat.value) : undefined;
  if (!Number.isInteger(kcal) || kcal <= 0 || !sheet.value) {
    push('请填写正整数热量', 'error');
    return;
  }
  if (!Number.isFinite(protein) || Number.isNaN(carb) || Number.isNaN(fat)) {
    push('请填写蛋白质，营养数值不能为负', 'error');
    return;
  }
  store.addFood({
    date: selectedDate.value,
    slot: sheet.value.slot,
    label: '手工记录',
    source: 'manual',
    kcal, protein, carb, fat,
  });
  manualKcal.value = '';
  manualProtein.value = '';
  manualCarb.value = '';
  manualFat.value = '';
  push('已记录', 'success');
  sheet.value = null;
}

function selectFood(food: Food): void {
  selected.value = food;
  amount.value = food.portion.grams;
  count.value = 1;
  // 有可数单位的食物默认按份数录入：鸡蛋点"2 个"比算 100g 自然
  byCount.value = unitOf(food) !== null;
}

function stepCount(delta: number): void {
  const step = unit.value?.step ?? 1;
  const current = nutritionNumber(count.value) || 0;
  count.value = Math.max(step, Math.round((current + delta * step) * 100) / 100);
}

function stepGrams(delta: number): void {
  amount.value = Math.max(10, Math.round((nutritionNumber(amount.value) || 0) + delta));
}

function removeEntry(id: string): void {
  // 先取出整条，撤销时原样放回（id 不变，不会产生重复条目）
  const removed = store.state.foods.find((f) => f.id === id);
  if (!removed) return;
  store.removeFood(id);
  push('已删除这条记录', 'default', {
    label: '撤销',
    onAction: () => {
      const restored = store.restoreFood(removed);
      push(restored ? '已恢复' : '已有更新记录，未恢复旧条目', restored ? 'success' : 'default');
    },
  });
}

const shortcuts = computed(() => {
  const ids = restrictions.value.length
    ? new Set(filterFoods(searchFoods(''), FOOD_ALLERGENS, restrictions.value).allowed.map((f) => f.id))
    : undefined;
  return frequentFoodLists(store.state.foods, selectedDate.value, ids);
});
const frequent = computed(() => shortcuts.value.all);
function frequentForSlot(slot: Slot): FrequentFood[] {
  return shortcuts.value.bySlot.get(slot) ?? [];
}

function addFrequent(item: FrequentFood): void {
  if (!sheet.value) return;
  addFrequentToSlot(sheet.value.slot, item);
  sheet.value = null;
}

function addFrequentToSlot(slot: Slot, item: FrequentFood): void {
  const last = item.lastEntry;
  store.addFood({
    date: selectedDate.value,
    slot,
    label: last.label,
    kcal: last.kcal,
    protein: last.protein,
    carb: last.carb,
    fat: last.fat,
    foodId: last.foodId ?? item.foodId,
    grams: last.grams ?? item.grams,
    source: 'manual',
  });
  push('已记录', 'success');
}

function copyFoodList(list: typeof store.state.foods, okText: string, emptyText: string): void {
  if (!list.length) {
    push(emptyText, 'error');
    return;
  }
  for (const item of list) {
    store.addFood({
      date: selectedDate.value,
      slot: item.slot,
      label: item.label,
      kcal: item.kcal,
      protein: item.protein,
      carb: item.carb,
      fat: item.fat,
      foodId: item.foodId,
      grams: item.grams,
      source: 'manual',
    });
  }
  push(okText, 'success');
}

function copyPreviousDay(): void {
  const result = entriesToCopy([...store.state.foods], selectedDate.value);
  copyFoodList(
    result?.entries ?? [],
    result ? `已复制 ${result.sourceDate.slice(5).replace('-', '/')} 的 ${result.entries.length} 条记录` : '',
    '没有可复制的记录',
  );
}

function copyPreviousSlot(slot: Slot): void {
  const result = entriesToCopy([...store.state.foods], selectedDate.value, slot);
  copyFoodList(
    result?.entries ?? [],
    result ? '已复制上次这一餐' : '',
    '没有可复制的记录',
  );
}

function saveCustomFood(): void {
  const d = customDraft.value;
  const name = d.name.trim();
  const kcal = nutritionNumber(d.kcal);
  const protein = nutritionNumber(d.protein);
  const carb = nutritionNumber(d.carb);
  const fat = nutritionNumber(d.fat);
  const portionGrams = nutritionNumber(d.portionGrams);
  const portionLabel = d.portionLabel.trim() || '一份';
  if (!name) {
    push('请填写食物名称', 'error');
    return;
  }
  if (![kcal, protein, carb, fat, portionGrams].every((n) => Number.isFinite(n) && n >= 0) || portionGrams <= 0) {
    push('请填写每 100g 营养和一份的克数', 'error');
    return;
  }
  const food = store.addCustomFood({
    name,
    group: d.group,
    kcal,
    protein,
    carb,
    fat,
    portion: { label: portionLabel, grams: portionGrams },
  });
  creatingCustom.value = false;
  resetCustomDraft();
  selectFood(food);
  push('已保存到本机食物库', 'success');
}

function removeSelectedCustom(): void {
  const food = selected.value;
  if (!food?.id.startsWith('custom-')) return;
  store.removeCustomFood(food.id);
  selected.value = null;
  push('已从本机食物库移除', 'success');
}

const isCustomSelected = computed(() => Boolean(selected.value?.id.startsWith('custom-')));
</script>

<template>
  <div class="me food-page">
    <header class="page-head">
      <div>
        <h1 class="page-head__title">{{ isToday ? '今日饮食' : '饮食记录' }}</h1>
      </div>
      <button class="btn btn--ghost btn--sm date-nav__copy" type="button" @click="copyPreviousDay">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
          <rect x="8" y="8" width="12" height="13" rx="2" />
          <path d="M6 16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        {{ isToday ? '复制昨日' : '复制前一天' }}
      </button>
    </header>

    <!-- 日期切换：昨晚忘了记，今天还能补；不允许记未来 -->
    <div class="date-nav">
      <button class="icon-btn" aria-label="前一天" @click="shiftDate(-1)">‹</button>
      <button class="date-nav__label" @click="goToday">
        <span>{{ isToday ? '今天' : shortDate(selectedDate) }}</span>
        <span v-if="!isToday" class="tiny">回到今天</span>
      </button>
      <button class="icon-btn" aria-label="后一天" :disabled="isToday" @click="shiftDate(1)">›</button>
      <!-- 月历入口：看整月哪天记过、直接跳过去补记 -->
      <button class="icon-btn date-nav__cal" aria-label="打开饮食日历" @click="openCalendar">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
          <path d="M3.5 10h17M8 3.5v3M16 3.5v3" />
        </svg>
      </button>
    </div>

    <!-- nutrition card -->
    <section class="card card--ink stat-panel nutrition">
      <div class="nutrition__top">
        <div>
          <p class="label">{{ isToday ? '今日实录' : '当日实录' }}</p>
          <p class="nutrition__kcal">
            {{ macros.entryCount ? macros.kcal : '—' }}<span v-if="targetKcal">/ {{ targetKcal }} kcal</span><span v-else> kcal</span>
          </p>
        </div>
        <div v-if="kcalPct !== null" class="ring" :style="{ '--pct': kcalPct }">
          <div class="ring__inner">
            <span class="ring__num">{{ kcalPct }}<span>%</span></span>
          </div>
        </div>
        <button
          v-if="isToday && (!targetKcal || canReview)"
          type="button"
          class="nutrition__unset"
          @click="emit('navigate', { to: 'me', from: 'food', focus: { kind: 'nutrition' } })"
        >
          {{ canReview ? '核对饮食并估算目标' : '去设置目标' }}
        </button>
      </div>
      <p v-if="!isToday" class="tiny nutrition__note">未保存当日目标，仅显示记录</p>
      <p v-if="macros.plans" class="tiny nutrition__note">{{ macros.plans }} 笔计划估算未计入</p>
      <p v-if="macros.uncertain" class="tiny nutrition__note">{{ macros.uncertain }} 笔待核对，未计入</p>
      <p v-if="isToday && !targetKcal && !canReview" class="tiny nutrition__note" data-testid="tdee-hint">
        {{ adaptiveTdeeHint(adaptive) }}
      </p>
      <!-- 三大宏量都展示：carb/fat 已经采集，不展示等于白采 -->
      <div class="nutrition__macro">
        <div>
          <span class="tiny">蛋白质</span>
          <strong v-if="macros.entryCount">
            {{ Math.round(macros.protein) }}<template v-if="targetProtein"> / {{ targetProtein }}</template> g
          </strong>
          <strong v-else>未计</strong>
        </div>
        <div>
          <span class="tiny">碳水</span>
          <!--
            没记录过碳水就显示「未计」，不要显示 0 g。
            "0 g" 会让用户以为碳水真的是 0，而热量却有一千多，
            数字自己算不平，信任从这一处开始崩。
            部分条目有、部分没有时，合计已记录的并标明「部分未计」。
          -->
          <strong>{{ formatMacroGrams(macros.carb) }}</strong>
          <span v-if="macroPartialHint(macros.carb)" class="tiny nutrition__partial">部分未计</span>
        </div>
        <div>
          <span class="tiny">脂肪</span>
          <strong>{{ formatMacroGrams(macros.fat) }}</strong>
          <span v-if="macroPartialHint(macros.fat)" class="tiny nutrition__partial">部分未计</span>
        </div>
      </div>
    </section>

    <!-- 饮水：和饮食同一天；环形进度，中间水滴 -->
    <FoodWaterCard
      :total-ml="waterTotalMl"
      :goal-ml="waterGoal"
      :pct="waterPct"
      :hint="waterHint"
      :amounts="waterQuickAdd"
      :is-today="isToday"
      @add="addWater"
    />

    <!-- meals -->
    <section class="stack gap-10 meals">
      <div v-for="slot in slots" :key="slot.id" class="card meal">
        <div class="meal__head">
          <div class="row gap-10">
            <span class="meal__badge">{{ slot.label.slice(0, 1) }}</span>
            <div>
              <p class="h3">{{ slot.label }}</p>
              <p class="tiny">{{ slot.time }}</p>
            </div>
          </div>
          <div class="meal__actions">
            <span v-if="slotEntries(slot.id).some((f) => f.source === 'plan')" class="chip chip--sm">计划估算</span>
            <span v-else-if="slotEntries(slot.id).length" class="chip chip--sm chip--success">已记录</span>
            <button v-else-if="slotPlan(slot.id)" class="btn btn--ghost btn--sm" @click="completeByPlan(slot.id)">
              按计划完成
            </button>
            <button class="btn btn--ghost btn--sm" type="button" @click="copyPreviousSlot(slot.id)">复制上次</button>
            <button class="btn btn--ghost btn--sm" @click="openSheet(slot.id)">添加</button>
          </div>
        </div>
        <div v-if="frequentForSlot(slot.id).length" class="meal__frequent">
          <span class="tiny">常吃</span>
          <div class="scroll-x frequent__row">
            <button
              v-for="item in frequentForSlot(slot.id)"
              :key="item.key"
              class="chip chip--sm"
              type="button"
              @click="addFrequentToSlot(slot.id, item)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>
        <p v-if="!slotEntries(slot.id).length && slotPlan(slot.id)" class="tiny meal__plan">
          计划 {{ slotPlan(slot.id)!.kcal }} kcal<template v-if="slotPlan(slot.id)!.protein"> · 蛋白 {{ slotPlan(slot.id)!.protein }}g</template>
        </p>
        <div v-if="slotEntries(slot.id).length" class="meal__items">
          <div v-for="f in slotEntries(slot.id)" :key="f.id" class="meal__item">
            <span class="recent__body">
              <span class="h3">{{ f.label }}</span>
              <span class="tiny">
                {{ foodEvidence(f) === 'uncertain' ? '来源或数值待核对' : formatFoodEntryMacros(f) }}
              </span>
            </span>
            <button class="meal__del" aria-label="删除" @click="removeEntry(f.id)">✕</button>
          </div>
        </div>
        <p v-else class="tiny meal__empty">还没有记录</p>
      </div>
    </section>

    <p class="tiny me__note">
      未记录不等于 0。按计划完成只记估算，同餐补记实录会替换估算。
    </p>

    <!-- 饮食月历：只负责选日期，不复制记录逻辑 -->
    <Transition name="sheet">
      <div v-if="showCalendar" class="sheet" @click.self="showCalendar = false">
          <div class="sheet__panel">
            <div class="sheet__head">
              <div>
                <p class="label">饮食日历</p>
                <h2 class="h2">{{ monthLabel(calAnchor) }}</h2>
              </div>
              <button class="icon-btn" aria-label="关闭" @click="showCalendar = false">✕</button>
            </div>

            <div class="fcal__nav">
              <button class="icon-btn" aria-label="上个月" @click="calAnchor = shiftMonth(calAnchor.slice(0, 7), -1)">‹</button>
              <button class="btn btn--ghost btn--sm" @click="calAnchor = businessDate()">本月</button>
              <button class="icon-btn" aria-label="下个月" @click="calAnchor = shiftMonth(calAnchor.slice(0, 7), 1)">›</button>
            </div>

            <div class="fcal">
              <div class="fcal__week">
                <span v-for="w in ['周一', '周二', '周三', '周四', '周五', '周六', '周日']" :key="w">{{ w }}</span>
              </div>
              <div class="fcal__grid">
                <button
                  v-for="cell in calCells"
                  :key="cell.date"
                  class="fcal__cell"
                  :class="{
                    'is-out': !cell.inMonth,
                    'is-today': cell.isToday,
                    'is-on': cell.selected,
                    'is-logged': cell.hasLog,
                    'is-future': cell.future,
                  }"
                  :disabled="cell.future"
                  :aria-label="`${cell.date}${cell.hasLog ? ' 有记录' : otherDates.has(cell.date) ? ' 仅估算或待核对' : ' 无记录'}`"
                  @click="pickDate(cell)"
                >
                  <span class="fcal__num">{{ Number(cell.date.slice(8)) }}</span>
                  <span class="fcal__dot" />
                </button>
              </div>
            </div>

            <p class="tiny fcal__hint">
              本月已记 {{ monthLoggedCount }} 天。圆点仅表示有实录，不代表已记全。点一天可补记。
            </p>
            <button class="btn btn--ghost btn--block" @click="showCalendar = false">关闭</button>
          </div>
        </div>
    </Transition>

    <!-- add food sheet -->
    <Transition name="sheet">
      <div v-if="sheet" class="sheet" @click.self="closeSheet">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">{{ slots.find((s) => s.id === sheet?.slot)?.label }}</p>
              <h2 class="h2">{{ creatingCustom ? '新建自定义食物' : selected ? '确认份量' : '选择食物' }}</h2>
            </div>
            <button class="icon-btn" @click="closeSheet" aria-label="关闭">✕</button>
          </div>

          <template v-if="creatingCustom">
            <label class="field">
              <span class="tiny">名称</span>
              <input v-model="customDraft.name" class="input" type="text" placeholder="例如 番茄炒蛋" />
            </label>
            <label class="field" style="margin-top: 10px">
              <span class="tiny">分类</span>
              <select v-model="customDraft.group" class="input">
                <option v-for="g in FOOD_GROUPS" :key="g.id" :value="g.id">{{ g.label }}</option>
              </select>
            </label>
            <p class="tiny" style="margin-top: 12px">每 100g 营养</p>
            <div class="manual">
              <input v-model="customDraft.kcal" class="input" inputmode="decimal" placeholder="热量 kcal" />
              <input v-model="customDraft.protein" class="input" inputmode="decimal" placeholder="蛋白 g" />
              <input v-model="customDraft.carb" class="input" inputmode="decimal" placeholder="碳水 g" />
              <input v-model="customDraft.fat" class="input" inputmode="decimal" placeholder="脂肪 g" />
            </div>
            <p class="tiny" style="margin-top: 12px">一份的份量</p>
            <div class="manual">
              <input v-model="customDraft.portionLabel" class="input" type="text" placeholder="一份 / 一个" />
              <input v-model="customDraft.portionGrams" class="input" inputmode="numeric" placeholder="克数" />
            </div>
            <div class="row gap-10" style="margin-top: 18px">
              <button class="btn btn--ghost btn--block" type="button" @click="creatingCustom = false">返回</button>
              <button class="btn btn--action btn--block" type="button" @click="saveCustomFood">保存并选用</button>
            </div>
          </template>

          <template v-else-if="!selected">
            <div v-if="frequent.length" class="frequent">
              <p class="label">常吃</p>
              <div class="scroll-x frequent__row">
                <button
                  v-for="item in frequent"
                  :key="item.key"
                  class="chip"
                  type="button"
                  @click="addFrequent(item)"
                >
                  {{ item.label }}
                </button>
              </div>
            </div>
            <input v-model="keyword" class="input" type="search" placeholder="搜索食物，如 鸡胸 / 米饭" />
            <div class="scroll-x add__groups">
              <button class="chip" :class="{ 'chip--on': group === 'all' }" @click="group = 'all'">全部</button>
              <button
                v-for="g in FOOD_GROUPS"
                :key="g.id"
                class="chip"
                :class="{ 'chip--on': group === g.id }"
                @click="group = g.id"
              >
                {{ g.label }}
              </button>
            </div>
            <p v-if="excludedCount > 0" class="add__notice">
              已按你的过敏原设置隐藏 {{ excludedCount }} 项食物。常吃也会排除未标注的食物。
            </p>
            <div class="add__list">
              <button v-for="f in results.slice(0, 40)" :key="f.id" class="add__item" @click="selectFood(f)">
                <span class="recent__body">
                  <span class="h3">{{ f.name }}</span>
                  <!--
                    四大宏量都列出来：只显示热量和蛋白，用户选食物时
                    看不到碳水和脂肪，补给手动录入的输入框等于白补。
                  -->
                  <span class="tiny">
                    {{ f.kcal }} kcal/100g · 蛋白 {{ f.protein }}g · 碳水 {{ f.carb }}g · 脂肪 {{ f.fat }}g
                  </span>
                </span>
                <span class="tiny">{{ portionText(f) }}</span>
              </button>
            </div>
            <button class="btn btn--ghost btn--block" type="button" style="margin-top: 12px" @click="creatingCustom = true; resetCustomDraft()">
              新建自定义食物
            </button>
            <div class="divider" />
            <p class="tiny">手工记录 · 热量和蛋白必填</p>
            <!--
              四个字段放两行：一行塞四个 input 在 390px 下每个只有 60px，
              连"1200"都显示不全。
              碳水/脂肪是可选：不填就存 undefined，界面显示"—"而不是 0 g。
            -->
            <div class="manual">
              <input v-model="manualKcal" class="input" inputmode="numeric" placeholder="热量 kcal" />
              <input v-model="manualProtein" class="input" inputmode="decimal" placeholder="蛋白 g" />
              <input v-model="manualCarb" class="input" inputmode="decimal" placeholder="碳水 g（可选）" />
              <input v-model="manualFat" class="input" inputmode="decimal" placeholder="脂肪 g（可选）" />
              <button class="btn btn--primary btn--sm manual__go" @click="addManual">记录</button>
            </div>
          </template>

          <template v-else>
            <div class="confirm">
              <p class="h2">{{ selected.name }}</p>
              <p class="small">{{ selected.kcal }} kcal / 100g</p>

              <!-- 有可数单位时先问"几个"，再换算成克 -->
              <div v-if="unit" class="seg unitseg">
                <button class="seg__item" :class="{ 'is-on': byCount }" @click="byCount = true">
                  按{{ unit.label }}
                </button>
                <button class="seg__item" :class="{ 'is-on': !byCount }" @click="byCount = false">
                  按克
                </button>
              </div>

              <div v-if="byCount && unit" class="confirm__amount">
                <button class="icon-btn" aria-label="减少" @click="stepCount(-1)">−</button>
                <input v-model="count" aria-label="份数" class="input input--lg confirm__input" inputmode="decimal" />
                <span class="small">{{ unit.label }}</span>
                <button class="icon-btn" aria-label="增加" @click="stepCount(1)">+</button>
              </div>
              <div v-else class="confirm__amount">
                <button class="icon-btn" aria-label="减少" @click="stepGrams(-10)">−</button>
                <input v-model="amount" aria-label="克数" class="input input--lg confirm__input" inputmode="numeric" />
                <span class="small">g</span>
                <button class="icon-btn" aria-label="增加" @click="stepGrams(10)">+</button>
              </div>

              <p v-if="preview && byCount && unit" class="tiny confirm__hint">
                {{ nutritionNumber(count) }}{{ unit.label }} ≈ {{ grams }}g（1{{ unit.label }}约 {{ Math.round(unit.grams) }}g）
              </p>

              <p v-if="!preview" class="tiny confirm__hint" role="status">请填写有效份量，换算后至少 1 克。</p>
              <div v-else class="grid-2 confirm__stats">
                <div class="stat"><span class="stat__value">{{ preview.kcal }}</span><span class="stat__label">kcal</span></div>
                <div class="stat"><span class="stat__value">{{ preview.protein }}<span class="stat__unit">g</span></span><span class="stat__label">蛋白</span></div>
                <div class="stat"><span class="stat__value">{{ preview.carb }}<span class="stat__unit">g</span></span><span class="stat__label">碳水</span></div>
                <div class="stat"><span class="stat__value">{{ preview.fat }}<span class="stat__unit">g</span></span><span class="stat__label">脂肪</span></div>
              </div>
            </div>
            <button
              v-if="isCustomSelected"
              class="btn btn--ghost btn--block"
              type="button"
              style="margin-top: 12px"
              @click="removeSelectedCustom"
            >
              从本机库移除
            </button>
            <div class="row gap-10" style="margin-top: 18px">
              <button class="btn btn--ghost btn--block" @click="selected = null">返回</button>
              <button class="btn btn--action btn--block" :disabled="!preview" @click="addFromFood">记录</button>
            </div>
          </template>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.me {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 日期切换：整行可点，触控区 44px */
.date-nav {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
}

.date-nav__label {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--card);
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.date-nav .icon-btn {
  min-width: 44px;
  min-height: 44px;
}

.date-nav .icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.nutrition__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  min-height: 80px;
}

.nutrition__note { margin-top: 6px; }
.nutrition__top > div:first-child { flex: 1 1 134px; min-width: 0; overflow-wrap: anywhere; }
.nutrition__kcal {
  margin-top: 4px;
  font-size: clamp(32px, 10vw, 40px);
  font-weight: 700;
  letter-spacing: -0.045em;
  line-height: 1;
}

.nutrition .tiny,
.nutrition__kcal span {
  color: var(--on-panel-muted);
}
.nutrition__kcal span {
  display: inline-block;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: 0;
  margin-left: 4px;
}

.ring__inner {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.ring__num {
  font-size: 22px;
  font-weight: 700;
}

.ring__num span {
  font-size: 12px;
  color: rgba(var(--inv-rgb), 0.5);
}

/* 饮水卡：环形用冷色，和热量环的酸橙区分开 */
.meal__plan {
  margin-top: 8px;
  color: var(--text-3);
}

.meal__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.date-nav__copy {
  flex: none;
  margin-left: auto;
}

.frequent {
  margin-bottom: 12px;
}

.frequent__row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  padding-bottom: 2px;
}

.nutrition__macro {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid rgba(var(--inv-rgb), .16);
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) repeat(2, minmax(0, 1fr));
  gap: var(--sp-2);
  overflow-wrap: anywhere;
}

.nutrition__macro .tiny:first-child {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-caption);
}
.nutrition__macro .tiny:first-child::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--progress);
}
.nutrition__macro > :nth-child(2) .tiny:first-child::before { background: #97c5ff; }
.nutrition__macro > :nth-child(3) .tiny:first-child::before { background: #ffbd80; }
.nutrition__macro strong {
  display: block;
  font-size: var(--fs-h3);
  margin-top: 3px;
}
.nutrition__partial { display: block; }
.nutrition__unset {
  min-height: 44px;
  color: var(--text-inverse);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  padding-inline: var(--sp-3);
  border-radius: var(--radius-sm);
  background: rgba(var(--inv-rgb), .10);
}
.nutrition .ring { --size: 80px; }

@media (min-width: 780px) {
  .food-page {
    display: grid;
    grid-template-columns: 1.2fr 1fr;
  }
  .food-page > .page-head, .date-nav, .meals, .me__note { grid-column: 1 / -1; }
  .meals {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
}

.meal {
  padding: 15px 16px;
}

.meal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.meal__head > .row { flex: none; }
.meal__head .h3 { font-weight: var(--fw-bold); }
.meal__actions .btn {
  min-height: 44px;
  padding-inline: 11px;
}
.meal__actions .btn:last-child {
  background: var(--action-soft);
  color: var(--action-ink);
  font-weight: var(--fw-bold);
}
.meal__item .recent__body { overflow-wrap: anywhere; }

.meal__badge {
  width: 34px;
  height: 34px;
  border-radius: 12px;
  background: rgba(var(--ink-rgb), 0.055);
  display: grid;
  place-items: center;
  font-size: 13px;
  font-weight: 500;
}

.meal__items {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
}

.meal__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--line);
}

.meal__del {
  position: relative;
  width: 26px;
  height: 26px;
  border-radius: 9px;
  color: var(--text-3);
  font-size: 12px;
}

/* 视觉保持 26px，触控区扩到 44×44，避免真机上难点中 */
.meal__del::after {
  content: '';
  position: absolute;
  inset: -9px;
}



.meal__del:hover {
  background: var(--clay-soft);
  color: var(--clay);
}

.meal__empty {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
}

.me__note {
  padding: 0 4px;
}

.add__groups {
  margin-top: 10px;
}

.add__list {
  margin-top: 10px;
  max-height: 38vh;
  overflow: auto;
}

.add__item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 2px;
  border-bottom: 1px solid var(--line);
  text-align: left;
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.confirm__amount {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
}

.confirm__input {
  max-width: 130px;
}

.confirm__stats {
  margin-top: 14px;
}

.unitseg {
  margin-top: 12px;
}

.confirm__hint {
  margin-top: 8px;
  color: var(--text-2);
}

.recent__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.add__notice {
  margin: 8px 2px;
  padding: 9px 12px;
  border-radius: 12px;
  background: var(--warn-soft);
  color: var(--warn-ink);
  font-size: 12px;
  line-height: 1.45;
}
/* ---------- 饮食月历 ---------- */

.date-nav__cal {
  flex: 0 0 auto;
}

.fcal__nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 4px 0 10px;
}

.fcal__week {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  margin-bottom: 4px;
}

.fcal__week span {
  text-align: center;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-3);
}

.fcal__grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
}

.fcal__cell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 40px;
  padding: 4px 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.fcal__num {
  line-height: 1;
}

/* 有记录：下方一个实心点，不靠颜色单独传达 */
.fcal__dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: transparent;
}

.fcal__cell.is-logged .fcal__dot {
  background: var(--action);
}

.fcal__cell.is-out {
  color: var(--text-3);
  opacity: 0.45;
}

.fcal__cell.is-today {
  border-color: var(--line);
}

.fcal__cell.is-on {
  background: var(--surface-ink);
  color: var(--action);
}

.fcal__cell.is-on .fcal__dot {
  background: var(--action);
}

.fcal__cell.is-future {
  color: var(--text-3);
  opacity: 0.35;
  cursor: not-allowed;
}

.fcal__hint {
  margin: 10px 0 8px;
}

.meal__frequent {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.meal__frequent .tiny { flex: none; }
.meal__frequent .chip {
  font-size: var(--fs-label);
  padding-inline: 10px;
  height: 30px;
}
.meal__frequent .frequent__row {
  margin: 0;
  padding-block: var(--sp-2);
}
@media (max-width: 359px) {
  .meal { padding: var(--sp-3); }
  .meal__head { gap: var(--sp-2); }
  .meal__head > .row { gap: 6px; }
  .meal__actions .btn { padding-inline: 8px; }
}

/* 手动录入：两行两列 + 一个整行按钮 */
.manual {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 8px;
}

.manual__go {
  grid-column: 1 / -1;
}
</style>
