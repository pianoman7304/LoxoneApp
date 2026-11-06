# Real-device checklist (Miniserver 10.0.0.11, firmware 17.1.7.27, ws:// port 80, iPhone)

Who runs this: **you**, not the assistant. The assistant never had the password and has never sent a command to the real Miniserver. Everything below that says "expected" is what the code is built to do; none of it has been confirmed on the device unless the section says so.

Rules for the whole session:
- Read-only first. Parts A to D and F need no device command. Part E (commands) sends commands: do it with someone at home, in daylight, with the garage door area clear.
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

## Run order (round 5)

Run the parts in this order, not alphabetically. The letters are kept so that older notes still match.

| Step | Part | Read-only? | Why here |
|---|---|---|---|
| 1 | **B** login and token exchange | yes | The single point of failure. Everything after it needs a session. |
| 2 | **D1, D2** `e2e:real`, then `real:dump-types` | yes | Structure, uuid resolution and the type inventory decide most of round 6. |
| 3 | **D3** the first 2 seconds after launch | yes | Real initial tables are large and split: the likeliest place for a visible flash. |
| 4 | **D5** House > Map rooms with the real names | yes | Without it the House tab shows dashed, unmapped rooms. |
| 5 | **D4** statistics against Loxone's own app | yes | Meter totals and the 24 h min/max are unverified. |
| 6 | **F** native iPhone | yes | Do it before E, so that command tests happen on the build the family will use. |
| 7 | **E0** leave read-only (and restore it afterwards) | switches it off | Without it every E step ends in "Read-only mode is on". |
| 8 | **E0b** harmless commands first | no | Validates the command path, acks and haptics at no risk. |
| 9 | **E-list** list the secured controls in Loxone Config | no | The expected behaviour (password or confirm sheet) depends on it. |
| 10 | **E1, E2** secured controls, then gates, door pulses, alarm | no | Only now. |
| 11 | **E-restore** read-only back on | | |
| 12 | **C** wrong password, **last** | yes, but it counts as a failed login | It can get the IP of the machine that runs the bridge blocked. |
| 13 | **H** rollback, then **G** report back | | |

## B. Login and token exchange (read-only)

1. Sign in with the **login form** on the phone (user `admin`). Do not put the password into `.env.local` for this: the phone flow does not need it on disk. (`e2e:real` and `real:dump-types` in D do need `LOX_PASSWORD` in `.env.local`; remove it again at the end.)
2. Open **Settings > Connection** straight after that fresh sign-in. A stored token proves nothing: the line says "none in this session (stored token in use)" when the token came from an earlier run.

| Check | Expected | If it differs |
|---|---|---|
| State | `connected`, with a round trip in ms. | Note the text of the banner. |
| Token exchange | **encrypted**: the Miniserver answered the `fenc` getjwt with an AES-encrypted reply that the app could read. | See "fenc did not work" below. |
| Unencrypted fallback | "Not needed so far (you are asked if fenc fails)". | |
| Token valid until | a date a few weeks ahead (the app token lasts weeks). | |

**If fenc did not work.** The login stops (after up to 15 s) with the card "Your Miniserver did not answer the encrypted token request". Nothing was sent unencrypted. Write down the reason the card gives: `refused`, `timeout` or `unreadable` (it is also in the console as `[loxone] fenc ...`). That tells the assistant whether the framing (`FENC_BODY` versus the LL envelope) or the Miniserver itself is the problem. You choose:
- *Not now*: nothing is sent, the choice "declined" is remembered for this host, and Settings shows "Declined" with an "Ask again" button.
- *Continue unencrypted*: the app signs in with `enc` only. The password hash is still never sent in clear, but the JWT in the reply is not AES-encrypted. Settings then shows "Token exchange: not encrypted (approved by you...)" and "Unencrypted fallback: Approved for this Miniserver" with a "Revoke" button.

3. **Signing out and in again** (to get a second fresh `getjwt`) is allowed, but know that the old token **stays alive** on the Miniserver: in read-only mode the app cannot send `killtoken` (that is known, review-04 R4-15). Every sign-in, every `e2e:real` and every `real:dump-types` run leaves one long-lived token behind until you delete them (part H).

## D. Structure, statistics, types (read-only)

**D1. `npm run e2e:real`.** Expected: `connect + auth`, `structure` (rooms and controls counted), `initial tables` (hundreds to thousands of value states arrive), `uuids resolve to controls` close to 100 %, and one `statistics fetch` with samples. Write down the uuid resolution percentage.

**D2. `npm run real:dump-types`.** Expected: it logs in read-only, prints the number of control types, and writes `tools/mock-miniserver/fixtures/real-types.json`. Open the file: it must contain **no** room or control names, UUIDs, serial numbers, IP addresses or URLs. If it does, tell the assistant and do not commit it. Then `MOCK_HOUSE=real-types npm run mock` and `npm run dev` and "Use demo Miniserver": your control types appear (as "Type 1", "Type 2", ...). Write down the number of types and every type that renders as its raw type name with no device page.

