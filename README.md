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
`tools/mock-miniserver` serves a realistic LoxAPP3.json for the "Bramasole" house (floors UG/EG/OG + outside; lights with moods, dimmers, blinds, room controllers, temperature/humidity/CO2 sensors, meters with statisticV2, windows, gate, alarm, pushbuttons, text states). It implements the token handshake including RSA/AES command encryption, binary event framing with separate headers (and estimated headers), keepalive, commands that update state, `gethistory`, and statistics V1 + V2 with generated history. Test hooks: `/__mock/kick`, `/__mock/set`, `/__mock/commands`.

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
| `review:shots` | regenerate `review/screenshots/` (iphone 393x852, desktop 1440x900, light + dark) |
| `check` | typecheck + lint + vitest + playwright |
| `e2e:real` | read-only smoke test of the real Miniserver (run manually) |
| `mac:dev`, `mac:build`, `mac:build:debug` | Tauri macOS |
| `ios:init`, `ios:dev`, `ios:build`, `ios:build:sim`, `ios:open` | Tauri iOS |

## Architecture notes
- Protocol: header and payload arrive as separate WebSocket messages (`FrameParser`); UUIDs are little-endian 8-4-4-16; token auth via getkey2 -> getjwt (encrypted on ws://) -> authwithtoken; keepalive every 30 s (RTT shown as quality); LoxAPP3 cached and checked with `LoxAPPversion3`; initial tables then deltas; control commands never update state optimistically.
- State: one store keyed by state UUID with per-key subscriptions; events applied once per frame.
- Stats: `StatsRepository` merges Miniserver statistics (V1 months cached forever once past, V2 past days cached forever) with a local IndexedDB cache (raw 72 h, 5-min rollups, hourly forever).
- Safety: read-only guard in the client (deny by default) and again in the bridge; "All lights off" is an allow-list of lights.

## iOS
`npm run ios:build:sim` builds for the simulator (`aarch64-sim`). Device builds need a development team: set `bundle.iOS.developmentTeam` in `src-tauri/tauri.conf.json` (or `APPLE_DEVELOPMENT_TEAM`) and run `npm run ios:build`. `src-tauri/Info.ios.plist` adds `NSLocalNetworkUsageDescription` and allows plain ws/http on the LAN.

### iOS simulator build note
With Xcode 27.1 (only the iOS 27.0 simulator runtime installed) `tauri ios build` aborts with "Xcode Simulator SDK 27.1 is not installed" even though the SDK exists. Workaround used to verify the build: `cargo build --target aarch64-apple-ios-sim` in `src-tauri`, copy `target/aarch64-apple-ios-sim/debug/libloxone_app_lib.a` to `src-tauri/gen/apple/Externals/arm64/debug/libapp.a`, copy `dist/*` into `src-tauri/gen/apple/assets`, then `xcodebuild -project src-tauri/gen/apple/loxone-app.xcodeproj -scheme loxone-app_iOS -configuration debug -sdk iphonesimulator -arch arm64 CODE_SIGNING_ALLOWED=NO build` with the "Build Rust Code" phase temporarily set to `exit 0`. Installing the matching simulator runtime (Xcode > Settings > Components) should make `npm run ios:build:sim` work directly.
