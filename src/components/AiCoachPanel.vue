<script setup lang="ts">
/**
 * AI 教练面板。
 *
 * 设计原则（来自 00:24 与 AC-AI01~04）：
 * - AI 是**可选**的：没配置也能用全部记录功能，这里只提示"去配置"
 * - 首次外发必须显式确认，并写清数据会发给哪个域名
 * - 模型输出仅供审阅，允许打开手工计划页，不直接修改任何事实
 * - 失败要说清原因和下一步，不能只弹"出错了"
 */
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import { store } from '../store/appStore';
import { useToast } from '../composables/useToast';
import { useSheetBack } from '../composables/useBackLayer';
import { businessDate } from '../domain/units';
import {
  PROVIDER_PRESETS,
  endpointHost,
  isAiConfigured,
  loadAiSettings,
  maskKey,
  saveAiSettings,
  type AiProvider,
  type AiSettings,
} from '../store/aiSettings';
import { AI_TIMEOUT_MS, callModel, type ChatMessage } from '../domain/ai-client';
import { buildAiContext, renderContext, type AiContext } from '../domain/ai-context';
import { parseDraft, validateDraft, type Draft } from '../domain/ai-draft';
import { previewWeekTarget, stateFingerprint } from '../domain/ai-adopt';
import { exerciseName } from '../content/exercises';
import { parseMarkdownLite } from '../domain/markdown-lite';

const emit = defineEmits<{ (event: 'review-week', weekStart: string): void }>();
const { push } = useToast();

const settings = ref<AiSettings>(loadAiSettings());
const configured = computed(() => isAiConfigured(settings.value));

const showConfig = ref(false);
const draftSettings = ref<AiSettings>({ ...settings.value, apiKey: '' });
const confirmingEgress = ref(false);
const reuseSavedKey = ref(false);

function targetChanged() {
  draftSettings.value.apiKey = '';
  reuseSavedKey.value = false;
  confirmingEgress.value = false;
}
watch(showConfig, open => { if (!open) targetChanged(); }, { flush: 'sync' });

// 返回键/边缘返回先关配置面板
useSheetBack(showConfig, () => { showConfig.value = false; });

const question = ref('');
const busy = ref(false);
/** 回答解析成块，渲染时用模板插值——不用 v-html，避免模型输出被当成 HTML 执行。 */
const answerBlocks = computed(() => (answer.value ? parseMarkdownLite(answer.value) : []));
const answer = ref('');
const draft = ref<Draft | null>(null);
const validation = computed(() => draft.value ? validateDraft(draft.value, store.state.profile) : null);
const draftFingerprint = ref('');
const errorText = ref('');

let controller: AbortController | null = null;

const SYSTEM_PROMPT = [
  '你是训练与身体数据助手。只基于给定数据回答，不要编造数字。',
  '数据分【实际数据】与【计划数据】两部分；计划不等于已完成。',
  '标注为“未知”或列在【数据缺失】里的项目必须明确说不知道，不能用估计值替代。',
  '饮食摘要只有已记录条目，不能推断全天总摄入或给出个体化食谱、精确热量处方。',
  '当用户要求调整训练安排时，用如下 JSON 输出建议（不要输出别的内容）：',
  '{"summary":"一句话说明","exercises":[{"exercise":"动作id或中文名","loadKg":数字或null,"reps":数字或null,"sets":数字或null,"reason":"理由"}],"weeklyGoal":数字或null}',
  'weeklyGoal 仅指当前业务周的最低完成目标；只有用户明确求调整且有排期时才填写。不能修改排期或长期偏好。',
  '动作名必须来自动作库。不能诊断或开具医疗、营养处方。不确定就少给几条，不要猜。',
].join('\n');

function openConfig(): void {
  // Never populate a DOM input with a stored credential.
  draftSettings.value = { ...settings.value, apiKey: '' };
  reuseSavedKey.value = configured.value;
  confirmingEgress.value = false;
  showConfig.value = true;
}

function applyProvider(p: AiProvider): void {
  targetChanged();
  draftSettings.value.provider = p;
  const preset = PROVIDER_PRESETS[p];
  if (preset.endpoint) {
    draftSettings.value.endpoint = preset.endpoint;
    draftSettings.value.model = preset.model;
  }
  // 换端点必须重新确认外发
  confirmingEgress.value = false;
}

