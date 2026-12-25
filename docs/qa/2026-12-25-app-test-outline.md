# MyFit App 功能测试大纲

版本：1.0；日期：2026-12-25；适用代码基线：`main`（本轮从 `4d41789` 起补充，见文末提交记录）。  
定位：面向**当前已上线功能与交互**的可执行测试大纲，覆盖 Web/PWA、IndexedDB/localStorage 双层持久化、自托管云同步、AI 教练、Android 壳与跨模块联动。  
关系：`docs/15-test-plan.md` 是 v1 立项期的历史测试方案，本文不追溯修改旧验收编号；本文用于当前版本的日常回归、发布前检查和后续补测排期。

## 1. 测试目标与准出标准

| 项 | 要求 |
|---|---|
| P0 核心数据 | 训练、饮食、饮水、体重、目标、计划、导入导出、清空/恢复、云快照不得静默丢失或错误覆盖 |
| P1 核心流程 | 引导、今日、计划、训练现场、历史更正、饮食、目标、数据页、教练在正常与异常路径下可用 |
| P2 一般功能 | 次级入口、筛选、单位换算、提醒、撤销、空态与错误提示准确 |
| P3 体验 | 文案、间距、动效、焦点与触控反馈 |
| 自动化门禁 | `typecheck`、`typecheck:e2e`、`test`、`test:server`、`build`、`playwright test`、`visual-audit`、Android 构建全部通过 |
| 回归要求 | 修复缺陷必须补充可长期保留的回归用例；改动交互时同步检查单测、Store 测试与 E2E 三个层级 |

**缺陷分级与处理**：P0/P1 阻断发布，当前迭代修复；P2 排入下一迭代，涉及数据口径或误导性提示当轮修复；P3 批量整理。缺陷必须写明复现输入、时钟、前置数据与期望/实际结果。

## 2. 测试分层与现有资产

| 层级 | 测试内容 | 工具/入口 | 当前资产 |
|---|---|---|---|
| D 领域单测 | 规则、单位、日期、周结算、目标、计划、营养、导入/快照、同步协议、教练协议 | `npx vitest run src/domain/...` | `src/domain/*.test.ts`、`src/content/**/*.test.ts` |
| S Store/持久化 | 实际 `appStore` 状态流转、IndexedDB/localStorage、导入/快照/清空、计划联动、撤销与失败回滚 | `npx vitest run src/store/...` | `src/store/*.test.ts` |
| C 组件/组合式 | Vue 组件挂载、交互事件、back layer、提醒/计时/导航/触控手势 | `npx vitest run src/components/... src/composables/... src/views/...` | `src/components/*.test.ts`、`src/composables/*.test.ts`、`src/views/*.test.ts` |
| E 端到端 | 真实构建产物 + 浏览器走完整用户旅程、刷新持久化、跨页联动 | `node scripts/run-e2e.mjs` / Playwright | `e2e/*.spec.ts`（44 个 spec） |
| API 服务端 | 认证、CORS、数据集读写、幂等与过期、生命周期、限流、安全 | `npm run test:server` | `server/test/*.test.mjs`（8 个文件） |
| 视觉/动效 | 触控目标、溢出、对比度、非预期布局、减少动效 | `node scripts/visual-audit.mjs`、`e2e/visual-*.spec.ts`、`e2e/motion.spec.ts` | 现有审计脚本与截图 |
| 平台/真机 | APK 出包、PWA 离线/更新、Android 返回键、锁屏/后台/杀进程、本地通知 | `node scripts/build-android.mjs`、真机清单 | CI Android job + 人工检查 |
| 安全/隐私 | 导入校验、XSS、密钥不落日志/导出、云同步隔离、CSP | 单测 + 导入夹具 + 代码审查 | `transfer-safety*.test.ts`、`appStore-safety.test.ts`、`sync-edge.test.ts`、`server/test/security.test.mjs` |

### 2.1 常用命令

```powershell
npm run typecheck
npm run typecheck:e2e
npm run test
npm run test:server
npm run build
node scripts/run-e2e.mjs e2e/app-functions.spec.ts   # 定向补测
node scripts/run-e2e.mjs                             # 全量 E2E
node scripts/visual-audit.mjs
```

## 3. 测试环境、时钟与数据夹具

1. **运行环境**：Node.js 22（以 `.github/workflows/verify.yml` 为准）；本地 E2E 可用系统 Edge，CI 使用 Chromium；默认移动视口 `430×932`、桌面 `1280×800` 两档。
2. **时区与时钟**：固定 `Asia/Shanghai`；跨天/跨周/月末/跨午夜用例必须显式固定 `page.clock.setFixedTime` 或注入日期，禁止依赖真实当前日期。
3. **干净环境**：每个 E2E 的用户旅程先清理 `localStorage` 与所有 IndexedDB 数据库，再重载；应用同时写入 localStorage 回退副本与 IndexedDB，测试夹具改动状态时两份副本必须同步。
4. **常用数据集**：
   - 首次启动示例数据：14 天体重、42 场历史完成训练、本周及未来多周排期；
   - 空白用户：onboarding 选择“从空白开始”，无训练/体重/饮食记录；
   - 固定单次/合成夹具：用于跨午夜历史、限期模板、云冲突、导入坏包；
   - 导入文件：合法完整包、旧版缺省包、校验和错误包、嵌套字段损坏包、恶意 XSS 字段包。
5. **外部依赖**：云 API 用 `cloud-client` mock；AI 教练用 `coach-provider` / `fake-ai-server` 夹具；通知/权限/设备生命周期用组合式单测或 stub 覆盖。

## 4. 功能模块测试矩阵

