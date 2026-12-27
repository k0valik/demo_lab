# Dependencies and version bumps

> Authoritative dependency/release/recording-asset chain, including what ships vs downloads and the maintainer bump workflow: [`dependency-maintenance.md`](dependency-maintenance.md). This file focuses on npm/Rust pins and security remediation.

Status: see ADR-0003 (automation) and ADR-0009 (exact pinning).

## Policy

- **Pin exact versions for everything.** No `^`, `~`, `*`, `>=`, `latest`, or floating ranges in direct dependency declarations.
- Package manager: **pnpm 12.30.1** (`packageManager`), with committed `pnpm-lock.yaml`. `pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (7 days) and allowlists build scripts (`koffi`, `protobufjs`, `simple-git-hooks`). `pnpm install --frozen-lockfile` verifies the lockfile against the release-age policy.
- Direct versions are exact in `package.json`; the lockfile keeps resolved transitive versions and integrity hashes. Use exact `overrides` where needed.
- Updates are managed by Dependabot (`.github/dependabot.yml`): weekly, `versioning-strategy: increase`, `cooldown.default-days: 7`, npm/Cargo/GitHub Actions.
- Security overrides in `pnpm-workspace.yaml`: `adm-zip 0.6.1`, `steam-appticket 2.0.1`, `protobufjs 7.6.6`.
- Rust: exact `=x.y.z` for direct crates in `Cargo.toml`; `Cargo.lock` committed; build with `--locked`.
- HLAE/FFmpeg: pin the exact release version, official release URL, size, SHA-256 and layout in the single DemoLab manifest `vendor/recording-assets/PIN.json` (schema validated by `src/lib/recordingAssetPins.js`); never bundle or build-time download them and never follow `releases/latest`/floating URLs. On explicit user Install/Update, DemoLab passes the exact vetted target to the FragLight sidecar, which validates the official allowlist, downloads it into the managed `<userData>/hlae`/`<userData>/ffmpeg` folder, verifies size/SHA-256 before extraction and installs atomically. `node scripts/check-recording-assets.js` is a read-only maintainer aid to find newer upstream candidates; it never edits pins or downloads assets.
- GitHub Actions: pin actions by full commit SHA when workflows are added; pin Node/tool versions explicitly.
- Demoparser: pin exact upstream commit + patch; record binary/archive hash. See [`demoparser.md`](demoparser.md).
- Recording engine/helper pins: FragLight sidecar commit (`vendor/fraglight/PIN.json`), patched `pov` hook SHA-256 + layout expectations (FragLight `assets/PINS.json`), `hud.cjs` hash + Node pin (`vendor/node/PIN.json`), and the vetted HLAE/FFmpeg manifest (`vendor/recording-assets/PIN.json`) are bumped deliberately per [`dependency-maintenance.md`](dependency-maintenance.md); see the maintainer script and tests.
- Docker images (if added): pin by digest.
- Dependabot or Renovate opens PRs that bump exact pins; CI validates; merge = explicit version change.

## Repo-vet findings to address

The zip bundle flagged 40 raw known-vulnerability findings (17 high, 16 medium, 1 low, 6 info; ~36 unique after Trivy/OSV overlap). None are malware; they are dependency updates.

| Package                  | Where                                                                                                     | Findings                                                                                                                                                               | Target                                                                                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adm-zip 0.5.18`         | transitive via `steam-user@5.3.0` (`^0.5.10`)                                                             | 12 findings / 8 unique: privilege escalation, DoS, decompression bomb, duplicate-entry, symlink overwrite (CVE-2026-102282, 39244, 76845, 77301, 114102–114104, 92000) | Most fixed in **0.6.1**; latest `steam-user` still requires `^0.5.10`, so the exact override is kept while Steam features remain. CVE-2026-76845 has **no fixed version listed**.   |
| `protobufjs 6.11.6`      | nested under `steam-appticket@1.0.2` → `steam-user@5.3.0`                                                 | 12 findings: CVE-2026-137193/137194, 44288–44294, 45740, 48712, 54269                                                                                                  | Minimum **7.6.6** fixes all listed. `steam-appticket@2.0.1` uses `protobufjs ^7.3.2`; keep the exact override while Steam features remain. Root `protobufjs 7.6.6` was not flagged. |
| `electron 44.7.0`        | devDependency                                                                                             | 1 high: CVE-2026-115570                                                                                                                                                | Pin **44.9.1** (or newer exact)                                                                                                                                                     |
| `undici 7.30.0`          | transitive via `@electron/get@5.1.0`                                                                      | 8 findings (4 high/4 medium): TLS validation bypass, cache poisoning, SRI bypass, DoS                                                                                  | Resolve **7.30.1** (or newer exact)                                                                                                                                                 |
| `semver 7.8.5`           | transitive via `@electron/get@5.1.0`                                                                      | 1 medium ReDoS (CVE-2026-137201)                                                                                                                                       | Resolve **7.8.6** (or newer exact)                                                                                                                                                  |
| Rust `replay/Cargo.lock` | bincode 1.3.3, paste 1.0.15, ttf-parser 0.25.1, zbus_names 4.3.5, zvariant 5.15.1, zvariant_derive 5.15.1 | 6 info (unmaintained crates)                                                                                                                                           | No fixed versions listed; informational. Revisit if Rust viewer stays.                                                                                                              |

### Applied remediation (2026-12-22)

- `electron` pinned to `44.9.1` (minimum patched 44.x; 44.13.3 was too new for the 7-day release-age policy at the time).
- Exact pnpm overrides in `pnpm-workspace.yaml`: `adm-zip: 0.6.1`, `steam-appticket: 2.0.1`, `protobufjs: 7.6.6`.
- Result: `pnpm audit --audit-level high` reports **No known vulnerabilities found**; `pnpm run check` passes all 182 tests.
- `steam-appticket 2.0.1` is a major override over `steam-user@5.3.0`'s `^1.0.1` requirement; its named exports are API-compatible and the Steam client test suite passes, but a real Steam login/storage-unit flow has not been exercised. Steam login/inventory/download remain (ADR-0015), so keep these Steam overrides/dependencies and run the manual login/storage smoke test.
- Dependabot (`.github/dependabot.yml`) handles future updates; CI includes a blocking `pnpm audit --audit-level high` job.
- Re-scan after major changes. Original repo-vet assessment expires 2026-12-29.

## Scanner notes

- Lockfiles are fully pinned (pnpm lockfile committed, Cargo 396); install integrity passed. The original repo-vet baseline used npm `package-lock.json` (103 packages); it has since been replaced by pnpm.
- Scanner says “no install-time execution”, but the original lockfile marks `koffi@3.3.3` and `protobufjs` 7.6.6/6.11.6 as `hasInstallScript`. `protobufjs` postinstall only prints a version-scheme warning; `koffi` runs `cnoke.cjs` to build/prebuild native code. Root `package.json` has no hooks; `Start DemoLab.bat` now runs `pnpm install`.
- Steam storage login, inventory, user comparison and Steam GC/Community download remain (ADR-0013/0015), so keep `koffi`, `unbzip2-stream`, `steam-session`, `steam-user`, `globaloffensive` and the `adm-zip`/`protobufjs`/`steam-appticket` overrides. Only CS.Money/FACEIT are removed; those removals do not drop the Steam stack.
- `vendor/` was skipped by heuristic scans; the vendored parser is handled separately.