const host = computed(() => endpointHost(draftSettings.value.endpoint));

function confirmAndSave(): void {
  const e = draftSettings.value.endpoint.trim();
  const m = draftSettings.value.model.trim();
  const sameTarget = settings.value.provider === draftSettings.value.provider &&
    settings.value.endpoint === e && settings.value.model === m;
  const keep = sameTarget && reuseSavedKey.value && configured.value;
  const k = draftSettings.value.apiKey.trim() || (keep ? settings.value.apiKey : '');
  if (!e || !m || !k) {
    push('端点、模型名、Key 都要填', 'error');
    return;
  }
  try {
    const u = new URL(e);
    if (!/^https?:$/.test(u.protocol)) throw new Error('protocol');
  } catch {
    push('端点必须是完整的 http(s) 地址', 'error');
    return;
  }

  // 首次外发、或端点变了，都要用户再确认一次
  const needConfirm = !keep || !settings.value.egressConfirmed || settings.value.confirmedEndpoint !== e;
  if (needConfirm && !confirmingEgress.value) {
    confirmingEgress.value = true;
    return;
  }

  stopRequest();
  resetAnswer();
  draftSettings.value.egressConfirmed = true;
  draftSettings.value.confirmedEndpoint = e;
  settings.value = { ...draftSettings.value, endpoint: e, model: m, apiKey: k };
  saveAiSettings(settings.value);
  showConfig.value = false;
  confirmingEgress.value = false;
  push('AI 配置已保存', 'success');
}

function clearAll(): void {
  stopRequest();
  resetAnswer();
  settings.value = {
    ...settings.value,
    apiKey: '',
    egressConfirmed: false,
    confirmedEndpoint: '',
  };
  saveAiSettings(settings.value);
  showConfig.value = false;
  push('已清除 Key', 'success');
}

/** 构造要发的消息：系统提示 + 上下文 + 用户问题。 */
function buildMessages(userText: string, ctx: AiContext): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'system', content: renderContext(ctx) },
    { role: 'user', content: userText },
  ];
}

async function ask(): Promise<void> {
  if (busy.value) return;
  const q = question.value.trim();
  if (!q) {
    push('先写一个问题', 'error');
    return;
  }
  if (!configured.value) {
    openConfig();
    return;
  }

  resetAnswer();
  busy.value = true;
  const request = new AbortController();
  controller = request;

  const today = businessDate();
  const ctx = buildAiContext(store.state, today);
  const fingerprint = stateFingerprint(store.state, today, ctx);
  const r = await callModel({
    endpoint: settings.value.endpoint,
    apiKey: settings.value.apiKey,
    model: settings.value.model,
    messages: buildMessages(q, ctx),
    signal: request.signal,
  });
  if (controller !== request) return;

  busy.value = false;
  controller = null;
  if (!r.ok) {
    errorText.value = r.message;
    push(r.message, 'error');
    return;
  }

  answer.value = r.content;
  draft.value = parseDraft(r.content);
  draftFingerprint.value = fingerprint;
}

function cancelAsk(): void {
  controller?.abort();
}

function stopRequest(): void {
  cancelAsk();
  controller = null;
  busy.value = false;
}

const staleness = computed(() =>
  Boolean(draft.value) && draftFingerprint.value !== stateFingerprint(store.state, businessDate()),
);
const weekPreview = computed(() =>
  draft.value && !staleness.value ? previewWeekTarget(draft.value, store.state, businessDate()) : null,
);

function reviewWeek(): void {
  // A button may outlive midnight or a navigation transition. Recheck before routing.
  const today = businessDate();
  if (!draft.value || draftFingerprint.value !== stateFingerprint(store.state, today)) {
    push('数据已变化，建议已过时。请重新生成。', 'error');
    return;
  }
  const preview = previewWeekTarget(draft.value, store.state, today);
  if (preview.status === 'change') emit('review-week', preview.weekStart);
}

function resetAnswer(): void {
  answer.value = '';
  draft.value = null;
  draftFingerprint.value = '';
  errorText.value = '';
}

