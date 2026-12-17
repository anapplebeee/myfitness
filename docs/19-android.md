# Android 打包链路

日期：2026-10-25；对应阶段审核 P0 发现「Android 链路完全断开」。

**当前：CI 可生成调试 APK，正式发布与两厂商最新版本真机验收均未完成。** [verify #63](https://github.com/anapplebeee/myfitness/actions/runs/49746246469) 对开发预览代码 `8b0fe4d` 通过了静态/单测、Chromium 和 Android 出包，产出调试 APK；不是实机或商店验收。§0–2 与 §8 是 2026-10 历史构建/模拟器记录，不代表现在的包名、版本或验证状态。

## 0. 修复前的事实

| 检查项 | 状态 |
|---|---|
| `package.json` 有 `@capacitor/*` | **无** |
| `capacitor.config.json` 的 `webDir` | `www`，**目录不存在** |
| 实际构建产物 | `dist` |
| `android/app/src/main/assets/public` | **不存在** |
| 45 个 android 文件被 Git 跟踪 | **从未成功构建过** |

## 1. 修复过程（含两次真实编译失败）

### 1.1 配置修复

| 项 | 修复 |
|---|---|
| 依赖 | 安装 `@capacitor/core`、`@capacitor/android`、`@capacitor/cli`（8.5.3） |
| `webDir` | `www` → **`dist`** |
| 背景色 | `#f2f5f2`（旧绿）→ **`#F2F0EA`** |
| 调试开关 | `webContentsDebuggingEnabled: false` |
| 资产同步 | `npx cap sync android` 成功 |

### 1.2 第一次编译失败：Kotlin 重复类

```
Duplicate class kotlin.io.path.PathsKt found in modules
  kotlin-stdlib-1.8.22.jar
  kotlin-stdlib-jdk7-1.6.21.jar
```

原因：Capacitor 8 依赖 `kotlin-stdlib:1.8.22`，而 Cordova 插件模块拉入 `kotlin-stdlib-jdk7/jdk8:1.6.21`。Kotlin 1.8 起 jdk7/jdk8 已并入主 stdlib，两者同时存在即重复类。

**第一次处置（不彻底）**：移除 `capacitor-cordova-android-plugins` 模块。本项目没有 Cordova 插件，模块本可不要。但编译仍失败——1.6.21 来自其他传递依赖。

**最终处置**：在根 `build.gradle` 强制对齐：

```groovy
configurations.all {
    resolutionStrategy {
        force 'org.jetbrains.kotlin:kotlin-stdlib:1.8.22'
        force 'org.jetbrains.kotlin:kotlin-stdlib-jdk7:1.8.22'
        force 'org.jetbrains.kotlin:kotlin-stdlib-jdk8:1.8.22'
        force 'org.jetbrains.kotlin:kotlin-stdlib-common:1.8.22'
    }
}
```

**为什么不降主 stdlib**：降级会与 Capacitor 8 不兼容。把 jdk7/jdk8 拉到 1.8.22（该版本是空壳 POM）才是正确方向。

### 1.3 编译成功

```
BUILD SUCCESSFUL in 1m 42s
59 actionable tasks: 21 executed, 38 up-to-date
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`，**3.99 MB**。

## 2. 历史 APK 校验结果（18/18）

`node scripts/build-android.mjs`：

| 项 | 结果 |
|---|---|
| JDK 可用 | PASS — Temurin 21.0.12 |
| Android SDK 可用 | PASS — `%LOCALAPPDATA%\Android\Sdk` |
| SDK platform | PASS — android-35 |
| build-tools | PASS — 34.0.0, 35.0.0 |
| `local.properties` | PASS |
| cap sync | PASS |
| gradle assembleDebug | PASS |
| APK 已生成 | PASS — app-debug.apk |
| APK 大小 | PASS — 3.99 MB |
| APK 含前端 index.html | PASS |
| APK 含打包 JS | PASS |
| APK 含 manifest | PASS |
| 包名 | PASS — `com.tieguan.fit` |
| 应用名 | PASS — 铁馆 |
| targetSdk | PASS — 35 |
| minSdk | PASS — 23 |
| allowBackup 为 false（AC-C09） | PASS |
| 备份排除规则已配置 | PASS |

**APK 内确实包含前端产物**（`assets/public/assets/index-*.js`、`index.html`、icons、manifest），不是空壳。

## 3. 两个脚本的分工

| 脚本 | 需要 JDK/SDK | 作用 |
|---|---|---|
| `npm run android:check` | 否 | 检查 Gradle、配置与已同步资产；未构建/未同步的工作区会缺少产物，不能当成出包结果 |
| `npm run android:build` | 是 | 真编译 + APK 内容校验 |

静态检查防的是配置错误；只有真编译能证明"能出包"。两者都要有。

## 4. 环境前置

| 组件 | 版本 | 来源 |
|---|---|---|
| JDK | Java 21（CI 用 Temurin） | 指向可用的 JDK；不要求历史补丁版本 |
| Android cmdline-tools 与 Platform Tools | SDK Manager 安装 | [Android SDK 工具](https://developer.android.com/tools/adb) |
| platform | android-35 | sdkmanager |
| build-tools | 35.0.0 | sdkmanager |
| Gradle | 8.11.1（wrapper） | 自动下载 |
| AGP | 8.7.2 | 工程配置 |

本项目的 Capacitor 8 构建使用 Java 21。Android SDK 应能通过 `ANDROID_SDK_ROOT` 或 `ANDROID_HOME` 找到。

```bash
npm ci --ignore-scripts
npm run android:build
```

当前应用 ID 为 `app.lianji.fit`，最低 API 23，target/compile API 35。以 `android/variables.gradle`、`android/app/build.gradle` 和 `capacitor.config.ts` 为准。调试 APK 位于 `android/app/build/outputs/apk/debug/`；未配置本地固定签名时使用默认调试证书，不保证覆盖已有安装。

## 5. CI

`.github/workflows/verify.yml` 新增 `android` job：

```
needs: unit
→ setup-java 21（temurin）
→ 查找 Runner 预装的 Android SDK，写 local.properties
→ node scripts/build-android.mjs
→ 上传 app-debug-apk（调试 APK，不发布、不安装真机）
```

## 6. 当前边界

| 项 | 现状 |
|---|---|
| 实体设备 | [2026-10 单机历史记录](qa/2026-10-29-android-real-device.md)不覆盖当前版本。尚无当前提交的两厂商完整安装、升级、数据恢复和真机帧耗验收。 |
| 调试与发布签名 | 默认系统调试证书或本地稳定调试签名；正式发布签名独立配置。私钥与口令不能进仓库。不同签名不可覆盖同包名安装，先核实并导出数据。 |
| 系统备份 | Manifest 设置 `allowBackup=false` 及备份排除规则；静态配置不能替代目标设备恢复验证。 |
| 运行与提醒 | 返回键先关浮层、再退路由、最后最小化。安全区、键盘、权限下的后台提醒、状态通知、小组件及实际恢复需真机验证。 |

## 训练进度通知和桌面小组件

1. 从「我的 → 提醒与饮水」检查通知权限。需要状态栏时先点「开启通知」，再开启「训练时的系统显示 → 状态栏训练进度」。该状态通知要求 Android 8.0/API 26 或更新，以及系统和「训练进度与休息计时」通知类别允许；Android 13/API 33 起另检查运行时通知权限。App 不会在开练或开始休息时请求原生权限。
2. 在支持 AppWidget 的桌面长按空白处，手动添加「MyFit 训练」。通过应用中独立的「桌面小组件显示训练进度」开启展示。不授权通知也能使用小组件；不启用进度时，小组件只是打开 App 的入口。桌面刷新由系统管理，不保证逐秒显示，休息中展示结束时间。
3. 两项默认关闭、配置仅在设备上。只在记录页有进行中的场次时投影工作组进度和有效的休息结束时间，不传名称、重量、备注或 ID。离开录制页、完成、放弃或关开关时清除进度并恢复入口。锁屏隐藏是状态通知的设置；小组件本来就在主屏幕上。

[原生插件](../android/app/src/main/java/app/lianji/fit/WorkoutSurfacePlugin.java)发一条可替换的静音状态通知（`9102`），休息时用系统倒计时；到点超时，App 活跃时再同步进度。休息结束提醒（`9101`）和每日提醒独立调度。应用进程不活跃时，刷新与清理由系统调度，不保证准点；状态过期窗口最长 90 分钟，小组件刷新不唤醒设备、不是精确闹钟，不保证进程被杀后仍显示实时进度。没有额外的服务器或常驻后台服务。网页不显示原生控件。

### Android 16 实时更新（状态栏胶囊）

- 在原有「状态栏训练进度」开关下启用。录制时 Android API 36+ 若允许 [Live Updates](https://developer.android.com/develop/ui/views/notifications/live-update)，App 请求将同一条通知提升为系统实时更新。支持的系统可以在胶囊里显示休息倒计时；未休息时可显示简短组数或图标。胶囊位置、显示与否、排版由系统和手机厂商决定，不模拟 iPhone 灵动岛，不申请悬浮窗、无障碍或额外运行时权限。
- 应用先检查原有通知权限、类别重要性和系统是否允许提升。声明的 `POST_PROMOTED_NOTIFICATIONS` 是非运行时权限，不代替 Android 13+ 的 `POST_NOTIFICATIONS`。旧版本、系统不允许提升、渠道级别过低或厂商不展示胶囊时，保留同一条普通训练通知；如果连通知都被关闭，则不显示。可从设置页打开系统的实时更新选项（如手机提供）。
- 休息加减或跳过时更新现有状态。退出录制、结束、放弃、关闭开关时取消。用户手动移除实时更新后，本次录制不重发；系统在休息到点移除通知，不视为用户移除。进度通知继续设为锁屏隐藏，不增加个人数据。

该实现的开发核验包括 Web 侧 [状态投影与并发清理](../src/composables/useWorkoutSurface.test.ts)、[休息结束提醒](../src/composables/useRestNotification.test.ts)、AAPT2 API 35 资源编译和链接、Java 21 编译原生源码，以及[快照范围 JVM 测试](../android/app/src/test/java/app/lianji/fit/WorkoutSnapshotTest.java)。这些专项验证不是当前版本的 Gradle 打包、签名、系统通知或桌面真机通过。验收按[设备清单](20-android-device-testing.md#训练进度通知和小组件验收)单独记录。

## 7. 返回键与浮层

**问题**：应用用 hash 路由。打开底部面板后按返回键，WebView 执行 `history.back()`，
hash 一变就换了页面，面板随视图卸载——用户看到的是"跳到别的页面"，而不是关掉面板。

**更严重的一层（模拟器实测发现）**：Capacitor 的 Activity **默认完全不拦截返回键**，
按下返回直接 `finish()`——有面板打开时也是整个应用退出，用户会以为数据丢了。

**做法**：

- 原生侧：`@capacitor/app` 的 `backButton` 事件（`src/App.vue`），拿回决定权；
- 顺序：先关最上层浮层 → 再退路由 → 都没有才 `minimizeApp()`（符合安卓"返回回桌面"的习惯）；
- Web 侧：`src/composables/useBackLayer.ts` 在 history 里压**同 URL 哨兵条目**，
  返回先消费哨兵 → 触发 `popstate`（不是 `hashchange`）→ 关掉最上层浮层；
- 组件自己关闭（点 ✕）时反向退掉哨兵，不留历史垃圾；
- 配套 `useEdgeSwipeBack` 提供应用内边缘滑动返回，覆盖 iOS 独立 PWA 等没有系统手势的场景。

回归用例：`e2e/fixes-round2.spec.ts` 的「返回键与浮层」两条（浏览器），
以及模拟器手工验收（Android 15 / Pixel 7，KEYCODE_BACK 真实按键）。

## 8. 模拟器验收（2026-10-26）

工具链补齐后在本机跑通了无头模拟器：Android 15（API 35）`google_apis/x86_64`，
AVD `tieguan`（Pixel 7，1080×2400 / 420dpi），WHPX 硬件加速，48 秒冷启动。

驱动方式：`adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>` +
原生 CDP（Playwright 的 `connectOverCDP` 不支持 WebView 的上下文管理），
返回键用 `adb shell input keyevent 4`。

这次是模拟器，不是实体设备。历史验证确认相关改动在模拟 WebView 中生效，并发现了原生返回键行为问题。

## 9. 结论

可构建调试 APK。自动出包、浏览器 E2E、历史模拟器和单台旧构建真机记录各自有证据边界；不能据此判定当前版本的两厂商 G3 门禁已通过或能安全升级任何旧安装。见[当前验收](12-v1-acceptance.md)和[实机步骤](20-android-device-testing.md)。
