# Loxone Home

Phone-first smart-home app for a Loxone Miniserver. Tauri 2 (macOS + iOS) + React + TypeScript + Vite. It replaces an earlier SwiftUI app; web tech makes automated browser/Playwright review loops possible.

## Setup
```sh
npm install
npx playwright install chromium   # once, for e2e + screenshots
```
Requires Node 22+, Rust (with `aarch64-apple-ios` / `aarch64-apple-ios-sim` for iOS) and Xcode for the native builds.

## Develop (browser, against the mock)
```sh
npm run dev:all      # mock Miniserver (7777) + dev bridge (8787) + vite (5173)
```
Open http://localhost:5173 and press "Use demo Miniserver" (user `demo`, password `demo`; these are mock-only test credentials).

Individual pieces: `npm run mock`, `npm run bridge`, `npm run dev`. The browser cannot open raw Miniserver sockets (CORS, mixed content, self-signed TLS), so `tools/dev-bridge` relays HTTP/WebSocket frames. Inside Tauri the Rust commands in `src-tauri/src/lox.rs` do this instead.

## Mock Miniserver
`tools/mock-miniserver` serves a realistic LoxAPP3.json for the "Bramasole" house (real room names from the Bramasole model incl. two deliberately dirty ones; lights with moods, dimmers, blinds, room controllers, temperature/humidity/CO2 sensors, meters with statisticV2, windows, gate, alarm, pushbuttons, text states). It implements the token handshake including RSA/AES command encryption, binary event framing with separate headers (and estimated headers), keepalive, commands that update state, `gethistory`, and statistics V1 + V2 with generated history. Test hooks: `/__mock/kick`, `/__mock/set`, `/__mock/commands`.

## Real Miniserver
1. `cp .env.example .env.local` and fill in `LOX_HOST`, `LOX_USER`, `LOX_PASSWORD` (optional `LOX_SERIAL`, `LOX_PORT`, `LOX_TLS`). `.env.local` is gitignored; nothing else ever holds the password.
2. `npm run dev:all` now starts the bridge against the real device (the mock is not started). The bridge is read-only by default (`LOX_READONLY=1`); set `LOX_READONLY=0` only when you deliberately want to send commands.
3. `npm run e2e:real` runs read-only smoke checks (connect, auth, structure, initial tables, uuid resolution, one statistics fetch). It exits with a clear message if `.env.local` is missing.

In the native app, enter host/user/password on the login screen. Only the token is stored.

## Scripts
| Script | Purpose |
| --- | --- |
| `dev`, `dev:all`, `mock`, `bridge` | development servers |
| `build` | typecheck + production build |
| `typecheck`, `lint`, `test` | tsc, eslint, vitest |
| `e2e` | Playwright (desktop + phone projects) against dev server + bridge + mock |
| `e2e:3d` | Playwright `house3d` project: WebGL via SwiftShader (real raycast picking, level peel, labels, camera fit, style, screenshots); skip on a GPU-less CI |
| `bundle:size` | production build + gzip size table (3D chunk budget 300 kB, main bundle 158 kB) |
| `review:shots` | regenerate `review/screenshots/` (iphone 393x852, desktop 1440x900, light + dark) |
| `check` | typecheck + lint + vitest + playwright (incl. `e2e:3d`) |
| `e2e:real` | read-only smoke test of the real Miniserver (run manually) |
| `mac:dev`, `mac:build`, `mac:build:debug` | Tauri macOS |
| `ios:init`, `ios:dev`, `ios:build`, `ios:build:sim`, `ios:open` | Tauri iOS |