function reset(): void {
  stopRequest();
  question.value = '';
  resetAnswer();
}

onDeactivated(stopRequest);
onBeforeUnmount(stopRequest);
</script>

<template>
  <section class="card ai">
    <div class="row between">
      <div>
        <p class="label">AI 基础问答 · 只读</p>
        <p class="tiny ai__sub">用你自己的 Key，直接连模型服务。数据不经过我们。</p>
      </div>
      <!--
        未配置时不在这里显示按钮：下方已有一个「配置模型」主按钮，
        同一个动作放两个入口（其中一个还是主色）会让用户犹豫该点哪个。
      -->
      <button v-if="configured" class="btn btn--ghost btn--sm" @click="openConfig">设置</button>
    </div>

    <!-- 未配置：说清楚为什么可选，以及不配置也能用 -->
    <div v-if="!configured" class="ai__gate">
      <p class="small">
        不配置也能记录训练、饮食和体重。配置后可以让模型根据你的历史给建议。
      </p>
      <p class="tiny ai__note">
        Key 只存在这台设备，不会同步、不会导出。你可以随时清除。
      </p>
      <button class="btn btn--action btn--block" style="margin-top: 10px" @click="openConfig">
        配置模型
      </button>
    </div>

    <template v-else>
      <p class="tiny ai__who">
        {{ PROVIDER_PRESETS[settings.provider].label }} · {{ settings.model }} · {{ maskKey(settings.apiKey) }}
      </p>

      <label class="tiny" style="display: block; margin-top: 12px">想问什么</label>
      <textarea
        v-model="question"
        class="input ai__input"
        rows="3"
        placeholder="例如：这周深蹲要不要加重量？"
      />

      <div class="row gap-8" style="margin-top: 10px">
        <button v-if="!busy" class="btn btn--action btn--sm" :disabled="!question.trim()" @click="ask">
          问教练
        </button>
        <button v-else class="btn btn--ghost btn--sm" @click="cancelAsk">取消</button>
        <button v-if="answer || errorText" class="btn btn--ghost btn--sm" @click="reset">清空</button>
        <span v-if="busy" class="tiny ai__busy">正在请求（最长 {{ AI_TIMEOUT_MS / 1000 }} 秒）…</span>
      </div>

      <p v-if="errorText" class="ai__error">{{ errorText }}</p>

      <!--
        有草稿时不再显示原始 JSON：
        结构化内容已经在下面的草稿区用人类可读的形式呈现，
        再把 JSON 摊出来只会让用户看到一堆括号。
      -->
      <div v-if="answer && !draft" class="ai__answer">
        <p class="label">模型回答 · 仅供参考</p>
        <!--
          结构化渲染而不是 v-html：模型输出不可信，
          插值方式保证任何 HTML 都只会显示为文字。
        -->
        <div class="ai__text">
          <template v-for="(b, bi) in answerBlocks" :key="bi">
            <p v-if="b.kind === 'paragraph'" class="ai__para">
              <template v-for="(s, si) in b.segments" :key="si">
                <strong v-if="s.bold">{{ s.text }}</strong>
                <code v-else-if="s.code" class="ai__code">{{ s.text }}</code>
                <template v-else>{{ s.text }}</template>
              </template>
            </p>
            <p v-else-if="b.kind === 'heading'" class="ai__heading">
              <template v-for="(s, si) in b.segments" :key="si">
                <strong v-if="s.bold">{{ s.text }}</strong>
                <template v-else>{{ s.text }}</template>
              </template>
            </p>
            <ol v-else-if="b.kind === 'list' && b.ordered" class="ai__list ai__list--ordered">
              <li v-for="(item, ii) in b.items" :key="ii">
                <template v-for="(s, si) in item" :key="si">
                  <strong v-if="s.bold">{{ s.text }}</strong>
                  <code v-else-if="s.code" class="ai__code">{{ s.text }}</code>
                  <template v-else>{{ s.text }}</template>
                </template>
              </li>
            </ol>
            <ul v-else-if="b.kind === 'list'" class="ai__list">
              <li v-for="(item, ii) in b.items" :key="ii">
                <template v-for="(s, si) in item" :key="si">
                  <strong v-if="s.bold">{{ s.text }}</strong>
                  <code v-else-if="s.code" class="ai__code">{{ s.text }}</code>
                  <template v-else>{{ s.text }}</template>
                </template>
              </li>
            </ul>
          </template>
        </div>
      </div>

      <!-- 草稿：校验结果必须可见，被拒的项要说清原因 -->
      <div v-if="draft && validation" class="ai__draft">
        <p class="label">建议草稿</p>
        <p v-if="draft.summary" class="small ai__summary">{{ draft.summary }}</p>

        <div v-if="!staleness && validation.accepted.length" class="ai__items">
          <p class="tiny" style="margin-bottom: 6px">通过基础校验 · 仅供参考</p>
          <div v-for="(it, i) in validation.accepted" :key="i" class="ai__item">
            {{ exerciseName(it.exercise) }}
            <span v-if="it.sets"> · {{ it.sets }} 组</span>
            <span v-if="it.loadKg !== null"> · {{ it.loadKg }}kg</span>
            <span v-if="it.reps !== null"> × {{ it.reps }}</span>
          </div>
        </div>

        <div v-if="!staleness && validation.rejected.length" class="ai__items ai__items--bad">
          <p class="tiny" style="margin-bottom: 6px">已拒绝</p>
          <div v-for="(it, i) in validation.rejected" :key="i" class="ai__item ai__item--bad">
            {{ it.message }}
          </div>
        </div>

        <p v-if="staleness" class="ai__stale" role="status">
          训练、计划或设置已变化，这份建议已过时。请重新生成。
        </p>
        <div v-else-if="weekPreview?.status === 'change'" class="ai__items" data-testid="coach-week-preview">
          <p class="small">本周最低目标 · {{ weekPreview.weekStart }} 起</p>
          <p class="h3">{{ weekPreview.before }} → {{ weekPreview.after }} 次</p>
          <p class="tiny">保留 {{ weekPreview.scheduled }} 个安排，长期偏好和训练记录不变。</p>
          <button type="button" class="btn btn--ghost btn--sm" @click="reviewWeek">
            打开周目标手动调整
          </button>
        </div>
        <p v-else-if="weekPreview?.status === 'unavailable'" class="ai__stale" role="status">
          本周目标建议不可用：{{ weekPreview.message }}
        </p>
        <p v-else-if="weekPreview?.status === 'same'" class="tiny ai__note">
          与本周最低目标相同，无需调整。
        </p>
        <p class="tiny ai__note" style="margin-top: 8px">
          AI 建议仅供参考。这里不会修改目标、排期、动作或训练记录。
        </p>
      </div>
    </template>

    <!-- 配置面板 -->
    <Transition name="sheet">
      <div v-if="showConfig" class="sheet" @click.self="showConfig = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">模型配置</p>
              <h2 class="h2">用你自己的 Key</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="showConfig = false">✕</button>
          </div>

          <div class="seg" style="margin-bottom: 14px">
            <button
              v-for="(preset, key) in PROVIDER_PRESETS"
              :key="key"
              class="seg__item"
              :class="{ 'is-on': draftSettings.provider === key }"
              @click="applyProvider(key as AiProvider)"
            >
              {{ preset.label }}
            </button>
          </div>

          <label class="tiny">端点地址</label>
          <input v-model="draftSettings.endpoint" class="input" placeholder="https://…/chat/completions"
            autocomplete="off" spellcheck="false" @input="targetChanged" />

          <label class="tiny" style="display: block; margin-top: 10px">模型名</label>
          <input v-model="draftSettings.model" class="input" placeholder="deepseek-chat"
            autocomplete="off" spellcheck="false" @input="targetChanged" />

          <label class="tiny" style="display: block; margin-top: 10px">API Key</label>
          <input v-model="draftSettings.apiKey" class="input" type="password" autocomplete="off" spellcheck="false"
            :placeholder="reuseSavedKey ? '留空保留当前密钥' : '重新填写 API Key'"
            @input="reuseSavedKey = false; confirmingEgress = false" />
          <p class="tiny ai__note">切换服务商或更改端点、模型后，需重新填写密钥并确认外发。</p>

          <!-- 首次外发确认：必须明确说清发给谁 -->
          <div v-if="confirmingEgress" class="ai__consent">
            <p class="small">
              每次提问时，会把你输入的问题、训练与饮食摘要、最近体重及目标发送到
              <strong>{{ host }}</strong>。
            </p>
            <p class="tiny" style="margin-top: 6px">
              自动摘要不发送姓名、自由填写的训练标题、数据集 ID 或同步口令。Key 存在本机，用于请求所选端点。
            </p>
            <div class="row gap-8" style="margin-top: 10px">
              <button class="btn btn--ghost btn--sm" @click="confirmingEgress = false">取消</button>
              <button class="btn btn--action btn--sm" @click="confirmAndSave">确认并保存</button>
            </div>
          </div>

          <button v-else class="btn btn--action btn--block" style="margin-top: 16px" @click="confirmAndSave">
            保存配置
          </button>

          <button
            v-if="settings.apiKey"
            class="btn btn--ghost btn--block"
            style="margin-top: 8px"
            @click="clearAll"
          >
            清除已保存的 Key
          </button>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.ai__sub {
  margin-top: 3px;
  color: var(--text-2);
}

