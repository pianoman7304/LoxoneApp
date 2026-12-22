# @bramasole/core

The Loxone client and the house model, without React, Tauri or DOM code.

- `@bramasole/core/loxone`: session, login, structure model, control displays, statistics (`/loxone/<file>` for single modules).
- `@bramasole/core/house/<file>`: rooms, room mapping, overlays, label and camera geometry.
- `@bramasole/core/node/nodeTransport`: Node transport based on `ws`.

The package ships TypeScript sources: consume it with Vite, Vitest or tsx.

## Who uses it
- Loxone Home (this repo): app, mock Miniserver, dev bridge, scripts and tests.
- Bramasole control center (`~/Developer/bramasole`): `"@bramasole/core": "file:../loxone-app/packages/core"`.
