<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useCoachProposal } from '../composables/useCoachProposal';
import {
  activePlan, conversationRequest, parseCoachReply, WEEK, type CoachReply,
} from '../domain/coach-conversation';
import { describeConstraints, type TrainingConstraints } from '../domain/coach-constraints';
import { buildMealPlan } from '../domain/meal-plan';
import { DEVICE_COACH, EXTERNAL_COACH, RULE_COACH, type Turn } from '../domain/coach-protocol';
import type { ReviewArea } from '../domain/coach-review';
import { readNutritionRequest, readTrainingRequest, useCoachRules } from '../domain/coach-rules';
import { unavailableMessage, type RunCoach } from '../lib/coach-inference';
import { store } from '../store/appStore';
import {
  confirmPlan, confirmTargets, current, estimateTargets, liveBasis, staleMessage, type Basis,
} from '../store/coach-write';
import type { NavigatePayload } from '../types/nav';
import CoachPlanReview from './CoachPlanReview.vue';
import NutritionScopeCheck from './NutritionScopeCheck.vue';

type Source = 'device' | 'rule' | 'custom' | 'import';
type Message = Turn & { source: Source };
const props = defineProps<{
  area: ReviewArea; ready: boolean | null; working: boolean; run: RunCoach; external?: RunCoach;
}>();
const emit = defineEmits<{ navigate: [payload: NavigatePayload]; cancel: [] }>();

const forTraining = computed(() => props.area === 'training');
const conversation = ref<Message[]>([]);
const question = ref('');
const source = ref<Source | null>(null);
const chatSource = computed(() => source.value ?? (props.ready ? 'device' : 'rule'));
const route = computed(() => chatSource.value === 'custom' ? EXTERNAL_COACH :
  chatSource.value === 'device' ? DEVICE_COACH : RULE_COACH);
const error = ref('');
const constraints = ref<TrainingConstraints>({});
const chooseTargets = ref(false);
const proposal = useCoachProposal({
  isCurrent: current, staleMessage,
  commit: command => command.kind === 'training'
    ? confirmPlan(command.basis, command.plan, command.id, command.constraints, command.manualImport)
    : confirmTargets(command.basis, command.target, true),
});
const { plan, target, planConstraints, manualImport, basis, checking, saving, accepted, receipt, savedTemplateId } = proposal;
const importing = ref(false);
const pasted = ref('');
const feed = ref<HTMLElement>();
const panel = ref<HTMLElement>();
const receiptHeading = ref<HTMLElement>();
const input = ref<HTMLTextAreaElement>();
const sourceNames: Record<Source,string> = {
  rule: '本机规则 · 非 AI', device: '端侧 AI · 仅供参考', custom: '自定义 AI · 仅供参考', import: '结构化导入 · 非 AI',
};
const meals = computed(() => target.value && accepted.value ? buildMealPlan(target.value.kcal, target.value.protein) : []);
const mealNames = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' };
watch(() => !!props.external, configured => {
  if (!configured && source.value === 'custom') {
    source.value = null;
    error.value = '自定义模型已清除，本次未发送。请重新选择对话来源。';
  }
});
const active = computed(() => activePlan(store.state));
const samples = computed(() => forTraining.value
  ? ['周二和周六，自重训练', active.value ? '当前计划，每个动作改为 2 组' : '周一、周三、周五，每个动作 2 组']
  : ['估算热量和蛋白', '只调整蛋白目标']);
const draftSummary = computed(() => plan.value?.days.map(d => WEEK[d.weekday - 1]).join('、'));
const requested = computed(() => describeConstraints(constraints.value));
const count = computed(() => plan.value?.days.reduce((n, d) => n + d.movements.length, 0));
const changed = computed(() => target.value &&
  (target.value.kcal !== store.state.targetKcal || target.value.protein !== store.state.targetProtein));
const sameDraft = () => basis.value && current(basis.value);
const example = '{"kind":"training","title":"周二基础","text":"自重练习","days":[{"weekday":2,"name":"基础 A","movements":[{"id":"pushup","sets":2,"low":6,"high":8,"rest":90}]}]}';

function clearDraft() {
  proposal.clear();
  chooseTargets.value = false;
}

function reset() {
  clearDraft();
  error.value = '';
  conversation.value = [];
  question.value = '';
  source.value = null;
  constraints.value = {};
  pasted.value = '';
  importing.value = false;
}

