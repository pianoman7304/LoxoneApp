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
`tools/mock-miniserver` serves a realistic LoxAPP3.json for the "Bramasole" house (real room names from the Bramasole model incl. two deliberately dirty ones; lights with moods, dimmers, blinds, room controllers, temperature/humidity/CO2 sensors, meters with statisticV2, windows, gate, alarm, pushbuttons, text states). It implements the token handshake including RSA/AES command encryption, binary event framing with separate headers (and estimated headers), keepalive, commands that update state, `gethistory`, and statistics V1 + V2 with generated history. Test hooks: `/__mock/kick`, `/__mock/set`, `/__mock/commands`, `/__mock/initial-delay?ms=`, and (round 5) `/__mock/light-delay?ms=2000`, which sends the light and mood states that long after all other states, like a Miniserver that delivers them in a later frame (`startMock({ lightStatesDelayMs })`).

## Real Miniserver
1. `cp .env.example .env.local` and fill in `LOX_HOST`, `LOX_USER`, `LOX_PASSWORD` (optional `LOX_SERIAL`, `LOX_PORT`, `LOX_TLS`). `.env.local` is gitignored; nothing else ever holds the password.
2. `npm run dev:all` now starts the bridge against the real device (the mock is not started). The bridge is read-only by default (`LOX_READONLY=1`); set `LOX_READONLY=0` only when you deliberately want to send commands.
3. `npm run real:prelogin` checks the real Miniserver **without a password** (cfg/api, `getPublicKey` parsing, WebSocket open, `keyexchange`, the shape of `getkey2`, and that the session stops at "Sign in required"). Read-only.
4. `npm run e2e:real` runs read-only smoke checks (connect, auth, structure, initial tables, uuid resolution, one statistics fetch). It exits with a clear message if `.env.local` is missing.
5. `npm run real:dump-types` (you run it, after putting `LOX_PASSWORD` in `.env.local` yourself) logs in read-only and writes a **sanitised** summary to `tools/mock-miniserver/fixtures/real-types.json`: control types, state names, details keys, units, statistic presence and anonymous per-room counts, with no names, UUIDs, serials or IPs. `MOCK_HOUSE=real-types npm run mock` then serves a house made of exactly those types.
6. `review/real-device-checklist.md` is the step-by-step list for the real Miniserver and the iPhone (token exchange, wrong-password codes, fenc, statistics, secured controls, Local Network prompt, back swipe, haptics, 3D frame time).

In the native app, enter host/user/password on the login screen. Only the token is stored.

## Scripts
| Script | Purpose |
| --- | --- |
| `dev`, `dev:all`, `mock`, `bridge` | development servers |
| `build` | typecheck + production build |
| `typecheck`, `lint`, `test` | tsc, eslint, vitest |
| `e2e` | Playwright (desktop + phone projects) against dev server + bridge + mock |
| `e2e:3d` | Playwright `house3d` project: WebGL via SwiftShader (real raycast picking, level peel, labels, camera fit, style, screenshots); skip on a GPU-less CI |
| `bundle:size` | production build + gzip size table (3D chunk budget 300 kB: 277.9 kB now; the main chunk `index` is 115.0 kB gzip; Insights and the House are lazy chunks) |
| `review:shots` | regenerate `review/screenshots/` (iphone 393x852, desktop 1440x900, light + dark). Every shot waits for "Live", for `#main[data-states=ready]` and for no card showing "–" after each navigation; the dark shots use the same page and data as the light ones (`emulateMedia`); shot 24 is Home with the light states 2 s late |
| `check` | typecheck + lint + vitest + playwright (incl. `e2e:3d`) |
| `e2e:real` | read-only smoke test of the real Miniserver (run manually) |
| `real:prelogin` | read-only checks of the real Miniserver without a password |
| `real:dump-types` | (you run it) sanitised control-type summary of the real house for the mock |
| `mac:dev`, `mac:build`, `mac:build:debug` | Tauri macOS |
| `ios:init`, `ios:dev`, `ios:build`, `ios:build:sim`, `ios:open` | Tauri iOS |

