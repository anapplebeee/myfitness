<script setup lang="ts">
import { computed, ref } from 'vue';
import { exerciseName } from '../content/exercises';
import { activePlan, coachingCatalog, parseCoachReply, referenceLoadKind, REFERENCE_LOAD_LABEL, unitFor, WEEK, type Movement, type TrainingReply } from '../domain/coach-conversation';
import { describeConstraints, type TrainingConstraints } from '../domain/coach-constraints';
import { store } from '../store/appStore';

const draft = defineModel<TrainingReply>({ required: true });
const props = defineProps<{ saving: boolean; constraints: TrainingConstraints; manualImport?: boolean }>();
defineEmits<{ save: []; close: [] }>();
const active = computed(() => activePlan(store.state));
const editing = ref(false);
const catalog = computed(() => coachingCatalog(store.state.profile, props.constraints));
const limits = computed(() => describeConstraints(props.constraints));
const validation = computed(() => parseCoachReply(JSON.stringify(draft.value), 'training', store.state.profile,
  { training: props.constraints, manualImport: props.manualImport }));
const slots = computed(() => draft.value.days.map(d => d.weekday).sort().map(s => WEEK[s - 1]).join('、'));
const current = computed(() => active.value?.days.map(d => d.slot).sort().map(s => WEEK[s]).join('、'));
const draftSets = computed(() => draft.value.days.reduce((sum, day) =>
  sum + day.movements.reduce((n, move) => n + move.sets, 0), 0));
const activeSets = computed(() => active.value?.days.filter(d => !d.placeholder).reduce((sum, day) =>
  sum + day.exercises.reduce((n, move) => n + (move.skip ? 0 : move.sets), 0), 0));
function replaceMovement(m: Movement, id: string) {
  if (m.id === id) return;
  m.id = id;
  // A reference for one exercise must never be carried to a different one.
  delete m.loadGrams;
  delete m.loadKind;
  delete m.note;
}
function changeReferenceLoad(m: Movement, raw: string) {
  const kind = referenceLoadKind(m.id);
  if (raw.trim() && kind) {
    m.loadGrams = /^\d+(?:\.\d{0,3})?$/.test(raw) ? Math.round(Number(raw) * 1000) : Number.NaN;
    m.loadKind = kind;
  } else {
    delete m.loadGrams;
    delete m.loadKind;
  }
}
function changeNote(m: Movement, note: string) {
  if (note.trim()) m.note = note;
  else delete m.note;
}
function loadLabel(m: Movement) {
  const kind = referenceLoadKind(m.id);
  return kind ? REFERENCE_LOAD_LABEL[kind] : '';
}
function alternatives(id: string) {
  return catalog.value.filter(e => unitFor(e.id) === unitFor(id));
}
</script>

