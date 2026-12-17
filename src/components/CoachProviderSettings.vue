<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef } from 'vue';
import { useSheetBack } from '../composables/useBackLayer';
import { useToast } from '../composables/useToast';
import { previewCoachProvider, readCoachProvider, serializeCoachProvider, type CoachProvider } from '../domain/coach-provider';
import { CUSTOM_COACH } from '../domain/coach-protocol';
import { KEYS } from '../store/storageKeys';
import { store } from '../store/appStore';
import { current, matchesStoredBasis, staleMessage } from '../store/coach-write';
import { createProviderCoach, type ExternalState } from '../lib/provider-coach';
import CoachProviderConsent from './CoachProviderConsent.vue';

defineProps<{ disabled?: boolean }>();
const { push } = useToast();
const modal = ref<HTMLDialogElement>();
const title = ref<HTMLElement>();
const password = ref<HTMLInputElement>();
const opened = ref(false);
const profile = ref<CoachProvider | null>(null);
const address = ref('');
const model = ref('');
const remember = ref(false);
const error = ref('');
const preview = ref<Extract<ReturnType<typeof previewCoachProvider>, { ok: true }>>();
let persisted = false;

// 不放入 Vue 响应式状态、表单提交、存储或日志。只保留当前教练页的临时输入，
// 目标一改即丢弃；不交给旧的基础问答客户端。逐次发送需单独同意。
let sessionKey = '';
let draftKey = '';
const hasKey = ref(false);

const inference = shallowRef<ExternalState>({ phase: 'idle' });
const runner = createProviderCoach({
  provider: () => profile.value, key: () => sessionKey, matchesDisk: matchesStoredBasis,
  profileWhenCurrent: basis => current(basis) ? store.state.profile : null, staleMessage,
}, state => { inference.value = state; });
const working = computed(() => inference.value.phase !== 'idle');
defineExpose({ configured: computed(() => !!profile.value), working, run: runner.run, cancel: runner.cancel });

function clearKey() {
  runner.cancel();
  sessionKey = draftKey = '';
  if (password.value) password.value.value = '';
  hasKey.value = false;
}

function targetChanged() {
  error.value = '';
  clearKey();
}

function open() {
  address.value = profile.value?.address ?? '';
  model.value = profile.value?.model ?? '';
  remember.value = persisted;
  draftKey = sessionKey;
  hasKey.value = !!draftKey;
  opened.value = true;
  modal.value?.showModal();
}

function close() {
  draftKey = '';
  if (password.value) password.value.value = '';
  address.value = model.value = error.value = '';
  preview.value = undefined;
  modal.value?.close();
  opened.value = false;
}

function focusTitle() {
  void nextTick(() => {
    if (modal.value) modal.value.scrollTop = 0;
    title.value?.focus({ preventScroll: true });
  });
}

function review() {
  const result = previewCoachProvider(address.value, model.value);
  if (!result.ok) { error.value = result.error; return; }
  const key = password.value?.value.trim() || draftKey;
  if (key && (!/^[!-~]{1,1024}$/.test(key) || result.endpoint.includes(key) || result.profile.model.includes(key))) {
    error.value = '请检查 API Key。密钥不能含空白，也不能出现在地址或模型名中。';
    return;
  }
  draftKey = key;
  hasKey.value = !!draftKey;
  if (password.value) password.value.value = '';
  error.value = '';
  preview.value = result;
  focusTitle();
}

function edit() {
  error.value = '';
  preview.value = undefined;
  focusTitle();
}

function save() {
  if (!preview.value) return;
  const value = preview.value.profile;
  try {
    if (remember.value) localStorage.setItem(KEYS.coachProvider, serializeCoachProvider(value));
    else if (persisted) localStorage.removeItem(KEYS.coachProvider);
  } catch {
    error.value = '无法更新本机偏好，设置未保存。请检查设备存储权限。';
    return;
  }
  profile.value = value;
  persisted = remember.value;
  sessionKey = draftKey;
  close();
  push('设置已保存，未连接外部模型');
}

