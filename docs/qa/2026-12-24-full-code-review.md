# MyFit 全量代码评审（2026-12-24）

- 评审对象：`main` @ `0c7d03b`（2026-12-21），较上一轮评审的 `f709f95` 快进 35 个提交，`git status` 干净
- 范围：`src/`（494 个文件、约 5.2 万行）、`server/`、`android/`、`ios/`、`e2e/`、`scripts/`、CI 与文档
- 方法：静态阅读 + 在 Windows 本机实际执行门禁 + 针对性复现（临时脚本已清理）

## 一、验证结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 依赖安装 | `npm ci --ignore-scripts` | 通过 |
| 应用类型检查 | `npm run typecheck` | 通过 |
| E2E 类型检查 | `npm run typecheck:e2e` | 通过 |
| 单元测试 | `npm test` | **131 文件 / 1644 用例全部通过**（55.8s） |
| 后端契约测试 | `npm run test:server` | **71 用例 / 19 套件全部通过** |
| 生产构建 | `npm run build` | 通过（2.78s）。入口 `index` 171.3 kB（gzip 64.9），最大块 `CoachView` 112.2 kB（gzip 47.1） |
| E2E 冒烟 | `node scripts/run-e2e.mjs e2e/transfer.spec.ts e2e/training-flow.spec.ts` | **9/9 通过**（34.9s） |

未在本轮执行：其余 40 个 E2E spec、Android Gradle 构建、iOS `xcodebuild`、真机/模拟器验证。

## 二、总体结论

工程完成度高、边界意识强，没有发现 P0 级缺陷。本地优先存储、提交式事务回滚、教练写入闸门、商业云协议（幂等 + 条件写 + 代次 + 最近验证）都做得比较扎实，注释里记录了"为什么"，测试覆盖安全/恢复类场景，README 对未验证项表述诚实。

本轮主要风险集中在**"外来数据进入本机时的结构校验不对称"**：JSON 导入做了较深的数组/元素校验，但 `profile` 等标量没校验；云同步取回的快照在客户端则几乎不校验。损坏或异常的备份/远端数据可能把应用写进"启动即白屏"的状态，这在本地优先应用里等同于数据被锁死，应优先处理。

## 三、上一轮问题的复核（均已修复）

- 商业云 `OtpPurpose` 与服务端 `delete_dataset` / `delete_account` 对齐；401 并发刷新增加单飞锁（`cloud-client.ts`）。
- 导入 `records.<key>` 非数组/含非对象元素被拦为 `not_envelope`，`DataView.onFile` 增加 `try/catch/finally`，不再卡在"正在读取…"。
- `applyExternalSnapshot` 补齐 `water` / `reminders` / `goals` / `tdeeAdoption` 等字段。
- 仓储增加 IndexedDB + localStorage 时间戳择优、写入代次与 `commitTransfer` 回滚。
- 服务端整份状态改为单写队列（`wholeStateTransactions`），修复不同账号并发写互相覆盖；台账完整性校验、优雅关闭、限流 LRU、`Vary` 合并等均已在代码中确认。

## 四、发现的问题

### P1（高）

**P1-1 导入文件不校验 `profile` 等标量字段，损坏备份可导致启动白屏且无法进入恢复入口（已复现）**

- 证据：
  - `src/domain/transfer.ts:320-340` 只校验 `records` 下若干数组键和数组元素为对象；`profile` 完全未校验（全文仅 `156/491/499` 三处引用）。
  - `src/domain/transfer.ts:350-358` 校验和不匹配只是非致命提示；`preview.ok` 只看是否有致命项（`434-436`）。
  - `src/domain/transfer.ts:499` 替换模式直接 `profile: rec.profile ?? current.profile`。
  - `src/App.vue:185-188` 的 `greeting` 计算属性在根组件渲染期执行 `store.state.profile.name.trim()`；根组件自身渲染错误不会被自身的 `onErrorCaptured` 捕获。
