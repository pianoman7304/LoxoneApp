# Architecture & GUI Improvement Proposals

## Summary

The app has a solid MVVM foundation, but several architectural patterns and UI decisions limit scalability, testability, and user experience. The proposals below are ordered by impact.

---

## Architecture Proposals

### 1. Introduce Protocol-Based Service Interfaces (High Impact)

**Current problem:** All ViewModels reference concrete singletons (`LoxoneService.shared`, `NetworkMonitor.shared`). This makes unit testing impossible — you can't substitute a fake service. It also creates tight coupling between layers.

**Proposal:** Define protocols for every service, and inject implementations via initializers.

```swift
// Define the contract
protocol LoxoneServiceProtocol {
    var connectionState: LoxoneConnectionState { get }
    var structure: LoxoneStructure? { get }
    func connect() async throws
    func sendCommand(uuid: String, command: String) async throws
    // ...
}

// LoxoneService conforms to it
extension LoxoneService: LoxoneServiceProtocol {}

// ViewModel takes a protocol, not the concrete type
@MainActor
final class LoxoneViewModel: ObservableObject {
    init(
        service: any LoxoneServiceProtocol = LoxoneService.shared,
        networkMonitor: any NetworkMonitorProtocol = NetworkMonitor.shared
    ) { ... }
}
```

**Benefits:** ViewModels become fully unit-testable with mock services. Enables A/B testing of network strategies. Removes all singleton dependencies from business logic.

---

### 2. Unify State into a Single AppState Observable (Medium Impact)

**Current problem:** State is spread across `LoxoneViewModel`, `UserViewModel`, `FloorViewModel`, and all service `@Published` properties. Views subscribe to multiple objects, causing redundant redraws and complex dependency tracking.

**Proposal:** Introduce a single `AppState` that owns all UI-visible state. ViewModels become action handlers, not state stores.

```swift
@MainActor
@Observable
final class AppState {
    var connectionState: LoxoneConnectionState = .disconnected
    var currentUser: UserProfile?
    var floors: [Floor] = []
    var selectedFloor: Floor?
    var selectedRoom: LoxoneRoom?
    var structure: LoxoneStructure?
    var isLoading = false
    var error: String?
}
```

Views observe `AppState` directly. Services publish into `AppState`. This replaces `@ObservableObject` + `@Published` chains with the newer `@Observable` macro (less boilerplate, finer-grained updates).

---

### 3. Replace Polling with Event-Driven State Updates (Medium Impact)

**Current problem:** `LoxoneService` runs a 5-second timer that fetches states for the current room. If WebSocket fails, all devices are polled sequentially with 100ms delays between requests — generating many HTTP calls and significant latency.

**Proposal:** Make WebSocket the primary channel and only fall back to targeted HTTP fetches on reconnect. When WebSocket is live, disable polling entirely. When WebSocket drops, fetch only the current room's states once on reconnect.

```swift
// Replace the poll loop with a smarter reconnect strategy
private func onWebSocketReconnected() async {
    guard let roomUUID = currentRoomUUID else { return }
    await fetchRoomStatesImmediate(roomUUID: roomUUID)
    // No further polling — WebSocket handles updates
}
```

**Benefits:** Reduces server load dramatically, eliminates the latency of sequential polling, improves battery life on iOS.

---

### 4. Extract State Parsing into a Dedicated Parser Layer (Medium Impact)

**Current problem:** `LoxoneService` contains ~100 lines of string-parsing logic (extracting doubles from `"38%"`, `"23.1°"`, European decimal formats) mixed with networking code. This logic is not tested and is fragile.

**Proposal:** Move all value parsing to a `LoxoneValueParser` struct:

```swift
struct LoxoneValueParser {
    static func extractDouble(from string: String) -> Double?
    static func parseStateUpdate(_ text: String) -> [String: Double]
}
```

This makes parsing independently testable and separates concerns cleanly.

---

### 5. Replace SwiftData `Floor` with a Repository Pattern (Low-to-Medium Impact)

**Current problem:** `LoxoneViewModel` directly uses `ModelContext` for CRUD operations — fetching, inserting, deleting, saving. This spreads persistence logic across the ViewModel.

**Proposal:** Introduce a `FloorRepository` that owns all SwiftData operations:

```swift
@MainActor
final class FloorRepository {
    private let context: ModelContext

    func all() throws -> [Floor]
    func create(name: String, icon: String) throws -> Floor
    func delete(_ floor: Floor) throws
    func assign(roomUUID: String, to floor: Floor) throws
}
```

ViewModels call the repository; they never touch `ModelContext` directly. This makes ViewModels testable with an in-memory repository stub.

---

### 6. Introduce Error Handling Strategy (Low Impact but Correctness)

**Current problem:** Almost every `try?` call silently discards errors (`try? context.save()`, `try? modelContext?.save()`). If SwiftData save fails, the user sees no feedback and data may be lost.

**Proposal:** Wrap persistence calls in a consistent error boundary:

```swift
func save() {
    do {
        try modelContext.save()
    } catch {
        // Propagate to AppState.error for display
        appState.error = "Failed to save: \(error.localizedDescription)"
    }
}
```

---

## GUI Proposals

### 7. Flatten Navigation: Room-First on iPhone (High Impact)

**Current problem:** The 3-column `NavigationSplitView` (Floors → Rooms → Devices) is logical on iPad/Mac but awkward on iPhone. On a compact screen, users must navigate through two empty columns before seeing devices.

