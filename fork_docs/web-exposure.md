# Web exposure / Docker-hosted HTTPS review

Status: investigation only (ADR-0008). No decision to convert the app into a web page yet.

## Why this is not a small change

The current app is an Electron desktop app whose main process directly uses:

- local filesystem and `%APPDATA%` paths
- child processes: ffmpeg, HLAE/CS2, `cargo`, PowerShell, `tasklist/taskkill`
- native modules: `koffi` FFI to `steam_api64.dll`, native demoparser `.node`
- worker threads, Electron `BrowserWindow`/`session`/`safeStorage`, persistent cookie partitions
- Windows-only recording/injection path (HLAE + CS2)

A browser page cannot directly do those things. Exposing a web UI means splitting the system.

## Options

1. **Stay desktop-only.** Simplest; friend uses the Windows app. Linux dev can still run unit tests/parser work.
2. **Headless core + browser review UI (recommended investigation).**
   - Extract parsing/analysis/storage into a headless Node service with an HTTP API.
   - Add a browser UI for demo upload/selection, match review, highlight selection.
   - Run the service in Docker on Linux for development/review; add auth/TLS if reachable beyond localhost/LAN.
   - Keep a separate Windows recording component (Electron or CLI) for HLAE/CS2 clip generation.
3. **Remote desktop/streaming** of the Electron app (e.g. browser VNC/RDP). Heavy, poor UX; not recommended.
4. **Full web app with server-side recording.** Not realistic: HLAE/CS2 recording requires the Windows game install; would need a dedicated Windows recorder service.

## Security/design notes if pursued

- Demo files are untrusted input to the native parser: run parsing in a worker/container with resource limits.
- Upload size limits, filename sanitization, no arbitrary file read/write via API.
- Auth/session and HTTPS (reverse proxy with Caddy/Traefik or similar) if exposed beyond localhost.
- Pin Docker base images by digest (ADR-0009).
- Linux container needs a Linux demoparser build; Windows parser binary is not reusable.
- Do not carry over marketplace/Steam cookie partitions to a web service.

## Suggested next step

After the fork is detached and trimmed, spike a headless parse/review service using the existing `src/lib` demo pipeline. Decide via a follow-up ADR whether the friend gets a browser UI or stays on the Electron app.
