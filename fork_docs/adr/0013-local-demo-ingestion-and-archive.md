# ADR-0013: Local demo ingestion and archive

- **Status:** proposed — local-first workflow accepted; removing Steam GC/download and login to confirm
- **Date:** 2026-12-22

## Context

The friend records demos of the group's matches and downloads them in CS2 after games (`Watch → Your Matches`). That is already compatible with local file ingestion: the app scans CS2's `game/csgo/replays` folder plus user-configured folders. Valve replays expire after a while, so a local archive is useful.

Upstream also contains automatic Steam GC/Community match discovery/downloading (`matches.js`, `gcWorker.js`, `community.js`, `unbzip2-stream`, `koffi`) and optional Steam storage-unit login (`steamClient.js`, `steam-session`, `steam-user`, `globaloffensive`). These add credentials/cookies, network surface, native FFI and dependency overrides (`adm-zip`, `protobufjs`, `steam-appticket`) that the friend's manual workflow does not need.

## Decision

- **Local `.dem` files are the primary ingestion path:** CS2's replays folder plus user-configured folders, scanned/watched by the app. Manual download in CS2 after each game is acceptable.
- **Archive demos locally.** Add a configurable archive step/folder so demos survive Valve replay expiry and can be re-parsed or re-recorded later. Keep the original `.dem` and match metadata; content fingerprinting avoids duplicate parsing when a demo is copied or renamed.
- **Remove Steam GC/Community match discovery/downloading and Steam storage-unit login from the initial fork** (confirm during feature stripping). No Steam username/password, refresh tokens or persistent Steam cookie partitions should remain in the fork.
- **Remove the dependencies that only serve those features** once confirmed: `steam-session`, `steam-user`, `globaloffensive`, `koffi`, `unbzip2-stream` and the related exact overrides, unless another kept feature still needs them (verify shared usage first).
- **Default to local-only operation.** No hidden uploads/telemetry; explicit network assets (such as map geometry) stay documented and cacheable. No gallery/short-link publishing.

## Consequences

- Simpler trust boundary: no Steam credentials/cookies or marketplace partitions; fewer native/dependency surfaces.
- The friend keeps a manual download step and must keep/archive the `.dem` files.
- Match dates rely on CS2 `.info` files when present, with file mtime fallback.
- Removing the Steam stack lets the `adm-zip`/`protobufjs`/`steam-appticket` overrides disappear.

## See also

- [`../remove-list.md`](../remove-list.md)
- [`../review-workflow.md`](../review-workflow.md)
- [`0004-strip-upstream-features.md`](0004-strip-upstream-features.md)