function forget() {
  clearKey();
  try {
    if (persisted) localStorage.removeItem(KEYS.coachProvider);
  } catch {
    error.value = '密钥已清除，但无法删除本机偏好。请检查设备存储权限。';
    return;
  }
  persisted = false;
  profile.value = null;
  close();
  push('已清除自定义模型设置');
}

function leave() {
  clearKey();
  if (opened.value) close();
  if (!persisted) profile.value = null;
}

useSheetBack(opened, close);
onMounted(() => {
  try {
    profile.value = readCoachProvider(localStorage.getItem(KEYS.coachProvider));
    persisted = !!profile.value;
  } catch { /* 本机存储不可用时仍可临时填写。 */ }
  window.addEventListener('pagehide', leave);
});
onDeactivated(leave);
onBeforeUnmount(() => { window.removeEventListener('pagehide', leave); leave(); });
</script>

<template>
  <button class="custom" type="button" :disabled="disabled || working" aria-haspopup="dialog" :aria-expanded="opened" @click="open">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <path d="M3 7h4m6 0h8M3 17h8m6 0h4"/><circle cx="10" cy="7" r="3"/><circle cx="14" cy="17" r="3"/>
    </svg>
    自定义模型
  </button>
  <dialog ref="modal" class="provider" aria-labelledby="provider-title" :data-mode="CUSTOM_COACH.mode"
    :data-destination="CUSTOM_COACH.destination" :data-capability="CUSTOM_COACH.capability" @cancel.prevent="close">
    <header>
      <div>
        <span class="overline">计划与复盘 · 未连接</span>
        <h2 id="provider-title" ref="title" tabindex="-1">{{ preview ? '核对模型设置' : '自定义模型' }}</h2>
      </div>
      <button type="button" class="dismiss" aria-label="关闭自定义模型" autofocus @click="close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="m6 6 12 12M18 6 6 18"/>
        </svg>
      </button>
    </header>
    <div class="status">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>
      </svg>
      <div>
        <strong>当前仅在本机配置</strong>
        <p>保存不联网。对话中选择自定义模型，每次都需核对内容并同意发送。</p>
      </div>
    </div>
    <template v-if="!preview">
      <label class="field">
        <span>API 地址</span>
        <input v-model="address" class="input" inputmode="url" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="none"
          placeholder="https://api.example.com/v1" aria-label="API 地址" aria-describedby="provider-hint" @input="targetChanged" />
      </label>
      <p class="hint" id="provider-hint">仅支持 OpenAI 兼容的 Chat Completions。<br />请填 HTTPS 基础地址或完整接口。</p>
      <label class="field">
        <span>模型名称</span>
        <input v-model="model" class="input" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="none"
          placeholder="填写服务商提供的模型 ID" @input="targetChanged" />
      </label>
      <div class="key-label">
        <label for="provider-key">API Key <span>选填</span></label>
        <button v-if="hasKey" type="button" @click="clearKey">清除密钥</button>
      </div>
      <input v-if="opened" id="provider-key" ref="password" class="input" type="password" autocomplete="off" aria-label="API Key" autocorrect="off"
        spellcheck="false" autocapitalize="none" aria-describedby="provider-key-hint" @input="error = ''"
        :placeholder="hasKey ? '本次已填，留空保留' : '当前无需填写密钥'" />
      <p class="hint" id="provider-key-hint">密钥只留在内存。修改地址或模型、离开教练页或刷新即清除。</p>
      <label class="remember"><input v-model="remember" type="checkbox" />在本机记住地址和模型名称</label>
    </template>
    <dl v-else>
      <dt>接口预览 · Chat Completions</dt>
      <dd dir="ltr">{{ preview.endpoint }}</dd>
      <dt>模型名称</dt>
      <dd dir="ltr">{{ preview.profile.model }}</dd>
      <dt>保存范围</dt>
      <dd>{{ remember ? '本机记住地址和模型' : '仅保留到离开教练页' }} · {{ hasKey ? '密钥仅在内存' : '未填写密钥' }}</dd>
      <dt>本次发送</dt>
      <dd>无。密钥、对话、训练和饮食记录均不会发送。</dd>
    </dl>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <footer v-if="preview">
      <button type="button" class="btn btn--ghost" @click="edit">返回修改</button>
      <button type="button" class="btn btn--action" @click="save">保存设置</button>
    </footer>
    <footer v-else>
      <button v-if="profile" type="button" class="btn btn--ghost" @click="forget">清除设置</button>
      <button type="button" class="btn btn--action" @click="review">核对设置</button>
    </footer>
  </dialog>
  <CoachProviderConsent v-if="inference.phase === 'asking'" :preview="inference.preview"
    @cancel="runner.cancel" @approve="runner.approve" />
