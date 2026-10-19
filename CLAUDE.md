# Loxone Home: project rules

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
