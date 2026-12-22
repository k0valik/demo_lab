# ADR-0008: Web exposure / Docker-hosted HTTPS review (investigation)

- **Status:** investigation only — no decision yet
- **Date:** 2026-12-22

## Context

The user asked whether the app could be exposed as an HTTPS page hosted in Docker for review during Linux development. The current app is an Electron desktop app tightly coupled to local files, child processes, native modules, HLAE/CS2 and Electron sessions. It cannot simply be served as a web page.

## Options

1. Stay desktop-only (Electron on Windows).
2. Split a headless Node core (parse/store/review API) from a browser UI; run core in Docker on Linux for dev/LAN review, keep Windows recording separate.
3. Remote desktop/streaming of Electron — heavy, not preferred.
4. Full web app with server-side recording — unrealistic because HLAE/CS2 recording is Windows-local.

## Tentative direction

Investigate option 2 after the fork is trimmed: keep `src/lib` demo pipeline headless-capable, add a small HTTP API/UI later if it actually helps. If exposed beyond localhost, require auth + HTTPS via reverse proxy and harden upload/parser handling. Pin Docker images by digest.

## Consequences

- No web work now; architecture should avoid making the core depend on Electron.
- Recording remains a Windows desktop concern.
- Decision deferred to a follow-up ADR after a spike.

## See also

- [`../web-exposure.md`](../web-exposure.md)
