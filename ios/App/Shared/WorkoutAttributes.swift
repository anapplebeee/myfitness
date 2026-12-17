import ActivityKit

/// Compile into both targets. A neutral final state never leaves a stale set count.
struct WorkoutAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let progress: WorkoutProgress?
    }
}
