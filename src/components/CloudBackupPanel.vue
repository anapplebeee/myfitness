<script setup lang="ts">
/**
 * 商业云客户端（内测）。
 *
 * 没有官方生产地址。用户必须自己填写正在运行的 /api/cloud/v1 服务，
 * 默认只是本机 127.0.0.1:8787。灾备/台账复制未完成，不能宣传为已上线云备份。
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

const signedIn = computed(() => !!session.value);

function persistSettings(): void {
  saveCloudSettings(settings.value);
}

function hooks() {
  return {
    getAccessToken: () => session.value?.accessToken ?? null,
    getRefreshToken: () => session.value?.refreshToken ?? null,
    onTokens: (tokens: TokenPair) => {
      const next: CloudSession = {
        accountId: tokens.accountId,
        email: settings.value.email,
        sessionId: tokens.sessionId,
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

function client() {
  persistSettings();
  return createCloudClient(settings.value.endpoint, hooks());
}

function localSnapshot() {
  return snapshotFor({ ...store.state, datasetId: store.datasetId() });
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
    const snap = localSnapshot();
    const checkpoint = loadCloudCheckpoint();
    const hash = await snapshotHash(snap);
    const localDirty = !checkpoint.lastSyncedHash || hash !== checkpoint.lastSyncedHash;
    preview.value = await previewBinding(client(), snap, localDirty, checkpoint);
  });
}

function uploadLocal(): void {
  void run(async () => {
    await store.flush();
    const checkpoint = loadCloudCheckpoint();
    const key = checkpoint.inflightKey ?? newIdempotencyKey();
    saveCloudCheckpoint({ ...checkpoint, inflightKey: key });
    const result = await pushLocalSnapshot(client(), localSnapshot(), checkpoint, {
      idempotencyKey: key,
      epoch: preview.value?.remote.epoch ?? checkpoint.remoteEpoch,
    });
    saveCloudCheckpoint(result.checkpoint);
    if (!result.ok) {
      hint.value = result.message ?? '上传失败';
      if (result.conflictRemote) {
        preview.value = await previewBinding(client(), localSnapshot(), true, result.checkpoint);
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
    const remote = preview.value ? remoteSnapshotOf(preview.value.remote) : remoteSnapshotOf((await client().getDataset()).body);
    if (!remote) {
      push('云端没有可应用的快照', 'error');
      return;
    }
    const err = store.applyExternalSnapshot(remote);
    if (err) {
      push(err, 'error');
      return;
    }
    const view = preview.value?.remote;
    if (view) {
      saveCloudCheckpoint({
        ...loadCloudCheckpoint(),
        lastSyncedHash: view.snapshotHash ?? null,
        remoteRevision: view.revision ?? 0,
        remoteEtag: view.etag,
        remoteEpoch: view.epoch,
        remoteDatasetId: view.datasetId,
        inflightKey: null,
      });
    }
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
    <p class="label">商业云（内测）</p>
    <p class="small" style="margin-top: 6px">
      这是自备服务的客户端，没有官方生产地址。请填写正在运行
      <code>/api/cloud/v1</code> 的地址；默认只是本机
      <code>127.0.0.1:8787</code>。条件写、幂等与冲突预览已接通，但服务端灾备尚未完成，不能当作已上线的云备份。
    </p>

    <label class="label" style="margin-top: 16px">服务地址</label>
    <input v-model="settings.endpoint" class="field" :disabled="signedIn" @change="persistSettings" />

    <label class="label" style="margin-top: 12px">邮箱</label>
    <input v-model="settings.email" class="field" type="email" autocomplete="username" :disabled="signedIn" @change="persistSettings" />

    <template v-if="!signedIn">
      <label class="label" style="margin-top: 12px">验证码</label>
      <div class="row gap-8" style="margin-top: 6px">
        <input v-model="code" class="field" inputmode="numeric" maxlength="6" style="flex: 1" />
        <button class="btn btn--ghost btn--sm" :disabled="busy || !settings.email" @click="requestCode">获取验证码</button>
      </div>
      <button class="btn btn--action btn--block" style="margin-top: 12px" :disabled="busy || code.trim().length < 6" @click="verify">
        登录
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
