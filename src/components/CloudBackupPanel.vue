<script setup lang="ts">
/**
 * 商业云客户端（内测）。
 *
 * 没有官方生产地址。用户必须自己填写正在运行的 /api/cloud/v1 服务。
 * 不要预填本机地址。灾备/台账复制未完成，不能宣传为已上线云备份。
 */
import { computed, ref } from 'vue';
import { store } from '../store/appStore';
import { snapshotFor } from '../domain/sync';
import { snapshotHash, snapshotShapeIssue } from '../domain/snapshot';
import { cloudEndpointIssue, createCloudClient, CloudClientError, type TokenPair } from '../domain/cloud-client';
import { previewBinding, pushLocalSnapshot, remoteSnapshotOf, type BindPreview } from '../domain/cloud-sync';
import {
  clearCloudCheckpoint,
  clearCloudSession,
  loadCloudCheckpoint,
  loadCloudSession,
  loadCloudSettings,
  newIdempotencyKey,
  saveCloudCheckpoint,
  saveCloudSession,
  saveCloudSettings,
  type CloudSession,
} from '../store/cloudAuthStore';
import { useToast } from '../composables/useToast';

const { push } = useToast();
const settings = ref(loadCloudSettings());
const session = ref<CloudSession | null>(loadCloudSession());
const code = ref('');
const busy = ref(false);
const preview = ref<BindPreview | null>(null);
const hint = ref('');
const showHelp = ref(false);
let previewGeneration = 0;

function requireUnchangedLocal(): BindPreview {
  if (!preview.value || store.generation.value !== previewGeneration) {
    preview.value = null;
    throw new Error('本机记录已变化，请重新检查云端后再选择');
  }
  return preview.value;
}

async function requireLocalSave(): Promise<void> {
  if (!(await store.flush())) throw new Error(store.saveError.value ?? '本机数据尚未保存');
}

const signedIn = computed(() => !!session.value);
const endpointIssue = computed(() => cloudEndpointIssue(settings.value.endpoint));

function checkpointScope() {
  return { accountId: session.value?.accountId ?? null, endpoint: settings.value.endpoint.trim() };
}

function persistSettings(): void {
  saveCloudSettings(settings.value);
}

function hooks() {
  return {
    getAccessToken: () => session.value?.accessToken ?? null,
    getRefreshToken: () => session.value?.refreshToken ?? null,
    onTokens: (tokens: TokenPair) => {
      const prev = session.value;
      // 同一设备换账号登录时，旧账号的同步检查点不再适用。
      if (prev?.accountId && tokens.accountId && prev.accountId !== tokens.accountId) {
        clearCloudCheckpoint();
      }
      const next: CloudSession = {
        accountId: tokens.accountId || prev?.accountId || '',
        email: settings.value.email || prev?.email || '',
        sessionId: tokens.sessionId || prev?.sessionId || '',
        accessToken: tokens.accessToken,
        accessExpiresAt: tokens.accessExpiresAt,
        refreshToken: tokens.refreshToken,
        refreshExpiresAt: tokens.refreshExpiresAt,
      };
      session.value = next;
      saveCloudSession(next);
    },
    onUnauthorized: () => {
      session.value = null;
      clearCloudSession();
    },
  };
}

let cachedEndpoint = '';
let cachedClient: ReturnType<typeof createCloudClient> | null = null;

function client() {
  persistSettings();
  const ep = settings.value.endpoint.trim();
  if (!cachedClient || cachedEndpoint !== ep) {
    cachedEndpoint = ep;
    cachedClient = createCloudClient(ep, hooks());
  }
  return cachedClient;
}

function localSnapshot(overrideDatasetId?: string | null) {
  // 固定发送内容，避免用户在哈希计算或网络等待期间改动响应式档案。
  const snapshot = snapshotFor({ ...store.state, datasetId: overrideDatasetId || store.datasetId() });
  return JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
}

async function run(task: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  hint.value = '';
  try {
    await task();
  } catch (error) {
    const message = error instanceof CloudClientError ? error.message : error instanceof Error ? error.message : '请求失败';
    hint.value = message;
    push(message, 'error');
  } finally {
    busy.value = false;
  }
}