</template>

<style scoped>
.custom { margin-left:auto; display:inline-flex; align-items:center; gap:5px; min-height:44px; padding:0 4px; white-space:nowrap; color:var(--text-2); font-size:12px; font-weight:600; }
.provider { width:min(100%,460px); max-width:100%; max-height:calc(100dvh - max(16px,env(safe-area-inset-top))); margin:auto auto 0; border:0; border-radius:26px 26px 0 0; background:var(--card); color:var(--text); padding:22px 22px max(20px,env(safe-area-inset-bottom)); overscroll-behavior:contain; }
.provider::backdrop { background:rgb(10 15 10 / .5); }
.provider input::-ms-reveal { display:none; }
header,footer,.remember,.key-label,.status { display:flex; align-items:center; gap:10px; }
header,.key-label { justify-content:space-between; }
.overline,.hint,.key-label span,dt { font-size:12px; font-weight:500; color:var(--text-3); }
h2 { margin-top:3px; font-size:22px; outline:none; }
.dismiss { display:grid; place-items:center; width:40px; height:40px; border-radius:50%; background:var(--paper); color:var(--text-2); }
.status { margin:18px 0; padding:14px; align-items:flex-start; background:var(--paper); border-radius:16px; font-size:14px; line-height:1.5; }
.status svg { flex:none; margin-top:1px; }
.status p { margin-top:3px; font-size:13px; color:var(--text-2); }
.field { display:grid; gap:8px; margin-top:16px; }
.field,.key-label { font-size:14px; font-weight:600; }
.provider .input { min-width:0; font-size:16px; font-weight:400; height:48px; }
.hint { margin-top:6px; line-height:1.6; }
.key-label { margin:8px 0 0; min-height:36px; }
.key-label span { margin-left:4px; }
.key-label button { font-size:13px; min-height:36px; color:var(--clay); padding-inline:0; }
.remember { min-height:48px; margin-top:6px; font-size:14px; cursor:pointer; }
.remember input { width:18px; height:18px; margin:0; accent-color:var(--ink); }
dl { margin:0; }
dt { margin-bottom:5px; }
dd { margin:0 0 14px; font-size:15px; line-height:1.5; padding-bottom:14px; border-bottom:1px solid var(--line); overflow-wrap:anywhere; }
dd:last-child { border:0; padding-bottom:0; }
.error { font-size:13px; line-height:1.5; color:var(--clay); }
footer { margin-top:10px; }
footer .btn { flex:1; min-height:48px; }
@media (min-width:520px) { .provider { margin:auto; border-radius:26px; } }
@media (max-width:359px),(max-height:730px) {
  .provider { padding:16px 16px max(16px,env(safe-area-inset-bottom)); }
  .field,.status { margin-top:12px; }
  .status { margin-bottom:12px; padding:12px; }
  .provider .input { height:44px; }
}
</style>
