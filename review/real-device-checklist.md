# Real-device checklist (Miniserver 10.0.0.11, firmware 17.1.7.27, ws:// port 80, iPhone)

Who runs this: **you**, not the assistant. The assistant never had the password and has never sent a command to the real Miniserver. Everything below that says "expected" is what the code is built to do; none of it has been confirmed on the device unless the section says so.

Rules for the whole session:
- Read-only first. Parts A to D need no device command. Part E (secured controls, gate, alarm) sends commands: do it with someone at home, in daylight, with the garage door area clear.
- The password goes into `.env.local` (`LOX_PASSWORD=...`, the file is gitignored) or into the login form. Never into a chat, a commit or a screenshot.
- Remove `LOX_PASSWORD` from `.env.local` again when you are done.

---

## A. What was already checked without a password (the assistant, read-only, 2026-10-20)

`npm run real:prelogin` talks to 10.0.0.11 without logging in and sends no control command.

| Step | Result on the real Miniserver |
|---|---|
| `jdev/cfg/api` | reply code 200, version 17.1.7.27, `local: true`, event slots free. The value is a Python-style dict with single quotes: it is not JSON and the app never parses it as JSON. |
| `jdev/sys/getPublicKey` | an SPKI public key inside `-----BEGIN CERTIFICATE-----` headers (no line breaks), RSA 4096 bit, e = 65537. The parser reads it. |
| WebSocket open (`remotecontrol`) | opens. |
| `jdev/sys/keyexchange/...` | code 200 (the RSA-encrypted AES key was accepted). |
| `jdev/sys/getkey2/admin` | code 200. `key` is 40 bytes of hex, `salt` is 35 bytes of hex, `hashAlg` is SHA1. The code hex-decodes the key for the HMAC and puts the salt verbatim into `"{password}:{salt}"` (this is what the protocol document says: "Hashing", "Acquiring tokens"). |
| Session without a password | reaches `needs-login` with "Sign in required". |

Not covered by this: `getjwt` (needs the password), fenc, the structure, states, statistics, secured controls.

---

## B. Login and token exchange (read-only)

1. Put the password in `.env.local`. Start `npm run dev:lan` (or restart it), open the app on the phone, sign in with user `admin`.
2. Open **Settings > Connection**.

| Check | Expected | If it differs |
|---|---|---|
| State | `connected`, with a round trip in ms. | Note the text of the banner. |
| Token exchange | **encrypted**: the Miniserver answered the `fenc` getjwt with an AES-encrypted reply that the app could read. | See "fenc did not work" below. |
| Unencrypted fallback | "Not needed so far (you are asked if fenc fails)". | |
| Token valid until | a date a few weeks ahead (the app token lasts weeks). | |

**If fenc did not work.** The login stops (after up to 15 s) with the card "Your Miniserver did not answer the encrypted token request". Nothing was sent unencrypted. You choose:
- *Not now*: nothing is sent, the choice "declined" is remembered for this host, and Settings shows "Declined" with an "Ask again" button.
- *Continue unencrypted*: the app signs in with `enc` only. The password hash is still never sent in clear, but the JWT in the reply is not AES-encrypted. Settings then shows "Token exchange: not encrypted (approved by you...)" and "Unencrypted fallback: Approved for this Miniserver" with a "Revoke" button. Please also note which of `refused`, `timeout`, `unreadable` the prompt gave as the reason (it is in the browser console as `[loxone] fenc ...`).

3. Sign out and in once more (this makes a fresh `getjwt`; a stored token proves nothing about fenc). Same expectations.

## C. Wrong password codes (read-only, but it counts as a failed login)

Do this **once**, deliberately. The Miniserver has its own brute-force counter and may block your IP for a while after a few failed logins (close code 4003, shown as "Blocked by the Miniserver after too many failed logins").

1. Sign out. Enter a wrong password.
2. Expected: the login screen shows "Wrong user name or password" (reply code 401 to `getjwt`). The login form stays.
3. Write down whether the reply was 401 or something else (the console prints `getjwt failed (code)` for other codes).
4. Enter the right password. Expected: connected.

Do not repeat this more than twice.

## D. Structure, statistics, types (read-only)

