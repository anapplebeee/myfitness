import Foundation

// Offline contract tests, also runnable on macOS without a simulator or Apple ID.
private let now = Date(timeIntervalSince1970: 1_800_000_000)
private let deadline = now.addingTimeInterval(90)
private let progress = WorkoutProgress(completedSets: 1, totalSets: 6,
                                       restEndsAtMs: deadline.timeIntervalSince1970 * 1_000, now: now)
private let snapshot = WorkoutSnapshot(recordedAt: now, progress: progress)
private var checks = 0

private func check(_ condition: Bool, _ message: String) {
    precondition(condition, message)
    checks += 1
}

check(progress.restEndsAt == deadline, "Unix milliseconds must not become seconds")
check(snapshot.current(at: now) == progress, "snapshot is immediately current")
check(snapshot.current(at: now.addingTimeInterval(-1)) == nil, "reject clock rollback")
check(snapshot.current(at: snapshot.expiry) == nil, "expire at 90 minutes")
check(snapshot.expiry == now.addingTimeInterval(5_400), "same idle limit as other targets")
check(snapshot.transitions(after: now) == [deadline, snapshot.expiry], "no JS heartbeat")
check(snapshot.transitions(after: deadline) == [snapshot.expiry], "no stale rest label")
check(snapshot.transitions(after: snapshot.expiry).isEmpty, "expired timeline is neutral")

let zero = WorkoutProgress(completedSets: 3, totalSets: -1, restEndsAtMs: 0, now: now)
check(zero.totalSets == 0 && zero.completedSets == 0 && zero.restEndsAt == nil, "empty plan")
for invalid in [Double.nan, .infinity, -.infinity, 0, -1, now.timeIntervalSince1970 * 1_000,
                snapshot.expiry.timeIntervalSince1970 * 1_000 + 1] {
    let bounded = WorkoutProgress(completedSets: -2, totalSets: Int.max, restEndsAtMs: invalid, now: now)
    check(bounded.totalSets == 9_999 && bounded.completedSets == 0 && bounded.restEndsAt == nil, "bounds")
}
let atLimit = WorkoutProgress(completedSets: 9, totalSets: 3,
                              restEndsAtMs: snapshot.expiry.timeIntervalSince1970 * 1_000, now: now)
check(atLimit.completedSets == 3, "clamp completed")
check(WorkoutSnapshot(recordedAt: now, progress: atLimit).transitions(after: now) == [snapshot.expiry],
      "no duplicate timeline dates")

for active in [true, false] {
    for status in [true, false] {
        for widget in [true, false] {
            let request = WorkoutRequest(active: active, showStatus: status, showWidget: widget,
                                         progress: progress, now: now)
            check(request.status == (active && status ? progress : nil), "live activity opt-in")
            check(request.widget == (active && widget ? snapshot : nil), "widget opt-in")
            for allowed in [true, false] {
                let enabled = active && status && allowed
                func action(_ found: Bool, _ requested: Bool, _ foreground: Bool) -> WorkoutRequest.LiveAction {
                    request.liveAction(allowed: allowed, hasActivity: found, alreadyRequested: requested,
                                       foreground: foreground)
                }
                check(action(true, true, false) == (enabled ? .update : .end), "end even when revoked")
                check(action(false, false, false) == (enabled ? .skip : .end), "don't start in background")
                check(action(false, false, true) == (enabled ? .start : .end), "only first foreground start")
                check(action(false, true, true) == (enabled ? .skip : .end), "respect manual dismissal")
            }
        }
    }
}

private let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: false)
defer { try? FileManager.default.removeItem(at: temp) }
let store = WorkoutWidgetStore(directory: temp)
check(try !store.replace(nil), "first opt-out is idempotent")
check(try store.replace(snapshot), "persist active")
check(store.read() == snapshot, "round trip")
check(try !store.replace(snapshot), "avoid duplicate reloads")
let files = try FileManager.default.contentsOfDirectory(at: temp, includingPropertiesForKeys: nil)
check(files.count == 1, "one group file")
let encoded = try Data(contentsOf: files[0])
let object = try JSONSerialization.jsonObject(with: encoded) as! [String: Any]
check(Set(object.keys) == ["recordedAt", "progress"], "no identity or preference data")
let fields = object["progress"] as! [String: Any]
check(Set(fields.keys) == ["totalSets", "completedSets", "restEndsAt"], "no free text")
let changed = WorkoutSnapshot(recordedAt: now.addingTimeInterval(1), progress: zero)
check(try store.replace(changed) && store.read() == changed, "new data replaces old, even within a minute")
try Data("corrupt".utf8).write(to: files[0])
check(store.read() == nil, "fail closed on unreadable state")
check(try store.replace(nil) && store.read() == nil, "clear even corrupted snapshot")
check(try FileManager.default.contentsOfDirectory(atPath: temp.path).isEmpty, "no data left")
check(try !store.replace(nil), "repeated opt-outs")
print("WorkoutSurface: \(checks) checks passed")
