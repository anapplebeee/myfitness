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
import { snapshotHash } from '../domain/snapshot';
import { createCloudClient, CloudClientError, type TokenPair } from '../domain/cloud-client';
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

const signedIn = computed(() => !!session.value);

function persistSettings(): void {
  saveCloudSettings(settings.value);
}

function hooks() {
  return {
    getAccessToken: () => session.value?.accessToken ?? null,
    getRefreshToken: () => session.value?.refreshToken ?? null,
    onTokens: (tokens: TokenPair) => {
      const prev = session.value;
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
  return snapshotFor({
    ...store.state,
    datasetId: overrideDatasetId || store.datasetId(),
  });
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
    await client().requestCode(settings.value.email);
    push('验证码已发出（内测环境请查看服务端邮件捕获）');
  });
}

function verify(): void {
  void run(async () => {
    await client().verify(settings.value.email, code.value.trim(), settings.value.deviceName);
    code.value = '';
    push('已登录');
  });
}

function refreshPreview(): void {
  void run(async () => {
    await store.flush();
    const checkpoint = loadCloudCheckpoint();
    const snap = localSnapshot(checkpoint.remoteDatasetId);
    const hash = await snapshotHash(snap);
    const localDirty = !checkpoint.lastSyncedHash || hash !== checkpoint.lastSyncedHash;
    preview.value = await previewBinding(client(), snap, localDirty, checkpoint);
  });
}

function uploadLocal(): void {
  void run(async () => {
    await store.flush();
    const checkpoint = loadCloudCheckpoint();
    const isConflictReplace = preview.value?.kind === 'conflict' && !!preview.value.remote.etag;
    const snap = localSnapshot(isConflictReplace ? null : checkpoint.remoteDatasetId);
    const hash = await snapshotHash(snap);
    const reuseKey = checkpoint.inflightKey && checkpoint.inflightHash === hash;
    const key = reuseKey ? checkpoint.inflightKey! : newIdempotencyKey();
    saveCloudCheckpoint({ ...checkpoint, inflightKey: key, inflightHash: hash });
    const result = await pushLocalSnapshot(client(), snap, checkpoint, {
      idempotencyKey: key,
      epoch: preview.value?.remote.epoch ?? checkpoint.remoteEpoch,
      replace: isConflictReplace,
      ifMatch: isConflictReplace ? preview.value?.remote.etag : checkpoint.remoteEtag,
    });
    saveCloudCheckpoint(result.checkpoint);
    if (!result.ok) {
      hint.value = result.message ?? '上传失败';
      if (result.conflictRemote) {
        preview.value = await previewBinding(client(), localSnapshot(result.checkpoint.remoteDatasetId), true, result.checkpoint);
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
    const view = preview.value?.remote ?? (await client().getDataset()).body;
    const remote = remoteSnapshotOf(view);
    if (!remote) {
      push('云端没有可应用的快照', 'error');
      return;
    }
    const err = store.applyExternalSnapshot(remote);
    if (err) {
      push(err, 'error');
      return;
    }
    try {
      await store.flush();
    } catch {
      store.restoreBackup();
      push('本机存储写入失败，已自动回退到应用前的数据', 'error');
      return;
    }
    saveCloudCheckpoint({
      ...loadCloudCheckpoint(),
      lastSyncedHash: view.snapshotHash ?? null,
      remoteRevision: view.revision ?? 0,
      remoteEtag: view.etag,
      remoteEpoch: view.epoch,
      remoteDatasetId: view.datasetId,
      inflightKey: null,
      inflightHash: null,
    });
    preview.value = null;
    push('已应用云端数据');
  });
}

function logout(): void {
  void run(async () => {
    await client().logout();
    preview.value = null;
    clearCloudCheckpoint();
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
    <button type="button" class="cloud__more" @click="showHelp = !showHelp">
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
      placeholder="例如 http://192.168.1.10:8787"
      @change="persistSettings"
    />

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
        <button class="btn btn--ghost btn--sm" :disabled="busy || !settings.email" @click="requestCode">获取验证码</button>
      </div>
      <button class="btn btn--action btn--block" style="margin-top: 12px" :disabled="busy || !settings.email || !settings.endpoint.trim() || code.trim().length < 6" @click="verify">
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