<template>
  <article class="plan-review" aria-label="核对训练草稿">
    <div class="line">
      <h3 class="h3">核对新计划</h3>
      <button type="button" class="text-action" :disabled="saving" :aria-pressed="editing" @click="editing = !editing">
        {{ editing ? '完成编辑' : '编辑草稿' }}
      </button>
    </div>
    <input v-if="editing" v-model="draft.title" class="input" aria-label="新计划名称" maxlength="40" />
    <strong v-else>{{ draft.title }}</strong>
    <div class="diff">
      <span>当前</span><span>{{ active ? active.title + ' · ' + current : '未启用计划' }}</span>
      <b>新增</b><b>{{ slots }} · 每周 {{ draft.days.length }} 练</b>
      <template v-if="validation.ok">
        <span>计划组数</span>
        <b>{{ activeSets !== undefined ? activeSets + ' → ' : '' }}{{ draftSets }} 组</b>
      </template>
    </div>
    <label v-if="manualImport && editing">计划说明（不用于计算重量）
      <textarea v-model="draft.text" class="input" rows="2" maxlength="480"></textarea>
    </label>
    <p v-else-if="manualImport" class="small imported-note">{{ draft.text }}</p>
    <p v-if="limits" class="tiny" aria-label="待保存计划约束">已识别：{{ limits }}。调整限制请返回对话。</p>
    <div v-for="(day, index) in draft.days" :key="index" class="plan-day">
      <div class="line">
        <b v-if="!editing">{{ WEEK[day.weekday - 1] }} · {{ day.name }}</b>
        <template v-else>
          <select v-model.number="day.weekday" :aria-label="'训练日 ' + (index + 1)">
            <option v-for="(label, i) in WEEK" :key="label" :value="i+1">{{ label }}</option>
          </select>
          <input v-model="day.name" :aria-label="'课程名称 ' + (index + 1)" maxlength="24" />
        </template>
        <small v-if="!editing">{{ day.movements.reduce((v, m) => v + m.sets, 0) }} 组</small>
      </div>
      <div v-for="(m, i) in day.movements" :key="i" class="exercise">
        <template v-if="editing">
          <div class="line">
            <select :value="m.id" @change="replaceMovement(m, ($event.target as HTMLSelectElement).value)" :aria-label="day.name + ' 动作 ' + (i+1)">
              <option v-for="ex in alternatives(m.id)" :key="ex.id" :value="ex.id">{{ ex.name }}</option>
            </select>
            <button v-if="day.movements.length > 1" class="text-action" :aria-label="'移除' + exerciseName(m.id)"
              type="button" @click="day.movements.splice(i, 1)">移除</button>
          </div>
          <div class="edit-fields">
            <label>组数<input v-model.number="m.sets" inputmode="numeric" type="number" min="1" max="6" /></label>
            <label>最少{{ unitFor(m.id) }}<input v-model.number="m.low" inputmode="numeric" type="number" min="1" max="100" /></label>
            <label>最多{{ unitFor(m.id) }}<input v-model.number="m.high" inputmode="numeric" type="number" min="1" max="100" /></label>
            <label>休息秒<input v-model.number="m.rest" inputmode="numeric" type="number" min="15" max="300" /></label>
          </div>
          <div v-if="manualImport" class="edit-reference">
            <label v-if="loadLabel(m)">{{ loadLabel(m) }}（kg）
              <input type="number" inputmode="decimal" min="0" max="1000" step="0.001"
                :value="m.loadGrams === undefined ? '' : m.loadGrams / 1000"
                @input="changeReferenceLoad(m, ($event.target as HTMLInputElement).value)" />
            </label>
            <label>动作备注
              <input type="text" maxlength="160" :value="m.note ?? ''" @input="changeNote(m, ($event.target as HTMLInputElement).value)" />
            </label>
          </div>
        </template>
        <template v-else>
          <div class="line">
            <span>{{ exerciseName(m.id) }}</span>
            <span class="measure">{{ m.sets }} × {{ m.low }}{{ m.low !== m.high ? '–' + m.high : '' }} {{ unitFor(m.id) }}</span>
          </div>
          <small>组间休息 {{ m.rest }} 秒</small>
          <p v-if="m.loadGrams !== undefined" class="small">参考{{ loadLabel(m) }} {{ m.loadGrams / 1000 }} kg</p>
          <p v-if="m.note" class="small imported-note">{{ m.note }}</p>
        </template>
      </div>
    </div>
    <p class="tiny">只添加未启用的每周模板，不替换原计划或更改历史。请核对动作与器材。{{ manualImport ? '只有明确的动作参考重量才会预填，已有同动作实录优先；计划说明不参与计算。' : 'AI 草稿不会提供负重或伤病评估。' }}</p>
    <p v-if="!validation.ok" class="tiny issue" role="alert">{{ validation.error }}</p>
    <button type="button" class="btn btn--action" :disabled="saving || !validation.ok || editing" @click="$emit('save')">
      {{ saving ? '正在保存…' : '保存为新计划' }}
    </button>
    <button type="button" class="btn btn--ghost" :disabled="saving" @click="$emit('close')">返回对话</button>
  </article>
</template>

<style scoped>
.plan-review { display:grid; gap:12px; min-width:0; overflow-wrap:anywhere; font-size:14px; }
.line { display:flex; justify-content:space-between; gap:8px; align-items:center; min-width:0; }
.line > :first-child { min-width:0; }
.line > select:first-child { width:auto; flex:1 1 85px; }
.line > input { flex:2 1 120px; }
.text-action { min-height:38px; font-size:13px; font-weight:650; color:var(--action-ink); flex:none; }
.diff { display:grid; grid-template-columns:auto minmax(0,1fr); gap:6px 10px; color:var(--text-2); background:var(--paper); padding:12px; border-radius:14px; font-size:13px; }
.diff b { color:var(--text); }
.plan-day { border:1px solid var(--line); padding:12px; border-radius:16px; min-width:0; }
.plan-day > .line { margin-bottom:8px; }
.exercise { padding-block:8px; border-top:1px solid var(--line); }
.exercise:last-child { padding-bottom:0; }
.measure, small { flex:none; font-variant-numeric:tabular-nums; }
small, label { font-size:12px; color:var(--text-3); }
.measure { font-weight:650; }
.edit-reference { display:grid; gap:6px; margin-top:8px; }
.imported-note { white-space:pre-wrap; overflow-wrap:anywhere; }
.edit-fields { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:5px; margin-top:8px; }
select, input { width:100%; min-width:0; min-height:40px; padding:6px; border:1px solid var(--line-strong); border-radius:10px; color:var(--text); background:var(--paper); font-size:16px; }
label input { display:block; margin-top:4px; text-align:center; appearance:textfield; }
.issue { color:var(--clay); }
</style>
