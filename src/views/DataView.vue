<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue';
import { store } from '../store/appStore';
import { downloadBackup } from '../lib/downloadBackup';
import { MAX_IMPORT_BYTES, type ImportMode, type ImportPreview } from '../domain/transfer';
import { useToast } from '../composables/useToast';
import { useSheetBack } from '../composables/useBackLayer';
import SyncPanel from './SyncPanel.vue';
import type { NavigatePayload } from '../types/nav';

const CloudBackupPanel = defineAsyncComponent(() => import('../components/CloudBackupPanel.vue'));

const { push } = useToast();
const emit = defineEmits<{ (e: 'navigate', payload: NavigatePayload): void }>();

const preview = ref<ImportPreview | null>(null);
let previewGeneration = 0;
const fileName = ref('');
const mode = ref<ImportMode>('merge');
const busy = ref(false);
const committing = ref(false);
const confirmWipe = ref(false);
const confirmReplace = ref(false);

// 返回键/边缘返回先关确认面板（清空数据是不可逆操作，误触代价很高）
useSheetBack(confirmWipe, () => { confirmWipe.value = false; });
useSheetBack(confirmReplace, () => { confirmReplace.value = false; });

const stats = computed(() => preview.value?.stats ?? null);
const incomingDemo = computed(() => preview.value?.envelope?.records.demoMode);
const mixedModes = computed(() => incomingDemo.value !== undefined && incomingDemo.value !== !!store.state.demoMode);
const conflicts = computed(() => preview.value?.conflicts ?? []);
const issues = computed(() => preview.value?.issues ?? []);
const fatalIssues = computed(() => issues.value.filter((i) => i.fatal));
const warnings = computed(() => issues.value.filter((i) => !i.fatal));
/** 校验和不匹配说明文件已被修改或截断：只允许合并追加，不能整体替换本机数据。 */
const checksumMismatch = computed(() => warnings.value.some((i) => i.code === 'checksum_mismatch'));

const backup = computed(() => store.latestBackup());

function download(): void {
  if (downloadBackup()) push('已生成导出文件', 'success');
  else push('无法生成备份，请稍后重试', 'error');
}

function copyExport(): void {
  const json = store.buildExportJson();
  void navigator.clipboard?.writeText(json).then(
    () => push('已复制到剪贴板', 'success'),
    () => push('复制失败，请用下载', 'error'),
  );
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || busy.value || committing.value) return;
  input.value = '';
  // 替换确认只对用户已看过的那一份文件有效。
  preview.value = null;
  confirmReplace.value = false;
  mode.value = 'merge';
  fileName.value = file.name;
  if (file.size > MAX_IMPORT_BYTES) {
    push('文件过大，上限 16 MiB，没有写入任何数据', 'error');
    return;
  }
  busy.value = true;
  try {
    const raw = await file.text();
    preview.value = store.previewImportJson(raw);
    previewGeneration = store.generation.value;
  } catch {
    push('读取备份失败，请检查文件后重试', 'error');
  } finally {
    busy.value = false;
  }
}

async function commit(change: Parameters<typeof store.commitTransfer>[0], success: string): Promise<boolean> {
  if (busy.value || committing.value) return false;
  committing.value = true;
  try {
    const result = await store.commitTransfer(change);
    if (!result.ok) {
      push(result.error, 'error');
      return false;
    }
    preview.value = null;
    confirmReplace.value = false;
    fileName.value = '';
    push(success, 'success');
    return true;
  } finally {
    committing.value = false;
  }
}

async function doImport(): Promise<void> {
  const file = preview.value;
  const action = mode.value;
  if (!file?.ok || (action === 'replace' && !confirmReplace.value)) return;
  if (action === 'replace' && checksumMismatch.value) {
    push('文件校验和不匹配，只能合并导入', 'error');
    return;
  }
  if (previewGeneration !== store.generation.value) {
    preview.value = null;
    confirmReplace.value = false;
    push('预览后本机记录已变化，请重新选择文件', 'error');
    return;
  }
  await commit(() => store.applyImportPreview(file, action),
    action === 'replace' ? '已替换，旧数据已自动备份' : '已合并导入');
}

function restore(): void {
  void commit(store.restoreBackup, '已恢复到替换前的状态');
}

async function wipe(): Promise<void> {
  if (await commit(store.wipeLocal, '本机数据已清空')) confirmWipe.value = false;
}

const totalRecords = computed(() => {
  const s = store.state;
  return (
    s.sessions.length + s.weights.length + s.foods.length + (s.water?.length ?? 0) + s.occurrences.length + s.weekGoals.length
  );
});
</script>