- 复现：构造 `format: myfit-export`、`records.profile = {}`、`checksum: 'deadbeef'` 的信封 → `previewImport` 返回 `ok = true`（仅 `checksum_mismatch:false`、`dataset_mismatch:false`）→ `applyImport(..., 'replace')` 后 `state.profile = {}` → `profile.name.trim()` 抛 `TypeError: Cannot read properties of undefined (reading 'trim')`。由于状态会落盘，刷新后仍白屏，用户进不了「数据与备份」。
- 建议：
  1. 在 `previewImport` 增加 `profile` 结构校验（必填字符串/枚举/数值范围），缺失字段按默认档案补齐或在预览中标为可修复项；
  2. 替换模式下 `checksum_mismatch` 需要额外确认或禁止；
  3. 根组件对 `profile` 做防御读取（`store.state.profile?.name ?? ''`），并注册 `app.config.errorHandler` 兜底根级渲染错误。

### P2（中）

**P2-1 云同步取回的快照在客户端缺少结构/版本校验**

- 证据：`src/domain/cloud-sync.ts:153-155` 的 `remoteSnapshotOf` 仅判断 `typeof === 'object'`；`src/store/transferSlice.ts:103-155` 的 `applyExternalSnapshot` 把 `profile/sessions/weights/...` 直接写入状态，未验证数组性、元素形态、`schemaVersion`/`ruleVersion`；`previewBinding`（`cloud-sync.ts:23-71`）也未检查远端版本。服务端写入时会校验版本与顶层数组，但客户端在读取侧零校验，遇到异常服务器、代理篡改或未来版本数据时会直接落盘。
- 建议：抽出与导入共用的记录校验函数，在 `previewBinding` / `applyExternalSnapshot` 前校验版本白名单与字段形态；不通过则只提示、不写入。

**P2-2 每日提醒未检查 Android 精确闹钟特殊权限，Android 14+ 可能静默失效且提示笼统**

- 证据：`src/composables/useReminders.ts:218-243` 以 `allowWhileIdle: true` 排 48+1 条每日通知，但没有像休息提醒那样调用 `checkExactNotificationSetting()`（`src/composables/useRestNotification.ts:107-115` 已处理）。Android 14+ 新装应用默认不授予 `SCHEDULE_EXACT_ALARM`，排程可能失败，而 `useReminders.ts:245-249` 只会显示"系统通知不可用…"。
- 建议：复用休息提醒的权限探测与文案，引导去系统「闹钟和提醒」授权；失败时区分"未授权通知"与"缺少精确闹钟权限"。

**P2-3 云同步检查点未按账号/端点隔离，换号后可能误判或反复 412**

- 证据：`src/store/cloudAuthStore.ts:102-108` 的 `KEYS.cloudSync` 是单一全局键；`CloudBackupPanel.vue:74-77` 的 `onUnauthorized` 只清会话不清检查点（只有 `logout()` 主动清）。会话过期后换账号/换端点登录，会带着上一个账号的 `remoteEtag/lastSyncedHash/remoteEpoch` 参与预览：可能把"本地有改动"误判为未改动，或在 `uploadLocal` 用旧 `If-Match` 得到 412。两条路径都有用户确认，不会静默覆盖，但体验与判断会出错。
- 建议：检查点键加 `accountId + endpoint` 作用域，或在 `onTokens` 发现 `accountId` 变化时自动清空。

**P2-4 access token 过期时「退出登录」不会撤销服务端会话**

- 证据：`src/domain/cloud-client.ts:230-238` 的 `logout()` 以 `allowRefresh=false` 发送请求；服务端 `server/routes/auth.mjs:244-258` 要求 `authenticate()`。access token（默认 15 分钟）过期后退出返回 401 被吞掉，仅清本地，服务端会话与 refresh token（默认 30 天）仍然有效。
- 建议：logout 前若 access 已过期先单飞 refresh 再注销，或允许 logout 携带 refresh token 由服务端直接撤销。

