import Foundation

/// The entire data contract for both displays. No free text, workout IDs or profile data.
struct WorkoutProgress: Codable, Hashable {
    static let lifetime: TimeInterval = 90 * 60
    let completedSets: Int
    let totalSets: Int
    let restEndsAt: Date?

    init(completedSets: Int, totalSets: Int, restEndsAtMs: Double, now: Date) {
        self.totalSets = min(9_999, max(0, totalSets))
        self.completedSets = min(self.totalSets, max(0, completedSets))
        let seconds = restEndsAtMs / 1_000
        let delta = seconds - now.timeIntervalSince1970
        restEndsAt = seconds.isFinite && delta > 0 && delta <= Self.lifetime
            ? Date(timeIntervalSince1970: seconds) : nil
    }
}

/// Only present while opted in. Expiry is independent of JS timers or the app process.
struct WorkoutSnapshot: Codable, Equatable {
    let recordedAt: Date
    let progress: WorkoutProgress
    var expiry: Date { recordedAt.addingTimeInterval(WorkoutProgress.lifetime) }

    func current(at date: Date) -> WorkoutProgress? {
        guard date >= recordedAt, date < expiry,
              (0...9_999).contains(progress.totalSets),
              (0...progress.totalSets).contains(progress.completedSets) else { return nil }
        if let end = progress.restEndsAt, end > expiry || end <= recordedAt { return nil }
        return progress
    }

    /// Pre-schedule the rest-to-training transition and privacy timeout in WidgetKit.
    func transitions(after now: Date) -> [Date] {
        guard let current = current(at: now) else { return [] }
        if let end = current.restEndsAt, now < end, end < expiry { return [end, expiry] }
        return [expiry]
    }
}

struct WorkoutRequest {
    let status: WorkoutProgress?
    let widget: WorkoutSnapshot?

    init(active: Bool, showStatus: Bool, showWidget: Bool, progress: WorkoutProgress, now: Date) {
        status = active && showStatus ? progress : nil
        widget = active && showWidget ? WorkoutSnapshot(recordedAt: now, progress: progress) : nil
    }

    enum LiveAction { case end, update, start, skip }

    func liveAction(allowed: Bool, hasActivity: Bool, alreadyRequested: Bool, foreground: Bool) -> LiveAction {
        guard status != nil, allowed else { return .end }
        if hasActivity { return .update }
        // Respect people who dismissed this workout. A later inactive sync resets this latch.
        return !alreadyRequested && foreground ? .start : .skip
    }
}

/// The group contains a single atomic snapshot, never the app database or its settings.
struct WorkoutWidgetStore {
    static let kind = "MyFitWorkout"
    static let group = "group.app.lianji.fit.workout"

    #if os(iOS)
    static var shared: WorkoutWidgetStore? {
        guard let url = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: group
        ) else { return nil }
        return WorkoutWidgetStore(directory: url)
    }
    #endif

    private let file: URL

    init(directory: URL) {
        file = directory.appendingPathComponent("workout-surface-v1.json")
    }

    func read() -> WorkoutSnapshot? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(WorkoutSnapshot.self, from: data)
    }

    /// Returns false for a no-op, avoiding needless requests against the timeline budget.
    func replace(_ snapshot: WorkoutSnapshot?) throws -> Bool {
        guard let snapshot else {
            do {
                try FileManager.default.removeItem(at: file)
                return true
            } catch CocoaError.fileNoSuchFile {
                return false
            }
        }
        if let last = read(), last.progress == snapshot.progress,
           last.current(at: snapshot.recordedAt) != nil,
           snapshot.recordedAt.timeIntervalSince(last.recordedAt) < 60 {
            return false
        }
        var options: Data.WritingOptions = [.atomic]
        #if os(iOS)
        options.insert(.completeFileProtection)
        #endif
        try JSONEncoder().encode(snapshot).write(to: file, options: options)
        return true
    }
}
