import SwiftUI
import WidgetKit

@main
struct WorkoutWidgets: WidgetBundle {
    var body: some Widget {
        WorkoutHomeWidget()
        WorkoutLiveActivity()
    }
}

struct WorkoutEntry: TimelineEntry {
    let date: Date
    let progress: WorkoutProgress?
}

struct WorkoutProvider: TimelineProvider {
    func placeholder(in context: Context) -> WorkoutEntry {
        WorkoutEntry(date: Date(), progress: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (WorkoutEntry) -> Void) {
        let now = Date()
        // No real session in the system widget gallery.
        let progress = context.isPreview ? nil : WorkoutWidgetStore.shared?.read()?.current(at: now)
        completion(WorkoutEntry(date: now, progress: progress))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WorkoutEntry>) -> Void) {
        let now = Date()
        let snapshot = WorkoutWidgetStore.shared?.read()
        let times = [now] + (snapshot?.transitions(after: now) ?? [])
        let entries = times.map { WorkoutEntry(date: $0, progress: snapshot?.current(at: $0)) }
        completion(Timeline(entries: entries, policy: .never))
    }
}

struct WorkoutHomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WorkoutWidgetStore.kind, provider: WorkoutProvider()) { entry in
            if #available(iOSApplicationExtension 17.0, *) {
                WorkoutCard(entry: entry)
                    .containerBackground(for: .widget) { Color(uiColor: .secondarySystemBackground) }
            } else {
                WorkoutCard(entry: entry)
                    .padding(14)
                    .background(Color(uiColor: .secondarySystemBackground))
            }
        }
        .configurationDisplayName("MyFit 训练")
        .description("查看工作组进度和休息结束时间，轻点打开 MyFit。")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct WorkoutMark: View {
    var body: some View {
        Image(systemName: "figure.strengthtraining.traditional")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(Color.black)
            .frame(width: 30, height: 30)
            .background(Color(red: 0.79, green: 0.96, blue: 0.25), in: Circle())
            .accessibilityHidden(true)
    }
}

struct SetCount: View {
    let progress: WorkoutProgress

    var body: some View {
        Group {
            if progress.totalSets > 0 {
                Text("\(progress.completedSets) / \(progress.totalSets) 组")
                    .monospacedDigit()
            } else {
                Text("训练中")
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .privacySensitive()
    }
}

struct SetBar: View {
    let progress: WorkoutProgress

    var body: some View {
        if progress.totalSets > 0 {
            ProgressView(value: Double(progress.completedSets), total: Double(progress.totalSets))
                .tint(Color(red: 0.29, green: 0.62, blue: 0.16))
                .accessibilityLabel("已完成工作组")
                .privacySensitive()
        }
    }
}

private struct WorkoutCard: View {
    let entry: WorkoutEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 7) {
                WorkoutMark()
                Text("MyFit").font(.headline)
            }
            Spacer(minLength: 2)
            if let progress = entry.progress {
                SetCount(progress: progress).font(.title3.bold())
                SetBar(progress: progress)
                if let end = progress.restEndsAt, end > entry.date {
                    HStack(spacing: 4) {
                        Text("休息至")
                        Text(end, style: .time).monospacedDigit()
                    }
                    .font(.caption)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .privacySensitive()
                } else {
                    Text("工作组进度").font(.caption).foregroundStyle(.secondary)
                }
            } else {
                Label("打开训练", systemImage: "arrow.up.right")
                    .font(.headline)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}