**D3. The first 2 seconds after launch.** Force-quit the app and reopen it on the real house, with a screen recording running. Since round 5 a card, tile or room waits for its own state: until it arrives it must show "–", never "Off", "Open", "closed", "all lights off" or "Disarmed". Watch the first 2 s frame by frame:
- Does any light card say "Off" before the true state appears? Does the Lights tile say "all off" at any moment? Do the blinds say "Open" at any moment?
- How long until the last "–" is gone?
Write down: pass or fail, the time until all values are in, and keep the recording for the next review. Repeat once with the phone in Low Power Mode or on a weaker Wi-Fi spot (slower initial tables).

**D5. House > Map rooms with the real names.** The 3D model is the real Bramasole model, but the real Loxone room names may differ from the names the mock reuses.
1. Open House, then the ⋯ menu, then **Map rooms**. Write down how many Loxone rooms link automatically ("Linked"), how many are suggested, and how many have no 3D room at all.
2. Link the rest by hand. Write down every pair that you had to link yourself (the real name next to the model name): the assistant will add them to the matcher's synonyms.
3. Settings > Floors: note every room with the wrong level.
4. Open House in 2D and in 3D at each level: are there still dashed (unmapped) rooms?

**D4. Statistics, compared with Loxone's own app.** Pick one temperature sensor, one meter (energy) and one digital input with statistics. In this app open Insights (24H and 30D) and the device page. Expected: the 24 h min/max and the shape match the Loxone app within rounding; the energy bars (today, this month) match the Loxone totals; the days start at midnight Miniserver time (Settings > Miniserver clock: Europe/Zurich).
- Charts must never show an empty grid. Right after a fresh install the card says "Collecting on this device since ..." and prints no min, max or average.
- Check that the number in the card header equals the "now" in the sentence under the chart (round 5 made them one source). If they differ, that is a bug, not a protocol mismatch.
- 7D, 30D and 1Y end with a hollow marker for "today so far": the line must not jump to the live value any more. A jump is a bug.
- Note any series that is empty although Loxone has data.

## F. iPhone (native app, read-only)

Build and install on the phone (`npm run ios:build`, a development team is needed).

| Check | Expected |
|---|---|
| **Local Network prompt** | On first connect iOS asks "Allow Loxone Home to find and connect to devices on your local network". The first connect may fail before you tap Allow; after Allow the app must connect on its own within a few seconds (it retries on foreground), without you pressing Reconnect. If it never connects, Settings > Privacy > Local Network > Loxone Home is off. |
| **Back swipe** | On Home, Rooms, Insights, House, Search: a left-edge swipe does nothing. On a device page, a room page, Settings and the mapping screen: it goes back one level, and the previous screen is not a stale snapshot of another tab. On the House stage and on chip rows a swipe never navigates back. |
| **Haptics** | A light tap on a toggle gives one soft tick when the state actually changes, not on touch down; a timeout (switch the Miniserver off the Wi-Fi) gives an error buzz. Two quick taps give one tick. (Needs part E0; do this row with E0b.) |
| **3D, objective numbers** | Do these in House > 3D at the EG level, on the iPhone, with the Mac connected so that Safari can inspect the app (Safari > Develop > your iPhone > Loxone Home > Timelines). **(1) The probe's decision:** "kept 3D" or "fell back to 2D" (a note in House, and Settings > House > Renderer). **(2) The median frame time** of a 10 s orbit, from Timelines > Rendering Frames (median ms and the share of frames above 33 ms). **(3) The thermal state** after 60 s of orbiting (Control Center does not show it: note "warm to the touch: yes/no" and the battery drop over 5 min). **(4) Idle:** no touch for 10 s should show about 0 % CPU in the Timelines. Pass: kept 3D, median <= 20 ms, under 5 % of frames above 33 ms, idle near 0 %. "Realistic" style costs more than "Model": report it separately. |
| **Background** | Home screen for 30 s, back: cards show "last known" dimmed for a moment, then live again; Settings shows `connected`. |
| **Locale** | Times are 24 h, dates are `dd.MM.`, decimal separator follows the phone region. |

## E. Commands (needs you present). Do these in this order.

**E0. Leave read-only on purpose, and restore it afterwards.** The bridge defaults to `LOX_READONLY=1`, and the app has its own Read-only switch. As long as either is on, every E step ends in "Read-only mode is on" or a synthetic 403.
1. Stop `npm run dev:lan` and restart it with `LOX_READONLY=0 npm run dev:lan` (in the terminal, in front of you). For the native build there is no bridge: only the next step applies.
2. In the app: Settings > Read-only mode > **off**. Settings now shows no "Enforced by the dev bridge" note.
3. **When you are done with E (E-restore):** Settings > Read-only mode > **on**; stop the bridge and start it again with plain `npm run dev:lan` (read-only is the default again). Check that a light card tap now answers "Read-only mode is on". Do not leave the phone in the write-enabled state.

