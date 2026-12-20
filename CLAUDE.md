# Loxone Home: project rules

## Ice Cube Studio rules (all apps, set by Oliver 19 Dec 2026)

- Models: Haiku for simple jobs (running tests, screenshots, merges, file copies, lookups); Sonnet for coding; Opus only for planning, design, reviews and checking results.
- Small changes are bundled into releases. Between releases run only the tests related to the change, the build, and one screenshot of the changed screen that you look at yourself. The full test run happens once per bundled release.
- Every local commit is pushed to GitHub right after it is made, to the `wip` branch of that repo (`git push origin main:wip`). Fast-forward pushes only.
- `main` is pushed only after a release's full test run is green. Never push failing tests to `main`. Never force-push.
- Pushes run from the Mac, which holds the git credentials.
- UI tests must pass in WebKit for a release (the iPhone and Mac apps run WKWebView); Chromium-only passing does not count.
- Duplicated screens or modules (a second copy of a screen, dialog or module, or two paths that render the same thing differently): stop and list them to Oliver under "Duplication to decide" (what, where, why, risk, recommendation). Oliver decides.
- Never overwrite the build output that Xcode embeds while testing: test builds go to a temporary folder.
- After a major release only, and only after asking Oliver (not while he is still filling the backlog): an adversarial hard-core gamer review by Opus ending in a prioritized improvement list.
- At each major release: update the docs (README, docs/, STATUS.md) and end with a report: what changed, tests run, docs updated, checks, remaining risks.
- Keep STATUS.md current (state, open points, test commands) so new chats and agents read it instead of re-exploring the code.
- Never commit screenshots or PNG test output. Never quit or relaunch a running macOS app of Oliver's. No em dash in code, UI text, docs or commit messages; German UI text uses Swiss "ss", never ß.
- Reports and agent feedback: as short as possible without losing information.


- All coding is done with Claude Sonnet; all design and research with Claude Opus.
- After each batch of updates, run an adversarial expert-app-designer review with Opus using `review/screenshots` (regenerate with `npm run review:shots`) plus the code, ending in a prioritized improvement list.
- Never send device commands to the real Miniserver in automated loops. `LOX_READONLY=1` is the default for scripts and for the dev bridge whenever the target is not the mock. `e2e:real` is read-only and must only be run by the user.
- Never print, log, commit or hard-code credentials. Credentials live only in the gitignored `.env.local`; the app persists a token, never the password.
- `npm run check` (tsc + eslint + vitest + playwright) must pass before committing.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. No git remote, no push.
- `public/models/` and `tools/3d/` belong to the separate 3D asset pipeline: do not modify them from app work.
- The protocol client (`src/lib/loxone/`) stays pure and framework-free (no React, no DOM, no Node-only APIs) and fully unit-tested. Transports are injected.
- Run long commands (cargo/tauri builds, playwright install) in the background or with generous timeouts.

## Layout
- `src/lib/loxone/`: protocol core (framing, uuid, auth, crypto, session, statistics, controls, format).
- `src/lib/transports/`: browser (dev bridge) and Tauri (Rust) transports; `tools/shared/nodeTransport.ts` for Node.
- `src/app/`: stores (state store keyed by state UUID, app store), connection manager, stats repository/collector.
- `src/features/`, `src/components/`: UI. `src/styles/tokens.css`: design tokens.
- `tools/mock-miniserver`, `tools/dev-bridge`, `e2e/`, `tests/`, `src-tauri/`.
