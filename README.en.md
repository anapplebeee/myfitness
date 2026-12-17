# MyFit

MyFit is a local-first workout and nutrition log with a Chinese-language interface. Log workouts set by set and meals as you eat them. No account or AI key is required.

[简体中文](README.md) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Architecture](#architecture) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

**Status: development preview, available to self-host.** Release acceptance is not complete. There is no official production cloud service. General Chinese-language model support and full real-device Android validation are not established.

| Feature | What you can do |
| --- | --- |
| Plan and log workouts | Choose or build a template. Log sets, reps, loads, time or distance. Separate warm-ups from working sets and compare with your last workout. |
| Check a movement during a workout | The current exercise loops above your set log. All 22 exercises in the three built-in templates have offline illustrations. Pause, slow down or expand for pose-by-pose playback while your rest timer runs. Reduced motion starts paused. Other exercises may have illustrations, photos or written cues. |
| Log food, water and body weight | Find or create foods and reuse portions. Food plans stay separate from what you actually ate. |
| Work offline, export and restore | An installed PWA can start offline; export and restore a local JSON backup. First use and uncached assets may require a connection. |
| Draft plans and review progress | Turn explicit training days, equipment and set counts into a draft to check. Opt into workout and nutrition recaps separately. Local rules work without a model. |

## Screenshots

**Desktop web · Today**

[<img src="docs/assets/readme/today-desktop.webp" width="780" alt="MyFit on desktop: today's workout, weekly plan, training and weight trends, and a nutrition summary">](docs/assets/readme/today-desktop.webp)

| Set logging · dark mode | Nutrition log | Coach · plan review |
| :---: | :---: | :---: |
| [<img src="docs/assets/readme/workout-mobile.webp" width="220" alt="Dark workout view with exercises, sets, load and per-set confirmation">](docs/assets/readme/workout-mobile.webp) | [<img src="docs/assets/readme/nutrition-mobile.webp" width="220" alt="Nutrition view showing energy and macronutrient totals, water and meal entries">](docs/assets/readme/nutrition-mobile.webp) | [<img src="docs/assets/readme/coach-mobile.webp" width="220" alt="Review of a locally drafted bodyweight session on Wednesday, keeping Saturday free, before saving">](docs/assets/readme/coach-mobile.webp) |

The running web app was captured in Chromium using synthetic demo data and a fictional coach prompt. The mobile images show emulated browser viewports, not Android or iOS devices. The coach screenshot uses local rules, not a cloud model.

## Quick start

Use Node.js 22, as in CI. From the repository root:

```bash
npm ci --ignore-scripts
npm run dev
```

Open the local address printed in the terminal. Try the demo to explore the interface; leave demo mode before keeping your own records. Use `npm run build` followed by `npm run preview` to check the production build, or deploy `dist/` to an HTTPS static host. The PWA needs to install its app cache before it can start offline. See [Android and PWA](docs/04-android-app.md) for subdirectory hosting and native setup.

## Try the coach

Start from an empty dataset or leave demo mode. Open **我的 → 教练 → 训练计划** (Me → Coach → Training plan) and enter `周三练自重，周六休息` (“Bodyweight training on Wednesday; rest on Saturday”). Check the constraints and edit the draft if needed. You can save it as a **new, inactive template** without replacing your current plan or changing your history. You can also start with `周二和周六，自重训练`, then ask `把周六改到周日` to move Saturday to Sunday. Complex dates, conflicting constraints and total session duration may require clarification or manual edits.

- **Local rules are not AI.** An on-device model must already be available for Chinese input and output. MyFit does not download models or fall back to the cloud. Custom model settings preview a connection configuration only: they send no request and do not test the API key.
- **Nutrition estimates are targets, not meal plans.** The supported coach choices are calories and protein together, or protein alone. Check the scope, review the differences and confirm before applying changes. The food diary is not modified.
- **Recaps are off by default.** Choose post-workout, weekly or monthly workout recaps and daily, weekly or monthly nutrition recaps separately. MyFit checks availability when you open the page and runs a recap only when you ask. The app calculates facts from actual local records; a model can only select from the current set of allowed suggestions.

See the [Coach workspace](docs/34-coach-workspace.md). Deterministic tests and end-to-end tests with simulated models do **not** verify arbitrary Chinese input, model quality or inference on real devices.

## Architecture

**Application layers**

```mermaid
flowchart TB
  accTitle: MyFit local-first application architecture
  accDescr: The PWA and Android wrapper share a Vue interface. State slices use domain rules and local storage. Self-hosted sync is opt-in.
  Web["HTTPS PWA<br/>Service Worker cache"] --> UI
  App["Android · Capacitor"] --> UI
  UI["Vue 3 interface<br/>Logs / plans / imports"] --> Store["Vue reactive state · app store slices"]
  Store --> Domain["Domain rules<br/>Training / nutrition / validation"]
  Store --> Repo["Local repository<br/>IndexedDB / localStorage"]
  Store -. "user-configured endpoint" .-> Sync["Optional · self-hosted sync v1"]
```

**Coach read and write boundary**

```mermaid
flowchart TB
  accTitle: MyFit coach proposal and approval
  accDescr: The coach uses a minimal local summary to propose changes. Recaps only display findings; the app saves changes after the user reviews and confirms them.
  Input["Coach chat / on-demand recap<br/>Minimal local summary"] --> Draft
  Draft["Local rules<br/>or eligible on-device adapter"] --> Gate["Structure and constraint validation"]
  Gate --> Recap["Recap · display only"]
  Gate --> Review["Template / nutrition targets<br/>User previews and confirms"]
  Review --> Write["The app writes to local state"]
```

- **Local logging:** The PWA and Android wrapper use the same Vue interface. Use cases go through state slices and domain rules before saving to IndexedDB and a size-limited localStorage mirror. The PWA cache holds app assets, not an off-device backup of personal data.
- **Coach boundary:** The app exposes only the local summary needed for the task. Local rules or an eligible on-device model adapter return proposals to validate. A recap cannot edit records. MyFit can save a new inactive template or update reviewed nutrition targets only after you confirm. The model cannot write directly to storage.
- **Network boundary:** Self-hosted sync is a separate opt-in. Custom coach settings do not connect to a provider, including when an on-device model is unavailable. Legacy read-only AI Q&A is separate.

Read more: [Application architecture](docs/02-architecture.md) · [Coach workspace](docs/34-coach-workspace.md) · [Android and PWA](docs/04-android-app.md).

## Data and privacy

See the [privacy and data guide](docs/privacy-policy.md) (Chinese) for exports and the difference between local and remote deletion.

- Records are local to the current browser or app by default. A local copy is not an off-device backup. Export before clearing site data, uninstalling or switching devices. Legacy installation IDs and storage keys are retained for upgrades; migration does not replace an existing new database.
- The Coach workspace does not transmit workouts, meals or conversations. A custom configuration key, if entered, is only held in that page's memory. Legacy “AI 基础问答” is a separate read-only Q&A feature that uses an external service only when you enable it and send a request, according to [its own settings and rules](docs/23-ai-coach.md).
- Optional single-user self-hosted sync is v1. It is not a backup guarantee or protection against deleted records reappearing across devices. The [v2 contract](docs/sync-contract.md) is not implemented. The commercial [cloud backend and client](docs/29-cloud-backend-implementation.md) are in internal testing, with no official production address or complete disaster recovery.

## Verify and contribute

```bash
npm run verify        # Type checks, unit and backend contract tests, build
npm run test:e2e      # Runs against a production build; local default is system Edge
npm test -- src/domain/coach-gate.test.ts
```

CI uses Playwright Chromium. See [E2E and CI](docs/18-e2e-and-ci.md) for setup. In issues and pull requests, include the commit SHA, device or browser, steps, and expected versus actual behavior. Use synthetic records, not keys or personal fitness data. For layout changes, include before/after screenshots and say whether they are from real hardware or emulated viewports. See [Contributing](CONTRIBUTING.md).

The code is [MIT-licensed](LICENSE); see [content licensing](docs/content/licensing.md) for third-party exercises and assets. Use the [release acceptance checklist](docs/12-v1-acceptance.md) and actual test evidence to decide what can ship.

## Project guide

The [v1 product baseline](docs/00-v1-baseline.md) defines scope. MyFit aims to make strength logging fast and reliable, support everyday Chinese meals and track weight trends. Core logging does not require an account, API key or connection. Most linked project documents are in Chinese.

| Area | References |
| --- | --- |
| Layers and data | [Architecture](docs/02-architecture.md) · [Data model](docs/11-data-model.md) · [Module extensions](docs/03-plugin-architecture.md) · [Architecture decisions](docs/adr/README.md) |
| Product and UI | [v1 scope](docs/00-v1-baseline.md) · [Weekly goals and check-ins](docs/09-checkin-model.md) · [Interaction design](docs/05-ui-design.md) · [Frontend implementation](docs/17-frontend-implementation.md) · [Design research](docs/21-design-research.md) |
| Nutrition and coach | [Nutrition policy](docs/07-nutrition-and-adaptation.md) · [Coach workspace](docs/34-coach-workspace.md) · [Legacy AI Q&A](docs/23-ai-coach.md) · [Open questions](docs/24-open-questions.md) |
| Sync and hosting | [Pending sync v2 contract](docs/sync-contract.md) · [Cloud design](docs/28-commercial-backend-mvp.md) · [Internal cloud implementation](docs/29-cloud-backend-implementation.md) · [Android and PWA](docs/04-android-app.md) |
| Tests and acceptance | [Acceptance checklist](docs/12-v1-acceptance.md) · [Test plan](docs/15-test-plan.md) · [Traceability](docs/16-ac-traceability.md) · [E2E and CI](docs/18-e2e-and-ci.md) · [Visual audit](docs/22-visual-audit.md) · [Device validation](docs/20-android-device-testing.md) |
| Maintenance | [Implementation plan](docs/14-implementation-plan.md) · [Requirements and architecture review](docs/13-requirements-architecture-analysis.md) · [Development workflow](docs/process/development-workflow.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) |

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
- **Platform and sync:** Android and HTTPS PWA, local persistence, JSON transfer and optional personal self-hosted sync. See [Android setup](docs/19-android.md) for tooling and remaining device checks.
- **Product boundaries:** The current app does not sell health data, use it for ad targeting, offer public leaderboards, track medication, sleep, mood or cycles, or collect third-party health-service credentials. Training cards can be shared. An account is optional for local use; subscriptions and other paid models remain undecided.

Real-device and release acceptance come first. Broader model connectivity, nutrition plans and training constraints will be evaluated against the [baseline](docs/00-v1-baseline.md), [open questions](docs/24-open-questions.md) and [changelog](CHANGELOG.md).
