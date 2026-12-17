# MyFit 技术文档

[中文使用说明](../README.md) · [English overview](../README.en.md) · [参与开发](../CONTRIBUTING.md) · [变更日志](../CHANGELOG.md)

当前是可自部署的开发预览。**查实际行为看实现和对应测试，查设计目标看规格，决定是否发布看同一版本的验收证据。** 文档编号不是版本号。

## 按任务找入口

| 要做什么 | 从这里开始 | 复核依据 |
| --- | --- | --- |
| 开训、切换动作、恢复和补录 | [从今日到下一组](31-training-flow.md) · [页面导航](26-navigation-and-flow.md) | [训练完整性](training-integrity-audit.md) · [动作演示回归](../e2e/exercise-demo.spec.ts) |
| 改动界面和动效 | [高频流程重排](34-workflow-ui-review.md) · [动效决策](33-motion-audit.md) | [布局与首帧测试](../e2e/dashboard-visual.spec.ts) · [多视口审计与局限](22-visual-audit.md) |
| 接入教练与复盘 | [教练工作区](34-coach-workspace.md) · [旧版只读问答](23-ai-coach.md) | [草稿约束](../src/domain/coach-gate.test.ts) · [教练 E2E](../e2e/coach-harness.spec.ts) · [第三方单次确认](../e2e/coach-external.spec.ts) |
| 核对饮食、目标和内容 | [营养规则与实际边界](07-nutrition-and-adaptation.md) · [动作与食物清单](content/README.md) | [饮食证据](qa/2026-12-16-nutrition-review.md) · [来源与授权](content/licensing.md) |
| 导出、恢复、清空与升级 | [隐私与数据说明](privacy-policy.md) · [迁移决策](adr/ADR-0003-indexeddb-schema-and-migration.md) | [离线、提醒和恢复](qa/2026-12-16-reliability.md) · [数据安全回归](../e2e/data-safety.spec.ts) |
| 区分联网服务 | [教练自定义模型](34-coach-workspace.md#自定义模型配置不联网逐次预览后发送) · [单人自托管 v1 源码](../src/domain/sync.ts) · [商业云内测实现](29-cloud-backend-implementation.md) | [v1 同步回归](../e2e/sync.spec.ts) · [内测后端运行说明](../server/README.md) |
| 设置 Android 训练进度 | [状态通知和桌面小组件](19-android.md#训练进度通知和桌面小组件) | [设备专项验收](20-android-device-testing.md#训练进度通知和小组件验收) |
| 构建与发版 | [PWA 和原生交付](04-android-app.md) · [Android 工具链](19-android.md) · [iOS 工程与验证](../ios/README.md) · [开发流程](process/development-workflow.md) | [E2E 与 CI](18-e2e-and-ci.md) · [真机测试](20-android-device-testing.md) · [发布门禁](12-v1-acceptance.md) |

## 平台与验证边界

| 平台 | 当前工程 | 不应从中推断 |
| --- | --- | --- |
| Web / PWA | HTTPS 安装并完整缓存后可离线记录。模板动作图解随应用加载；其他照片按需缓存。网页本地提醒依赖页面运行，不提供原生状态通知、iOS 实时活动或系统小组件。 | 普通 HTTP 可离线启动、关页后仍能提醒或所有照片都可离线查看 |
| Android | [Capacitor](../capacitor.config.ts) 复用网页界面，[CI](../.github/workflows/verify.yml) 构建调试 APK。可选择显示状态通知（API 26+）或在支持的桌面固定小组件（API 23+），各自默认关闭。提醒依赖系统授权和后台策略。 | APK 出包即意味着真机安装、升级、后台送达、小组件刷新、帧耗或正式签名通过 |
| iOS | [原生工程](../ios/README.md)面向 iOS 16.2+，含主屏小组件与实时活动。灵动岛仅适用于有该设备功能的 iPhone。两个 Xcode scheme 的无签名模拟器编译通过。 | 已签名、在真实 App Group 与系统权限下可运行、实机或 App Store 已验收 |

运行时以 [package.json](../package.json) 和[工作流](../.github/workflows/verify.yml)为准。`npm run verify` 不执行浏览器场景或构建 APK；`npm run test:e2e` 会重新构建生产产物。比较结果请固定同一提交、锁文件、工具链及环境，并记录首轮失败、重试和未测项。

## 规格、决策与历史证据

- **范围与规则：** [产品基线](00-v1-baseline.md) · [目标架构](02-architecture.md) · [模块边界](03-plugin-architecture.md) · [交互规格](05-ui-design.md) · [周目标](09-checkin-model.md) · [目标数据模型](11-data-model.md) · [架构决策 ADR](adr/README.md)。旧品牌名、存储键与兼容性约束不能因改名删除。
- **提案与差距：** [教练 Harness 原案](32-ai-coach-harness.md) · [待研究项](24-open-questions.md) · [自托管同步 v2 目标协议](sync-contract.md) · [商业云设计](28-commercial-backend-mvp.md)。自托管 v1、未实现的 v2、内测商业云是三条不同路径。
- **早期计划：** [需求评审](13-requirements-architecture-analysis.md) · [实施计划](14-implementation-plan.md) · [测试方案](15-test-plan.md) · [验收追踪](16-ac-traceability.md) · [前端实现快照](17-frontend-implementation.md)。历史“待实现”或“已完成”不能替代当前检查。
- **留档：** [历史方案与竞品调研](archive/README.md) · [逐次 QA](qa/) · [补充测试报告](qa/2026-10-26-supplementary-test-report.md) · [按验收项保存的证据](evidence/) · [旧测试包说明](../dist-apk/README-测试说明.md)。维护时新增带日期的回执，不用新结果覆盖旧报告。
