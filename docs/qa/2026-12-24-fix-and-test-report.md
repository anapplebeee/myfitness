# MyFit 评审问题修复与验证报告（2026-12-24）

- 对应评审：`docs/qa/2026-12-24-full-code-review.md`（基线 `main` @ `0c7d03b`）
- 范围：修复评审发现的 P1-1、P2-1 ~ P2-4、P3-2 ~ P3-4，并补齐单测与 E2E；对 P3-1、P3-5 给出保留原因
- 验证环境：Windows 本机（Node + 系统 Edge），未连接真机 / 模拟器

## 一、验证结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 应用类型检查 | `npm run typecheck` | 通过 |
| E2E 类型检查 | `npm run typecheck:e2e` | 通过 |
| 单元测试 | `npm test` | **131 文件 / 1662 用例全部通过**（64.9s；修复前基线 1644 用例，新增 18 个） |
| 后端契约测试 | `npm run test:server` | **71 用例 / 19 套件全部通过** |
| 生产构建 | `node scripts/run-e2e.mjs`（内含 `vue-tsc --noEmit` + `vite build`） | 通过 |
| 全量 E2E | `node scripts/run-e2e.mjs` | **43 个 spec / 212 用例全部通过**（14.7m，workers=1，viewport 430×932） |
| 多视口视觉审计 | `npm run audit:visual` | 通过：致命 0，观察 21（均为既有小尺寸触控目标提示，非本次改动引入） |

E2E 首轮全量运行 208/212 通过，4 个失败均定位为测试夹具/断言与新增防护不匹配，修正后复跑相关 spec 通过，并二次全量运行 212/212 通过：

- `e2e/data-safety.spec.ts` 手工构造的替换用信封没有 `checksum`，被新规则判为"校验和不匹配只能合并"；在 `e2e/helpers.ts` 增加 `withChecksum`（复刻 `canonicalJson`/`stableHash`，因 Node 无法直接加载间接引入 JSON 资源包的 `transfer.ts`），给夹具补真实校验和。
- `e2e/transfer.spec.ts` 新用例：本机初始档案姓名就是空字符串，原断言 `toBeTruthy()` 不成立，改为对比导入前后的值；校验和不匹配提示位于 `.issues--warn` 而非 `.preview`，修正选择器。
- `e2e/multitab.spec.ts` 新用例：同值 `setItem` 不会触发其他标签页的 `storage` 事件，改为修改 `profile.name` 后写回。

## 二、修复清单