<template>
  <div class="data">
    <header class="page-head">
      <div>
        <p class="label">数据</p>
        <h1 class="page-head__title">导出与备份</h1>
      </div>
      <div class="page-head__actions">
        <button class="btn btn--ghost btn--sm" @click="emit('navigate', { to: 'me', from: 'data' })">返回我的</button>
      </div>
    </header>

    <!-- 概览 -->
    <section class="card card--ink">
      <p class="label">本机数据</p>
      <p class="data__count">{{ totalRecords }}<span>条记录</span></p>
      <div class="data__grid">
        <div><span class="data__num">{{ store.state.sessions.length }}</span><span class="tiny">训练</span></div>
        <div><span class="data__num">{{ store.state.weights.length }}</span><span class="tiny">体重</span></div>
        <div><span class="data__num">{{ store.state.foods.length }}</span><span class="tiny">饮食</span></div>
        <div><span class="data__num">{{ store.state.weekGoals.length }}</span><span class="tiny">周目标</span></div>
      </div>
      <p class="tiny data__id">数据集 {{ store.datasetId() }}</p>
    </section>

    <!-- 导出 -->
    <section class="card">
      <p class="label">导出</p>
      <p class="small" style="margin-top: 6px">
        生成一个 JSON 文件，包含训练、饮食、体重、计划、饮水与每日提醒偏好。密钥、系统通知权限和本机组间提醒开关不会被导出。
      </p>
      <div class="row gap-8" style="margin-top: 14px">
        <button class="btn btn--action btn--block" @click="download">下载备份文件</button>
        <button class="btn btn--ghost btn--sm" @click="copyExport">复制</button>
      </div>
    </section>

    <!-- 导入 -->
    <section class="card">
      <p class="label">导入</p>
      <p class="small" style="margin-top: 6px">
        先校验再预览，确认后才写入。合并模式不会覆盖本地已有内容。
      </p>

      <label class="upload">
        <input type="file" accept="application/json,.json" class="upload__input" :disabled="busy || committing" @change="onFile" />
        <span class="upload__box">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M12 16V4M8 8l4-4 4 4M4 16v2.4A1.6 1.6 0 0 0 5.6 20h12.8A1.6 1.6 0 0 0 20 18.4V16" />
          </svg>
          <span>{{ fileName || '选择导出文件' }}</span>
        </span>
      </label>

      <p v-if="busy" class="tiny" style="margin-top: 10px">正在读取…</p>

      <!-- 校验结果 -->
      <template v-if="preview">
        <div class="divider" />

        <div v-if="fatalIssues.length" class="issues issues--bad">
          <p v-for="(i, idx) in fatalIssues" :key="idx" class="tiny">✕ {{ i.message }}</p>
          <p class="tiny" style="margin-top: 6px">文件未通过校验，没有写入任何数据。</p>
        </div>

        <template v-else>
          <div v-if="warnings.length" class="issues issues--warn">
            <p v-for="(i, idx) in warnings" :key="idx" class="tiny">! {{ i.message }}</p>
          </div>

          <div v-if="stats" class="preview">
            <p class="label">将导入</p>
            <div class="preview__grid">
              <div><span class="data__num">{{ stats.sessions }}</span><span class="tiny">训练</span></div>
              <div><span class="data__num">{{ stats.weights }}</span><span class="tiny">体重</span></div>
              <div><span class="data__num">{{ stats.foods }}</span><span class="tiny">饮食</span></div>
              <div><span class="data__num">{{ stats.occurrences }}</span><span class="tiny">计划项</span></div>
            </div>
          </div>

          <div v-if="mixedModes || incomingDemo !== false" class="issues issues--warn" style="margin-top: 10px">
            <p v-if="mixedModes" class="tiny">这是{{ incomingDemo ? '示例数据' : '个人记录' }}，不能与当前记录合并。核对后可选择替换，应用会保留备份。</p>
            <p v-else-if="incomingDemo" class="tiny">这是示例数据，导入后仍会标记为示例。</p>
            <p v-else class="tiny">旧备份没有示例标记。请核对是否为本人记录，导入后沿用本机模式。</p>
          </div>
          <div v-if="conflicts.length && mode === 'merge'" class="issues issues--warn" style="margin-top: 10px">
            <p class="tiny">{{ conflicts.length }} 处冲突会保留本地版本：</p>
            <p v-for="(c, idx) in conflicts.slice(0, 5)" :key="idx" class="tiny">· {{ c.entity }} {{ c.id }}：{{ c.reason }}</p>
            <p v-if="conflicts.length > 5" class="tiny">…还有 {{ conflicts.length - 5 }} 处</p>
          </div>

          <div class="seg" style="margin-top: 14px">
            <button class="seg__item" :class="{ 'is-on': mode === 'merge' }" :disabled="committing" @click="mode = 'merge'; confirmReplace = false">合并</button>
            <button class="seg__item" :class="{ 'is-on': mode === 'replace' }" :disabled="committing || checksumMismatch" @click="mode = 'replace'">替换</button>
          </div>
          <p v-if="checksumMismatch" class="tiny" style="margin-top: 8px">
            文件校验和不匹配，可能已被修改或截断，只能合并导入，不能替换本机数据。
          </p>
          <p class="tiny" style="margin-top: 8px">
            {{ mode === 'merge'
              ? '合并：同 ID 同内容跳过，同 ID 异内容保留本地，新记录追加。'
              : '替换：清空现有记录后写入文件内容，会先自动备份当前状态。' }}
          </p>

          <label v-if="mode === 'replace'" class="credit__row" style="margin-top: 12px">
            <input v-model="confirmReplace" :disabled="committing" type="checkbox" class="credit__box" />
            <span class="credit__text">
              <span class="h3">我确认要替换</span>
              <span class="tiny">现有记录会被文件内容取代，可从备份恢复</span>
            </span>
          </label>

          <button
            class="btn btn--action btn--block"
            style="margin-top: 14px"
            :disabled="busy || committing || (mode === 'replace' ? !confirmReplace : mixedModes)"
            @click="doImport"
          >
            {{ mode === 'merge' ? '确认合并导入' : '确认替换' }}
          </button>
        </template>
      </template>
    </section>

    <!-- 同步 -->
    <SyncPanel />
    <CloudBackupPanel />

    <!-- 备份恢复 -->
    <section v-if="backup" class="card">
      <p class="label">自动备份</p>
      <p class="small" style="margin-top: 6px">
        上次替换前保存的快照（{{ backup.state.sessions.length }} 条训练）。
      </p>
      <button class="btn btn--ghost btn--block" style="margin-top: 12px" :disabled="busy || committing" @click="restore">恢复到替换前</button>
    </section>

    <!-- 清空 -->
    <section class="card card--dashed">
      <p class="label">清空本机</p>
      <p class="small" style="margin-top: 6px">
        删除本机训练、体重、饮食、饮水与本机复盘，保留模板和目标设置；已有排课会按当前模板重新生成。远端数据与已有备份不会被删除。
      </p>
      <button class="btn btn--danger btn--block" style="margin-top: 12px" :disabled="busy || committing" @click="confirmWipe = true">清空本机数据</button>
    </section>
    <div class="tabbar-end-spacer" aria-hidden="true"></div>

    <Transition name="sheet">
      <div v-if="confirmWipe" class="sheet" @click.self="confirmWipe = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">清空</p>
              <h2 class="h2">确定删除本机数据？</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="confirmWipe = false">✕</button>
          </div>
          <p class="small">
            这会删除 {{ totalRecords }} 条记录及本机复盘，重置体重目标的起点；已有排课会按当前模板重新生成。建议先下载备份文件。
            <strong v-if="store.state.demoMode">将退出示例模式，同时清除身高、性别、出生年及活动系数，之后请重新填写。</strong>
          </p>
          <div class="row gap-10" style="margin-top: 16px">
            <button class="btn btn--ghost btn--block" @click="confirmWipe = false">取消</button>
            <button class="btn btn--danger btn--block" :disabled="busy || committing" @click="wipe">确认清空</button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.data {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.data__count {
  font-size: 40px;
  font-weight: 700;
  letter-spacing: -0.045em;
  line-height: 1;
  margin: 8px 0 14px;
}

.data__count span {
  font-size: 13px;
  color: rgba(var(--inv-rgb), 0.5);
  margin-left: 6px;
  font-weight: 500;
  letter-spacing: 0;
}

.data__grid,
.preview__grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.data__grid > div,
.preview__grid > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.data__grid .tiny {
  color: rgba(var(--inv-rgb), 0.62);
}

.data__num {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.data__id {
  margin-top: 14px;
  color: rgba(var(--inv-rgb), 0.58);
  font-family: var(--mono);
  font-size: 11px;
}

.upload {
  display: block;
  margin-top: 12px;
  cursor: pointer;
}

.upload__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.upload__box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 54px;
  border-radius: 16px;
  border: 1.5px dashed var(--line-strong);
  color: var(--text-2);
  font-size: 13px;
  font-weight: 500;
}

.upload:hover .upload__box {
  border-color: var(--text);
  color: var(--text);
}

.issues {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 11px 14px;
  border-radius: 14px;
  margin-top: 10px;
}

.issues--bad {
  background: var(--clay-soft);
  color: var(--clay);
}

.issues--warn {
  background: var(--warn-soft);
  color: var(--warn-ink);
}

.preview {
  margin-top: 12px;
}

.preview__grid {
  margin-top: 8px;
}

.credit__row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  cursor: pointer;
  padding: 12px 14px;
  border-radius: 16px;
  background: rgba(var(--ink-rgb), 0.035);
}

.credit__box {
  width: 20px;
  height: 20px;
  margin-top: 1px;
  accent-color: var(--text);
  flex: none;
}

.credit__text {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
</style>