## Architecture notes
- Shared core: the Loxone protocol client, the house model and the Node transport live in the npm workspace package `packages/core` (`@bramasole/core`), also used by the Bramasole control center. See `packages/core/README.md`.
- Protocol: header and payload arrive as separate WebSocket messages (`FrameParser`); UUIDs are little-endian 8-4-4-16; token auth via getkey2 -> getjwt (encrypted on ws://) -> authwithtoken; keepalive every 30 s (RTT shown as quality); LoxAPP3 cached and checked with `LoxAPPversion3`; initial tables then deltas; control commands never update state optimistically.
- State: one store keyed by state UUID with per-key subscriptions; events applied once per frame.
- Stats: `StatsRepository` merges Miniserver statistics (V1 months cached forever once past, V2 past days cached forever) with a local IndexedDB cache (raw 72 h, 5-min rollups, hourly forever).
- Safety: read-only guard in the client (deny by default) and again in the bridge; "All lights off" is an allow-list of lights.

## House tab (plan, mapping, 3D)
- The header has a visible **2D | 3D** switch; on the selected level of the 3D view the walls are cut at 1 m (section cut) and a soft contact shadow sits under the house; compact chips keep a short room name. In 2D, a room whose name does not fit gets a marker dot and a callout on tap, and on a phone the room chips under the plan use the empty stage height.
- `/house` shows the house from `public/models/bramasole/` (produced by the separate 3D pipeline, read only). The page is a compact header (title, level control All/OG/EG/UG, overlay mode, ⋯ menu), three global chips in a grid (alarm, outside temperature, open windows incl. window contacts) and a **stage that fills exactly the space down to the tab bar** (no scroll trap); the legend is a chip row inside the stage. On a phone the overlay mode (Lights, Climate, Air, Shading, Security) is a menu; the zoom pill is for pointers only (touch pinches and double-taps).
- **2D plan** (phone default and loading state of 3D): polygons from `rooms.json` plus wall outlines from `floorplan_*.svg`. Names are measured and fitted into the polygon (one line, two lines, rotated, short name, none: nothing is ever truncated), picking is nearest-polygon (12 px tolerance), a small room (< 44 pt) shows a callout with its full name and zooms on a double tap, unmapped rooms have dashed outlines, "All" is an overview where a tap opens that floor.
- **3D** (three + react-three-fiber + drei, one lazy chunk of about 277 kB gzip, `bramasole.glb` with meshopt, no CDN): default **Model** style (neutral, theme-aware materials, vegetation hidden; "Realistic" in ⋯). Rooms of the selected level always have a fill and an outline (unmapped dashed); labels and badges are DOM chips of a fixed screen size (44 pt hit area, overlap culling, larger rooms win, faded while orbiting); "All" is a non-pickable overview with one summary chip per level, a tap peels to the level under it; the camera fits the room polygons of the level (at least 70 % of the canvas width on a phone). Camera presets (Overview, Street, Garden), Style and Surroundings live in ⋯, Reset stays on the canvas. The performance probe starts when the GLB has arrived, measures render time without a rAF loop, and only a frame-time failure is remembered. `?renderer=2d|3d`, `?hq=1` (dpr 2 with anti-aliasing in test mode, used for the review shots).
- Overlays: Lights, Climate (one blue to orange ramp: relative to the target where a controller exists, otherwise absolute), Air (**the fill is CO₂ only**; humidity is an outline plus a badge with units, so a room without a CO₂ sensor never reads as fresh air), Shading, Security (window contacts, WindowMonitor and gates). Several model rooms on one Loxone room show the badge once. `/house?room=<loxone room uuid>` highlights and centres a room; the room page has "Show on plan".
- Mapping (`/house/map`): model rooms are matched to Loxone rooms by a pure fuzzy matcher (umlaut folding, level hints, synonyms, Jaro-Winkler + trigram, at least 0.85 auto, 0.60-0.85 suggested). The screen shows the Loxone rooms without a 3D room first (with a suggestion where there is one), then "Needs attention", with "Linked" and "Not Loxone rooms" collapsed. A row, or a tap on an unlinked room on the plan, opens a bottom sheet with a large plan and ranked candidates ("Good match", "Possible", "Same as ..."); "Mark the other N as not Loxone rooms" clears the rest. Choices are stored with uuid and name.
- Floors of the Rooms tab: your choice, then the level of the mapped model room, then the room name, otherwise the "Assign floors" sheet (it waits for `rooms.json` and works on a snapshot of its list). Room names go through `displayRoomName()` (trimmed, level prefix removed) everywhere.
- Test hooks (`?e2e=1`): `window.__house = { ready, project(roomId), setPreset(name), groups(), extent(), style() }` and `window.__houseLabels()`.

## Device pages, Home, Search, locale
- Device pages are per type: **thermostat** (mode chips from `details.timerModes`, "Comfort until 22:40 (in 1 h 20 min)", a stepper that accumulates taps and sends one `setComfortModeTemp`), **blind** (position slider `manualPosition`, slats `manualLamelle`, Auto toggle with its real state, a glyph), **light** (moods and the circuits as dimmers/switches), **gate** (position bar, Open/Close disabled by `preventOpen`/`preventClose`), **alarm** (`delayedon/1`, `on/0`, `on/1`, `off`, `quit`). Control types and raw STATES are behind Settings > Advanced > Expert details. Command names were checked against the protocol text in `docs/protocol` of github.com/rudyberends/loxone-ts-client.
- Home: wrapping status tiles, compact cards (about 8 per phone screen), offline cards dimmed with "last known · 2 min ago" (taps explain instead of sending), nothing shows a default before the first states arrive (`–`), the controllers' own favourite moods and the Central controls of the structure.
- Search: ranked (name prefix, word, contains; room and kind weigh less), grouped by room with the floor, human kind names ("Light", "Blind"), plus Rooms and Scenes (light moods and scene pushbuttons).
- Locale: `lib/format/locale.ts` (Intl, 24-hour clock, `dd.MM.` dates; a 12-hour device locale falls back to de-CH) is used by charts, axes, readouts and Settings.

## Charts, collection and Insights
- "Collecting on this device" is decided by **time covered** (less than 2 % of the window or less than 10 minutes), not by sample count. Every chart always draws its last point as a dot; sparklines use the selected window as their x domain and are dotted below 10 % coverage; an e2e pixel probe checks that every loaded chart card has a visible mark. The thermostat page falls back to the statistics of the room's own sensor.
- Insights v2.1: the table follows the selected range and its "now" is the card's "now" (one live source), a "Target" legend for setpoints, one language for titles, shared scale on by default, no horizontal overflow on a phone, tappable rows. Energy page: production (yellow-green), consumption (blue) and grid (grey) colours, "Today, so far" and "This month, so far", self-sufficiency (bucket-wise, "about"), production and consumption on one chart, kWh with decimals.
- Charts: the x axis is exactly the requested window (a single sample no longer widens it to years); a lone sample is a dot; a locally collected series with fewer than two samples says "Collecting on this device since ...". Y ticks never repeat or show -0, 0..1 / 0..100 lanes have fixed ranges, "now" instead of "latest", colours follow the in-app theme, CO₂ (1000/1400 ppm) and humidity (40-60 %) bands, a dashed setpoint on the measurement, a min/max band for 30D/1Y (local days), and a one-line text summary under each chart.
- Collector: samples are buffered and written once a minute into append-only per-hour keys (`raw|series|YYYYMMDDHH`); compaction (raw to 5 min after 72 h, to hourly after a year), pruning of removed controls and a storage guard (above 50 MB the 5-minute buckets older than 90 days are folded) run on start and hourly; `navigator.storage.persist()` is requested. Local analog series are regular samples with a gap of 3 x the 5-minute heartbeat, so an app pause shows as a gap; step series hold for 3 x 30 minutes. Rollups of change-only and step series are time-weighted; the 1Y and 30D buckets are local days.
- Insights: an overview table (room, now, 24 h range, sparkline; sortable; a row opens the chart), then one card per room per quantity (the room's sensor, with the controller's setpoint as a dashed overlay), "Shared scale" and "Compare" (up to four rooms on one axis), activity as one timeline per room, and series without data folded behind "N without data".

## Security and safety notes
- The token lives in the macOS/iOS Keychain (Rust `secret_*` commands); `localStorage` is used only by the browser dev build. Strict CSP in `tauri.conf.json` (self only, `wasm-unsafe-eval` for the meshopt decoder, `blob: data:` in `connect-src` for GLB textures).
- Sign-out sends `killtoken`. `getjwt`/`refreshjwt` use `fenc` (encrypted responses). **Nothing is ever downgraded silently.** If fenc fails (an explicit error, no answer within 15 s, or an unreadable reply) over plain `ws://` to a **private** address (RFC 1918, loopback, link-local, `.local`), the login stops and the login screen asks once whether to continue with the token exchange unencrypted on the local network. The answer is remembered per host (Settings > Connection shows it with a Revoke / Ask again button). Never on TLS, never to a public or cloud host. `refreshjwt` follows the host's answer but never asks. Settings > Connection also shows "Token exchange: encrypted / not encrypted (approved by you) / over TLS".
- Opening a gate or door and disarming the alarm are confirmed with a sheet first (`confirmationFor` in `packages/core/src/loxone/controls.ts`: Gate `open`, door-named Pushbutton/Switch/TimedSwitch `pulse`/`on`, Alarm `off`, and the central variants), unless the control is secured: then the visualization password is the confirmation. A doorbell is not an opener.
- Secured controls (`isSecured`, inherited by sub controls) ask for the visualization password (`getvisusalt` -> `jdev/sps/ios`). The password is held in memory for 5 minutes, keyed by host + user, cleared when the page is hidden or left and on login; 401 and 500 both mean "wrong"; three wrong tries start a 30 s cooldown; the control is locked while the sheet is open.
- Backdrop taps are ignored for 400 ms after a sheet opens (a double tap cannot cancel its own password sheet). Every command button (cards and device pages) is pending-guarded: the ack is a change of a type-specific state (see `packages/core/src/loxone/ack.ts`), "Still sending…" appears after 4 s, a failure after 15 s, one haptic on the ack.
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

## Round 5 (review-04 section 5)
- **Per-control readiness.** A card, status tile or room waits for its *own* primary state (`primaryStateName` in `packages/core/src/loxone/controls.ts`: `activeMoods` for lights, `position` for blinds, gates and windows, `armed`, `tempActual`, `actual`, `value`, `active`) and shows "–" until it has a value (`describeControl(...).known`, the reader's `has`). The House overlay says "waiting for data" per room. The global `statesReady` flag waits for **both** initial tables (values and texts) and falls back after 4 s (a house without text states).
- **One "now" per card.** `nowView` (`lib/chart/readout.ts`) is the single "now": the live value when the link is live (stamp "now"), otherwise the last point with its own time. The header and the summary sentence both print it. While a card is collecting it prints "Collecting since 19:48 · now 18.6°" and no min, max or average; the average is time-weighted; digital values read On/Off (Armed/Disarmed), with "on for 3 h 10 min in 24H"; 7D, 30D and 1Y end with the running bucket as an open marker, never the instantaneous live value; a collecting card draws a 64 pt strip. The setpoint is the Miniserver's target series when it covers real time, otherwise a labelled horizontal dashed "Target now 21.5°" line inside the y range; one "Target" toggle for the Insights tab.
- **Confirm rules** (`packages/core/src/loxone/confirmRules.ts`): by type first (Gate, Intercom and IntercomV2 outputs, UpDownDigital and Window in a Garage room, Alarm off), names only as whole words with German compounds ("Garagentor", "Haustür" yes; "Motor", "Monitor", "Licht Garage", "Licht Eingang" no). Expert details has a per-device "Ask before sending: Automatic / Always / Never". The sheet closes itself after 30 s and "Open" re-checks that the same session is still connected. Command names checked against `docs/protocol/structure-file.txt` of github.com/rudyberends/loxone-ts-client (Gate, UpDownDigital, Window, Pushbutton, Alarm, Intercom).
- **House.** 3D label priority alert > data > mapped > unmapped; the phone level fit uses at most 10 % margin (steeper camera); the legend height is kept clear on desktop; the overview anchors the level chips at the level midpoint and lit rooms glow through the roof (x-ray). 2D "All" is three columns on wide screens with a count per level and an "Open" affordance; on a phone the chips under the plan list only the rooms the plan does not name ("Small rooms", one scrolling row); good states are green, CO₂ has four distinct steps.
- **Desktop and Home.** Device pages in two columns from 1180 px, the banner aligned to the content, a back/title divider, trailing Rooms chevrons; offline status tiles are dimmed with a clock glyph and scene chips are not active, "last known" is one line, the Power card no longer shows the lifetime total. Device pages: Auto | Shade | Manual segmented control, a blind rail glyph, circuit state labels, pushbutton "Ready / Last pushed 19:42". Energy: hatched running bar, whole-bucket x window, consumption and production side by side, tiles grouped by time base, English subtitles.
- **Not done / not verified:** see "Round 5 status" in `review/2026-10-20-review-04.md`. The release-build CSP smoke test is not implemented (the CSP unit test in `tests/csp.test.ts` still pins the policy).