watch(() => store.generation.value, () => {
  if (!saving.value && basis.value && !sameDraft()) {
    clearDraft();
    error.value = staleMessage;
  }
});

function fill(sample: string) {
  question.value = sample;
  input.value?.focus({ preventScroll: true });
}

function showResult(reply: CoachReply, user: string, engine: Source, origin: Basis) {
  if (reply.kind === 'review') return;
  if (!current(origin)) { error.value = staleMessage; return; }
  conversation.value = [...conversation.value, { user, answer: reply.text, source: engine }].slice(-6);
  question.value = '';
  importing.value = false;
  pasted.value = '';
  if (receipt.value) clearDraft();
  if (reply.kind === 'training' || reply.kind === 'nutrition') {
    clearDraft();
    if (reply.kind === 'training') {
      proposal.offer({ kind: 'training', basis: origin, plan: reply, id: store.newId('tpl_ai'), constraints: constraints.value, manualImport: engine === 'import' });
    } else {
      const estimate = estimateTargets(reply.basis);
      if (!estimate.ok) error.value = estimate.error;
      else proposal.offer({ kind: 'nutrition', basis: origin, target: { ...estimate, choice: reply.basis } });
    }
  }
  void nextTick(() => {
    if (feed.value) feed.value.scrollTop = feed.value.scrollHeight;
    panel.value?.closest('.desk')?.scrollIntoView({ block: 'start' });
  });
}

async function send(engine: Source = chatSource.value) {
  const questionText = question.value.trim();
  const isPaste = engine === 'import';
  if (props.working || saving.value || checking.value || (!isPaste && !questionText)) return;
  if (basis.value && !sameDraft()) {
    clearDraft();
    error.value = staleMessage;
    return;
  }
  const origin = liveBasis();
  if (!current(origin)) return;
  if (engine === 'device' && !props.ready) { error.value = unavailableMessage; return; }
  if (engine === 'custom' && !props.external) { error.value = '请先填写自定义模型设置。'; return; }
  if (!isPaste) source.value = engine;
  error.value = '';
  const previous = plan.value;
  const request = forTraining.value && !isPaste
    ? readTrainingRequest(questionText, store.state, constraints.value, previous) : undefined;
  if (request && !request.ok) {
    clearDraft();
    showResult({ kind: 'question', text: request.question }, questionText, 'rule', origin);
    return;
  }
  // External previews are tentative: dismissing one must not erase or change a valid local draft.
  const requestConstraints = request?.constraints ?? constraints.value;
  if (request && engine !== 'custom') {
    constraints.value = requestConstraints;
    proposal.refineConstraints(requestConstraints);
  }
  const nutrition = !forTraining.value ? readNutritionRequest(questionText) : undefined;
  if (nutrition) {
    // 离线流程立即采用范围；联网取消预览时保留原草案。
    if (engine !== 'custom' || !nutrition.ok) clearDraft();
    if (!nutrition.ok) {
      chooseTargets.value = true;
      showResult({ kind: 'question', text: nutrition.question }, questionText, 'rule', origin);
      return;
    }
  }
  if (engine === 'custom' && nutrition?.ok) {
    const estimate = estimateTargets(nutrition.proteinOnly ? 'protein' : 'formula');
    if (!estimate.ok) { clearDraft(); error.value = estimate.error + '。本次未发送。'; return; }
  }
  const runner = engine === 'custom' ? props.external : props.run;
  if (!runner) return;
  const result = isPaste ? parseCoachReply(pasted.value, props.area, store.state.profile, { training: constraints.value, manualImport: true })
    : engine === 'rule' ? useCoachRules(questionText, props.area, store.state, previous, request)
    : await runner(origin, conversationRequest(
      store.state, origin.date, nutrition
        ? { intent: 'nutrition', requestedBasis: nutrition.proteinOnly ? 'protein' : 'formula' }
        : { intent: 'training', previous, constraints: requestConstraints },
      questionText, engine === 'device'
        ? conversation.value.filter(t => t.source === 'device').map(t => ({ user: t.user, answer: t.answer })) : [],
    ));
  if (!result) return;
  if (engine === 'custom') {
    clearDraft();
    if (request) constraints.value = requestConstraints;
  }
  if (!result.ok) { error.value = result.error; return; }
  if (isPaste && result.reply.kind !== 'training') { error.value = '仅接受完整训练计划。'; return; }
  showResult(result.reply, isPaste ? '导入一份结构化训练草稿' : questionText, engine, origin);
}

