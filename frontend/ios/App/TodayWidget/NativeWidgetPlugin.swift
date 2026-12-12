import Capacitor
import Foundation
import WidgetKit

/// Hands the Today widget its data (ADR 0051).
///
/// The web app calls `setSnapshot` when the signed-in household's tasks
/// change and `clear` on sign-out or household switch. This plugin stores the
/// snapshot in the App Group's defaults and asks WidgetKit to redraw. It
/// holds no credential and makes no request.
///
/// Like NativeReviewPlugin it belongs in the app target and is registered by
/// MainViewController. It is NOT in the target yet: see README.md beside it.
@objc(NativeWidgetPlugin)
public class NativeWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeWidgetPlugin"
    public let jsName = "NativeWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    /// Expects `{ day, householdName, dueToday, overdue, lines: [{ label,
    /// assignee?, overdue }] }`. Rejects anything else instead of storing a
    /// partial snapshot, so the widget never draws from half an answer.
    @objc func setSnapshot(_ call: CAPPluginCall) {
        guard let day = call.getString("day"),
              let householdName = call.getString("householdName"),
              let dueToday = call.getInt("dueToday"), dueToday >= 0,
              let overdue = call.getInt("overdue"), overdue >= 0,
              let rawLines = call.getArray("lines") as? [[String: Any]] else {
            call.reject("setSnapshot needs day, householdName, dueToday, overdue and lines")
            return
        }
        var lines: [WidgetSnapshot.Line] = []
        for raw in rawLines.prefix(WidgetSnapshot.maxLines) {
            guard let label = raw["label"] as? String, !label.isEmpty else {
                call.reject("every line needs a label")
                return
            }
            lines.append(
                WidgetSnapshot.Line(
                    label: String(label.prefix(80)),
                    assignee: (raw["assignee"] as? String).map { String($0.prefix(40)) },
                    overdue: raw["overdue"] as? Bool ?? false
                )
            )
        }
        let snapshot = WidgetSnapshot(
            version: WidgetSnapshot.currentVersion,
            generatedAt: Date(),
            day: day,
            householdName: String(householdName.prefix(60)),
            dueToday: dueToday,
            overdue: overdue,
            lines: lines
        )
        do {
            try snapshot.save()
        } catch {
            call.reject("could not store the widget snapshot")
            return
        }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    /// Removes the snapshot, so a signed-out phone's Home Screen stops showing
    /// a household's tasks.
    @objc func clear(_ call: CAPPluginCall) {
        WidgetSnapshot.clear()
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
