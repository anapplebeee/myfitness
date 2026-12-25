import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '../store/appStore';
import { emptyState } from '../store/seed';
import { snapshotFor } from '../domain/sync';
import { snapshotHash } from '../domain/snapshot';
import { loadCloudCheckpoint, saveCloudCheckpoint } from '../store/cloudAuthStore';
import CloudBackupPanel from './CloudBackupPanel.vue';

const fake = vi.hoisted(() => ({
  getDataset: vi.fn(), replaceDataset: vi.fn(), logout: vi.fn(), saveState: vi.fn(), toast: vi.fn(),
}));
vi.mock('../domain/cloud-client', async (original) => ({
  ...await original<typeof import('../domain/cloud-client')>(),
  createCloudClient: () => fake,
}));
vi.mock('../store/cloudAuthStore', async (original) => ({
  ...await original<typeof import('../store/cloudAuthStore')>(),
  loadCloudSession: () => ({ email: 'fixture@example.invalid' }),
}));
vi.mock('../store/repository', () => ({ loadState: async () => null, saveState: fake.saveState }));
vi.mock('../composables/useToast', () => ({ useToast: () => ({ push: fake.toast }) }));

beforeEach(async () => {
  vi.resetAllMocks();
  localStorage.clear();
  await store.init();
  await store.flush();
  const remote = emptyState();
  remote.profile.name = '远端测试副本';
  const snapshot = snapshotFor(remote);
  fake.getDataset.mockResolvedValue({ body: {
    status: 'active', datasetId: remote.datasetId, etag: 'rev2', epoch: 1, revision: 2,
    snapshot, snapshotHash: await snapshotHash(snapshot),
  } });
});

async function panel() {
  const wrapper = mount(CloudBackupPanel);
  const click = async (name: string) => {
    const button = wrapper.findAll('button').find((b) => b.text() === name);
    if (!button) throw new Error('缺少按钮：' + name);
    await button.trigger('click');
  };
  await click('检查云端');
  await vi.waitFor(() => expect(wrapper.text()).toContain('使用云端'));
  return { wrapper, click };
}

describe('商业云面板：仅模拟传输与存储，使用真实 store 和预览', () => {
  it('写入返回失败时不能推进云端检查点或把失败当成已应用', async () => {
    const { wrapper, click } = await panel();
    const local = store.state.datasetId;
    const original = store.state.sessions;
    fake.saveState.mockRejectedValueOnce(new Error('本地保存失败'));
    await click('使用云端');
    await vi.waitFor(() => expect(wrapper.text()).toContain('本地保存失败'));
    expect(store.saveError.value).toContain('本地保存失败');
    expect(store.state.datasetId).toBe(local);
    expect(store.state.sessions).toEqual(original);
    expect(loadCloudCheckpoint().remoteRevision).toBe(0);
    expect(fake.toast).not.toHaveBeenCalledWith('已应用云端数据');
    await click('使用云端');
    await vi.waitFor(() => expect(loadCloudCheckpoint().remoteRevision).toBe(2));
    expect(store.state.profile.name).toBe('远端测试副本');
    wrapper.unmount();
  });

  it('预览后本机有新修改，不能用旧选择覆盖', async () => {
    const { wrapper, click } = await panel();
    store.updateProfile({ name: '刚修改的本地资料' });
    await store.flush();
    await click('使用云端');
    await vi.waitFor(() => expect(wrapper.text()).toContain('重新检查'));
    expect(store.state.profile.name).toBe('刚修改的本地资料');
    expect(loadCloudCheckpoint().remoteRevision).toBe(0);
    wrapper.unmount();
  });

  it('云端已有更新时，拒绝沿用旧选择', async () => {
    const { wrapper, click } = await panel();
    const local = store.state.datasetId;
    fake.getDataset.mockResolvedValueOnce({ body: { status: 'deleted', epoch: 2 } });
    await click('使用云端');
    await vi.waitFor(() => expect(wrapper.text()).toContain('重新检查'));
    expect(store.state.datasetId).toBe(local);
    expect(loadCloudCheckpoint().remoteRevision).toBe(0);
    wrapper.unmount();
  });

  it('本地保存失败不发起上传', async () => {
    const { wrapper, click } = await panel();
    fake.saveState.mockRejectedValueOnce(new Error('本地保存失败'));
    await click('保留本机并上传');
    await vi.waitFor(() => expect(wrapper.text()).toContain('本地保存失败'));
    expect(fake.replaceDataset).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('云端快照记录结构损坏时拒绝应用，不推进检查点也不改本机', async () => {
    const { wrapper, click } = await panel();
    const previewBody = (await fake.getDataset.mock.results[0]!.value) as {
      body: { snapshot: unknown; datasetId: string; etag: string; epoch: number; revision: number; snapshotHash: string };
    };
    const malformed = JSON.parse(JSON.stringify(previewBody.body.snapshot)) as { records: Record<string, unknown> };
    malformed.records.profile = {};
    fake.getDataset.mockResolvedValueOnce({ body: { ...previewBody.body, snapshot: malformed } });
    const localName = store.state.profile.name;
    await click('使用云端');
    await vi.waitFor(() => expect(wrapper.text()).toContain('云端快照记录不完整'));
    expect(store.state.profile.name).toBe(localName);
    expect(loadCloudCheckpoint().remoteRevision).toBe(0);
    expect(fake.toast).not.toHaveBeenCalledWith('已应用云端数据');
    wrapper.unmount();
  });

  it('离线退出登录时仍清掉本地会话、预览和检查点，并说明未通知服务器', async () => {
    const { wrapper, click } = await panel();
    saveCloudCheckpoint({ ...loadCloudCheckpoint(), remoteRevision: 7 });
    fake.logout.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click('退出');
    await vi.waitFor(() => expect(wrapper.text()).toContain('已在本机退出登录，但未能通知服务器撤销令牌'));
    expect(loadCloudCheckpoint().remoteRevision).toBe(0);
    expect(wrapper.text()).not.toContain('使用云端');
    expect(fake.toast).not.toHaveBeenCalledWith('已退出登录');
    expect(fake.toast).toHaveBeenCalledWith(expect.stringContaining('已在本机退出登录'), 'error');
    wrapper.unmount();
  });
});