| 编号 | 模块 | 核心功能 | 重点风险 | 主要自动化锚点 | 优先级 |
|---|---|---|---|---|---|
| M01 | 首次引导与档案 | 三步引导、空白/保留示例、每周频率、身体与营养资料、跳过 | 旧档兼容、空白用户误带入示例、目标校验 | `onboarding*.spec.ts`、`onboarding-goals-cache.spec.ts`、`appStore-startup.test.ts` | P0 |
| M02 | 今日页 | 今日安排、完成/顺延/未完成/休息状态、主 CTA、周目标入口、今日饮食/饮水/体重快捷区 | 状态与训练页/计划页不一致、跨天不刷新 | `today.test.ts`、`todayStatus.test.ts`、`TodayHero.test.ts`、`p0-features.spec.ts`、`training-day-rollover.spec.ts` | P0 |
| M03 | 周计划与周目标 | 周切换、项目明细、顺延/后移/跨周确认、豁免/取消/恢复、最低目标调整、顺延后过期补做、周结算 | 原始承诺数被改写、跨周搬债、已满足项被改、重复 slot、补做关联丢失 | `plan.test.ts`、`plan-extra.test.ts`、`week.test.ts`、`week-daystate.test.ts`、`trainStatus.test.ts`、`week-goal.spec.ts`、`app-functions.spec.ts`、`app-module-coverage.spec.ts` | P0 |
| M04 | 模板与动作库 | 内置模板切换、编辑新版本、复制/新建/删除、自定义动作、搜索筛选、动作演示 | 切换模板误伤已开练项、旧模板取消项、引用丢失、保存校验 | `template.test.ts`、`custom-exercises.test.ts`、`templates.spec.ts`、`custom-exercises.spec.ts`、`planSlice-safety.test.ts`、`app-module-coverage.spec.ts` | P1 |
| M05 | 训练现场 | 开始/继续/空白训练、组完成/跳过/热身、休息计时、替换动作、加删动作、超级组、草稿恢复、完成结算 | 重复开练、休息计时漂移、强杀丢组、组校验、完成未计入周目标 | `liveDraft.test.ts`、`useRestTimer.test.ts`、`useWorkoutSurface.test.ts`、`training.spec.ts`、`training-flow.spec.ts`、`recovery.spec.ts`、`supersets.spec.ts` | P0 |
| M06 | 历史记录与详情 | 历史列表/加载更多、补记训练、详情组更正/备注/日期、计入或改绑周目标、删除墓碑与恢复 | 跨周改日期未解绑、删除后不可找回、误计入/重复计入、已删除仍可编辑 | `amend.test.ts`、`amend-edge.test.ts`、`sessionSlice*.test.ts`、`training-integrity.spec.ts`、`app-functions.spec.ts`、`app-module-coverage.spec.ts` | P0 |
| M07 | 饮食、饮水与营养 | 餐次记录/编辑/删除撤销、自定义食物、计划餐占位、宏量目标、TDEE 估算/采纳/撤销、宏量循环、过敏原、饮水目标与快捷量 | 同餐重复计算、来源/份量错误、过敏原漏拦截、历史套当前目标、撤销冲突提示 | `food-log.test.ts`、`meal-plan.test.ts`、`nutrition-*.test.ts`、`allergens*.test.ts`、`water.test.ts`、`foodSlice*.test.ts`、`food.spec.ts`、`quick-record.spec.ts`、`adopt-tdee.spec.ts` | P1 |
| M08 | 身体、体重与目标 | 记体重/覆盖/删除撤销、身高 BMI、趋势、三类目标校验、体重/力量/频率进度、自适应 TDEE | 目标起始基线缺失、方向算反出现负进度、同日覆盖、撤销冲突 | `goals.test.ts`、`weight.test.ts`、`trend.test.ts`、`ProfileWeightCard.test.ts`、`goals.spec.ts`、`app-functions.spec.ts`、`app-module-coverage.spec.ts` | P1 |
| M09 | 数据管理、备份与恢复 | 导出、导入合并/替换预览、校验和、自动备份、损坏数据恢复、清空本机、快照应用、多标签页提示 | 导入半写、预览失效仍覆盖、备份指针失效、清空后计划/目标不一致、双副本不同步 | `transfer*.test.ts`、`snapshot*.test.ts`、`appStore-import.test.ts`、`appStore-snapshot.test.ts`、`appStore-safety.test.ts`、`persistLifecycle.test.ts`、`data-safety.spec.ts`、`transfer.spec.ts`、`multitab.spec.ts` | P0 |
| M10 | 云同步与商业云 | 账号登录态、云端检查、预览后确认、版本冲突、删除保护、离线/失败重试、cloud backup 面板 | 旧预览覆盖新修改、网络失败误报成功、跨数据集串写、墓碑复活 | `sync.test.ts`、`sync-edge.test.ts`、`cloud-sync.test.ts`、`cloud-client.test.ts`、`cloudAuthStore.test.ts`、`CloudBackupPanel.test.ts`、`sync.spec.ts`、`server/test/*.test.mjs` | P0 |
| M11 | AI 教练 | 本地草稿、外部 Provider 设置/同意/密钥、请求取消/超时、估算核对、建议审核与采纳、设备端推理、对话进展 | 未核对写入、过期建议覆盖、密钥泄露、迟到回复覆盖新草稿、清空数据残留上下文 | `coach-*.test.ts`、`ai-*.test.ts`、`nutrition-draft.test.ts`、`useCoachProposal.test.ts`、`ai-coach.spec.ts`、`coach-*.spec.ts`、`nutrition-estimate.spec.ts` | P1 |
| M12 | 设置、提醒与导航 | 单位 kg/lb 全页联动、主题/减少动效/训练界面设置、训练/喝水提醒与权限降级、休息通知、返回栈/边缘返回/标签滑动/深链 | 单位换算错、提醒时段/间隔非法、重复通知、返回链回错页、浮层拦截失败 | `units*.test.ts`、`reminders.test.ts`、`useReminders.test.ts`、`useBackLayer.test.ts`、`useTabSwipe.test.ts`、`useNavigation.test.ts`、`reminders.spec.ts`、`sheet-navigation.spec.ts`、`load-guidance.spec.ts`、`app-module-coverage.spec.ts`、`dashboard-visual.spec.ts` | P1 |
| M13 | PWA、离线与 Android | Service Worker 预缓存、离线冷启动、更新提示、训练中不刷新、安装图标、Android 构建/生命周期/本地通知 | 旧缓存残留、更新打断训练、离线白屏、APK 构建失败 | `pwa-offline.spec.ts`、`pwa-update.spec.ts`、`nativeAppLifecycle.test.ts`、`scripts/build-android.mjs`、`android-e2e`/`android` CI job | P1 |
| M14 | 跨模块、安全与体验 | 训练-周目标-历史-统计联动；饮食-目标-TDEE；导入/快照-计划-教练清理；XSS/配额/大字体/键盘/触控 | 单模块通过但组合状态矛盾 | `fixes-regression.test.ts`、`tombstone-stats.test.ts`、`transfer-reference.test.ts`、`visual-audit.mjs`、`visual-*.spec.ts`、`motion.spec.ts`、`app-module-coverage.spec.ts`、`app-functions.spec.ts` | P0/P2 |

