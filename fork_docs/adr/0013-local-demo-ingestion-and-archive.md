# ADR-0013: Local demo ingestion and archive (Steam features retained)

- **Status:** accepted direction — local folders/archive added; Steam download/login remain
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — Steam storage login, inventory and match download stay per ADR-0015

## Context

The friend records demos and downloads them in CS2 after games (`Watch → Your Matches`). That is already compatible with local file ingestion: the app scans CS2's `game/csgo/replays` folder plus user-configured folders. Valve replays expire after a while, so a local archive is useful.

Upstream also contains automatic Steam GC/Community match discovery/downloading (`matches.js`, `gcWorker.js`, `community.js`, `unbzip2-stream`, `koffi`) and optional Steam storage-unit login (`steamClient.js`, `steam-session`, `steam-user`, `globaloffensive`), plus inventory/investments. The user confirmed Steam login/inventory and user comparison are useful and should remain; removal scope is mainly CS.Money and FACEIT (ADR-0004/0015).

## Decision

- **Keep Steam storage-unit login, inventory/investments, user comparison and Steam GC/Community match discovery/downloading.** Do not remove the Steam dependency stack or its exact overrides (`adm-zip`, `protobufjs`, `steam-appticket`, `koffi`, `unbzip2-stream`, `steam-session`, `steam-user`, `globaloffensive`).
- **Local `.dem` files remain the primary friend-workflow path:** CS2's replays folder plus user-configured folders, scanned/watched by the app. Manual download in CS2 after each game is acceptable.
- **Add a local archive step/folder** so demos survive Valve replay expiry and can be re-parsed/re-recorded later. Keep the original `.dem` and match metadata; content fingerprinting avoids duplicate parsing when a demo is copied or renamed.
- **No credentials/cookie removal required.** Steam login/storage and existing Steam Community partitions stay; they remain explicit local features and must not be exfiltrated or sent to new endpoints. Removing FACEIT/CS.Money removes their specific cookie/capture paths only.
- **No hidden uploads/telemetry.** Explicit retained features keep their existing endpoints; demo review/analysis stays local-first.

## Consequences

- Friend workflow gets reliable local folder scanning + archive without losing the centralized app's Steam/inventory/download features.
- Steam dependency/credential surface remains larger than a demo-only fork; accepted by the user. Real Steam login/storage flow still needs a manual smoke test with the `steam-appticket 2.0.1` override.
- Match dates rely on CS2 `.info` files when present, with file mtime fallback.
- CS.Money/FACEIT removal still prunes their capture/download paths and references (ADR-0004).

## See also

- [`../remove-list.md`](../remove-list.md)
- [`../review-workflow.md`](../review-workflow.md)
- [`0004-strip-upstream-features.md`](0004-strip-upstream-features.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