1. `npm run e2e:real`. Expected: `connect + auth`, `structure` (rooms and controls counted), `initial tables` (hundreds to thousands of value states arrive), `uuids resolve to controls` close to 100 %, and one `statistics fetch` with samples.
2. `npm run real:dump-types`. Expected: it logs in read-only, prints the number of control types, and writes `tools/mock-miniserver/fixtures/real-types.json`. Open the file: it must contain **no** room or control names, UUIDs, serial numbers, IP addresses or URLs. If it does, tell the assistant and do not commit it.
3. `MOCK_HOUSE=real-types npm run mock` then `npm run dev` and "Use demo Miniserver": your house's control types appear (as "Type 1", "Type 2", ...). Look for types that render as a raw type name with no controls: those need a device page.
4. **Statistics, compared with Loxone's own app.** Pick one temperature sensor, one meter (energy) and one digital input with statistics. In this app open Insights (24 h and 30 D) and the device page. Expected: the 24 h min/max and the shape match the Loxone app within rounding; the energy bars (today, this month) match the Loxone totals; the days start at midnight Miniserver time (Settings > Miniserver clock: Europe/Zurich).
   - Charts must never show an empty grid. Right after a fresh install the local history says "Collecting on this device since ..." instead.
   - Note any series that is empty although Loxone has data.

## E. Commands (needs you present). Do these in this order.

**E1. Secured controls.** Find a control that is protected by a visualization password in Loxone Config (usually the alarm or the garage door).
1. Tap its action. Expected: a sheet asks for the visualization password (this is not the login password).
2. Double tap quickly on the button. Expected: one sheet, not a flicker and not a cancelled sheet.
3. Enter a **wrong** visualization password once. Expected: "Incorrect visualization password". Write down the reply code (401 or 500; the app treats both as wrong). Three wrong tries start a 30 s cooldown on the app side.
4. Enter the right one. Expected: the command runs, the card shows a busy state while it is in flight, then the new state.
5. Next secured action within 5 minutes: no new prompt. After leaving the app (home screen) and coming back: a prompt again.

**E2. Gates, door pulses, alarm.** For each of: the garage door/gate, a door-opener pushbutton, the alarm.
1. If the control is **not** secured: tapping Open / the door pushbutton must show a confirmation first ("Open Garagentor?" with a large Open button). A single tap must never open it.
2. If it **is** secured: no extra confirmation; the password sheet is the confirmation.
3. Gate page: a position bar shows how far it is open; "Open" is disabled while the Miniserver says opening is prevented (`preventOpen`), "Close" while closing is prevented.
4. Alarm: "Disarm" asks for confirmation unless secured.
5. Blind page: the Stop button is not highlighted by default.

**E3. fenc for commands.** Not applicable: only the token exchange uses fenc; commands travel as `enc` where required. Nothing to check.

## F. iPhone (native app)

Build and install on the phone (`npm run ios:build`, a development team is needed).

| Check | Expected |
|---|---|
| **Local Network prompt** | On first connect iOS asks "Allow Loxone Home to find and connect to devices on your local network". The first connect may fail before you tap Allow; after Allow the app must connect on its own within a few seconds (it retries on foreground), without you pressing Reconnect. If it never connects, Settings > Privacy > Local Network > Loxone Home is off. |
| **Back swipe** | On Home, Rooms, Insights, House, Search: a left-edge swipe does nothing. On a device page, a room page, Settings and the mapping screen: it goes back one level, and the previous screen is not a stale snapshot of another tab. On the House stage and on chip rows a swipe never navigates back. |
| **Haptics** | A light tap on a toggle gives one soft tick when the state actually changes, not on touch down; a timeout (switch the Miniserver off the Wi-Fi) gives an error buzz. Two quick taps give one tick. |
| **3D frame time** | House > 3D: orbiting is smooth (about 60 fps) on a recent iPhone and the phone does not get warm within a minute. If the probe decides it is too slow the app falls back to 2D and says so. "Realistic" style costs more than "Model". Idle (no touch) should be close to 0 % CPU. |
| **Background** | Home screen for 30 s, back: cards show "last known" dimmed for a moment, then live again; Settings shows `connected`. |
| **Locale** | Times are 24 h, dates are `dd.MM.`, decimal separator follows the phone region. |

## G. Report back

For the next review: Settings > Connection (token exchange line), the reply codes from C and E1, the Local Network behaviour, anything in D that did not match Loxone's app, and a screenshot of the Home screen on the phone.