function preview() {
  proposal.review();
  error.value = '';
  void nextTick(() => panel.value?.scrollIntoView({ block: 'start' }));
}

async function save() {
  error.value = '';
  const result = await proposal.confirm();
  if (!result) return;
  if (!result.ok) { error.value = result.error; return; }
  await nextTick();
  receiptHeading.value?.focus({ preventScroll: true });
  receiptHeading.value?.scrollIntoView({ block: 'nearest' });
}
function backToChat() {
  proposal.back();
  error.value = '';
}
function destination() {
  if (forTraining.value) {
    const id = savedTemplateId.value;
    emit('navigate', { to: 'train', from: 'coach', ...(id ? { focus: { kind: 'template', id } } : {}) });
  } else {
    emit('navigate', { to: 'me', focus: { kind: 'nutrition' }, from: 'coach' });
  }
}
</script>

<template>
  <section ref="panel" class="coach-chat" :aria-label="forTraining ? '训练计划对话' : '饮食目标对话'">
    <template v-if="!checking">
      <div v-if="!conversation.length && !importing" class="intro">
        <div class="mark" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 13h4l3-8 4 14 3-8 1 2h3"/>
          </svg>
        </div>
        <h2>{{ forTraining ? '这周想怎么练？' : '想调整哪项目标？' }}</h2>
        <p>{{ forTraining ? '告诉我能练的日期和器材。先看草稿，再决定是否存为新计划。'
          : '根据本机资料估算每日目标。不会生成三餐菜单，也不会改写饮食日记。' }}</p>
        <div class="samples">
          <button v-for="sample in samples" :key="sample" type="button" @click="fill(sample)">
            {{ sample }}<span aria-hidden="true">↗</span>
          </button>
        </div>
      </div>

      <template v-if="conversation.length && !importing">
        <div class="row">
          <b>{{ forTraining ? '训练对话' : '饮食对话' }}</b>
          <button class="link" type="button" :disabled="working" @click="reset">清空对话</button>
        </div>
        <div ref="feed" class="feed" role="log" aria-label="本次对话" tabindex="0">
          <div v-for="(turn,i) in conversation" :key="i" class="turn">
            <p class="bubble mine"><span class="sr-only">我：</span>{{ turn.user }}</p>
            <p class="speaker">{{ sourceNames[turn.source] }}</p>
            <p class="bubble reply">{{ turn.answer }}</p>
          </div>
        </div>
      </template>

      <div v-if="!forTraining && chooseTargets" class="samples" role="group" aria-label="选择估算范围">
        <button v-for="sample in samples" :key="sample" type="button" @click="fill(sample)">
          {{ sample }}<span aria-hidden="true">↗</span>
        </button>
      </div>
      <article v-if="!importing && (plan || target)" class="proposal" aria-label="建议草稿">
        <div class="row">
          <b class="small">{{ forTraining ? '新训练计划' : '每日目标' }}</b>
          <span class="tiny">{{ forTraining ? '尚未保存' : '尚未采纳' }}</span>
        </div>
        <template v-if="plan">
          <strong>{{ plan.title }}</strong>
          <p class="small">{{ draftSummary }}　·　共 {{ count }} 项动作</p>
        </template>
        <strong v-if="target">{{ target.choice === 'formula' ? '热量和蛋白' : '只调整蛋白' }}</strong>
        <button type="button" class="btn btn--action" :disabled="working" @click="preview">
          {{ forTraining ? '核对并编辑计划' : '核对目标差异' }}
        </button>
      </article>
      <article v-if="receipt && !importing" class="proposal" role="status">
        <strong ref="receiptHeading" tabindex="-1">{{ receipt }}</strong>
        <p v-if="forTraining" class="small">已新增一份独立模板，当前排期没有更改。查看后可选择是否使用。</p>
        <button type="button" class="btn btn--action" @click="destination">{{ forTraining ? '查看新计划' : '查看当前目标' }}</button>
      </article>

      <form v-if="!importing" class="composer" :data-mode="route.mode" :data-destination="route.destination" @submit.prevent="send()">
        <div class="row">
          <b class="speaker">{{ sourceNames[chatSource] }}</b>
          <div class="engines">
            <button v-if="external && chatSource !== 'custom'" type="button" :disabled="working" class="link"
              @click="source = 'custom'; error = ''">用自定义模型</button>
            <button v-if="chatSource !== 'rule'" type="button" :disabled="working" class="link"
              @click="source = 'rule'; error = ''">改用本机规则</button>
            <button v-if="ready && chatSource !== 'device'" type="button" :disabled="working" class="link"
              @click="source = 'device'; error = ''">改用端侧 AI</button>
          </div>
        </div>
        <div class="compose-box">
          <textarea ref="input" v-model="question" aria-label="给教练的消息" maxlength="600" rows="2" :disabled="working"
            :placeholder="forTraining ? (plan ? '例如：把周六改到周日' : '例如：周二和周六，自重训练') : '例如：只更新蛋白目标'"
            @keydown.ctrl.enter.prevent="send()"></textarea>
          <button v-if="working" type="button" aria-label="停止生成" class="send" @click="$emit('cancel')">■</button>
          <button v-else type="submit" aria-label="发送消息" class="send" :disabled="!question.trim() || ready === null">
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 20V4m-7 7 7-7 7 7"/>
            </svg>
          </button>
        </div>
        <p v-if="working" class="tiny" role="status">
          {{ chatSource === 'custom' ? '正在等待自定义模型，停止不能撤回已发送的数据。' : '正在本机生成，可随时停止…' }}
        </p>
        <p v-else-if="chatSource === 'custom'" class="tiny">先预览，再决定是否发送给第三方。不附上历史对话。</p>
        <p v-else class="tiny">{{ chatSource === 'rule' ? (forTraining ? '识别训练日、自重或哑铃、统一组数。' : '按本机公式估算，不调用模型。')
          : '仅本机处理问题、最近 4 轮 AI 对话及相关汇总。' }}不下载模型，不联网。</p>
        <p v-if="forTraining && requested" class="tiny" aria-label="本轮训练约束">已识别：{{ requested }}</p>
        <button v-if="forTraining && !working" type="button" class="link import" @click="importing = true; error = ''">导入结构化草稿</button>
      </form>
      <form v-else class="paste" @submit.prevent="send('import')">
        <h3 class="h3">结构化导入 · 非 AI</h3>
        <p class="tiny">粘贴一份 JSON 训练草稿。只接受动作库内的动作、训练日、组次和休息，不执行指令或自动保存。</p>
        <button type="button" class="link" @click="pasted = example">填入格式示例</button>
        <textarea v-model="pasted" aria-label="训练草稿 JSON" maxlength="16000" rows="6"></textarea>
        <button type="submit" class="btn btn--action" :disabled="!pasted.trim()">校验草稿</button>
        <button type="button" class="btn btn--ghost" @click="importing = false; pasted = ''; error = ''">返回对话</button>
      </form>
    </template>

    <CoachPlanReview v-else-if="plan && planConstraints" v-model="plan" :constraints="planConstraints" :manual-import="manualImport" :saving="saving" @save="save" @close="backToChat" />
    <article v-else-if="target" class="targets">
      <h3 class="h3">核对每日目标</h3>
      <NutritionScopeCheck v-model="accepted" />
      <template v-if="accepted">
        <p class="small">{{ target.basis }}</p>
        <div class="row"><span>{{ target.choice === 'protein' ? '热量（保留）' : '热量' }}</span><b>{{ store.state.targetKcal ?? '未设' }} → {{ target.kcal ?? '未设' }} kcal</b></div>
        <div class="row"><span>蛋白</span><b>{{ store.state.targetProtein ?? '未设' }} → {{ target.protein }} g</b></div>
        <div v-if="meals.length" class="meal-preview" role="group" aria-label="采纳后的四餐安排">
          <strong>采纳后的四餐安排</strong>
          <div v-for="meal in meals" :key="meal.slot" class="meal">
            <span>{{ mealNames[meal.slot] }}</span>
            <span>{{ meal.kcal }} kcal</span>
            <span>蛋白 {{ meal.protein }} g</span>
          </div>
          <p class="tiny">与饮食页分配一致。只作计划，不计入实录。</p>
        </div>
        <p v-if="store.state.tdeeAdoption && target.kcal !== store.state.targetKcal" class="tiny">
          更新热量会清除已采纳的自适应热量目标及其撤销记录。
        </p>
        <p class="tiny">只更新当前目标，不生成菜单、不改写饮食日记。</p>
        <button v-if="changed" type="button" class="btn btn--action" :disabled="saving" @click="save">确认更新目标</button>
        <p v-else class="small">目标一致，无需调整。</p>
      </template>
      <button type="button" class="btn btn--ghost" :disabled="saving" @click="backToChat">返回对话</button>
    </article>
    <div v-if="error" class="issue" role="alert">
      {{ error }}
      <button v-if="!forTraining && !target" type="button" class="link" @click="destination">核对身体资料</button>
    </div>
  </section>
