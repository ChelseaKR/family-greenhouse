import SwiftUI
import WidgetKit

/// The Today widget: what plant care is due, and whose it is (ADR 0051).
///
/// Three states, each drawn as itself:
///   - no snapshot: the app has not written one (signed out, or never opened
///     since install). Says to open the app. Never shows zeros.
///   - a snapshot for a day that has ended: says the list is from that day
///     and to open the app. Never shows yesterday's counts as today's.
///   - a snapshot for today: the counts, the first few tasks, and when it was
///     written.
///
/// The widget reads; it does not complete tasks. An interactive button would
/// need the extension to hold a credential, which this design avoids.

struct TodayEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry {
        TodayEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
        completion(TodayEntry(date: Date(), snapshot: WidgetSnapshot.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        let now = Date()
        let snapshot = WidgetSnapshot.load()
        // One more entry at the next local midnight, so a list written today
        // flips to "from an earlier day" on time even if the app is not opened.
        var entries = [TodayEntry(date: now, snapshot: snapshot)]
        if let midnight = Calendar.current.nextDate(
            after: now, matching: DateComponents(hour: 0, minute: 0, second: 5),
            matchingPolicy: .nextTime
        ) {
            entries.append(TodayEntry(date: midnight, snapshot: snapshot))
        }
        // The app calls WidgetCenter.reloadAllTimelines() whenever it writes,
        // so there is nothing to poll for.
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TodayEntry

    var body: some View {
        Group {
            if let snapshot = entry.snapshot {
                if snapshot.isForAnotherDay(now: entry.date) {
                    message(
                        title: "Open Family Greenhouse",
                        detail: "This list is from an earlier day."
                    )
                } else {
                    today(snapshot)
                }
            } else {
                message(
                    title: "Open Family Greenhouse",
                    detail: "Sign in to see what is due today."
                )
            }
        }
        .padding()
    }

    private func message(title: String, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.headline)
            Text(detail).font(.footnote).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func today(_ snapshot: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(snapshot.householdName)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                count(snapshot.dueToday, label: "due today")
                if snapshot.overdue > 0 {
                    count(snapshot.overdue, label: "overdue")
                }
            }
            if family != .systemSmall {
                ForEach(Array(snapshot.lines.prefix(family == .systemLarge ? 6 : 3).enumerated()), id: \.offset) { _, line in
                    HStack {
                        Text(line.label).font(.footnote).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(line.assignee ?? "Up for grabs")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(
                        "\(line.label), \(line.overdue ? "overdue, " : "")\(line.assignee ?? "up for grabs")"
                    )
                }
            }
            Spacer(minLength: 0)
            // When it was written, in words VoiceOver reads well.
            Text("As of \(snapshot.generatedAt, style: .time)")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func count(_ value: Int, label: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("\(value)").font(.title).bold()
            Text(label).font(.caption2).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(value) \(label)")
    }
}

@main
struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "net.familygreenhouse.app.today", provider: TodayProvider()) { entry in
            if #available(iOS 17.0, *) {
                TodayWidgetView(entry: entry)
                    .containerBackground(.fill.tertiary, for: .widget)
            } else {
                TodayWidgetView(entry: entry)
            }
        }
        .configurationDisplayName("Today's plant care")
        .description("What is due today, and whose turn it is.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
