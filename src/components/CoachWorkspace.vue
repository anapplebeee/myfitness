<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from 'vue';
import { store } from '../store/appStore';
import type { NavigatePayload } from '../types/nav';
import { useDeviceCoach } from '../composables/useDeviceCoach';
import { createBrowserCoach } from '../lib/browser-coach';
import CoachChat from './CoachChat.vue';
import CoachProviderSettings from './CoachProviderSettings.vue';
import CoachRecaps from './CoachRecaps.vue';

const emit = defineEmits<{ navigate: [payload: NavigatePayload] }>();
const tabs = [['training','训练计划'],['nutrition','饮食目标'],['recap','复盘']] as const;
const section = ref<typeof tabs[number][0]>('training');
const pending = ref(0);
const device = createBrowserCoach();
const { capability, available, working: localWorking, run, cancel: stopLocal, check } = useDeviceCoach(device);
const settings = ref<InstanceType<typeof CoachProviderSettings>>();
const working = computed(() => localWorking.value || !!settings.value?.working);
const external = computed(() => settings.value?.configured ? settings.value.run : undefined);
function cancel() {
  stopLocal();
  settings.value?.cancel();
}
onMounted(check);
onActivated(() => { if (available.value !== null) void check(); });
</script>

<template>
  <section class="desk" aria-label="教练工作区" :key="store.state.datasetId">
    <nav class="desk-nav" aria-label="选择教练能力">
      <button v-for="[id,label] in tabs" :key="id" type="button" :disabled="working" :aria-pressed="section === id"
        @click="section = id">{{ label }}<span v-if="id === 'recap' && pending" class="count">{{ pending }}</span></button>
    </nav>
    <div class="desk-body">
      <div class="source">
        <span class="badge" :class="{ ready: available }" :data-mode="device.mode"
          :data-destination="device.destination" :data-capability="capability">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
            <rect x="5" y="2" width="14" height="20" rx="4"/><path d="M10 18h4"/>
          </svg>
          {{ available === null ? '正在检查本机' : available ? '中文端侧 AI 可用' : '中文端侧 AI 不可用' }}
        </span>
        <button v-if="!available" type="button" class="recheck" aria-label="重新检测" title="重新检测本机模型" @click="check">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 16-1l1 2M20 15a8.5 8.5 0 0 1-16 1l-1-2"/>
          </svg>
        </button>
        <CoachProviderSettings ref="settings" :disabled="localWorking" />
      </div>
      <div v-if="store.state.demoMode" class="notice">
        <b>正在浏览示例数据</b>
        <p class="small">示例不参与个性化建议或复盘。清除示例后，从自己的记录开始。</p>
        <button type="button" class="btn btn--ghost" @click="emit('navigate',{ to: 'me', from: 'coach' })">前往我的</button>
      </div>
      <template v-else>
        <CoachRecaps v-show="section === 'recap'" :ready="available === true" :working="working" :run="run" :external="external"
          @cancel="cancel" @pending="pending = $event" />
        <CoachChat v-for="area in (['training','nutrition'] as const)" v-show="section === area" :key="area"
          :area="area" :ready="available" :working="working" :run="run" :external="external"
          @navigate="emit('navigate', $event)" @cancel="cancel" />
      </template>
    </div>
  </section>
</template>

<style scoped>
.desk { min-width:0; background:var(--card); border-radius:24px; border:1px solid var(--line); box-shadow:var(--shadow-card); }
.desk-nav { display:grid; grid-template-columns:1.08fr 1.08fr 1fr; gap:4px; padding:5px; margin:8px 8px 0; background:var(--paper); border-radius:17px; }
.desk-nav button { position:relative; display:flex; align-items:center; justify-content:center; gap:4px; border-radius:13px; font-size:14px; font-weight:600; min-height:44px; color:var(--text-2); transition:background-color 160ms ease, color 160ms ease; }
.desk-nav button[aria-pressed=true] { background:var(--surface-ink); color:var(--text-inverse); }
.count { font-size:11px; min-width:18px; height:18px; line-height:18px; background:var(--lime); color:var(--on-lime); border-radius:10px; }
.desk-body { display:grid; min-width:0; grid-template-columns:minmax(0,1fr); gap:12px; padding:10px 16px 16px; }
.source, .badge { display:flex; align-items:center; gap:6px; }
.source { min-height:36px; gap:0; }
.badge, .recheck { font-size:12px; color:var(--text-3); font-weight:550; }
.recheck { display:grid; place-items:center; min-height:44px; min-width:44px; color:var(--text-2); }
.ready { color:var(--success-ink); }
.notice { display:grid; gap:8px; }
@media (max-width:359px) {
  .desk-nav button { font-size:13px; }
  .desk-body { padding-inline:12px; }
}
@media (prefers-reduced-motion:reduce) { .desk-nav button { transition:none; } }
</style>