</template>

<style scoped>
.coach-chat, .intro, .samples, .proposal, .feed, .paste, .targets { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:12px; }
.coach-chat { scroll-margin-top:20px; font-size:14px; line-height:1.55; overflow-wrap:anywhere; }
.intro { gap:7px; }
.mark { width:38px; height:38px; display:grid; place-items:center; border-radius:13px; background:var(--lime); color:var(--on-lime); }
.intro h2 { font-size:clamp(21px,5.65vw,25px); letter-spacing:-.04em; line-height:1.35; margin:2px 0 0; }
.intro p { color:var(--text-2); }
.samples { margin-top:6px; gap:6px; }
.samples button { padding:9px 12px; min-height:44px; display:flex; justify-content:space-between; gap:6px; align-items:center; text-align:left; font-size:13px; font-weight:550; background:var(--paper); border-radius:13px; color:var(--text); }
.samples span { color:var(--text-3); font-size:16px; }
.row { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.link { color:var(--text-2); font-size:12px; font-weight:550; min-height:36px; text-decoration:underline; text-underline-offset:3px; }
.feed { max-height:clamp(146px,calc(100dvh - 605px),255px); overflow-y:auto; overscroll-behavior:contain; padding-right:2px; min-height:0; }
.turn { display:grid; gap:4px; align-content:start; }
.bubble { white-space:pre-wrap; border-radius:16px; max-width:94%; }
.mine { justify-self:end; background:var(--surface-ink); padding:9px 13px; color:var(--text-inverse); border-bottom-right-radius:4px; margin-bottom:6px; }
.speaker { color:var(--text-3); font-weight:600; font-size:12px; }
.reply { color:var(--text); }
.proposal { gap:6px; border-radius:18px; padding:14px; background:var(--paper); border:1px solid var(--line); }
.proposal strong { font-size:18px; letter-spacing:-.02em; line-height:1.35; }
.proposal .btn { margin-top:6px; }
.compose-box { display:flex; align-items:flex-end; min-width:0; gap:6px; padding:10px; background:var(--paper-card); border:1px solid var(--line-strong); border-radius:18px; }
.compose-box:focus-within { outline:2px solid var(--action-ink); outline-offset:1px; }
textarea { display:block; resize:vertical; padding:2px; font:inherit; font-size:16px; min-width:0; width:100%; max-height:150px; line-height:1.45; color:var(--text); background:transparent; border:0; }
.compose-box textarea:focus { outline:0; }
.paste textarea { font-size:13px; padding:10px; border:1px solid var(--line-strong); border-radius:12px; }
.send { width:42px; height:42px; flex:none; border-radius:50%; display:grid; place-items:center; background:var(--action); color:var(--on-action); }
.send:disabled { background:var(--line-strong); color:var(--text-3); }
.composer > .row { min-height:28px; margin-bottom:4px; flex-wrap:wrap; }
.engines { display:flex; flex-wrap:wrap; column-gap:12px; }
.meal-preview { padding:12px; display:grid; gap:8px; background:var(--paper); border-radius:15px; }
.meal { display:grid; gap:4px; grid-template-columns:auto 1fr 1.2fr; font-size:13px; font-variant-numeric:tabular-nums; }
.meal span:not(:first-child) { text-align:right; }
@media (prefers-reduced-motion:no-preference) {
  .turn:last-child,.proposal,.targets,.meal-preview { animation:reveal .18s ease-out; }
  @keyframes reveal { from { opacity:0; transform:translateY(5px); } }
}
.composer .tiny { margin-top:8px; }
.issue { font-size:13px; padding:10px; border-radius:12px; background:var(--warn-soft); color:var(--warn-ink); }
.import { display:block; margin:4px auto -4px; }
</style>