## 5. 功能测试用例大纲

> 说明：ID 为本大纲用例编号；“自动化锚点”列出现有或本轮新增资产。未标自动化的条目作为发布前人工/真机检查项。

### 5.1 引导与档案（M01）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-ONB-01 | 首次启动完整引导 | 清空数据打开应用，逐步选择每周 3 次、从空白开始、确认 | 进入今日页；空计划/空历史/空体重；不把示例数据带入 | `onboarding*.spec.ts` |
| TC-ONB-02 | 保留示例数据 | 引导中保留示例 | 今日、历史、体重展示示例；示例标识可见 | `onboarding.spec.ts` |
| TC-ONB-03 | 目标/营养资料校验 | 输入异常身高/体重/目标、跳过必填 | 错误提示且不落库；可跳过非必填资料 | `onboarding-goals-cache.spec.ts` |
| TC-ONB-04 | 旧档/损坏档启动 | 构造无 onboarded、旧字段缺省、init 失败状态 | 兼容旧档；损坏档进入恢复页而非白屏；不静默清库 | `appStore-startup.test.ts` |

### 5.2 今日页（M02）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-TOD-01 | 状态一致性 | 完成/顺延/豁免/休息/未完成分别进入今日页 | 主 CTA 与计划状态一致，不重复开始已完成项目 | `today.test.ts`、`todayStatus.test.ts`、`TodayHero.test.ts` |
| TC-TOD-02 | 跨天刷新 | 午夜前停留今日页，跨天后继续操作 | 日期、计划、周进度换到新一天；旧日期数据保留 | `training-day-rollover.spec.ts` |
| TC-TOD-03 | 周目标入口 | 点击今日周目标卡 | 跳到周计划并定位当前周 | `p0-features.spec.ts` |
| TC-TOD-04 | 今日快捷记录 | 今日记录饮水/饮食/体重后返回今日 | 数值即时汇总；历史日期不套用当前目标 | `quick-record.spec.ts`、`FoodWaterCard.test.ts` |

### 5.3 周计划与周目标（M03）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-PLAN-01 | 周内顺延 | 周页选择未满足项目，改到本周另一天 | 项目日期更新、周汇总/日历同步；跨周日期被拒 | `plan.test.ts`、**E2E `app-functions.spec.ts`** |
| TC-PLAN-02 | 豁免/取消/恢复 | 依次豁免、恢复、取消、恢复并刷新 | 每次 disposition 落库；原始承诺数不变；已满足/系统取消按规则锁定 | `plan-extra.test.ts`/`week.test.ts`、**E2E `app-functions.spec.ts`** |
| TC-PLAN-03 | 后移一天/跨周选择 | 对当天或本周剩余项目后移，触发跨周提示选择减少一天/加入下周 | 先预览锁定项；不擅自搬训练债；选择结果落库 | `shift.test.ts`、`plan.test.ts` |
| TC-PLAN-04 | 最低目标调整回弹 | 调低最低目标后再逐项恢复/调整 | 只回到用户设定目标，不回到原始计划数；记录调整原因 | `plan.test.ts`、`fixes-regression.test.ts` |
| TC-PLAN-05 | 顺延后过期补做 | 项目顺延到过去日期，从训练页打开 | 显示未完成并给补做/仅加练；补做正确关联 | `trainStatus.test.ts`、`fixes-regression.test.ts` |
| TC-PLAN-06 | 周切换与预览 | 查看历史周、未来周 | 历史周按事实结算；未来周仅预览，不提前伪造完成 | `PlanView` + `week-daystate.test.ts` |

