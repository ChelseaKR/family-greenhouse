# Today widget (source only)

These three Swift files are the Today widget described in
[ADR 0051](../../../../docs/adr/0051-the-ios-today-widget-reads-a-snapshot-the-app-writes.md).

**They have never been compiled.** They were written without Xcode, they are not
in any target in `App.xcodeproj`, and nothing in the app calls them. Adding them to
this folder does not change the app that is built or submitted. Expect to fix
compile errors when you first build them.

| File                        | Target it belongs in      |
| --------------------------- | ------------------------- |
| `WidgetSnapshot.swift`      | App and widget extension  |
| `TodayWidget.swift`         | Widget extension only     |
| `NativeWidgetPlugin.swift`  | App only                  |

## To wire it up, in Xcode

1. File → New → Target → Widget Extension. Name it `TodayWidget`, no configuration
   intent, no Live Activity. Delete the files Xcode generates and add
   `TodayWidget.swift` and `WidgetSnapshot.swift` to the new target.
2. Add `WidgetSnapshot.swift` and `NativeWidgetPlugin.swift` to the `App` target.
3. Add the App Groups capability to both targets with the group
   `group.net.familygreenhouse.app`. It must match `WidgetSnapshot.appGroup`. The
   group has to exist on the developer account, and both provisioning profiles
   have to include it.
4. Set the extension's deployment target. WidgetKit needs iOS 14; the app targets
   iOS 15, so 15 keeps them in step.
5. Register the plugin where `NativeReviewPlugin` is registered, in
   `MainViewController.swift`.
6. Add a privacy manifest to the extension. It reads `UserDefaults` from an App
   Group, which is a required-reason API (`CA92.1`).

## Still to write, on the web side

- A `nativeWidget` service like `services/nativeReview.ts`, guarded so it is a no-op
  off iOS.
- A call to `setSnapshot` when the Today query settles with data, built from the same
  rows the Today page shows. Do not call it for a read that failed: the widget should
  keep its last snapshot and its "as of" time.
- A call to `clear` on sign-out, on account deletion, and when the active household
  changes.
- Tests for all three.

## Before it ships

- Build and run it on a device in each of the three sizes, in light and dark, with
  Dynamic Type at its largest setting.
- Check VoiceOver reads each line once.
- Update the App Store privacy answers only if the snapshot gains a field. Today it
  holds nothing the app does not already hold.
- The iPhone app is iPhone-only for its first review (ADR 0043). A new extension in
  a build that is already in review means a new build.