.ai__gate {
  /* 原来白卡里又套一张浅灰卡，两道圆角叠在一起显得笨重。
     改成一条 hairline 分区：信息还是分组的，但少一层盒子。 */
  margin-top: 14px;
  padding: 14px 0 0;
  border-top: 1px solid var(--line);
}

.ai__note {
  margin-top: 6px;
  color: var(--text-3);
  line-height: 1.45;
}

.ai__who {
  margin-top: 10px;
  color: var(--text-3);
}

.ai__input {
  margin-top: 6px;
  width: 100%;
  resize: vertical;
  min-height: 76px;
  line-height: 1.5;
  padding: 10px 12px;
  font-size: 14px;
}

.ai__busy {
  color: var(--text-3);
  align-self: center;
}

.ai__error {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--clay-soft);
  color: var(--clay);
  font-size: 13px;
  line-height: 1.5;
}

.ai__answer {
  margin-top: 14px;
}

.ai__text {
  margin-top: 6px;
  white-space: pre-wrap;
  line-height: 1.6;
}

.ai__draft {
  margin-top: 14px;
  padding: 13px;
  border-radius: 16px;
  background: rgba(var(--ink-rgb), 0.04);
}

.ai__summary {
  margin-top: 4px;
  color: var(--text-2);
}

.ai__items {
  margin-top: 10px;
}

