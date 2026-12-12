import Foundation

/// What the Today widget shows, as the app last wrote it (ADR 0051).
///
/// The widget never signs in and never calls the network. The web app, which
/// already holds the household's tasks, hands a small snapshot to
/// `NativeWidgetPlugin`; the plugin stores it in the App Group's defaults; the
/// widget reads it. So this type is compiled into BOTH targets, the app and
/// the widget extension, and is the whole contract between them.
///
/// It carries task labels and first names and nothing else: no ids, no
/// tokens, no email addresses, no notes, no photos. Anything added here is
/// readable on a locked phone's Home Screen, so add with that in mind.
struct WidgetSnapshot: Codable, Equatable {
    /// One line of the list: "Water Monstera", and who it is assigned to.
    struct Line: Codable, Equatable {
        let label: String
        /// The assignee's display name, or nil when the task is up for grabs.
        let assignee: String?
        let overdue: Bool
    }

    /// Bumped when a field changes meaning. A snapshot with another version
    /// is treated as absent rather than decoded into the wrong shape.
    static let currentVersion = 1

    let version: Int
    /// When the app computed this. The widget shows it, so a stale list is
    /// never mistaken for a current one.
    let generatedAt: Date
    /// The local calendar day the counts are for, as yyyy-MM-dd.
    let day: String
    let householdName: String
    let dueToday: Int
    let overdue: Int
    /// The first few tasks, overdue first. May be shorter than the counts.
    let lines: [Line]

    static let appGroup = "group.net.familygreenhouse.app"
    static let defaultsKey = "todayWidget.snapshot.v1"
    static let maxLines = 6

    /// The snapshot in the shared defaults, or nil when there is none, it
    /// cannot be decoded, or it was written by another version.
    static func load(from defaults: UserDefaults? = UserDefaults(suiteName: appGroup)) -> WidgetSnapshot? {
        guard let data = defaults?.data(forKey: defaultsKey) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        guard let snapshot = try? decoder.decode(WidgetSnapshot.self, from: data),
              snapshot.version == currentVersion else { return nil }
        return snapshot
    }

    func save(to defaults: UserDefaults? = UserDefaults(suiteName: appGroup)) throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        defaults?.set(try encoder.encode(self), forKey: WidgetSnapshot.defaultsKey)
    }

    static func clear(from defaults: UserDefaults? = UserDefaults(suiteName: appGroup)) {
        defaults?.removeObject(forKey: defaultsKey)
    }

    /// True when the snapshot is for a day that has ended. Its counts say
    /// what was due THEN; showing them as "today" would be wrong.
    func isForAnotherDay(now: Date = Date(), calendar: Calendar = .current) -> Bool {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: now) != day
    }
}