## Architecture notes
- Protocol: header and payload arrive as separate WebSocket messages (`FrameParser`); UUIDs are little-endian 8-4-4-16; token auth via getkey2 -> getjwt (encrypted on ws://) -> authwithtoken; keepalive every 30 s (RTT shown as quality); LoxAPP3 cached and checked with `LoxAPPversion3`; initial tables then deltas; control commands never update state optimistically.
- State: one store keyed by state UUID with per-key subscriptions; events applied once per frame.
- Stats: `StatsRepository` merges Miniserver statistics (V1 months cached forever once past, V2 past days cached forever) with a local IndexedDB cache (raw 72 h, 5-min rollups, hourly forever).
- Safety: read-only guard in the client (deny by default) and again in the bridge; "All lights off" is an allow-list of lights.

## House tab (plan, mapping, 3D)
- `/house` shows the house from `public/models/bramasole/` (produced by the separate 3D pipeline, read only). The page is a compact header (title, level control All/OG/EG/UG, overlay mode, ⋯ menu), three global chips in a grid (alarm, outside temperature, open windows incl. window contacts) and a **stage that fills exactly the space down to the tab bar** (no scroll trap); the legend is a chip row inside the stage. On a phone the overlay mode (Lights, Climate, Air, Shading, Security) is a menu; the zoom pill is for pointers only (touch pinches and double-taps).
- **2D plan** (phone default and loading state of 3D): polygons from `rooms.json` plus wall outlines from `floorplan_*.svg`. Names are measured and fitted into the polygon (one line, two lines, rotated, short name, none: nothing is ever truncated), picking is nearest-polygon (12 px tolerance), a small room (< 44 pt) shows a callout with its full name and zooms on a double tap, unmapped rooms have dashed outlines, "All" is an overview where a tap opens that floor.
- **3D** (three + react-three-fiber + drei, one lazy chunk of about 277 kB gzip, `bramasole.glb` with meshopt, no CDN): default **Model** style (neutral, theme-aware materials, vegetation hidden; "Realistic" in ⋯). Rooms of the selected level always have a fill and an outline (unmapped dashed); labels and badges are DOM chips of a fixed screen size (44 pt hit area, overlap culling, larger rooms win, faded while orbiting); "All" is a non-pickable overview with one summary chip per level, a tap peels to the level under it; the camera fits the room polygons of the level (at least 70 % of the canvas width on a phone). Camera presets (Overview, Street, Garden), Style and Surroundings live in ⋯, Reset stays on the canvas. The performance probe starts when the GLB has arrived, measures render time without a rAF loop, and only a frame-time failure is remembered. `?renderer=2d|3d`, `?hq=1` (dpr 2 with anti-aliasing in test mode, used for the review shots).
- Overlays: Lights, Climate (one blue to orange ramp: relative to the target where a controller exists, otherwise absolute), Air (CO₂ and humidity), Shading, Security (window contacts, WindowMonitor and gates). Several model rooms on one Loxone room show the badge once. `/house?room=<loxone room uuid>` highlights and centres a room; the room page has "Show on plan".
- Mapping (`/house/map`): model rooms are matched to Loxone rooms by a pure fuzzy matcher (umlaut folding, level hints, synonyms, Jaro-Winkler + trigram, at least 0.85 auto, 0.60-0.85 suggested). The screen shows the Loxone rooms without a 3D room first (with a suggestion where there is one), then "Needs attention", with "Linked" and "Not Loxone rooms" collapsed. A row, or a tap on an unlinked room on the plan, opens a bottom sheet with a large plan and ranked candidates ("Good match", "Possible", "Same as ..."); "Mark the other N as not Loxone rooms" clears the rest. Choices are stored with uuid and name.
- Floors of the Rooms tab: your choice, then the level of the mapped model room, then the room name, otherwise the "Assign floors" sheet (it waits for `rooms.json` and works on a snapshot of its list). Room names go through `displayRoomName()` (trimmed, level prefix removed) everywhere.
- Test hooks (`?e2e=1`): `window.__house = { ready, project(roomId), setPreset(name), groups(), extent(), style() }` and `window.__houseLabels()`.

## Charts, collection and Insights
- Charts: the x axis is exactly the requested window (a single sample no longer widens it to years); a lone sample is a dot; a locally collected series with fewer than two samples says "Collecting on this device since ...". Y ticks never repeat or show -0, 0..1 / 0..100 lanes have fixed ranges, "now" instead of "latest", colours follow the in-app theme, CO₂ (1000/1400 ppm) and humidity (40-60 %) bands, a dashed setpoint on the measurement, a min/max band for 30D/1Y (local days), and a one-line text summary under each chart.
- Collector: samples are buffered and written once a minute into append-only per-hour keys (`raw|series|YYYYMMDDHH`); compaction (raw to 5 min after 72 h, to hourly after a year), pruning of removed controls and a storage guard (above 50 MB the 5-minute buckets older than 90 days are folded) run on start and hourly; `navigator.storage.persist()` is requested. Local analog series are regular samples with a gap of 3 x the 5-minute heartbeat, so an app pause shows as a gap; step series hold for 3 x 30 minutes. Rollups of change-only and step series are time-weighted; the 1Y and 30D buckets are local days.
- Insights: an overview table (room, now, 24 h range, sparkline; sortable; a row opens the chart), then one card per room per quantity (the room's sensor, with the controller's setpoint as a dashed overlay), "Shared scale" and "Compare" (up to four rooms on one axis), activity as one timeline per room, and series without data folded behind "N without data".

## Security and safety notes
- The token lives in the macOS/iOS Keychain (Rust `secret_*` commands); `localStorage` is used only by the browser dev build. Strict CSP in `tauri.conf.json` (self only, `wasm-unsafe-eval` for the meshopt decoder, `blob: data:` in `connect-src` for GLB textures).
- Sign-out sends `killtoken`. `getjwt`/`refreshjwt` use `fenc` (encrypted responses). The app falls back to `enc` **only** when the Miniserver answers the fenc `getjwt` with an explicit error, for that session only, never after a timeout or an unreadable reply, never because of `refreshjwt`. Settings > Connection shows "Token exchange: encrypted / not encrypted / over TLS".
- Secured controls (`isSecured`, inherited by sub controls) ask for the visualization password (`getvisusalt` -> `jdev/sps/ios`). The password is held in memory for 5 minutes, keyed by host + user, cleared when the page is hidden or left and on login; 401 and 500 both mean "wrong"; three wrong tries start a 30 s cooldown; the control is locked while the sheet is open.
- Every command button (cards and device pages) is pending-guarded: the ack is a change of a type-specific state (see `lib/loxone/ack.ts`), "Still sending…" appears after 4 s, a failure after 15 s, one haptic on the ack.
- Edge swipe back exists only on pushed routes (device, room, mapping, settings); tab links replace the history entry; canvases, the House stage and chip rows are excluded; no JS fallback in iOS Safari; the native WKWebView gesture is switched per route from Rust.
- Dev bridge: Origin check on the WebSocket upgrade and cross-origin HTTP, and `enc`/`fenc` wrappers only before `enablebinstatusupdate` when read-only.
- Thermostat +/- uses `setComfortModeTemp` (temporary until the comfort period ends), never the permanent `setComfortTemperature`.
- Settings: Miniserver time zone (default Europe/Zurich), House renderer/mode/level/style/mapping, floor choices.

## iOS
`npm run ios:build:sim` builds for the simulator (`aarch64-sim`). Device builds need a development team: set `bundle.iOS.developmentTeam` in `src-tauri/tauri.conf.json` (or `APPLE_DEVELOPMENT_TEAM`) and run `npm run ios:build`. `src-tauri/Info.ios.plist` adds `NSLocalNetworkUsageDescription` and allows plain ws/http on the LAN.

### iOS simulator build note
With Xcode 27.1 (only the iOS 27.0 simulator runtime installed) `tauri ios build` aborts with "Xcode Simulator SDK 27.1 is not installed" even though the SDK exists. Workaround used to verify the build: `cargo build --target aarch64-apple-ios-sim` in `src-tauri`, copy `target/aarch64-apple-ios-sim/debug/libloxone_app_lib.a` to `src-tauri/gen/apple/Externals/arm64/debug/libapp.a`, copy `dist/*` into `src-tauri/gen/apple/assets`, then `xcodebuild -project src-tauri/gen/apple/loxone-app.xcodeproj -scheme loxone-app_iOS -configuration debug -sdk iphonesimulator -arch arm64 CODE_SIGNING_ALLOWED=NO build` with the "Build Rust Code" phase temporarily set to `exit 0`. Installing the matching simulator runtime (Xcode > Settings > Components) should make `npm run ios:build:sim` work directly.

## Testing on your phone (LAN)

`npm run dev:lan` starts the mock, the bridge and Vite over HTTPS on all interfaces (Web Crypto needs a secure context).
It needs a self-signed cert in `.certs/` (gitignored):

```bash
mkdir -p .certs && openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=Loxone Home dev" \
  -addext "subjectAltName=IP:$(ipconfig getifaddr en0),DNS:localhost,DNS:$(scutil --get LocalHostName).local" \
  -addext "extendedKeyUsage=serverAuth" -addext "basicConstraints=critical,CA:FALSE" \
  -keyout .certs/dev-key.pem -out .certs/dev-cert.pem
# iOS rejects server certs without extendedKeyUsage=serverAuth (Safari then offers no "visit anyway")
```

Open `https://<mac-ip>:5173` on the phone (same Wi-Fi) and accept the certificate warning. The bridge only accepts
the LAN origins passed in `BRIDGE_ORIGINS`. With `LOX_HOST` in `.env.local` it bridges to the real Miniserver (read-only by default).