**Proposal:**
- **iPhone:** `TabView` with tabs for Rooms and Settings. Tapping a room navigates directly to its devices. Floors become an optional filter, not a required first step.
- **iPad/Mac:** Keep `NavigationSplitView` as-is.

```swift
#if os(iOS)
var body: some View {
    if horizontalSizeClass == .compact {
        RoomTabView() // flat list of rooms, optional floor filter
    } else {
        ThreeColumnSplitView() // existing layout
    }
}
#endif
```

---

### 8. Dashboard / Favourites View (High UX Impact)

**Current problem:** Every session starts at the floor list — even if the user always goes to the same room. There's no "home" screen showing the most-used devices.

**Proposal:** Add a **Dashboard** tab (or the default landing view) that shows:
- Favourite devices (quick toggles)
- Recently visited rooms
- A summary of active devices count per floor
- Climate overview (temperature/humidity sensors)

The `WidgetDataStore` already stores favourite devices — surface this in the main app.

---

### 9. Unified Device Card Design (Medium Impact)

**Current problem:** Each device type (`SwitchCard`, `DimmerCard`, `JalousieCard`, `SensorCard`, `LightControllerCard`) is a completely separate SwiftUI view with duplicated card chrome (background, corner radius, shadow, title layout). Changing the card style requires edits in 5+ files.

**Proposal:** Extract a `DeviceCard` container view that provides the common chrome, with a `content` closure for the control-specific controls:

```swift
struct DeviceCard<Content: View>: View {
    let control: LoxoneControl
    let isOn: Bool
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack {
            DeviceCardHeader(control: control, isOn: isOn)
            content()
        }
        .cardStyle()
    }
}
```

All card types use `DeviceCard` as a wrapper. Style changes happen in one place.

---

### 10. Inline State Feedback on Device Cards (Medium UX Impact)

**Current problem:** When a user taps a switch or moves a dimmer slider, there's no visual acknowledgment until the server response arrives (which may take 500ms–2s). The card looks unresponsive.

**Proposal:** Apply optimistic UI updates — immediately reflect the commanded state locally, then reconcile with the server response:

```swift
func toggleSwitch(_ uuid: String) async {
    // Immediately update local state
    stateStore.update(uuid: uuid, value: stateStore.isOn(uuid) ? 0 : 1)

    do {
        try await loxoneService.sendCommand(uuid: uuid, command: "Pulse")
    } catch {
        // Revert on failure
        stateStore.update(uuid: uuid, value: stateStore.isOn(uuid) ? 0 : 1)
    }
}
```

---

### 11. Connection Status UX Simplification (Low-Medium Impact)

**Current problem:** The connection state badge in `ContentView` shows the raw `LoxoneConnectionState` description ("Connecting...", "Error: ...") overlaid on the nav bar. Error messages can be long and technical. On reconnect attempts, the badge flickers between states.

**Proposal:**
- Replace the text overlay with a colored dot (green/orange/red) in the toolbar — less intrusive.
- Show a non-blocking banner only when connection state changes to `.error` (not `.connecting`).
- Auto-dismiss the banner after 5 seconds if connection recovers.

---

### 12. Settings Consolidation (Low Impact)

**Current problem:** Settings are split across `SettingsView` (tab-based), `ConnectionSettingsView`, `UserProfileEditView`, `UserManagementView`, and `NotificationSettingsView` — 5 separate views. The tab structure inside `SettingsView` is only shown on macOS. On iOS, settings are reached via a sheet.

**Proposal:** Consolidate into a single `SettingsView` using a `List` with `Section` groupings (standard iOS Settings pattern). Remove the tab-based structure in favour of a drill-down navigation list. This matches iOS design conventions and reduces code.

---

## Testability Improvements (Architectural)

The following changes would unlock testing for the currently untested layers:

| Layer | Current Blocker | Fix |
|---|---|---|
| `LoxoneService` | `URLSession` + self-signed certs, no injection | Inject `URLSession` via protocol |
| `UserManager` | `KeychainManager` side effects | Inject `KeychainManager` protocol |
| `LoxoneViewModel` | Concrete singleton services | Protocol injection (Proposal 1) |
| `FloorViewModel` | `ModelContext` directly used | `FloorRepository` abstraction (Proposal 5) |
| State parsing | Mixed into `LoxoneService` | `LoxoneValueParser` struct (Proposal 4) |

---

## Priority Ordering

| Priority | Proposal | Effort | Impact |
|---|---|---|---|
| 1 | Protocol-based service interfaces | Medium | High — unlocks all VM testing |
| 2 | iPhone room-first navigation | Small | High UX |
| 3 | Dashboard / Favourites | Medium | High UX |
| 4 | Unified DeviceCard container | Small | Medium — maintainability |
| 5 | Optimistic UI on device cards | Small | Medium UX |
| 6 | LoxoneValueParser extraction | Small | Medium — correctness |
| 7 | Replace polling with event-driven | Medium | Medium perf + battery |
| 8 | Single AppState observable | Large | Medium — cleaner architecture |
| 9 | FloorRepository | Small | Low-Medium — testability |
| 10 | Error handling on saves | Small | Low — correctness |
| 11 | Connection status UX | Small | Low-Medium UX |
| 12 | Settings consolidation | Medium | Low UX |