### 5.4 模板与动作库（M04）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-TPL-01 | 切换模板 | 4 天模式有已开始训练时切换另一模板 | 已开始/已完成项保留；冲突新项取消并留原因 | `templates.spec.ts`、`planSlice-safety.test.ts` |
| TC-TPL-02 | 编辑保存新版本 | 修改动作/组数/休息并保存；取消编辑 | 仅影响未来排期；取消不写入；非法日期/动作被拒 | `template.test.ts`、`templates.spec.ts` |
| TC-TPL-03 | 限期/一次性模板 | 空白用户应用单次模板；普通用户尝试应用 | 空白用户可独立使用且不循环；普通用户不动原计划 | `planSlice-safety.test.ts` |
| TC-TPL-04 | 自定义动作 | 新建自定义动作、搜索、加入训练、删除被引用动作 | 校验名称/肌群；可搜索并使用；已引用不可静默破坏历史 | `custom-exercises.test.ts`、`custom-exercises.spec.ts` |

### 5.5 训练现场（M05）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-LIVE-01 | 开练与组录入 | 从今日/计划/空白开始，填写重量次数并完成多组 | 组状态、容量、组间休息正确；非法数值拒绝 | `training.spec.ts`、`training-flow.spec.ts` |
| TC-LIVE-02 | 热身/跳过/组更正 | 完成预热组、跳过组、修改已填组 | 热身不计入工作组；跳过明确显示；修改留痕 | `tracking.test.ts`、`SessionDetail` 单测 |
| TC-LIVE-03 | 替换/加删动作/超级组 | 训练中替换动作、新增/删除动作、组超级组 | 替换不继承旧负荷；删除仅影响本次；超级组顺序与提示正确 | `supersets.test.ts`、`sessionSlice-swap.test.ts`、`supersets.spec.ts` |
| TC-LIVE-04 | 暂停/刷新/强杀恢复 | 填写部分组后刷新、关闭重开、恢复草稿 | 已保存组完整保留；未保存输入不冒充完成；可继续/放弃 | `liveDraft.test.ts`、`recovery.spec.ts` |
| TC-LIVE-05 | 结束结算 | 完成全部/部分组后结束，选择计入项 | 按完成口径计入周目标；部分/无工作组不虚假计入；可改绑 | `completion.test.ts`、`training-integrity.spec.ts` |
| TC-LIVE-06 | 休息计时与通知 | 开启休息、切后台、超时、声/震设置 | 倒计时准确，通知不重复；结束提醒可关闭 | `useRestTimer.test.ts`、`useRestNotification.test.ts` |

### 5.6 历史记录与详情（M06）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-HIST-01 | 历史列表与加载更多 | 超过 20 场历史记录点击加载 | 每次追加 20 条，显示剩余数；统计仅算有效场次 | `TrainView` + `metrics*.test.ts` |
| TC-HIST-02 | 详情更正 | 修改组负荷/次数、备注、跨周更正日期 | 重算周关联并解绑跨周 occurrence；时长/容量同步且旧数据保留 | `amend.test.ts`、`amend-edge.test.ts`、`training-integrity.spec.ts` |
| TC-HIST-03 | 删除墓碑与恢复 | 删除历史场次 → 返回历史 → 展开「已删除的训练」→ 恢复并刷新 | 删除后不计统计；已删除列表可找回；已删除详情禁用日期/分享/编辑；恢复后重回历史且状态落库 | **E2E `app-functions.spec.ts`（本轮补）** |
| TC-HIST-04 | 计入/改绑周目标 | 完成训练未计入时打开详情选择计划项 | 一个计划项最多一场有效训练满足；改绑只影响周目标不改变训练事实 | `sessionSlice` + `training-flow.spec.ts` |
| TC-HIST-05 | 补录训练 | 补记训练填组数/次数/负荷，选择自报 | 时长未知标记正确；自报不计容量/PR；非法组数拒绝 | `training-integrity.spec.ts`、`autostart-guide` 相关 |

### 5.7 饮食、饮水与营养（M07）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-FOOD-01 | 餐次记录与撤销 | 添加/编辑/删除同餐条目，再撤销删除 | 总热量/蛋白/宏量正确；同餐次撤销冲突不重复计 | `food-log.test.ts`、`foodSlice.test.ts`、`food.spec.ts` |
| TC-FOOD-02 | 自定义食物与搜索 | 新建自定义食物、搜索、选择份量、加入餐次 | 校验营养值非负；搜索大小写/中文可用；自定义可持久化 | `transfer-custom-foods.test.ts`、`food.spec.ts` |
| TC-FOOD-03 | 计划餐占位 | 按计划完成餐次后再补录实际饮食、删除占位 | 实际饮食取代占位不双算；撤销冲突提示准确 | `meal-plan.test.ts`、`foodSlice.test.ts` |
| TC-FOOD-04 | 营养目标与 TDEE | 设置宏量目标、用 TDEE 估算、核对采纳、撤销采纳 | 估算前必须核对；过期预览失效；采纳/撤销写入 `tdeeAdoption` 校验完整 | `nutrition-*.test.ts`、`adopt-tdee.test.ts`、`adopt-tdee.spec.ts` |
| TC-FOOD-05 | 过敏原与限制 | 勾选过敏原/限制，查看食物提示与餐单 | 命中明确提示；未确认限制不生成推荐；历史记录不被改写 | `allergens*.test.ts`、`allergens.spec.ts` |
| TC-FOOD-06 | 饮水目标与提醒 | 快捷/自定义喝水、调整目标、触发提醒时段 | 不超目标误导；历史日期不套当前目标；倒置/非法时段拒绝 | `water.test.ts`、`useReminders.test.ts`、`reminders.spec.ts` |

