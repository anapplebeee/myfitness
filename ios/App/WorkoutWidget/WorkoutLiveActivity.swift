import ActivityKit
import SwiftUI
import WidgetKit

struct WorkoutLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: WorkoutAttributes.self) { context in
            let progress = context.isStale ? nil : context.state.progress
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    WorkoutMark()
                    Text("MyFit").font(.headline)
                    Spacer(minLength: 4)
                    if let progress {
                        SetCount(progress: progress).font(.headline)
                    }
                }
                if let progress {
                    SetBar(progress: progress)
                    RestStatus(progress: progress)
                } else {
                    Text("打开 MyFit 查看训练").foregroundStyle(.secondary)
                }
            }
            .padding(16)
        } dynamicIsland: { context in
            let progress = context.isStale ? nil : context.state.progress
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        WorkoutMark()
                        Text("MyFit").font(.headline)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if let progress {
                        SetCount(progress: progress).font(.headline)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if let progress {
                        VStack(alignment: .leading, spacing: 8) {
                            SetBar(progress: progress)
                            RestStatus(progress: progress)
                        }
                        .padding(.horizontal, 6)
                    } else {
                        Text("打开 MyFit 查看训练")
                    }
                }
            } compactLeading: {
                IslandSymbol()
            } compactTrailing: {
                if let progress {
                    RestStatus(progress: progress, compact: true)
                } else {
                    Text("MyFit").font(.caption)
                }
            } minimal: {
                IslandSymbol()
            }
            .keylineTint(Color(red: 0.79, green: 0.96, blue: 0.25))
        }
    }
}

private struct IslandSymbol: View {
    var body: some View {
        Image(systemName: "figure.strengthtraining.traditional")
            .foregroundStyle(Color(red: 0.79, green: 0.96, blue: 0.25))
            .accessibilityLabel("MyFit")
    }
}

private struct RestStatus: View {
    let progress: WorkoutProgress
    var compact = false

    var body: some View {
        let now = Date()
        HStack(spacing: 5) {
            if let end = progress.restEndsAt, end > now {
                if !compact {
                    Image(systemName: "timer")
                    Text("休息")
                }
                // A closed interval stops at zero, unlike Text(date, style: .timer)
                // which starts counting back up while the web view is suspended.
                Text(timerInterval: now...end, countsDown: true)
                    .monospacedDigit()
                    .frame(width: compact ? 60 : 84, alignment: .trailing)
            } else if compact && progress.totalSets > 0 {
                Text("\(progress.completedSets)组").monospacedDigit()
            } else {
                Text("训练中")
            }
        }
        .font(compact ? .caption.bold() : .subheadline.weight(.semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .privacySensitive()
    }
}