function requestCode(): void {
  void run(async () => {
    const issue = endpointIssue.value;
    if (issue) throw new Error(issue);
    await client().requestCode(settings.value.email);
    push('验证码已发出（内测环境请查看服务端邮件捕获）');
  });
}

function verify(): void {
  void run(async () => {
    const issue = endpointIssue.value;
    if (issue) throw new Error(issue);
    await client().verify(settings.value.email, code.value.trim(), settings.value.deviceName);
    code.value = '';
    push('已登录');
  });
}

function refreshPreview(): void {
  void run(async () => {
    preview.value = null;
    await requireLocalSave();
    const checkpoint = loadCloudCheckpoint(checkpointScope());
    const snap = localSnapshot(checkpoint.remoteDatasetId);
    previewGeneration = store.generation.value;
    const hash = await snapshotHash(snap);
    const localDirty = !checkpoint.lastSyncedHash || hash !== checkpoint.lastSyncedHash;
    preview.value = await previewBinding(client(), snap, localDirty, checkpoint);
    requireUnchangedLocal();
  });
}

function uploadLocal(): void {
  void run(async () => {
    await requireLocalSave();
    requireUnchangedLocal();
    const checkpoint = loadCloudCheckpoint(checkpointScope());
    const isConflictReplace = preview.value?.kind === 'conflict' && !!preview.value.remote.etag;
    const snap = localSnapshot(isConflictReplace ? null : checkpoint.remoteDatasetId);
    const hash = await snapshotHash(snap);
    requireUnchangedLocal();
    const reuseKey = checkpoint.inflightKey && checkpoint.inflightHash === hash;
    const key = reuseKey ? checkpoint.inflightKey! : newIdempotencyKey();
    saveCloudCheckpoint({ ...checkpoint, inflightKey: key, inflightHash: hash }, checkpointScope());
    const result = await pushLocalSnapshot(client(), snap, checkpoint, {
      idempotencyKey: key,
      epoch: preview.value?.remote.epoch ?? checkpoint.remoteEpoch,
      replace: isConflictReplace,
      ifMatch: isConflictReplace ? preview.value?.remote.etag : checkpoint.remoteEtag,
    });
    saveCloudCheckpoint(result.checkpoint, checkpointScope());
    if (!result.ok) {
      hint.value = result.message ?? '上传失败';
      if (result.conflictRemote) {
        preview.value = null;
        previewGeneration = store.generation.value;
        preview.value = await previewBinding(client(), localSnapshot(result.checkpoint.remoteDatasetId), true, result.checkpoint);
        requireUnchangedLocal();
      }
      push(hint.value, 'error');
      return;
    }
    preview.value = null;
    push('已上传到云端');
  });
}

function keepRemote(): void {
  void run(async () => {
    const reviewed = requireUnchangedLocal().remote;
    const view = (await client().getDataset()).body;
    requireUnchangedLocal();
    if (view.status !== 'active' || view.datasetId !== reviewed.datasetId ||
        view.etag !== reviewed.etag || view.revision !== reviewed.revision ||
        view.epoch !== reviewed.epoch || view.snapshotHash !== reviewed.snapshotHash) {
      preview.value = null;
      throw new Error('云端记录已变化，请重新检查后再选择');
    }
    const remote = remoteSnapshotOf(view);
    if (!remote) throw new Error('云端没有可应用的快照');
    const shapeIssue = snapshotShapeIssue(remote);
    if (shapeIssue) throw new Error(shapeIssue);
    const result = await store.commitTransfer(() => store.applyExternalSnapshot(remote));
    if (!result.ok) throw new Error(result.error);
    saveCloudCheckpoint({
      ...loadCloudCheckpoint(checkpointScope()),
      lastSyncedHash: view.snapshotHash ?? null,
      remoteRevision: view.revision ?? 0,
      remoteEtag: view.etag,
      remoteEpoch: view.epoch,
      remoteDatasetId: view.datasetId,
      inflightKey: null,
      inflightHash: null,
    }, checkpointScope());
    preview.value = null;
    push('已应用云端数据');
  });
}