### 5.8 身体、体重与目标（M08）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-BODY-01 | 体重记录生命周期 | 新增同日覆盖、删除、5 秒撤销、同日再次新增后撤销旧记录 | 同日只保留一条；撤销返回真实结果，不误提示 | `foodSlice.test.ts`、`ProfileWeightCard.test.ts` |
| TC-BODY-02 | 先设目标后首次称重 | 空白用户设体重目标（无体重）→ 首次记体重 → 刷新 | 自动用当前最新体重补起始基线，进度立即计算而非永久缺基线 | **E2E `app-functions.spec.ts`（本轮补）**、`goals.test.ts`、`foodSlice.test.ts` |
| TC-BODY-03 | 目标校验 | 体重/力量/频率目标分别输入越界、差距过小、小数频率、非法日期 | 明确拒绝；不落库；合法目标进度方向不为负 | `goals.test.ts`、`goals.spec.ts` |
| TC-BODY-04 | 清空后重新称重 | 清空本机后目标保留、体重清空，再记一次体重 | 新体重重新成为目标基线；不恢复已删旧体重 | `appStore-import.test.ts`、`foodSlice.test.ts` |
| TC-BODY-05 | 趋势与 BMI | 多条体重记录、补旧体重、设置身高 | 补旧不改当前；曲线按日期排序；BMI/变化口径明确 | `weight.test.ts`、`trend.test.ts`、`measurements.test.ts` |

### 5.9 数据管理、备份与恢复（M09）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-DATA-01 | 导出合法性 | 导出现有状态 | JSON 结构/校验和/版本完整；导出不含 API 密钥或运行态秘密 | `transfer*.test.ts`、`data-safety.spec.ts` |
| TC-DATA-02 | 导入合并/替换 | 合法包分别合并/替换；预览后本地新增修改再确认 | 合并保留双方不冲突项；替换先备份且预览失效拒绝覆盖 | `transfer*.test.ts`、`transfer.spec.ts`、`data-safety.spec.ts` |
| TC-DATA-03 | 恶意/损坏导入 | 坏 JSON、缺字段、非法日期/目标/TDEE/自定义食物/XSS 字段 | 明确失败且现有数据不变；不执行脚本；不产生半写状态 | `transfer-safety.test.ts`、`appStore-safety.test.ts` |
| TC-DATA-04 | 自动备份与清空 | 清空本机个人日记/全部数据后检查计划与目标 | 保留档案与目标但清体重/训练；重新补齐计划；可恢复自动备份 | `appStore-import.test.ts`、`appStore-snapshot.test.ts`、`fixes-regression.test.ts` |
| TC-DATA-05 | 快照应用与多标签 | 应用外部快照、双标签页同时写入 | 快照校验/预览一致；本地保存失败不推进检查点；多标签提示重载 | `appStore-snapshot.test.ts`、`multitab.spec.ts` |

### 5.10 云同步与商业云（M10）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-SYNC-01 | 云端检查与预览 | 登录态下检查云端并确认应用 | 先拉取预览、校验哈希/版本；预览后本地改动需重新检查 | `CloudBackupPanel.test.ts`、`sync.spec.ts` |
| TC-SYNC-02 | 冲突与条件写 | 远端更新、旧 revision、412/409/428 响应 | 拒绝无条件覆盖；显示可解释冲突与副本导出；失败不报成功 | `sync-edge.test.ts`、`cloud-sync.test.ts`、`server/test/dataset.test.mjs` |
| TC-SYNC-03 | 删除不复活与隔离 | 云端清空/删除后本地同步；跨 datasetId 访问 | 墓碑语义保持、不复活已删数据；跨数据集隔离 | `tombstone-stats.test.ts`、`server/test/security.test.mjs` |
| TC-SYNC-04 | 服务端安全 | 未认证、过期 token、限流、CORS、幂等过期 | 401/403/429 与 CORS 合同一致；日志无密钥 | `server/test/auth.test.mjs` 等 8 个文件 |

### 5.11 AI 教练（M11）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-COACH-01 | 本地草稿 | 生成计划草稿、取消、再次生成 | 取消零请求/无写入；草稿不冒充已保存训练 | `coach-local-draft.spec.ts`、`ai-draft.test.ts` |
| TC-COACH-02 | 外部 Provider 设置 | 输入密钥、保存、清除、模拟写入失败 | 密钥仅本机、不回显/不进导出；保存失败不冒充成功 | `coach-provider.spec.ts`、`coach-external.spec.ts` |
| TC-COACH-03 | 请求取消/超时/迟到 | 取消设备请求、超时重试、迟到回复 | 销毁会话；迟到内容不得覆盖新草稿或写入状态 | `coach-harness.spec.ts`、`ai-client.test.ts` |
| TC-COACH-04 | 建议审核与采纳 | 修改建议目标后核对、取消、采纳 | 预览失效；只写入用户确认项；目标/计划变化后旧预览失效 | `nutrition-estimate.spec.ts`、`useCoachProposal.test.ts`、`ai-adopt.test.ts` |
| TC-COACH-05 | 数据清理联动 | 导入替换/清空后查看教练会话与缓存 | 旧会话/旧建议不残留、不跨数据集出现 | `coach-conversation.test.ts`、`appStore-import.test.ts` |

### 5.12 设置、提醒与导航（M12）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-SET-01 | 单位切换 | 在 kg/lb 间切换，查看训练录入/历史/容量/体重 | 换算一致，落库仍以克/千克标准单位 | `units*.test.ts`、`useLoadUnit` |
| TC-SET-02 | 提醒配置 | 修改工作/喝水开关、时间、间隔、权限拒绝 | 非法值拒绝；权限降级不影响主流程；去重不重复通知 | `reminders.test.ts`、`useReminders.test.ts`、`reminders.spec.ts` |
| TC-SET-03 | 主题与动效 | 切换主题、减少动效、训练界面设置 | 样式与动效偏好持久化；不丢数据 | `theme.test.ts`、`useWorkoutSurface.test.ts`、`motion.spec.ts` |
| TC-SET-04 | 返回栈与导航 | 详情/编辑/录制浮层返回，边缘滑动、标签滑动、深链刷新 | 返回逐层关闭不丢上下文；无残留浮层拦截；深链打开正确页面 | `useBackLayer.test.ts`、`navigation.test.ts`、`sheet-navigation.spec.ts` |