| 编号 | 问题 | 修复 | 主要文件 | 测试 |
| --- | --- | --- | --- | --- |
| P1-1 | 导入不校验 `profile` 等标量，损坏备份可致启动白屏 | 新增 `profileShapeIssue` / `completeProfile` / `recordsShapeIssue`，`previewImport` 拒绝结构损坏的档案与记录；旧版只填了姓名等字段的部分档案仍可导入并补齐缺省值；替换时用 `completeProfile` 写入 | `src/domain/transfer.ts`、`src/store/transferSlice.ts` | `transfer-safety.test.ts`、`appStore-import.test.ts`、`transfer-presence.test.ts`、`e2e/transfer.spec.ts` |
| P1-1 | 校验和不匹配的文件仍可整体替换本机数据 | `applyImportPreview` 在 replace 模式下拒绝 `checksum_mismatch`（只能合并）；`DataView` 禁用「替换」按钮并显示原因，提交前再次拦截 | `src/store/transferSlice.ts`、`src/views/DataView.vue` | `appStore-import.test.ts`、`e2e/transfer.spec.ts` |
| P1-1 | 根组件渲染期直接读 `profile.name.trim()`，根级错误无人兜底 | `greeting` 改为防御读取；新增 `appCrashMessage` 并在 `app.config.errorHandler` 记录根级错误，`App.vue` 显示崩溃兜底页并可恢复 | `src/lib/appCrash.ts`、`src/main.ts`、`src/App.vue` | `e2e/transfer.spec.ts`（损坏档案刷新后仍可进入应用） |
| P2-1 | 云端快照读取侧无结构与版本校验 | 新增 `snapshotShapeIssue`（schemaVersion=1、ruleVersion、datasetId/createdAt、accountingTimezone、records 复用 `recordsShapeIssue`）；`applyExternalSnapshot` 与「使用云端」在写入前校验并补齐档案；未来版本给出升级提示 | `src/domain/snapshot.ts`、`src/store/transferSlice.ts`、`src/components/CloudBackupPanel.vue` | `appStore-snapshot.test.ts`、`CloudBackupPanel.test.ts` |
| P2-2 | Android 每日提醒不检查精确闹钟特殊权限 | 排程前调用 `checkExactNotificationSetting()`；`exact_alarm !== 'granted'` 时给出「闹钟和提醒」权限指引且不写 `lastSettings`，回到前台重试可恢复；iOS 不检查 | `src/composables/useReminders.ts` | `useReminders.test.ts` |
| P2-3 | 云同步检查点全局单键，换号/换端点会串用 | 检查点增加可选 `accountId`/`endpoint` 作用域，旧格式记录不匹配任何作用域；检测到 `accountId` 变化时清空检查点 | `src/store/cloudAuthStore.ts`、`src/components/CloudBackupPanel.vue` | `cloudAuthStore.test.ts` |
| P2-4 | access token 过期时退出登录不撤销服务端会话 | `logout()` 允许先单飞刷新再 POST 注销；仍容忍注销返回 401 | `src/domain/cloud-client.ts` | `cloud-client.test.ts`（验证服务端 refresh token 随后失效） |
| P3-2 | 示例地址 `http://192.168.1.10:8787` 与 HTTPS/WebView 混合内容冲突 | 新增 `cloudEndpointIssue`：必须 `https://`（仅 localhost / 127.0.0.1 / [::1] / ::1 允许 http），禁止 URL 内用户名密码、query、hash；`createCloudClient` 启动即拒绝；面板在输入下方提示并禁用登录按钮；两处占位文案更新 | `src/domain/cloud-client.ts`、`src/components/CloudBackupPanel.vue`、`src/views/SyncPanel.vue` | `cloud-client.test.ts` |
| P3-3 | 减载建议不识别"正在减载的一周" | 计算本周已完成组数，`consecutiveHardWeeks >= 4` 且本周有练但低于阈值时视为正在减载，不再推荐减载；本周 0 组（未开始练）仍按前几周累积判断 | `src/domain/deload.ts` | `deload.test.ts` |
| P3-4 | 多标签页并发写为后写覆盖，无提示 | 监听 `storage` 事件，其他标签页写入状态时显示「数据已在其他标签页更新…」横幅与「重新加载」按钮；训练中/编辑模板时隐藏提示避免打断 | `src/App.vue`、`e2e/multitab.spec.ts` | `e2e/multitab.spec.ts` |

## 三、保留未改的项

- **P3-1 死代码（保留）**：`src/domain/measurements.ts`、`src/domain/macro-cycling.ts` 及 `adaptive-tdee.ts` 中的 EWMA 函数（`computeWeightTrendEwma` / `estimateAdaptiveTdeeEwma`）是 commit `f510e89` 有意新增的领域引擎，只是尚未接入 UI/状态。删除或接线属于产品取舍，且删除会连带移除其测试，本次不擅自改动；它们不影响运行路径与包体（仅被测试引用，不会进入生产 chunk）。
- **P3-5 构建产物清理（保留）**：`vite.config.ts` 的 `emptyOutDir: false` 是为规避当前环境"单次删除超过 50 个文件会被拦截"的保护而有意设置；PWA 预缓存只取本次 Rollup 产物，不读取旧文件，因此旧哈希文件不影响正确性，仅影响 `dist/` 体积。如需清理，建议在干净 CI runner 上构建前删除 `dist`，不要在开发机本机构建流程里批量删除。

## 四、未覆盖范围

- Android 真机 / 模拟器与 APK 构建：本机没有 JDK 21 与 Android SDK，`npm run android:check` 会因环境缺失及 `android/.../assets/public` 未执行 `cap sync` 而失败（静态配置项如权限、组件导出、主题色等均通过）；未改动 Android 工程。
- iOS `xcodebuild`：Windows 环境无法执行。
- 云同步真实服务端联调：仅通过单元测试与契约测试覆盖客户端/服务端逻辑，未接真实云端部署。