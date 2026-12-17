<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useBackLayer } from '../composables/useBackLayer';
import { EXTERNAL_COACH } from '../domain/coach-protocol';
import type { ExternalPreview } from '../lib/provider-coach';

defineProps<{ preview: ExternalPreview }>();
const emit = defineEmits<{ cancel: []; approve: [] }>();
const modal = ref<HTMLDialogElement>();
const titles = { training: '训练计划', nutrition: '饮食目标', 'training-review': '训练复盘', 'nutrition-review': '饮食复盘' };
useBackLayer(() => emit('cancel'));
onMounted(() => {
  if (!modal.value?.showModal) { emit('cancel'); return; }
  modal.value.showModal();
});
onBeforeUnmount(() => modal.value?.close());
</script>

<template>
  <dialog ref="modal" class="consent" aria-labelledby="coach-consent-title" :data-mode="EXTERNAL_COACH.mode"
    :data-destination="EXTERNAL_COACH.destination" :data-capability="EXTERNAL_COACH.capability" @cancel.prevent="emit('cancel')">
    <header>
      <span>{{ titles[preview.intent] }} · 第三方服务</span>
      <h2 id="coach-consent-title">确认本次发送</h2>
    </header>
    <div class="content">
      <div class="destination">
        <b dir="ltr">{{ preview.model }}</b>
        <span dir="ltr">{{ preview.endpoint }}</span>
        <span>{{ preview.usesKey ? '将附带当前 API Key（仅请求头）' : '不附带 API Key' }}</span>
      </div>
      <p v-if="preview.question" class="question">{{ preview.question }}</p>
      <p>{{ preview.description }}</p>
      <p class="note">不会附上历史对话或原始记录。请检查内容是否含隐私。服务商可能留存数据或计费，发送后无法撤回。</p>
      <details>
        <summary>查看完整请求正文</summary>
        <code dir="ltr">{{ preview.body }}</code>
      </details>
    </div>
    <footer>
      <button type="button" class="btn btn--ghost" autofocus @click="emit('cancel')">取消</button>
      <button type="button" class="btn btn--action" @click="emit('approve')">仅这次发送</button>
    </footer>
  </dialog>
</template>

<style scoped>
.consent { width:min(100%,460px); max-width:100%; max-height:calc(100dvh - max(16px,env(safe-area-inset-top)));
  margin:auto auto 0; border:0; border-radius:26px 26px 0 0; background:var(--card); color:var(--text);
  padding:20px 18px max(16px,env(safe-area-inset-bottom)); font-size:14px; line-height:1.55; }
.consent[open] { display:flex; flex-direction:column; gap:14px; }
.consent::backdrop { background:rgb(10 15 10 / .5); }
header span { font-size:12px; color:var(--text-2); }
h2 { font-size:22px; }
.content { display:grid; gap:12px; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; }
.destination { display:grid; gap:3px; font-size:13px; background:var(--paper); padding:14px; border-radius:16px; }
.destination b { font-size:16px; }
.destination span { color:var(--text-2); }
.question { padding-inline-start:12px; border-inline-start:3px solid var(--action-ink); white-space:pre-wrap; }
.note,summary { font-size:13px; color:var(--text-2); }
summary { font-weight:600; cursor:pointer; line-height:44px; }
code { display:block; font-size:12px; white-space:pre-wrap; background:var(--paper); padding:12px; border-radius:12px; }
footer { display:flex; gap:10px; }
footer button { flex:1; min-height:48px; }
@media (min-width:520px) { .consent { margin:auto; border-radius:26px; } }
@media (prefers-reduced-motion:no-preference) {
  .consent[open] { animation:enter .18s ease-out; }
  @keyframes enter { from { opacity:0; transform:translateY(8px); } }
}
</style>