function logout(): void {
  void run(async () => {
    let failure: string | null = null;
    try {
      await client().logout();
    } catch (error) {
      failure = error instanceof CloudClientError
        ? error.message
        : error instanceof Error ? error.message : '网络错误';
    }
    // logout 的网络路径会通过 onUnauthorized 清掉本地会话后继续抛出；
    // 这里无论服务端是否撤销成功，都把界面、预览和检查点一起清干净，避免状态撕裂。
    session.value = null;
    clearCloudSession();
    preview.value = null;
    clearCloudCheckpoint();
    code.value = '';
    if (failure) {
      hint.value = `已在本机退出登录，但未能通知服务器撤销令牌（${failure}）`;
      push(hint.value, 'error');
      return;
    }
    push('已退出登录');
  });
}
</script>

<template>
  <section class="card">
    <div class="cloud__head">
      <p class="label">商业云</p>
      <span class="chip chip--sm">内测</span>
    </div>
    <p class="small" style="margin-top: 6px">把本机数据备份到你自己架设的云服务。</p>
    <p class="small">没有官方地址，也不能当作已经上线的正式备份。</p>
    <button type="button" class="cloud__more" :aria-expanded="showHelp" @click="showHelp = !showHelp">
      {{ showHelp ? '收起说明' : '了解详情' }}
    </button>
    <p v-if="showHelp" class="tiny cloud__help">
      请填写正在运行的云服务地址（接口路径为 /api/cloud/v1）。条件写、幂等和冲突预览已经接通，但服务端灾备尚未完成，两边有改动时会先预览，再由你选择保留哪边。
    </p>

    <label class="tiny" style="margin-top: 16px; display: block">服务地址</label>
    <input
      v-model="settings.endpoint"
      class="input"
      :disabled="signedIn"
      placeholder="https://cloud.example.com"
      :aria-invalid="endpointIssue && settings.endpoint.trim() ? 'true' : 'false'"
      @change="persistSettings"
    />
    <p v-if="settings.endpoint.trim() && endpointIssue" class="tiny" style="margin-top: 6px" role="alert">{{ endpointIssue }}</p>

    <label class="tiny" style="margin-top: 12px; display: block">邮箱</label>
    <input
      v-model="settings.email"
      class="input"
      type="email"
      autocomplete="username"
      :disabled="signedIn"
      placeholder="用于接收验证码"
      @change="persistSettings"
    />

    <template v-if="!signedIn">
      <label class="tiny" style="margin-top: 12px; display: block">验证码</label>
      <div class="row gap-8" style="margin-top: 6px">
        <input v-model="code" class="input" inputmode="numeric" maxlength="6" style="flex: 1" placeholder="6 位验证码" />
        <button class="btn btn--ghost btn--sm" :disabled="busy || !!endpointIssue || !settings.email || !settings.endpoint.trim()" @click="requestCode">获取验证码</button>
      </div>
      <button class="btn btn--action btn--block" style="margin-top: 12px" :disabled="busy || !!endpointIssue || !settings.email || !settings.endpoint.trim() || code.trim().length < 6" @click="verify">
        绑定
      </button>
    </template>

    <template v-else>
      <p class="tiny" style="margin-top: 12px">已登录 {{ session?.email }}</p>
      <div class="row gap-8" style="margin-top: 12px">
        <button class="btn btn--action btn--sm" :disabled="busy" @click="refreshPreview">检查云端</button>
        <button class="btn btn--ghost btn--sm" :disabled="busy" @click="logout">退出</button>
      </div>
    </template>

    <p v-if="hint" class="small" style="margin-top: 10px">{{ hint }}</p>

    <div v-if="preview" class="cloud-preview" style="margin-top: 16px">
      <p class="small">{{ preview.message }}</p>
      <div class="row gap-8" style="margin-top: 12px">
        <button
          v-if="preview.kind === 'empty_remote' || preview.kind === 'upload_local' || preview.kind === 'conflict'"
          class="btn btn--action btn--sm"
          :disabled="busy"
          @click="uploadLocal"
        >
          保留本机并上传
        </button>
        <button
          v-if="preview.kind === 'download_remote' || preview.kind === 'conflict'"
          class="btn btn--ghost btn--sm"
          :disabled="busy"
          @click="keepRemote"
        >
          使用云端
        </button>
        <button class="btn btn--ghost btn--sm" :disabled="busy" @click="preview = null">取消</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.cloud__head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.cloud__more {
  margin-top: 6px;
  border: 0;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
  padding: 4px 0;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.cloud__help {
  margin-top: 8px;
  line-height: 1.55;
  color: var(--text-2);
}
</style>
