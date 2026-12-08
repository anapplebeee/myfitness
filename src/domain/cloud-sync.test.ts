import { describe, expect, it } from 'vitest';
import { CloudClientError, type CloudClient, type DatasetView } from './cloud-client';
import { previewBinding, pushLocalSnapshot } from './cloud-sync';
import { snapshotFor } from './sync';
import { seedState } from '../store/seed';
import { snapshotHash } from './snapshot';
import { INITIAL_CLOUD_CHECKPOINT, type CloudSyncCheckpoint } from '../store/cloudAuthStore';

function localSnapshot() {
  const state = seedState();
  state.datasetId = 'ds_cloud_sync_test';
  return snapshotFor(state);
}

function view(over: Partial<DatasetView> & { snapshotHash: string }): DatasetView {
  return {
    status: 'active',
    datasetId: 'ds_cloud_sync_test',
    epoch: 1,
    revision: 1,
    etag: '"rev-1"',
    ...over,
  };
}

function clientStub(remote: DatasetView, put?: CloudClient['putDataset']): CloudClient {
  return {
    getDataset: async () => ({ status: 200, body: remote, etag: remote.etag, replay: false, requestId: null }),
    putDataset: put ?? (async () => ({ status: 200, body: remote, etag: remote.etag, replay: false, requestId: null })),
  } as unknown as CloudClient;
}

describe('previewBinding', () => {
  it('远端为空时只提示上传，不自动覆盖', async () => {
    const remote: DatasetView = {
      status: 'never_initialized',
      datasetId: null,
      epoch: 0,
      etag: '',
    };
    const preview = await previewBinding(clientStub(remote), localSnapshot(), true, INITIAL_CLOUD_CHECKPOINT);
    expect(preview.kind).toBe('empty_remote');
  });

  it('本机无改动且远端领先时是快进下载，不是冲突', async () => {
    const snap = localSnapshot();
    const localHash = await snapshotHash(snap);
    const remoteHash = `${localHash.slice(0, -2)}ff`;
    const checkpoint: CloudSyncCheckpoint = {
      ...INITIAL_CLOUD_CHECKPOINT,
      lastSyncedHash: localHash,
      remoteRevision: 1,
      remoteEtag: '"rev-1"',
    };
    const preview = await previewBinding(
      clientStub(view({ snapshotHash: remoteHash, revision: 2, etag: '"rev-2"' })),
      snap,
      false,
      checkpoint,
    );
    expect(preview.kind).toBe('download_remote');
  });

  it('两边都有改动时进入冲突，不自动选边', async () => {
    const snap = localSnapshot();
    const localHash = await snapshotHash(snap);
    const preview = await previewBinding(
      clientStub(view({ snapshotHash: `${localHash.slice(0, -2)}aa` })),
      snap,
      true,
      { ...INITIAL_CLOUD_CHECKPOINT, lastSyncedHash: 'base-hash-not-matching-either' },
    );
    expect(preview.kind).toBe('conflict');
  });
});

describe('pushLocalSnapshot', () => {
  it('网络失败时保留同一幂等键，便于重试', async () => {
    const snap = localSnapshot();
    const result = await pushLocalSnapshot(
      clientStub(view({ snapshotHash: 'x' }), async () => {
        throw new CloudClientError(0, 'NETWORK', 'offline');
      }),
      snap,
      INITIAL_CLOUD_CHECKPOINT,
      { idempotencyKey: 'retry-key-0001' },
    );
    expect(result.ok).toBe(false);
    expect(result.checkpoint.inflightKey).toBe('retry-key-0001');
  });

  it('412 时拉远端快照，不把本机检查点写成已同步', async () => {
    const snap = localSnapshot();
    const remote = view({ snapshotHash: 'remote-newer', revision: 3, etag: '"rev-3"' });
    const checkpoint: CloudSyncCheckpoint = {
      ...INITIAL_CLOUD_CHECKPOINT,
      remoteRevision: 2,
      remoteEtag: '"rev-2"',
    };
    const stub = {
      getDataset: async () => ({ status: 200, body: remote, etag: remote.etag, replay: false, requestId: null }),
      putDataset: async () => {
        throw new CloudClientError(412, 'PRECONDITION_FAILED', 'etag mismatch');
      },
    } as unknown as CloudClient;
    const result = await pushLocalSnapshot(stub, snap, checkpoint, { idempotencyKey: 'k2' });
    expect(result.ok).toBe(false);
    expect(result.conflictRemote?.revision).toBe(3);
    expect(result.checkpoint.remoteEtag).toBe('"rev-2"');
    expect(result.checkpoint.inflightKey).toBeNull();
  });

  it('409 等不可重试 4xx 清理 inflightKey 与 inflightHash，避免卡死后续重试', async () => {
    const snap = localSnapshot();
    const checkpoint: CloudSyncCheckpoint = {
      ...INITIAL_CLOUD_CHECKPOINT,
      inflightKey: 'stale-key-0001',
      inflightHash: 'old-hash',
    };
    const stub = {
      putDataset: async () => {
        throw new CloudClientError(409, 'IDEMPOTENCY_KEY_REUSED', 'reused');
      },
    } as unknown as CloudClient;
    const result = await pushLocalSnapshot(stub, snap, checkpoint, { idempotencyKey: 'stale-key-0001' });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(result.checkpoint.inflightKey).toBeNull();
    expect(result.checkpoint.inflightHash).toBeNull();
  });

  it('冲突覆盖走 replaceDataset 并更新检查点与远端 datasetId', async () => {
    const snap = localSnapshot();
    let replacedIfMatch = '';
    const stub = {
      replaceDataset: async (input: { ifMatch: string }) => {
        replacedIfMatch = input.ifMatch;
        return {
          status: 200,
          body: view({ datasetId: 'ds_new_2', epoch: 2, revision: 1, etag: '"e2-r1"', snapshotHash: 'new-h' }),
          etag: '"e2-r1"',
          replay: false,
          requestId: null,
        };
      },
    } as unknown as CloudClient;
    const result = await pushLocalSnapshot(stub, snap, INITIAL_CLOUD_CHECKPOINT, {
      idempotencyKey: 'replace-key-0001',
      replace: true,
      ifMatch: '"e1-r3"',
    });
    expect(result.ok).toBe(true);
    expect(replacedIfMatch).toBe('"e1-r3"');
    expect(result.checkpoint.remoteDatasetId).toBe('ds_new_2');
    expect(result.checkpoint.remoteEpoch).toBe(2);
    expect(result.checkpoint.remoteEtag).toBe('"e2-r1"');
  });
});
