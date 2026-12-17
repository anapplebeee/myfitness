import ActivityKit
import Capacitor
import UIKit
import WidgetKit

final class WorkoutBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(WorkoutSurfacePlugin())
    }
}

@objc(WorkoutSurfacePlugin)
public final class WorkoutSurfacePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WorkoutSurfacePlugin"
    public let jsName = "WorkoutSurface"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise)
    ]

    @objc public func getStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let surfaces = WorkoutSurfaces.shared
            call.resolve([
                "statusSupported": surfaces.supportsActivity,
                "statusAllowed": surfaces.allowsActivity,
                "widgetSupported": surfaces.hasExtension && WorkoutWidgetStore.shared != nil
            ])
        }
    }

    @objc public func sync(_ call: CAPPluginCall) {
        DispatchQueue.main.async { WorkoutSurfaces.shared.enqueue(call) }
    }
}

@MainActor
private final class WorkoutSurfaces {
    static let shared = WorkoutSurfaces()
    private var tail: Task<Void, Never>?
    private var requested = false
    private var current: Activity<WorkoutAttributes>?

    var hasExtension: Bool {
        guard let directory = Bundle.main.builtInPlugInsURL else { return false }
        return FileManager.default.fileExists(atPath: directory.appendingPathComponent("WorkoutWidget.appex").path)
    }

    var supportsActivity: Bool {
        guard hasExtension else { return false }
        switch UIDevice.current.userInterfaceIdiom {
        case .phone: return true
        case .pad:
            if #available(iOS 17, *) { return true }
            return false
        default: return false
        }
    }

    var allowsActivity: Bool {
        supportsActivity && ActivityAuthorizationInfo().areActivitiesEnabled
    }

    /// ActivityKit updates suspend. MainActor alone doesn't prevent an old update
    /// from racing a later opt-out. Resolve each JS call only after both surfaces settle.
    func enqueue(_ call: CAPPluginCall) {
        let previous = tail
        tail = Task { @MainActor in
            await previous?.value
            let now = Date()
            let progress = WorkoutProgress(
                completedSets: call.getInt("completedSets", 0),
                totalSets: call.getInt("totalSets", 0),
                restEndsAtMs: call.getDouble("restEndsAtMs", 0),
                now: now
            )
            let request = WorkoutRequest(
                active: call.getBool("active", false),
                showStatus: call.getBool("showStatus", false),
                showWidget: call.getBool("showWidget", false),
                progress: progress, now: now
            )
            // A failed App Group write must not prevent Live Activity cleanup, or vice versa.
            var failed = false
            do {
                if let store = WorkoutWidgetStore.shared {
                    if try store.replace(request.widget) {
                        WidgetCenter.shared.reloadTimelines(ofKind: WorkoutWidgetStore.kind)
                    }
                } else if request.widget != nil {
                    failed = true
                }
            } catch {
                failed = true
            }
            do { try await self.updateActivity(request, now: now) } catch { failed = true }
            if failed {
                call.reject("Workout surface sync failed", "SURFACE_SYNC_FAILED")
            } else {
                call.resolve()
            }
        }
    }

    private func finish(_ activity: Activity<WorkoutAttributes>) async {
        let final = WorkoutAttributes.ContentState(progress: nil)
        await activity.end(.init(state: final, staleDate: nil), dismissalPolicy: .immediate)
    }

    private func updateActivity(_ request: WorkoutRequest, now: Date) async throws {
        // A rapid opt-out may race the system's activities list. Keep the handle
        // returned by request() until it no longer represents a visible surface.
        var existing = Activity<WorkoutAttributes>.activities
        if let current, !existing.contains(where: { $0.id == current.id }) {
            existing.insert(current, at: 0)
        }
        existing = existing.filter {
            switch $0.activityState {
            case .active, .stale: return true
            default: return false
            }
        }
        let action = request.liveAction(
            allowed: allowsActivity,
            hasActivity: !existing.isEmpty,
            alreadyRequested: requested,
            foreground: UIApplication.shared.applicationState == .active
        )
        guard action != .end, let progress = request.status else {
            // Reconcile system state on relaunch and when authorization was revoked.
            requested = false
            current = nil
            for activity in existing { await finish(activity) }
            return
        }
        let state = WorkoutAttributes.ContentState(progress: progress)
        let content = ActivityContent(state: state, staleDate: now.addingTimeInterval(WorkoutProgress.lifetime))
        switch action {
        case .update:
            requested = true
            current = existing.first
            await current?.update(content)
            for duplicate in existing.dropFirst() { await finish(duplicate) }
        case .start:
            current = try Activity<WorkoutAttributes>.request(
                attributes: WorkoutAttributes(), content: content, pushType: nil
            )
            requested = true
        case .end, .skip: break
        }
    }
}
