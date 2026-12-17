import { exportFileName } from '../domain/transfer';
import { store } from '../store/appStore';

/** 不依赖异步的数据页。只有用户点击才生成，绝不把未初始化的种子当作备份。 */
export function downloadBackup(): boolean {
  if (!store.ready.value || store.initError.value) return false;
  try {
    const blob = new Blob([store.buildExportJson()], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    try {
      link.href = url;
      link.download = exportFileName(store.datasetId());
      document.body.appendChild(link);
      link.click();
      return true;
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch {
    return false;
  }
}
