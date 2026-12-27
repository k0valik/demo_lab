# ADR-0015: Active development focus and inherited-feature freeze

- **Status:** accepted
- **Date:** 2026-12-22
- **Updated:** 2026-12-24 — local demo archive workflow dropped/out of scope; local folder scanning + Steam download remain.

## Context

The fork is not meant to become a minimal demo-only tool. It can remain a centralized "my Counter-Strike 2" application: the Steam storage-unit login, inventory/investments, user comparison and other inherited upstream features are useful and should stay.

The user clarified the removal scope: mainly CS.Money and FACEIT (not used). The fork's active development focus is demo creation/parsing/demo intelligence — local demo ingestion, parser integration, raw facts, derived signals, highlight candidates, review/recording and clip handoff. App-managed demo archiving is dropped (users manage demos externally). Inherited upstream features should not keep receiving updates or redesigns just because they exist.

## Decision

- **Keep the app as a centralized "my CS2" application.** Do not broadly strip upstream features. Steam storage-unit login, inventory/investments, user comparison, Steam GC/Community match downloads, training/scenarios, gallery/sharing, HLTV comparison, 3D viewer and themes remain unless a concrete security or core-work reason requires a change.
- **Removal scope is limited to:**
  - CS.Money integration (not used).
  - FACEIT integration (not used).
  - Mandatory upstream auto-updater detachment: disable/remove or repoint only to `k0valik/demo_lab`; never leave it targeting upstream (ADR-0001).
- **Active development focus is the demo pipeline:** local demo ingestion, parser integration/pinning, parse-once raw facts, derived gameplay signals, moment/sequence highlight candidates, review UI/queue, HLAE/recording and editor-oriented clip handoff.
- **Inherited-feature freeze:** do not iterate on, redesign, update or expand inherited upstream features unless they block the demo pipeline or are a security issue. Keep them working as-is; leave their docs/tests/code largely untouched.
- **Keep the Steam dependency stack and overrides** (`steam-session`, `steam-user`, `globaloffensive`, `koffi`, `unbzip2-stream`, `adm-zip`, `protobufjs`, `steam-appticket`) because Steam login/inventory/download remain. The real Steam login/storage smoke test is still a follow-up.
- **No hidden network calls/credential exfiltration.** Retained features stay explicit; only CS.Money/FACEIT endpoints are removed from the fork's active code.

## Consequences

- Smaller, safer diff: no broad feature stripping or accidental removal of useful tools.
- The fork stays useful as a general CS2 companion while development effort concentrates on demo intelligence and highlights.
- Inherited features may remain less maintained than upstream; that is accepted. Fix only breakage caused by core changes or security issues.
- CS.Money/FACEIT removal still requires pruning their modules, IPC/preload/renderer references, settings, tests and download/capture paths.
- Dependency and credential surface stays larger than a demo-only fork, accepted by the user.

## See also

- [`0004-strip-upstream-features.md`](0004-strip-upstream-features.md)
- [`0005-product-direction.md`](0005-product-direction.md)
- [`0013-local-demo-ingestion-and-archive.md`](0013-local-demo-ingestion-and-archive.md)
- [`../product-direction.md`](../product-direction.md)
