# ADR-0008: Web exposure / Docker-hosted HTTPS review (investigation, deferred)

- **Status:** investigation only — deferred; no web work in initial scope
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — desktop workflow is primary; web deferred

## Context

The app is an Electron desktop app tightly coupled to local files, child processes, native modules, HLAE/CS2 and Electron windows. It cannot simply be served as a web page.

The intended friend workflow is Windows desktop + DaVinci Resolve; a web/LAN review page is not required to solve the discovery/recording bottleneck. Keep the core analysis headless-friendly, but do not spend time splitting the UI now.

## Options

1. **Stay desktop-only.** Primary path; friend uses the Windows Electron app. Linux dev runs tests/parser work. **(current choice)**
2. **Headless Node core + browser review UI.** Split parse/store/review API from UI; run core in Docker on Linux for dev/LAN review; keep Windows recording separate. Revisit only if the group wants browser review/sharing.
3. **Remote desktop/streaming of Electron** — heavy, not preferred.
4. **Full web app with server-side recording** — unrealistic because HLAE/CS2 recording is Windows-local.

## Tentative direction (later, if pursued)

Keep `src/lib` demo pipeline headless-capable (avoid Electron dependencies in parsing/analysis). If a browser review page is later wanted, spike option 2 after the fork is trimmed and the candidate/review model exists. If exposed beyond localhost, require auth + HTTPS via reverse proxy, harden upload/parser handling, and pin Docker images by digest.

## Security notes if pursued

- Demo files are untrusted input to the native parser: run parsing in a worker/container with resource limits.
- Upload size limits, filename sanitization, no arbitrary file read/write via API.
- Auth/session and HTTPS if exposed beyond localhost.
- Linux container needs a Linux demoparser build; Windows parser binary is not reusable.
- If a web split is ever pursued, keep retained desktop Steam/marketplace credentials and cookie partitions out of the browser service.

## Consequences

- No web/Docker work now; architecture should avoid making the core depend on Electron.
- Recording remains a Windows desktop concern.
- Decision deferred to a follow-up ADR after the highlight/review workflow lands.

## See also

- [`../web-exposure.md`](../web-exposure.md)
