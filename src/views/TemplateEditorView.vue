<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { store } from '../store/appStore';
import { mergeExercises, MUSCLES, exerciseName, lookupExercise } from '../content/exercises';
import CustomExerciseSheet from '../components/CustomExerciseSheet.vue';
import type { Exercise } from '../content/types';
import type { PlanDay, PlanExercise, Template } from '../content/types';
import {
  addDay,
  addExercise,
  cloneTemplate,
  defaultPlanExercise,
  isSameTemplate,
  moveExercise,
  removeDay,
  removeExercise,
  templateSummary,
  toggleDaySuperset,
  updateDay,
  updateExercise,
  validateTemplate,
} from '../domain/template';
import { canToggleSuperset, isInSuperset, supersetHint, supersetLetters } from '../domain/supersets';
import { planExerciseCaption } from '../domain/session-target';
import { useToast } from '../composables/useToast';
import { useBackLayer, useSheetBack } from '../composables/useBackLayer';

const props = defineProps<{ templateId: string; unsavedTemplate?: Template }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const { push } = useToast();
const draft = ref<Template | null>(null);
const baseline = ref<Template | null>(null);
const activeDayId = ref<string>('');
const editingDraft = ref(false);
const reviewingDraft = computed(() => Boolean(props.unsavedTemplate) && !editingDraft.value);
const pickerOpen = ref(false);
const customOpen = ref(false);
const library = computed(() => mergeExercises(store.state.customExercises ?? []));

const confirmation = ref(false);
const savingInactive = ref(false);
const inactiveSaveFailed = ref(false);
let lastRequestedDraft: Template | null = null;
function close(): void {
  if (!savingInactive.value) emit('close');
}

// 返回键/边缘返回：先关浮层，再退出编辑器
useBackLayer(close);
useSheetBack(pickerOpen, () => { pickerOpen.value = false; });
useSheetBack(confirmation, () => { confirmation.value = false; });

watch(
  () => [props.templateId, props.unsavedTemplate] as const,
  ([id, unsaved]) => {
    const source = unsaved ?? store.templateById(id);
    if (!source) return;
    const copy = cloneTemplate(source);
    draft.value = copy;
    baseline.value = cloneTemplate(source);
    activeDayId.value = copy.days[0]?.id ?? '';
    editingDraft.value = false;
  },
  { immediate: true },
);

const errors = computed(() => (draft.value ? validateTemplate(draft.value) : []));

const activeDay = computed<PlanDay | null>(
  () => draft.value?.days.find((d) => d.id === activeDayId.value) ?? null,
);

const changed = computed(() => {
  if (!draft.value || !baseline.value) return false;
  return !isSameTemplate(draft.value, baseline.value);
});

const isActiveTemplate = computed(() => store.state.activeTemplateId === props.templateId);

const weekdayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function toggleDraftEdit(): void {
  editingDraft.value = !editingDraft.value;
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function setTitle(value: string): void {
  if (!draft.value) return;
  draft.value.title = value;
}

function setSubtitle(value: string): void {
  if (!draft.value) return;
  draft.value.subtitle = value;
}

function setProgression(value: string): void {
  if (!draft.value) return;
  draft.value.progression = value;
}

function patchExercise(index: number, patch: Partial<PlanExercise>): void {
  if (!draft.value || !activeDay.value) return;
  draft.value = updateExercise(draft.value, activeDay.value.id, index, patch);
}

function numeric(value: string, fallback: number): number {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function onAddDay(): void {
  if (!draft.value) return;
  const used = new Set(draft.value.days.map((d) => d.slot));
  const slot = [0, 1, 2, 3, 4, 5, 6].find((s) => !used.has(s)) ?? 6;
  const next = addDay(draft.value, `${draft.value.id}-d${Date.now().toString(36)}`, slot);
  draft.value = next;
  activeDayId.value = next.days[next.days.length - 1]?.id ?? '';
}

function onRemoveDay(dayId: string): void {
  if (!draft.value) return;
  const next = removeDay(draft.value, dayId);
  draft.value = next;
  if (activeDayId.value === dayId) activeDayId.value = next.days[0]?.id ?? '';
}

function onDaySlot(dayId: string, slot: number): void {
  if (!draft.value) return;
  draft.value = updateDay(draft.value, dayId, { slot });
}

function onDayTitle(dayId: string, title: string): void {
  if (!draft.value) return;
  draft.value = updateDay(draft.value, dayId, { title });
}

function onAddExercise(exerciseId: string): void {
  if (!draft.value || !activeDay.value) return;
  draft.value = addExercise(draft.value, activeDay.value.id, defaultPlanExercise(exerciseId));
  pickerOpen.value = false;
}

function onRemoveExercise(index: number): void {
  if (!draft.value || !activeDay.value) return;
  draft.value = removeExercise(draft.value, activeDay.value.id, index);
}

function onMove(index: number, delta: number): void {
  if (!draft.value || !activeDay.value) return;
  draft.value = moveExercise(draft.value, activeDay.value.id, index, delta);
}

function onToggleSuperset(index: number): void {
  if (!draft.value || !activeDay.value) return;
  draft.value = toggleDaySuperset(draft.value, activeDay.value.id, index);
}

function save(): void {
  if (!draft.value || savingInactive.value) return;
  if (errors.value.length) {
    push(errors.value[0]!.message, 'error');
    return;
  }
  if (props.unsavedTemplate) {
    void saveInactive();
    return;
  }
  if (changed.value && isActiveTemplate.value) {
    confirmation.value = true;
    return;
  }
  commit();
}

async function saveInactive(): Promise<void> {
  if (!draft.value || draft.value.id !== props.unsavedTemplate?.id) return;
  const next = { ...cloneTemplate(draft.value), version: 1 };
  const existing = store.templateById(next.id);
  if (store.state.activeTemplateId === next.id || (existing && (!lastRequestedDraft || !isSameTemplate(existing, lastRequestedDraft)))) {
    push('另一个模板已占用此草稿，请返回重新生成。现有计划未改动。', 'error');
    return;
  }

  const error = store.saveTemplate(next, { applyToPlan: false });
  if (error) {
    push(error, 'error');
    return;
  }
  lastRequestedDraft = cloneTemplate(next);
  savingInactive.value = true;
  inactiveSaveFailed.value = false;
  const saved = await store.flush();
  savingInactive.value = false;
  if (!saved) {
    // This was an explicit save; keep the pending draft/editable input rather than
    // claiming persistence, applying the template, or silently dropping the request.
    inactiveSaveFailed.value = true;
    push('尚未确认保存，请重试。当前计划未启用这个模板。', 'error');
    return;
  }
  const confirmed = store.templateById(next.id);
  if (!confirmed || !isSameTemplate(confirmed, next)) {
    push('保存期间数据已变化，请重新查看模板列表。', 'error');
    return;
  }
  push('已保存到我的模板，未启用', 'success');
  emit('close');
}

function commit(): void {
  if (!draft.value) return;
  // 改动内容则升版本，保证 planVersionId 变化，历史安排不被覆盖
  const next: Template = changed.value
    ? { ...cloneTemplate(draft.value), version: (baseline.value?.version ?? 1) + 1 }
    : cloneTemplate(draft.value);
  const error = store.saveTemplate(next);
  if (error) {
    push(error, 'error');
    return;
  }
  push(changed.value ? `已保存为新版本 v${next.version}` : '模板未改动', 'success');
  confirmation.value = false;
  emit('close');
}

const groupedExercises = computed(() =>
  MUSCLES.map((m) => ({
    ...m,
    items: library.value.filter((e) => e.group === m.id),
  })).filter((g) => g.items.length),
);

function onCustomSaved(exercise: Exercise): void {
  customOpen.value = false;
  onAddExercise(exercise.id);
}

const groupFilter = ref<string>('all');
const keyword = ref('');

const filteredGroups = computed(() => {
  const q = keyword.value.trim();
  return groupedExercises.value
    .filter((g) => groupFilter.value === 'all' || g.id === groupFilter.value)
    .map((g) => ({
      ...g,
      items: q ? g.items.filter((e) => e.name.includes(q)) : g.items,
    }))
    .filter((g) => g.items.length);
});
</script>

<template>
  <div v-if="draft" class="editor" :class="{ 'editor--draft': unsavedTemplate }" :inert="savingInactive" :aria-busy="savingInactive">
    <header class="editor__head">
      <button class="icon-btn" aria-label="返回" @click="close">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>
      <div class="editor__title">
        <template v-if="unsavedTemplate">
          <p class="editor__eyebrow">教练<span> / </span>本机方案</p>
          <h1>{{ reviewingDraft ? '审阅' : '编辑' }}<wbr>训练草稿</h1>
        </template>
        <template v-else>
          <p class="label label--plain">模板 v{{ draft.version }}</p>
          <p class="h3">{{ draft.title || '未命名模板' }}</p>
        </template>
      </div>
      <button v-if="unsavedTemplate" class="btn btn--ghost btn--sm editor__switch" type="button" @click="toggleDraftEdit">
        {{ reviewingDraft ? '编辑草稿' : '回到预览' }}
      </button>
      <button v-else class="btn btn--action btn--sm" :disabled="(!changed && !errors.length) || savingInactive" @click="save">保存</button>
    </header>

    <section v-if="unsavedTemplate" class="card card--ink editor__overview" aria-label="草稿概要">
      <div class="editor__overview-top">
        <p class="editor__eyebrow">安排总览</p>
        <span class="editor__tag">未启用</span>
      </div>
      <h2>{{ (draft.title || '未命名模板').replace(/^本机草稿\s*·\s*/, '') }}</h2>
      <p>{{ templateSummary(draft) }}</p>
    </section>
    <p v-if="unsavedTemplate" class="editor__scope">
      <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <path d="M10 2.8 16.3 5v4.5c0 3.5-2.5 6-6.3 7.7-3.8-1.7-6.3-4.2-6.3-7.7V5z"/><path d="m7.1 9.8 2 2 3.8-4"/>
      </svg>
      <span>只保存模板，不会自动启用、修改排期或更改训练记录。</span>
    </p>
    <p v-if="inactiveSaveFailed" class="tiny" role="status">
      这次保存尚未确认。编辑内容仍在，可重试；关闭后待保存的模板可能随本机重试保存，但不会启用。
    </p>
    <div v-if="errors.length" class="editor__errors">
      <p v-for="(e, i) in errors.slice(0, 3)" :key="i" class="tiny">{{ e.message }}</p>
    </div>

    <section v-if="!reviewingDraft" class="card editor__fields">
      <div class="field">
        <label class="tiny" for="editor-template-name">模板名称</label>
        <input id="editor-template-name" class="input" :value="draft.title" @input="setTitle(($event.target as HTMLInputElement).value)" />
      </div>
      <div class="field" style="margin-top: 12px">
        <label class="tiny" for="editor-template-description">说明</label>
        <textarea id="editor-template-description" class="textarea editor__description" rows="2" :value="draft.subtitle" @input="setSubtitle(($event.target as HTMLTextAreaElement).value)" />
      </div>
      <div class="field" style="margin-top: 12px">
        <label class="tiny" for="editor-template-progression">渐进规则</label>
        <textarea id="editor-template-progression" class="textarea" :value="draft.progression" @input="setProgression(($event.target as HTMLTextAreaElement).value)" />
      </div>
      <p class="tiny editor__summary">{{ templateSummary(draft) }}</p>
    </section>

    <section v-if="reviewingDraft" class="editor__review" aria-labelledby="review-days-title">
      <div class="editor__section-head">
        <h2 id="review-days-title">训练日</h2>
        <p>点选查看动作</p>
      </div>
      <div class="editor__day-grid" role="group" aria-label="草稿训练日">
        <button v-for="day in draft.days" :key="day.id" type="button"
          :aria-pressed="day.id === activeDayId" @click="activeDayId = day.id">
          <span>{{ weekdayNames[day.slot] }}</span>
          <strong>{{ day.title || '未命名' }}</strong>
        </button>
      </div>
      <div v-if="activeDay" class="editor__preview card">
        <div class="editor__section-head editor__preview-head">
          <h2>{{ activeDay.title || '未命名' }}</h2>
          <p>{{ activeDay.exercises.length }} 个动作</p>
        </div>
        <ol class="editor__exercise-list">
          <li v-for="(ex, i) in activeDay.exercises" :key="i">
            <span aria-hidden="true" class="editor__index">{{ String(i + 1).padStart(2, '0') }}</span>
            <span>
              <strong>{{ exerciseName(ex.exerciseId) }}</strong>
              <small>{{ planExerciseCaption({ ...ex, mode: lookupExercise(ex.exerciseId)?.mode }) }}</small>
            </span>
          </li>
        </ol>
      </div>
      <details v-if="draft.subtitle || draft.progression" class="editor__notes" open>
        <summary>模板说明与渐进规则</summary>
        <p v-if="draft.progression">{{ draft.progression }}</p>
        <p v-else-if="draft.subtitle">{{ draft.subtitle }}</p>
      </details>
    </section>

    <!-- 训练日编辑 -->
    <section v-if="!reviewingDraft" class="section">
      <div class="section__head">
        <h2 class="h2">训练日</h2>
        <button class="btn btn--ghost btn--sm" @click="onAddDay">加一天</button>
      </div>
      <div class="scroll-x days">
        <button
          v-for="day in draft.days"
          :key="day.id"
          class="chip"
          :class="{ 'chip--on': day.id === activeDayId }"
          @click="activeDayId = day.id"
        >
          {{ day.title }} · {{ weekdayNames[day.slot] }}
        </button>
      </div>
    </section>

    <section v-if="activeDay && !reviewingDraft" class="section">
      <div class="card">
        <div class="editor__day-fields">
          <div class="field">
            <label class="tiny">名称</label>
            <input
              class="input"
              :value="activeDay.title"
              @input="onDayTitle(activeDay.id, ($event.target as HTMLInputElement).value)"
            />
          </div>
          <div class="field">
            <label class="tiny">星期</label>
            <select
              class="input"
              :value="activeDay.slot"
              @change="onDaySlot(activeDay.id, Number(($event.target as HTMLSelectElement).value))"
            >
              <option v-for="(name, i) in weekdayNames" :key="i" :value="i">{{ name }}</option>
            </select>
          </div>
        </div>
        <button
          v-if="draft.days.length > 1"
          class="btn btn--danger btn--sm"
          style="margin-top: 12px"
          @click="onRemoveDay(activeDay.id)"
        >
          删除这一天
        </button>
      </div>

      <div class="stack gap-8" style="margin-top: 12px">
        <div v-for="(ex, i) in activeDay.exercises" :key="`${ex.exerciseId}-${i}`" class="card ex">
          <div class="ex__head">
            <span class="h3">
              <template v-if="ex.supersetId && supersetLetters(activeDay.exercises).get(ex.supersetId)">{{ supersetLetters(activeDay.exercises).get(ex.supersetId) }} </template>{{ exerciseName(ex.exerciseId) }}
            </span>
            <div class="row gap-4">
              <button
                class="btn btn--ghost btn--sm"
                type="button"
                data-testid="superset-toggle"
                :aria-pressed="isInSuperset(activeDay.exercises, ex)"
                :disabled="!canToggleSuperset(activeDay.exercises, i)"
                @click="onToggleSuperset(i)"
              >
                {{ isInSuperset(activeDay.exercises, ex) ? '取消超级组' : '超级组' }}
              </button>
              <button class="icon-btn ex__btn" aria-label="上移" @click="onMove(i, -1)">↑</button>
              <button class="icon-btn ex__btn" aria-label="下移" @click="onMove(i, 1)">↓</button>
              <button class="icon-btn ex__btn" aria-label="删除" @click="onRemoveExercise(i)">✕</button>
            </div>
          </div>
          <p class="tiny" style="margin-top: 6px">{{ planExerciseCaption({ ...ex, mode: lookupExercise(ex.exerciseId)?.mode }) }}</p>
          <div class="ex__grid">
            <label class="ex__field">
              <span class="tiny">组数</span>
              <input
                class="input ex__input"
                type="number"
                min="1"
                max="10"
                :value="ex.sets"
                @input="patchExercise(i, { sets: numeric(($event.target as HTMLInputElement).value, ex.sets) })"
              />
            </label>
            <label class="ex__field">
              <span class="tiny">次数下限</span>
              <input
                class="input ex__input"
                type="number"
                min="1"
                max="100"
                :value="ex.repMin"
                @input="patchExercise(i, { repMin: numeric(($event.target as HTMLInputElement).value, ex.repMin) })"
              />
            </label>
            <label class="ex__field">
              <span class="tiny">次数上限</span>
              <input
                class="input ex__input"
                type="number"
                min="1"
                max="100"
                :value="ex.repMax"
                @input="patchExercise(i, { repMax: numeric(($event.target as HTMLInputElement).value, ex.repMax) })"
              />
            </label>
            <label class="ex__field">
              <span class="tiny">休息（秒）</span>
              <input
                class="input ex__input"
                type="number"
                min="0"
                max="600"
                step="15"
                :value="ex.restSeconds"
                @input="patchExercise(i, { restSeconds: numeric(($event.target as HTMLInputElement).value, ex.restSeconds) })"
              />
            </label>
          </div>
          <p v-if="supersetHint(activeDay.exercises, i)" class="tiny" style="margin-top: 8px">{{ supersetHint(activeDay.exercises, i) }}</p>
        </div>

        <button class="addset" @click="pickerOpen = true">+ 添加动作</button>
      </div>
    </section>

    <div class="editor__actions">
      <button class="btn btn--ghost btn--lg" @click="close">
        {{ inactiveSaveFailed ? '关闭' : '取消' }}
      </button>
      <button class="btn btn--action btn--lg editor__save" :disabled="errors.length > 0" @click="save">
        {{ savingInactive ? '保存中…' : unsavedTemplate ? '保存为未启用模板' : changed ? '保存为新版本' : '完成' }}
      </button>
    </div>

    <!-- 动作选择 -->
    <Transition name="sheet">
      <div v-if="pickerOpen" class="sheet" @click.self="pickerOpen = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">添加动作</p>
              <h2 class="h2">选择动作</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="pickerOpen = false">✕</button>
          </div>
          <input v-model="keyword" class="input" type="search" placeholder="搜索动作" />
          <button class="btn btn--ghost btn--block" type="button" style="margin-top: 10px" data-testid="custom-ex-open" @click="customOpen = true">
            新建自定义动作
          </button>
          <div class="scroll-x" style="margin-top: 10px">
            <button class="chip" :class="{ 'chip--on': groupFilter === 'all' }" @click="groupFilter = 'all'">全部</button>
            <button
              v-for="m in MUSCLES"
              :key="m.id"
              class="chip"
              :class="{ 'chip--on': groupFilter === m.id }"
              @click="groupFilter = m.id"
            >
              {{ m.label }}
            </button>
          </div>
          <div class="picker">
            <template v-for="g in filteredGroups" :key="g.id">
              <p class="label picker__group">{{ g.label }}</p>
              <button v-for="ex in g.items" :key="ex.id" class="picker__item" @click="onAddExercise(ex.id)">
                <span class="recent__body">
                  <span class="h3">{{ ex.name }}</span>
                  <span class="tiny">{{ ex.equipment }}</span>
                </span>
              </button>
            </template>
          </div>
        </div>
      </div>
    </Transition>

    <Transition name="sheet">
      <CustomExerciseSheet v-if="customOpen" @close="customOpen = false" @saved="onCustomSaved" />
    </Transition>

    <!-- 版本确认 -->
    <Transition name="sheet">
      <div v-if="confirmation" class="sheet" @click.self="confirmation = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">确认改版</p>
              <h2 class="h2">这是正在使用的模板</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="confirmation = false">✕</button>
          </div>
          <p class="small">
            保存后生成 v{{ (baseline?.version ?? 1) + 1 }}，只会重排今天及以后还没开始的安排。
            已经完成或已经开始的训练不受影响，历史记录逐字段保留。
          </p>
          <div class="divider" />
          <div class="row gap-10">
            <button class="btn btn--ghost btn--block" @click="confirmation = false">再想想</button>
            <button class="btn btn--action btn--block" @click="commit">确认保存</button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.editor {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  max-width: 680px;
  margin-inline: auto;
  padding-top: var(--sp-3);
}
.editor--draft {
  min-height: calc(100dvh - max(24px, var(--workflow-safe-bottom)) - env(safe-area-inset-top, 0px));
}
.editor .section { margin-top: var(--sp-2); }
.editor__head {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--sp-3);
  min-height: 48px;
}
.editor__head .icon-btn { width: 44px; min-height: 44px; border-radius: var(--radius-sm); }
.editor__title { min-width: 0; overflow-wrap: anywhere; }
.editor__title h1 { font-size: clamp(19px, 5.6vw, 23px); font-weight: var(--fw-bold); line-height: 1.25; word-break: keep-all; overflow-wrap: anywhere; text-wrap: balance; }
.editor__eyebrow { color: var(--text-2); font-size: var(--fs-caption); font-weight: var(--fw-medium); line-height: 1.45; }
.editor__eyebrow span { opacity: .65; }
.editor__switch { min-height: 44px; padding-inline: 10px; white-space: nowrap; }
.editor__overview {
  padding: var(--sp-4);
  background: radial-gradient(95% 145% at 96% -8%, var(--ink-glow), transparent 85%), var(--surface-ink);
}
.editor__overview-top { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-2); }
.editor__overview .editor__eyebrow { color: var(--action); }
.editor__overview h2 {
  margin-block: var(--sp-2) var(--sp-1);
  font-size: clamp(21px, 6.5vw, 26px);
  font-weight: var(--fw-bold);
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.editor__overview > p { color: rgba(var(--inv-rgb), .75); font-size: var(--fs-label); }
.editor__tag { background: rgba(var(--inv-rgb), .09); border: 1px solid rgba(var(--inv-rgb), .17); border-radius: 999px; padding: 2px 8px; font-size: var(--fs-caption); white-space: nowrap; }
.editor__scope { display: flex; align-items: flex-start; gap: var(--sp-2); padding: 4px 2px; font-size: var(--fs-label); color: var(--text-2); line-height: 1.5; }
.editor__scope svg { flex: none; color: var(--action-ink); margin-top: 1px; }
.editor__review { display: grid; gap: var(--sp-3); }
.editor__section-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-2); }
.editor__section-head h2 { font-size: var(--fs-h2); font-weight: var(--fw-bold); overflow-wrap: anywhere; }
.editor__section-head p { color: var(--text-2); font-size: var(--fs-caption); }
.editor__day-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 80px), 1fr)); gap: var(--sp-2); }
.editor__day-grid button { min-height: 56px; display: grid; justify-items: start; gap: 2px; text-align: left; padding: 8px 11px; background: var(--card); border: 1px solid var(--line-strong); border-radius: var(--radius-sm); overflow-wrap: anywhere; }
.editor__day-grid button span { font-size: var(--fs-caption); color: var(--text-2); }
.editor__day-grid button[aria-pressed="true"] { background: var(--action-soft); border-color: var(--action-ink); }
.editor__day-grid button[aria-pressed="true"] span { color: var(--action-ink); }
.editor__preview { padding: 4px var(--sp-4); }
.editor__preview-head { padding-block: var(--sp-2); }
.editor__exercise-list { margin: 0; padding: 0; list-style: none; }
.editor__exercise-list li { min-height: 47px; display: grid; grid-template-columns: 30px minmax(0, 1fr); align-items: center; gap: var(--sp-2); padding-block: 6px; border-top: 1px solid var(--line); }
.editor__exercise-list strong, .editor__exercise-list small { display: block; overflow-wrap: anywhere; }
.editor__exercise-list small { color: var(--text-2); font-size: var(--fs-caption); }
.editor__index { display: grid; place-items: center; width: 28px; height: 28px; background: var(--paper-deep); color: var(--text-2); border-radius: 8px; font-size: var(--fs-caption); font-variant-numeric: tabular-nums; }
.editor__notes { padding-inline: 2px; color: var(--text-2); font-size: var(--fs-label); }
.editor__notes summary { cursor: pointer; min-height: 44px; padding-block: 11px; font-weight: var(--fw-medium); }
.editor__notes p { margin: 0 0 var(--sp-2); line-height: 1.5; }
.editor__day-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(92px, .58fr); gap: var(--sp-2); }
.editor__description { min-height: 64px; }
.editor__errors {
  padding: 11px 14px;
  border-radius: 14px;
  background: var(--clay-soft);
  color: var(--clay);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.editor__summary {
  margin-top: 10px;
}

.days {
  padding: 2px 0;
}

.ex {
  padding: 14px 16px;
}

.ex__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.ex__btn {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  font-size: 13px;
}

.ex__grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.ex__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ex__input {
  height: 42px;
  padding: 0 10px;
  text-align: center;
  font-size: 14px;
}

.addset {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 48px;
  border-radius: 14px;
  border: 1.5px dashed var(--line-strong);
  color: var(--text-2);
  font-size: 13px;
  font-weight: 500;
}

.editor__actions {
  position: sticky;
  bottom: 0;
  display: flex;
  gap: 10px;
  z-index: 4;
  margin-top: auto;
  padding: var(--sp-2) 0 max(var(--sp-2), var(--workflow-safe-bottom));
  background: var(--paper);
  border-top: 1px solid var(--line);
}
.editor__actions .btn { min-height: 48px; }
.editor__save { flex: 1; font-weight: var(--fw-bold); }
@media (max-height: 480px) {
  .editor__actions { position: static; }
}


.picker {
  display: flex;
  flex-direction: column;
  max-height: 46vh;
  overflow: auto;
  margin-top: 6px;
}

.picker__group {
  padding: 10px 0 4px;
}

.picker__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 2px;
  border-bottom: 1px solid var(--line);
  text-align: left;
  width: 100%;
}

.recent__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

@media (max-width: 380px) {
  .ex__grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>

