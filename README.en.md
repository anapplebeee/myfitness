# MyFit

MyFit is a local-first workout and nutrition log with a Chinese-language interface. Log workouts set by set and meals as you eat them. No account or AI key is required.

[简体中文](README.md) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Architecture](#architecture) · [Docs](docs/README.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

**Status: development preview, available to self-host.** Release acceptance is not complete. There is no official production cloud service. Compatibility with any given model, arbitrary Chinese input and full Android device validation are not established.

| Feature | What you can do |
| --- | --- |
| Plan and log workouts | Choose or build a template. Log sets, reps, loads, time or distance. Separate warm-ups from working sets and compare with your last workout. |
| Check a movement during a workout | The current exercise loops above your set log. All 22 exercises in the three built-in templates have offline illustrations. Pause, slow down or expand for pose-by-pose playback while your rest timer runs. Reduced motion starts paused. Other exercises may have illustrations, photos or written cues. |
| Log food, water and body weight | Find or create foods and reuse portions. Food plans stay separate from what you actually ate. |
| Work offline, export and restore | An installed PWA can start offline; export and restore a local JSON backup. First use and uncached assets may require a connection. |
| Draft plans and review progress | Turn explicit constraints into workout drafts, estimate nutrition targets or run a recap. Use local rules, an eligible on-device model or a compatible provider you choose and approve for each request. |
| Native iOS workout progress (development preview) | The unsigned simulator build passed. Native code includes a home-screen widget and Live Activities; Dynamic Island layouts are for devices that have one. No signed app, store release or device verification. |
| See Android workout progress | On supported devices, opt in separately to a status notification or a home-screen widget showing completed sets and rest information. Off by default. |

## Screenshots

The layout takes cues from Keep for primary actions and information hierarchy, while using MyFit's own components, styles and diagrams. Today's workout, the weekly schedule, food entries and water have distinct areas. Tapping a tab uses a short fade; swiping remains a separate gesture. See the [visual regression notes](docs/33-motion-audit.md#看板改版切页首帧与弹层) (Chinese).

**Desktop web · Today**

[<img src="docs/assets/readme/today-desktop.webp" width="780" alt="MyFit on desktop: today's workout, weekly plan, training and weight trends, and a nutrition summary">](docs/assets/readme/today-desktop.webp)

| Set logging · dark mode | Nutrition log | Coach · plan review |
| :---: | :---: | :---: |
| [<img src="docs/assets/readme/workout-mobile.webp" width="220" alt="Dark workout view with exercises, sets, load and per-set confirmation">](docs/assets/readme/workout-mobile.webp) | [<img src="docs/assets/readme/nutrition-mobile.webp" width="220" alt="Nutrition view showing energy and macronutrient totals, water and meal entries">](docs/assets/readme/nutrition-mobile.webp) | [<img src="docs/assets/readme/coach-mobile.webp" width="220" alt="Review of a locally drafted bodyweight session on Wednesday, keeping Saturday free, before saving">](docs/assets/readme/coach-mobile.webp) |

The running web app was captured in Chromium using synthetic demo data and a fictional coach prompt. The mobile images show emulated browser viewports, not Android or iOS devices. The coach screenshot uses local rules. These images do not show provider approval or native system surfaces.

## Quick start

Use Node.js 22, as in CI. From the repository root:

```bash
npm ci --ignore-scripts
npm run dev
```

Open the local address printed in the terminal. Try the demo to explore the interface; leave demo mode before keeping your own records. Use `npm run build` followed by `npm run preview` to check the production build, or deploy `dist/` to an HTTPS static host. The PWA needs to install its app cache before it can start offline. See [Android and PWA](docs/04-android-app.md) for subdirectory hosting and native setup.

## Try the coach

Start from an empty dataset or leave demo mode. Open **我的 → 教练 → 训练计划** (Me → Coach → Training plan) and enter `周三练自重，周六休息` (“Bodyweight training on Wednesday; rest on Saturday”). Check the constraints and edit the draft if needed. You can save it as a **new, inactive template** without replacing your current plan or changing your history. You can also start with `周二和周六，自重训练`, then ask `把周六改到周日` to move Saturday to Sunday. Complex dates, conflicting constraints and total session duration may require clarification or manual edits.

- **Local rules are not AI.** An on-device model must already be available for Chinese input and output. MyFit does not download models or fall back to the cloud.
- **A custom model is optional.** Set a Chat Completions-compatible HTTPS endpoint, model and API key if required. Setup sends nothing. Choose the custom model for a draft or recap, inspect the exact endpoint and complete request body, then approve that one send. The provider may retain the request or charge for it.
- **Nutrition estimates are targets, not meal plans.** The supported coach choices are calories and protein together, or protein alone. Check the scope, review the target changes and the four-meal allocation, then confirm. This does not generate a menu or edit the food diary.
- **Recaps are off by default.** Choose post-workout, weekly or monthly workout recaps and daily, weekly or monthly nutrition recaps separately. MyFit checks availability when you open the page and runs a recap only when you ask. The app calculates facts from actual local records; a model can only select from the current set of allowed suggestions. If both periods have records, MyFit can compare them locally without sending prior-period figures.

See the [Coach workspace](docs/34-coach-workspace.md). Deterministic tests, simulated on-device sessions and intercepted provider requests do **not** verify real provider compatibility, model quality or inference on real devices.

## Android workout progress

Open **Me → Reminders and water → System display during workouts**. Allow notifications to use the silent progress notification on Android 8.0 or later. On Android 16+ devices that support Live Updates, the system may show workout progress and the rest timer in a status-bar chip; otherwise, the app uses the same ordinary notification. You can also add the **MyFit 训练** home-screen widget manually. Both controls are independent and off by default. The notification is marked hidden on the lock screen. See the [Android guide](docs/19-android.md#训练进度通知和桌面小组件) (Chinese).

## Native iOS development preview

The [native iOS project](ios/README.md) targets iOS 16.2 or later. In an entitled native build, find **System display during workouts** below **Me → Reminders and water**. Live Activities and Home Screen workout progress each start off. Add the widget from the system widget gallery; the host and extension must share an entitled App Group. When the system permits it, the Live Activity can appear on the lock screen. Dynamic Island layouts require an iPhone with a Dynamic Island, and Live Activities on iPad require iPadOS 17 or later. The web app does not simulate these surfaces. [Unsigned simulator compilation passed](https://github.com/anapplebeee/myfitness/actions/runs/50003784356); signing, App Group runtime behavior and physical devices have not been verified.

## Architecture

**Application layers**

```mermaid
flowchart TB
  accTitle: MyFit local-first application architecture
  accDescr: The PWA, Android and iOS wrappers share a Vue interface. State slices use domain rules and local storage. Self-hosted sync is opt-in.
  Web["HTTPS PWA<br/>Service Worker cache"] --> UI
  App["Android / iOS · Capacitor"] --> UI
  UI["Vue 3 interface<br/>Logs / plans / imports"] --> Store["Vue reactive state · app store slices"]
  Store --> Domain["Domain rules<br/>Training / nutrition / validation"]
  Store --> Repo["Local repository<br/>IndexedDB / localStorage"]
  Store -. "user-configured endpoint" .-> Sync["Optional · self-hosted sync v1"]
```

**Coach read and write boundary**

```mermaid
flowchart TB
  accTitle: MyFit coach proposal and approval
  accDescr: The coach uses a minimal local summary. External requests need one-time approval. Recaps do not write records, and MyFit saves changes only after the user confirms them.
  Input["Coach chat / on-demand recap<br/>Minimal local summary"] --> Draft
  Draft["Local rules or an eligible on-device model"] --> Gate["Structure and constraint validation"]
  Input --> Consent["Optional · review and approve this request"]
  Consent --> Provider["Send only to the chosen third-party HTTPS endpoint"]
  Provider --> Gate
  Gate --> Recap["Recap · display only"]
  Gate --> Review["Template / nutrition targets<br/>User previews and confirms"]
  Review --> Write["The app writes to local state"]
```

- **Local logging:** The PWA, Android and iOS wrappers use the same Vue interface. Use cases go through state slices and domain rules before saving to IndexedDB and a size-limited localStorage mirror. The PWA cache holds app assets, not an off-device backup of personal data.
- **Coach boundary:** The app exposes only the local summary needed for the task. Responses from rules or models go through the same proposal validation. A recap cannot edit records. MyFit can save a new inactive template or update reviewed nutrition targets only after you confirm. The model cannot write directly to storage.
- **Network boundary:** Self-hosted sync is a separate opt-in. Coach setup makes no request. External inference is never a background call, automatic retry or cloud fallback. Legacy read-only AI Q&A is separate.

Read more: [Application architecture](docs/02-architecture.md) · [Coach workspace](docs/34-coach-workspace.md) · [Android and PWA](docs/04-android-app.md).

## Data and privacy

See the [privacy and data guide](docs/privacy-policy.md) (Chinese) for exports and the difference between local and remote deletion.

- Records are local to the current browser or app by default. A local copy is not an off-device backup. Export before clearing site data, uninstalling or switching devices. Legacy installation IDs and storage keys are retained for upgrades; migration does not replace an existing new database.
- Local rules and on-device coaching send nothing. A custom request you approve sends the previewed summary and current input directly to the third party. Avoid private details in free text. The new workspace keeps its key in page memory. [Legacy read-only Q&A](docs/23-ai-coach.md) has separate settings, permission and key storage.
- Optional single-user self-hosted sync is v1. It is not a backup guarantee or protection against deleted records reappearing across devices. The [v2 contract](docs/sync-contract.md) is not implemented. The commercial [cloud backend and client](docs/29-cloud-backend-implementation.md) are in internal testing, with no official production address or complete disaster recovery.

## Verify and contribute

```bash
npm run verify        # Type checks, unit and backend contract tests, build
npm run test:e2e      # Rebuilds for browser tests; local default is system Edge
npm test -- src/domain/coach-gate.test.ts
```

CI uses Playwright Chromium. See [E2E and CI](docs/18-e2e-and-ci.md) for setup. In issues and pull requests, include the commit SHA, device or browser, steps, and expected versus actual behavior. Use synthetic records, not keys or personal fitness data. For layout changes, include before/after screenshots and say whether they are from real hardware or emulated viewports. See [Contributing](CONTRIBUTING.md).

The code is [MIT-licensed](LICENSE); see [content licensing](docs/content/licensing.md) for third-party exercises and assets. Use the [release acceptance checklist](docs/12-v1-acceptance.md) and actual test evidence to decide what can ship.

## Project guide

[Documentation and platform support](docs/README.md) · [Product scope](docs/00-v1-baseline.md) · [Changelog](CHANGELOG.md). Most technical documents are in Chinese. The specifications describe design targets; use the linked tests and release evidence for the current implementation.

### Repository layout

```text
src/
  views/         Today, training and plans, nutrition, Me, and coach
  components/    Active workout, coach chat, navigation, charts, exercise demos
  composables/   Proposal confirmation, rest timers, notices and back gestures
  store/         Reactive state, domain slices, local repository and sync state
  domain/        Domain rules, data contracts, validation and snapshot hashes
  lib/           Browser model adapter and inference request lifecycle
  content/       Exercises, templates, foods and additional content packs
  styles/        Design tokens, base styles, views and components
server/          Optional sync service and internal cloud backend
e2e/             Playwright tests through the running application
```

### Scope and limitations

- **Training:** Built-in and custom templates, per-set logging, resumable timers, exercise swaps, history corrections, progress feedback and weekly goals. Goals support rescheduling, excused days and backfilled workouts.
- **Nutrition and hydration:** Manual or searchable food entries, custom foods, repeated portions and meals, body weight and initial nutrition targets. Water tracking and local reminders are available; browser reminders need the page open and Android background delivery depends on device settings.
- **Platform and sync:** HTTPS PWA, [Android debug APK](docs/19-android.md) and a [native iOS project](ios/README.md), with local persistence, JSON transfer and optional personal self-hosted sync. iOS has source and a verified unsigned build path, not an installable release or App Store build.
- **Product boundaries:** The current app does not sell health data, use it for ad targeting, offer public leaderboards, track medication, sleep, mood or cycles, or collect third-party health-service credentials. Training cards can be shared. An account is optional for local use; subscriptions and other paid models remain undecided.

Real-device and release acceptance come first. See the [open questions](docs/24-open-questions.md) for provider compatibility and remaining work.