**E0b. Harmless commands first.** These validate the command path, the ack states and the haptics at no risk. Do them before anything secured or opening.
1. One light mood: change to a mood and back, on a light that nobody needs. Expected: the card shows a busy ring, then the new mood, one soft haptic. Also try "all on" (777) and "all off" (778) on **one** light controller: these two ids are unverified on the real device (the protocol text documents `changeTo/0` as off). Write down what happened.
2. One blind: press **Stop** while it is not moving (nothing happens), then move it a little and stop it. The Stop button is not highlighted by default.
3. One thermostat: tap "+" three times. Expected: one command `setComfortModeTemp` with +1.5 K, shown as "Setting ...". Then set it back.

**E-list. Before E1: list the secured controls.** In Loxone Config, list every control that is protected by a visualization password (`isSecured`): usually the alarm and the garage door. Write the list down. The expected behaviour depends on it: a secured control asks for the visualization password and shows no confirm sheet; an unsecured gate or door asks for the confirm sheet. Without the list you cannot tell which of the two is right.

**E1. Secured controls.** Use a control from your list.
1. Tap its action. Expected: a sheet asks for the visualization password (this is not the login password).
2. Double tap quickly on the button. Expected: one sheet, not a flicker and not a cancelled sheet.
3. Enter a **wrong** visualization password once. Expected: "Incorrect visualization password". Write down the reply code (401 or 500; the app treats both as wrong). Three wrong tries start a 30 s cooldown on the app side.
4. Enter the right one. Expected: the command runs, the card shows a busy state while it is in flight, then the new state.
5. Next secured action within 5 minutes: no new prompt. After leaving the app (home screen) and coming back: a prompt again.

**E2. Gates, door pulses, alarm.** For each of: the garage door/gate, a door-opener pushbutton, an Intercom door output (if you have one), the alarm.
1. If the control is **not** in your secured list: tapping Open / the door pushbutton must show a confirmation first ("Open Garagentor?" with a large Open button). A single tap must never open it. The sheet closes itself after 30 s and, if the connection dropped while it was open, "Open" refuses to send.
2. If it **is** secured: no extra confirmation; the password sheet is the confirmation.
3. Gate page: a position bar shows how far it is open; "Open" is disabled while the Miniserver says opening is prevented (`preventOpen`), "Close" while closing is prevented.
4. Alarm: "Disarm" asks for confirmation unless secured.
5. **False-positive check.** Tap a Switch or light whose name contains "Garage" or "Eingang" (for example the garage light, "Licht Eingang"), and anything called "Motor" or "Monitor". Expected: **no** confirmation, because a name is matched as whole words and a light is never an opener. If it asks "Open Licht Garage?", that is a name-matching bug (note the exact name), not a protocol bug.
6. In Settings > Expert details, on one device page, set "Ask before sending" to "Always" and to "Never" and check that it is respected (restore "Automatic" afterwards).

**E3. fenc for commands.** Not applicable: only the token exchange uses fenc; commands travel as `enc` where required. Nothing to check.

## C. Wrong password codes (run this LAST, or skip it)

**Warning: IP block.** The Miniserver has its own brute-force counter. After a few failed logins it blocks the IP address (close code 4003, shown as "Blocked by the Miniserver after too many failed logins"). The address that is blocked is the one the Miniserver sees: with the dev bridge that is the **Mac**, which is probably also your Loxone Config machine. A block would stall everything else for its duration, which is why this part is last. If you can, do it from the native phone build instead of the bridge, so that only the phone is affected. Do it **once**, never more than twice.

1. Sign out. Enter a wrong password.
2. Expected: the login screen shows "Wrong user name or password" (reply code 401 to `getjwt`). The login form stays.
3. Write down whether the reply was 401 or something else (the console prints `getjwt failed (code)` for other codes).
4. Enter the right password. Expected: connected. (If the screen says "Blocked", stop, and wait: do not retry.)

## H. Rollback: delete the test tokens

Every sign-in, `e2e:real` and `real:dump-types` run created a long-lived token that the read-only app cannot kill. After the session:
1. In Loxone Config: **Users > admin > Tokens** (or the user's token list in the Miniserver's web interface), delete every token whose name is **Loxone Web App** (the app identifies itself with that name). Keep your own tokens.
2. Remove `LOX_PASSWORD` from `.env.local`.
3. Put read-only back on (E-restore) and restart the bridge with the default.
4. In the app: Settings > Sign out (that kills the current token if the app is not read-only: do this with read-only **off**, before E-restore).
5. Reset anything you changed on purpose: moods, thermostat target, blind position.

## G. Report back

For the next review, write down:
- Settings > Connection (the token exchange line) and the `refused` / `timeout` / `unreadable` reason if fenc did not work.
- The uuid resolution percentage (D1) and the number of control types (D2), with every type that rendered as a raw name.
- The first-2-seconds result (D3): pass or fail, the time until all values are in, and the screen recording.
- The Map rooms numbers (D5): rooms auto-linked, suggested, linked by hand (with the name pairs).
- Anything in D4 that did not match Loxone's app.
- The 3D numbers (F): decision, median frame time, share above 33 ms, warm yes/no.
- The reply codes from E1 and C, the E0b mood 777/778 result, and any confirm sheet that appeared (or did not) where you did not expect it.
- A screenshot of the Home screen on the phone.