### 5.13 PWA、离线与平台（M13）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-PLAT-01 | 离线冷启动 | 首次打开安装 SW 后断网刷新/重开 | 应用壳与已缓存视图可用，记录仍写本地 | `pwa-offline.spec.ts` |
| TC-PLAT-02 | 版本更新 | 新构建部署后打开，训练中触发更新 | 提示更新；训练中不强刷；更新后旧状态仍可读 | `pwa-update.spec.ts` |
| TC-PLAT-03 | Android 出包/生命周期 | `build-android.mjs` 构建，前后台切换/锁屏/杀进程 | 构建成功；恢复后草稿/计时/提醒正确 | `nativeAppLifecycle.test.ts`、CI Android job、真机清单 |
| TC-PLAT-04 | 真机安装升级 | 覆盖安装旧版本 APK，保留数据；检查备份排除 | 本地数据保留；备份规则不把敏感数据带上云 | 人工 + 构建脚本检查 |

### 5.14 跨模块、安全、可访问性与性能（M14）

| 用例 ID | 场景 | 步骤/输入 | 期望 | 自动化锚点 |
|---|---|---|---|---|
| TC-X-01 | 训练→周目标→历史 | 完成/补做/删除/恢复训练，观察周页、今日、历史统计 | 三处使用同一口径，删除不计入、恢复重新计入且不双计 | `training-integrity.spec.ts`、`tombstone-stats.test.ts`、`fixes-regression.test.ts` |
| TC-X-02 | 饮食→目标→TDEE | 改体重/饮食/目标后检查 TDEE 与宏量建议 | 估算输入与预览失效逻辑一致；历史数据不被重写 | `adaptive-tdee.test.ts`、`adopt-tdee.test.ts` |
| TC-X-03 | 导入/恢复→计划→教练 | 替换导入、应用云快照、清空本机后检查排期/周目标/教练 | 计划自动补齐、周目标归一化、旧教练会话清理 | `fixes-regression.test.ts`、`appStore-import.test.ts`、`appStore-snapshot.test.ts` |
| TC-X-04 | 安全输入渲染 | 食物名/备注/自定义动作/导入 label 注入 `<script>`/`<img onerror>` | 纯文本渲染、0 执行、导出保留原始文本不破坏结构 | `transfer-safety.test.ts`、`visual`/E2E 安全夹具 |
| TC-X-05 | 本地存储异常 | 模拟 IndexedDB/localStorage 写入失败、配额满 | 错误可见、可重试，不虚假提示成功或覆盖旧状态 | `appStore-safety.test.ts`、`persistLifecycle.test.ts` |
| TC-X-06 | 可访问性与视觉 | 大字体/键盘 Tab/读屏名称/减少动效/触控目标尺寸 | 0 严重可访问性问题；无横向溢出/遮挡；触控项满足最低尺寸 | `visual-audit.mjs`、`visual-*.spec.ts`、`motion.spec.ts` |
| TC-X-07 | 性能容量 | 大数据快照（多年训练/饮食/体重）导出、查询、启动 | 在既定预算内完成，无内存峰值/超时问题 | `snapshot-size.test.ts`、`synthetic-cycle.test.ts` |

## 6. 跨模块交互专项（发布前必测）

1. **训练完成与周目标**：计划开练 → 记录部分/全部组 → 结束 → 周目标完成数、今日状态、历史记录、日历徽标一致；删除/恢复后统计回滚且不重复计入。
2. **改日期/导入/快照与计划推进**：恢复备份、导入替换、应用云端快照后，当前周及未来 4 周排期与周目标立即补齐；不出现空计划或旧模板幽灵排期。
3. **模板切换与现场数据**：已有进行中训练时切模板，已开练项不被取消；新模板同日冲突项取消且注明原因；已取消项按规则不可误恢复。
4. **饮食/体重/目标/热量**：先设体重目标后首次称重能计算进度；清空后首次称重重新建立基线；TDEE 采纳/撤销与营养目标不互相覆盖。
5. **饮食撤销与计划餐**：删除按计划占位后补录实际饮食，撤销旧占位被拒绝且提示真实结果；不出现同餐双算。
6. **云同步与本地新写**：云端预览后本地新增记录，必须失效并要求重新检查；写入本地失败不得推进云端检查点。
7. **数据替换与教练**：导入替换/清空后旧教练会话、草稿、缓存不残留；Provider 密钥不被导出。
8. **提醒与训练现场**：修改提醒/单位/训练界面设置后，休息计时、通知、录入单位在训练中保持一致。
9. **跨天/跨周**：跨午夜完成训练的时长与业务日正确；历史跨周改日期解除原周关联并重算两周。
10. **多标签/离线/更新**：双标签页写入提示重载；离线冷启动可用；训练中更新不强刷。

## 7. 本轮补充的测试与发现

### 7.1 发现的功能缺口与体验问题（已修复并补 E2E）