.ai__items--bad {
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.ai__item {
  padding: 7px 10px;
  border-radius: 10px;
  background: rgba(201, 245, 63, 0.12);
  font-size: 13px;
  margin-bottom: 6px;
}

.ai__item--bad {
  background: var(--clay-soft);
  color: var(--clay);
  line-height: 1.45;
}

.ai__stale {
  margin-top: 10px;
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--clay-soft);
  color: var(--clay);
  font-size: 12px;
  line-height: 1.5;
}

.ai__consent {
  margin-top: 14px;
  padding: 13px;
  border-radius: 14px;
  background: rgba(201, 245, 63, 0.14);
  border: 1px solid rgba(var(--ink-rgb), 0.08);
}

.ai__consent strong {
  font-weight: 700;
}
.ai__para {
  margin-bottom: 8px;
  line-height: 1.65;
  font-size: 14px;
}

.ai__para:last-child {
  margin-bottom: 0;
}

.ai__heading {
  margin: 10px 0 6px;
  font-size: 15px;
  font-weight: 700;
}

.ai__list {
  margin: 6px 0 10px;
  padding-left: 20px;
  list-style: disc;
}

.ai__list--ordered {
  list-style: decimal;
}

.ai__list li {
  margin-bottom: 5px;
  line-height: 1.6;
  font-size: 14px;
}

.ai__list li::marker {
  color: var(--text-3);
}

.ai__code {
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(var(--ink-rgb), 0.07);
  font-family: var(--mono);
  font-size: 12px;
}

.ai__text strong {
  font-weight: 700;
  color: var(--text);
}
</style>








