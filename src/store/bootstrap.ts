/**
 * 启动期存储迁移引导模块。
 *
 * 必须作为 src/main.ts 的第一条 import：ESM 中静态 import 会在模块正文之前求值，
 * 将 migrateLegacyStorage() 放在独立首行导入模块中，才能确保 runtime.ts 等 store
 * 模块首次读取 localStorage 时，旧前缀数据已完成迁移。
 */
import { migrateLegacyStorage } from './storageKeys';

migrateLegacyStorage();