- **问题 1**：训练详情删除一场历史记录后提示“可在已删除里恢复”，数据也保留墓碑；但训练页历史里没有任何“已删除”列表入口，用户一旦离开详情页就无法找回。
- **修复 1**：`TrainView.vue` 历史页新增折叠的“已删除的训练（n）”区域，展开后可打开墓碑记录详情并恢复；`SessionDetailView.vue` 同步明确提示路径。
- **问题 2**：打开全屏详情/编辑器时 `App.vue` 会卸载整个 `stage`，从「训练 → 历史」进入一场训练详情后返回会被重置回「计划」分段，用户需要重新点一次「历史」。
- **修复 2**：`TrainView.vue` 仅在因全屏浮层（会话详情/模板编辑/录制）被卸载时记住当前分段，返回后恢复并立即清空；普通切标签或跨天重挂仍回到默认计划页。
- **问题 3**：多视口视觉审计发现周历 7 天日期按钮在 360px 视口仅 39×73、390px 仅约 43×73，低于 44px 触控宽度下限。
- **修复 3**：`TodayWeek.vue` 在 ≤400px / ≤375px 收紧卡片内边距与列间距，保证 360px 起每格 ≥44px；≤359px 改为 4+3 两行排版，不牺牲点击面积也不撑破页面或产生容器内横向溢出。
- **回归保护**：`e2e/app-functions.spec.ts` 覆盖 `TC-HIST-03` 删除→返回保持历史→展开已删除→详情无“更正日期”→恢复→重回历史且统计恢复；`e2e/dashboard-visual.spec.ts` 增加 360px 视口并对 320/360/390/430/1024 全部断言 7 个日期按钮宽度 ≥44px。

### 7.2 本轮新增端到端用例（`e2e/app-functions.spec.ts`、`e2e/app-module-coverage.spec.ts`）

| 用例 | 覆盖模块/编号 | 关键断言 |
|---|---|---|
| 周计划操作 | M03 · `TC-PLAN-01/02` | 顺延到周内日期、豁免/恢复、取消/恢复全部走真实 UI；IndexedDB 状态落库；刷新后保持；周目标原始承诺数不变 |
| 历史删除与恢复 | M06 · `TC-HIST-03` | 删除后墓碑存在、已删除详情隐藏更正日期、返回保持「历史」分段、历史页可展开找回、恢复后回到历史列表与统计 |
| 体重目标基线 | M08 · `TC-BODY-02` | 空白用户引导 → 设体重目标（无体重，进度提示缺少记录）→ 首次记体重 72kg → 基线自动写为 72000g，进度显示“还差 2.0 kg”，刷新后保持 |
| 体重全生命周期与 BMI | M08 · `TC-BODY-01/03` | 空白用户填身高 175 → 记体重 72.5 显示 BMI 23.7 与标准区间 → 同日覆盖为 71.0 不新增第二条 → 删除后 toast 撤销恢复 → 刷新后当前体重与 BMI 保持 |
| 主题偏好 | M12 · `TC-SET-03` | 深色/浅色显式切换即时生效并写入设备偏好、刷新保留、不混入业务快照；跟随系统时随 `prefers-color-scheme` 变化 |
| 重量单位跨页联动 | M12/M14 · `TC-SET-01` | 教练页切 lb 后 PR/容量换算、训练历史摘要与详情摘要、刷新后保持一致，并可切回 kg |
| 训练详情单组更正与备注 | M06 · `TC-HIST-02/04` | 更正工作组的重量/次数（排除热身组）→ 状态落库且显示“已更正”/容量更新；备注失焦保存；刷新重开详情仍保留 |
| 模板复制与切换 | M04 · `TC-TPL-01/02` | 复制内置模板生成独立副本与全新训练日 ID；取消编辑不丢副本；选择副本后生效、卡片高亮并跨刷新保留 |
| 最低目标调整与联动 | M02/M03 · `TC-PLAN-04` | 周页调低最低目标并填写原因 → 原始承诺数不变、adjustments 记录原因/调整前后值 → 今日页周进度同步显示 `/ 1 项达成`，刷新保持 |

### 7.3 已有测试对本轮大纲的覆盖

- 领域/Store/组合式单测：133 个文件、1723 个用例（基线 commit `4d41789`），覆盖 M01–M12 的规则与状态机及 M14 安全/数据校验。
- E2E：原有 221 个用例 + 本轮新增 10 个（`app-functions` 3、`app-module-coverage` 6、`dashboard-visual` 新增 360px 视口 1）= 231 个；覆盖真实浏览器构建产物的主流程、PWA、视觉与跨模块。
- 服务端：73 个用例覆盖认证、CORS、数据集、幂等、限流与安全。

### 7.4 模块覆盖核对（14/14 已覆盖）

