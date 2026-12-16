/**
 * 商业云绑定与同步编排。
 *
 * 核心约束（docs/28 CB-A05 / A07 / A08）：
 * - 两个非空数据集不能自动覆盖；
 * - 412 时拉远端做三方比对，分叉进入冲突预览；
 * - 响应丢失时复用同一幂等键，不推进新的 inflight。
 */
import { detectSnapshotConflict, type ConflictVerdict } from './sync';
import { snapshotHash, type Snapshot } from './snapshot';
import { CloudClientError, type CloudClient, type DatasetView } from './cloud-client';
import type { CloudSyncCheckpoint } from '../store/cloudAuthStore';

export type BindKind = 'upload_local' | 'download_remote' | 'empty_remote' | 'conflict' | 'deleted' | 'in_sync';

export interface BindPreview {
  kind: BindKind;
  message: string;
  remote: DatasetView;
  verdict: ConflictVerdict;
}

export async function previewBinding(
  client: CloudClient,
  local: Snapshot,
  localDirty: boolean,
  checkpoint: CloudSyncCheckpoint,
): Promise<BindPreview> {
  const remote = (await client.getDataset()).body;
  const localHash = await snapshotHash(local);

  if (remote.status === 'deleted') {
    return {
      kind: 'deleted',
      message: '云端数据已清空。重新启用需要在服务端确认，不会自动上传本机记录。',
      remote,
      verdict: { kind: 'diverged', message: '云端已删除' },
    };
  }
  if (remote.status === 'never_initialized' || !remote.snapshotHash) {
    return {
      kind: 'empty_remote',
      message: '云端还没有数据，确认后会把本机记录初始化到云端。',
      remote,
      verdict: { kind: 'local_ahead', message: '远端为空，可直接上传' },
    };
  }

  const verdict = await detectSnapshotConflict(local, {
    localHash,
    remoteHash: remote.snapshotHash,
    baseHash: checkpoint.lastSyncedHash,
    localDirty,
  });

  if (verdict.kind === 'none') {
    return { kind: 'in_sync', message: verdict.message, remote, verdict };
  }
  if (verdict.kind === 'local_ahead') {
    return { kind: 'upload_local', message: verdict.message, remote, verdict };
  }
  if (verdict.kind === 'fast_forward') {
    return { kind: 'download_remote', message: verdict.message, remote, verdict };
  }
  return {
    kind: 'conflict',
    message: '本机和云端都有改动，需要选择保留哪一边。取消不会改任何一边。',
    remote,
    verdict,
  };
}

export interface CloudPushResult {
  ok: boolean;
  checkpoint: CloudSyncCheckpoint;
  code?: string;
  message?: string;
  conflictRemote?: DatasetView;
}

export async function pushLocalSnapshot(
  client: CloudClient,
  snapshot: Snapshot,
  checkpoint: CloudSyncCheckpoint,
  options: { idempotencyKey: string; epoch?: number | null; replace?: boolean; ifMatch?: string | null },
): Promise<CloudPushResult> {
  const localHash = await snapshotHash(snapshot);
  const initializing = !options.replace && (!checkpoint.remoteEtag || checkpoint.remoteRevision === 0);
  try {
    const res = options.replace
      ? await client.replaceDataset({
          snapshot,
          epoch: options.epoch ?? checkpoint.remoteEpoch,
          idempotencyKey: options.idempotencyKey,
          ifMatch: options.ifMatch ?? checkpoint.remoteEtag ?? '',
        })
      : await client.putDataset({
          snapshot,
          epoch: options.epoch ?? checkpoint.remoteEpoch,
          idempotencyKey: options.idempotencyKey,
          ifNoneMatch: initializing ? '*' : undefined,
          ifMatch: initializing ? undefined : options.ifMatch ?? checkpoint.remoteEtag ?? undefined,
        });
    return {
      ok: true,
      checkpoint: {
        ...checkpoint,
        lastSyncedHash: res.body.snapshotHash ?? localHash,
        remoteRevision: res.body.revision ?? checkpoint.remoteRevision,
        remoteEtag: res.etag ?? res.body.etag,
        remoteEpoch: res.body.epoch ?? checkpoint.remoteEpoch,
        remoteDatasetId: res.body.datasetId ?? checkpoint.remoteDatasetId,
        inflightKey: null,
        inflightHash: null,
      },
    };
  } catch (error) {
    if (error instanceof CloudClientError && error.retryable) {
      return {
        ok: false,
        checkpoint: {
          ...checkpoint,
          inflightKey: options.idempotencyKey,
          inflightHash: localHash,
        },
        code: error.code,
        message: error.message,
      };
    }
    if (error instanceof CloudClientError && error.status === 412) {
      const remote = (await client.getDataset()).body;
      return {
        ok: false,
        checkpoint: { ...checkpoint, inflightKey: null, inflightHash: null },
        code: error.code,
        message: '云端版本已变化，请重新预览后再决定。',
        conflictRemote: remote,
      };
    }
    if (error instanceof CloudClientError) {
      // 409 / 422 等不可重试的客户端错误应清理 inflightKey，避免后续重试被旧键卡死
      return {
        ok: false,
        checkpoint: { ...checkpoint, inflightKey: null, inflightHash: null },
        code: error.code,
        message: error.message,
      };
    }
    throw error;
  }
}

export function remoteSnapshotOf(view: DatasetView): Snapshot | null {
  return view.snapshot && typeof view.snapshot === 'object' ? (view.snapshot as Snapshot) : null;
}
