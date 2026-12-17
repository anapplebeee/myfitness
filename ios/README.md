# MyFit · iOS 原生工程

这是 Capacitor 8.5.3 的原生工程，[CapApp-SPM](App/CapApp-SPM/README.md)由工具维护依赖，不是网页模拟的灵动岛。目标为 iOS 16.2+；需要 Node 22+、Mac 和 Xcode 26+。**无签名模拟器编译已过；签名、安装、App Group 运行、真机与上架尚未验证。**

## 用户体验与边界

1. 在具备所需权限的原生构建内，打开「我的」，找到「提醒与饮水」下方的「训练时的系统显示」，分别开启「训练实时活动」「桌面小组件显示训练进度」。默认关闭；通知权限不代替实时活动授权。把 MyFit 从系统小组件库添加到主屏幕。
2. 只有处于未结束的训练录制页时才投影工作组和休息信息。系统允许时，实时活动可在锁屏显示；带灵动岛的 iPhone 才会展示紧凑、最小和展开布局。桌面小组件支持小号和中号，展示工作组数及休息结束时刻。轻点从系统入口回到 App，不使用鉴权参数或自定义 URL。
3. 离开录制页、完成或放弃训练、关闭对应开关时请求清除显示；不要求先重新授权。未开启时，小组件仅保留打开 App 的入口。iOS 控制刷新和展示时机，不保证小组件即时重绘。应用挂起后，实时活动倒计时停在零，不会倒着增加；它不承担到时提醒，提醒另由应用设置。
4. 没有可用的共享容器时禁用小组件设置，实时活动独立运行。未授权实时活动时，可单独启用小组件。iPad 仅在 iPadOS 17+ 声明实时活动；无灵动岛设备不会模拟假岛。

## 工程与隐私

- `App`（`app.lianji.fit`）通过 `WorkoutBridgeViewController.capacitorDidLoad` 注册 `WorkoutSurface`；`Main.storyboard` 与 `SceneDelegate` 使用同一入口。共享 Web 端必须同时包含 `src/composables/useWorkoutSurface.ts` 并在启动时安装。该原生提交单独存在时，不会凭空生成 Web 设置入口。
- `WorkoutWidget`（`app.lianji.fit.WorkoutWidget`）是宿主依赖并嵌入 `App.app/PlugIns/WorkoutWidget.appex`。同一 `WidgetBundle` 包含主屏幕组件和实时活动；后者使用 `ActivityContent` / `Activity.request(attributes:content:pushType:)`，故最低系统版本为 16.2。实时活动仅本地更新，无推送令牌或后台常驻服务。
- `getStatus()` 返回 `statusSupported / statusAllowed / widgetSupported`；`sync({active, completedSets, totalSets, restEndsAtMs, showStatus, showWidget})` 全量覆盖，以 Unix 毫秒传休息截止时间，0 表示不在休息。系统侧串行执行，前台才新建活动；主动划掉后，在当前连续显示期间不重复创建。
- 两个 target 用 `group.app.lianji.fit.workout`。开启小组件才在该组中原子写入一份受文件保护的 JSON（记录时间、工作组数、可选休息截止时间），不写入名称、训练 ID、重量、体征、密钥或主数据库。停用或离开录制页时移除文件；异常退出后文件可能保留至下次同步，90 分钟后不再展示其数据。时间线提前提供休息结束和失效条目；实时活动过期显示中性入口，失效并不等于 iOS 结束了该活动。
- 签名测试前，开发者需给两个 target 选择同一团队并配置同一个已登记 App Group。仓库未指定 Team、配置描述文件或签名身份。若更换包名，一起改 `capacitor.config.ts`、两个 target 的 bundle ID、两份 entitlements、`WorkoutWidgetStore.group`，再重新同步。不要将开发凭据提交到仓库。

## 构建与验证

从仓库根目录执行，已有原生工程，**不要重新执行 `cap add ios`**。先安装 iOS Simulator SDK；首次编译需要联网解析 SPM。