| 模块 | 主要 E2E 覆盖 | 规则/组件层覆盖 | 结论 |
|---|---|---|---|
| M01 首次引导与档案 | `onboarding*.spec.ts`、`app-functions.spec.ts` | `appStore-startup.test.ts`、`onboarding-goals-cache.spec.ts` | 已覆盖 |
| M02 今日页 | `training-day-rollover.spec.ts`、`p0-features.spec.ts`、`app-module-coverage.spec.ts` | `today*.test.ts`、`TodayHero.test.ts` | 已覆盖 |
| M03 周计划与周目标 | `week-goal.spec.ts`、`app-functions.spec.ts`、`app-module-coverage.spec.ts` | `plan*.test.ts`、`week*.test.ts`、`trainStatus.test.ts` | 已覆盖 |
| M04 模板与动作库 | `templates.spec.ts`、`custom-exercises.spec.ts`、`app-module-coverage.spec.ts` | `template.test.ts`、`custom-exercises.test.ts`、`planSlice-safety.test.ts` | 已覆盖 |
| M05 训练现场 | `training*.spec.ts`、`training-flow.spec.ts`、`recovery.spec.ts`、`supersets.spec.ts` | `liveDraft.test.ts`、`useRestTimer.test.ts`、`useWorkoutSurface.test.ts` | 已覆盖 |
| M06 历史与详情 | `training-integrity.spec.ts`、`app-functions.spec.ts`、`app-module-coverage.spec.ts` | `amend*.test.ts`、`sessionSlice*.test.ts` | 已覆盖 |
| M07 饮食饮水营养 | `food.spec.ts`、`quick-record.spec.ts`、`adopt-tdee.spec.ts`、`allergens.spec.ts`、`nutrition-estimate.spec.ts` | `food-log.test.ts`、`meal-plan.test.ts`、`nutrition-*.test.ts`、`water.test.ts` | 已覆盖 |
| M08 身体体重目标 | `goals.spec.ts`、`app-functions.spec.ts`、`app-module-coverage.spec.ts` | `goals.test.ts`、`weight.test.ts`、`trend.test.ts`、`ProfileWeightCard.test.ts` | 已覆盖 |
| M09 数据备份恢复 | `data-safety.spec.ts`、`transfer.spec.ts`、`multitab.spec.ts`、`record-roundtrip.spec.ts` | `transfer*.test.ts`、`snapshot*.test.ts`、`persistLifecycle.test.ts` | 已覆盖 |
| M10 云同步与商业云 | `sync.spec.ts`、`data-safety.spec.ts` | `sync*.test.ts`、`cloud-*.test.ts`、`CloudBackupPanel.test.ts`、`server/test/*.test.mjs` | 已覆盖 |
| M11 AI 教练 | `ai-coach.spec.ts`、`coach-*.spec.ts`、`nutrition-estimate.spec.ts` | `coach-*.test.ts`、`ai-*.test.ts`、`useCoachProposal.test.ts` | 已覆盖 |
| M12 设置提醒导航 | `reminders.spec.ts`、`sheet-navigation.spec.ts`、`load-guidance.spec.ts`、`dashboard-visual.spec.ts`、`app-module-coverage.spec.ts` | `units*.test.ts`、`reminders.test.ts`、`useBackLayer.test.ts`、`useNavigation.test.ts` | 已覆盖 |
| M13 PWA 与 Android | `pwa-offline.spec.ts`、`pwa-update.spec.ts` | `nativeAppLifecycle.test.ts`、`android-e2e`/`android` CI job | 已覆盖 |
| M14 跨模块与安全体验 | `fixes-round2.spec.ts`、`video*.spec.ts`、`visual-audit.mjs`、`motion.spec.ts`、`app-module-coverage.spec.ts` | `fixes-regression.test.ts`、`tombstone-stats.test.ts`、`transfer-reference.test.ts` | 已覆盖 |

## 8. 自动化执行策略与回归门禁

| 阶段 | 执行范围 | 通过标准 |
|---|---|---|
| 本地提交前 | `typecheck` + 相关单元测试 | 0 失败 |
| 合并/推送前 | `typecheck`、`typecheck:e2e`、`test`、`test:server`、`build`、定向 E2E | 全通过；新增缺陷有回归用例 |
| CI 主门禁 | `.github/workflows/verify.yml`：静态检查与单元测试 / 端到端 / Android 出包 | 3 个 job 全部 Success |
| 发布前 | 全量 E2E + 视觉审计 + 真机清单（安装/升级/离线/后台/锁屏/通知）+ 导入恢复演练 | 0 P0/P1；视觉 0 致命；真机清单签核 |

补充：涉及领域规则、数据格式、导入校验的改动，优先补 `src/domain/*.test.ts` 与 `src/store/*.test.ts`；涉及页面入口、跨页状态、持久化后的刷新行为，补 `e2e/*.spec.ts` 并固定时钟与干净数据。

## 9. 尚未自动化、需人工/真机确认的清单

- 真机 Android（不同厂商/系统）安装与覆盖升级数据保留。
- 锁屏/切后台/杀进程后训练草稿、休息通知与本地提醒恢复。
- PWA 安装图标、离线冷启动在真实网络切换/弱网下的表现。
- 系统通知权限拒绝/仅静音/省电策略拦截时的降级文案与操作路径。
- 读屏（TalkBack/VoiceOver）顺序、键盘 Tab 焦点与超长食物名/备注换行。
- 真实云服务部署下的跨设备冲突、旧版本客户端兼容与清远端不复活演练。
- 大数据量（多年训练/饮食/体重）真机冷启动与滚动性能。

## 10. 本轮执行记录

| 项 | 结果 |
|---|---|
| 日期 | 2026-12-25 |
| 新增/修改测试 | `e2e/app-functions.spec.ts`（3 个功能 E2E 用例）；`e2e/app-module-coverage.spec.ts`（补充 6 个 E2E：体重全生命周期/BMI、主题偏好、单位跨页联动、详情单组更正与备注、模板复制切换、最低目标调整联动）；`e2e/dashboard-visual.spec.ts`（新增 360px 视口并对 5 个视口断言周历日期按钮 ≥44px）；同步修复训练历史删除找回、浮层返回保持历史分段、周历触控宽度 |
| 定向 E2E | `app-functions`、`dashboard-visual`、`training-flow` 修复后共 13 passed；`app-module-coverage.spec.ts` 6 passed（含刷新后持久化与单位/目标跨页联动断言） |
| 全量单元/类型/服务端/构建 | `typecheck`、`typecheck:e2e`、`test`（133 文件 / 1723 用例）、`test:server`（73 用例）、`build` 全部通过 |
| 全量 E2E | 本地全量 224 passed 后仅 320px 容器内溢出 1 条失败，改为 4+3 两行后受影响 13 条全通过；最终 231 用例由 CI 全量验证 |
| 视觉审计 | `node scripts/visual-audit.mjs`：致命 0，观察 0（周历触控宽度修复并新增 360px/390px 回归断言） |