### P3（低/改进）

- **P3-1 新模块为死代码**：`src/domain/measurements.ts`、`src/domain/macro-cycling.ts` 除自身测试外没有任何生产引用；`adaptive-tdee.ts:288-321` 的 `computeWeightTrendEwma` / `estimateAdaptiveTdeeEwma` 只被 `deload.test.ts` 引用。对应功能（围度/腰高比、碳水循环、趋势体重 TDEE）未接入 `AppState`、导出、快照或 UI，测试却全部通过，容易造成"已实现"的错觉。建议二选一：接线（含迁移、导入导出、快照字段）或删除并移除测试。
- **P3-2 商业云示例地址与安全上下文冲突**：`CloudBackupPanel.vue:239` 占位为 `http://192.168.1.10:8787`；PWA 部署在 HTTPS、Android 壳为 `https` scheme 且 `allowMixedContent: false`（`capacitor.config.ts:30-37`），该地址会被浏览器/WebView 当作混合内容拦截；`cloud-client.ts:77-79` 也不校验协议，桌面端若用 http 会把令牌与快照明文发出。建议要求 `https://`（localhost 例外）并更新占位与文案。
- **P3-3 减载建议不识别"正在减载的一周"**：`src/domain/deload.ts:42-74` 统计的是前一至五周，本周组数不足会被跳过；用户按建议减载的当周仍会显示"建议减载"。纯展示问题，可在文案上说明或允许标记减载周。
- **P3-4 多标签页并发写为后写覆盖**：`src/store/repository.ts` 以时间戳择优但无 `BroadcastChannel`/`navigator.locks` 协调，两个标签页同时记录时可能丢掉其中一条。建议监听 `storage` 事件或在关键写入前校验代次。
- **P3-5 构建产物不会清理**：`vite.config.ts:45-53` 设置 `emptyOutDir: false` 以避开批量删除保护，`dist/` 会累积旧哈希文件；PWA 预缓存只取本次产物所以不影响正确性，但静态部署体积会增长。可在构建脚本里用白名单方式清理旧文件。

## 五、做得好的地方

- **领域层与状态层分离清晰**，纯规则函数（`adaptive-tdee`、`next-load`、`deload`、`coach-*`）不依赖 Vue，测试可直接覆盖边界。
- **数据安全**：`commitTransfer` 只有落盘成功才执行不可回滚清理；仓储双写 + 时间戳防旧盖新；导入字节上限、冲突只提示不覆盖、替换前自动备份。
- **教练/模型边界**：自定义模型逐次展示并授权完整正文，Key 只在内存、不写入 AppState/导出/快照；端侧模型不可用时不会自动切云端；复盘模型只能选择预定义建议、不能填数字。
- **服务端**：生产缺密钥拒绝启动；OTP 按用途绑定、失败也累计次数；refresh 轮换 + 重放撤销；清空/注销要求独立 recent-auth 单次令牌；幂等回执、epoch、历史版本归档与保留期；审计台账防篡改。
- **移动端与 PWA**：Android `allowBackup=false`、调试开关仅 debug、发布签名缺失直接失败、混合内容关闭；Service Worker 白名单缓存 + 子资源完整性校验；iOS ATS 未开例外。
- **工程与文档**：无 TODO/FIXME；仓库无密钥/keystore；README、CHANGELOG、`docs/29` 与实际差距一致，已明确标注单机存储、无灾备、无官方生产端点、iOS 未签名等边界。

## 六、建议的下一步

1. 修 P1-1（导入校验 + 根级错误兜底）与 P2-1（云端快照校验），两者可以共用一套 `validateRecords`。
2. 处理 P2-2 / P2-3 / P2-4 三个移动端与云同步的边界问题。
3. 对 P3-1 的死代码做取舍决定，避免后续在错误的假设上继续写测试。
4. 在真机/CI 上补跑全量 E2E、Android 出包与 iOS 无签名编译，作为发布前的最后一道门禁。