```bash
npm ci --ignore-scripts
npm run ios:check
```

该命令先执行 `npm run ios:sync`（类型检查、生产构建、`cap sync ios`），再执行 `ios/check.sh`：验证两份 scheme、源文件归属、组权限、目标依赖和 Web 资源，跑纯 Foundation 逻辑测试，按顺序构建扩展和宿主，并核验产物内的扩展和 plist。只构建无签名模拟器包，不登录、归档、安装或上传。仅要更新 Web 资源时使用 `npm run ios:sync`。同步后也可在 Mac 用下列等价命令分别排查构建：

```bash
xcodebuild -project ios/App/App.xcodeproj -scheme WorkoutWidget \
  -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$PWD/ios/App/build/DerivedData" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY='' build
xcodebuild -project ios/App/App.xcodeproj -scheme App \
  -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$PWD/ios/App/build/DerivedData" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY='' build
```

非 Mac 上，先运行 `npm run ios:sync`，在临时 Python 虚拟环境安装 `openstep-parser==2.0.3` 后可运行 `python3 ios/Tests/check_project.py --require-web`。若有 Swift 编译器，可独立运行以下检查。它们不链接 Apple SDK，**不能替代上面的两次构建**。

```bash
swiftc -parse ios/App/Shared/*.swift ios/App/App/*.swift
swiftc -parse -application-extension ios/App/Shared/*.swift ios/App/WorkoutWidget/*.swift
swiftc -swift-version 5 -warnings-as-errors ios/App/Shared/WorkoutSurface.swift ios/Tests/main.swift -o /tmp/MyFitWorkoutTests
/tmp/MyFitWorkoutTests
```

### 现有编译证据

[Actions 候选验证](https://github.com/anapplebeee/myfitness/actions/runs/50003784356)对提交 `816a301e47e7f81017bd11c84d71afe8efd4e20a`（代码树 `daf04503b0563891dff8fb9973edaa21afc7a7d9`）在 `macos-26` 上运行 `npm run ios:check`：`WorkoutWidget` 与 `App` 两个 scheme 的无签名模拟器编译和同步再生成检查都通过。对应[工作流](../.github/workflows/ios-unsigned.yml)只在候选分支自动运行，主分支可手动触发。编译没有启动模拟器安装应用，没有签名、登录、部署或上传；App Group 权限、系统授权、锁屏、灵动岛、小组件刷新等须按下列清单实测。

## 原生验收清单

- 用 Xcode 打开 `ios/App/App.xcodeproj`，选择 `App`。分别选带灵动岛和不带灵动岛的机型，确认中文冷启动、首屏和「训练时的系统显示」入口。无签名编译不证明 App Group、签名或系统授权可用；这些须用有相应权限的构建验证。
- 默认关闭无进度泄露。开启任一开关不得顺带开启另一个。录制包含热身组和工作组的训练，核对计数与录制页一致；修改备注或重量不应进入系统显示。开始、延长、跳过休息，并锁屏观察倒计时归零和小组件时间。
- 逐一验证撤权、手动划掉活动、回前台、离开录制、终止训练、切换开关、快速连续完成组：不应出现重复活动，停止后不遗留组数。重启后核对旧活动收尾；模拟过期或损坏的快照时只显示中性入口。
- 记录 Xcode、运行系统版本、机型、两个 scheme 的退出码及真机截图。未经此项验收不要把该功能标为已发布。

依据：[Capacitor 8 iOS 环境](https://capacitorjs.com/docs/v8/ios)、[自定义原生桥](https://capacitorjs.com/docs/v8/ios/custom-code)、[Swift Package Manager](https://capacitorjs.com/docs/v8/ios/spm)、[Apple 实时活动](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities)、[小组件扩展](https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension)、[刷新预算](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date)、[App Groups](https://developer.apple.com/documentation/xcode/configuring-app-groups)。
