# Agent Router

Read this first, then open only the docs relevant to the task.

- **Project:** `demo_lab`, a detached fork of `Ze-Chr0ME/demo_lab`, maintained by `k0valik`.
- **Current phase:** planning / fork foundation, tooling bootstrap done. **Do not publish/release, build the installer, or run the app unless the user explicitly asks.** Pushing is available (see credentials note below).
- **Planning docs:** [`fork_docs/README.md`](fork_docs/README.md) — index of ADRs, architecture, rebranding, dependencies, removals, product direction, CI and web-exposure notes.
- **Immediate TODO:** [`fork_docs/TODO.md`](fork_docs/TODO.md).
- **Codebase map:** [`fork_docs/architecture.md`](fork_docs/architecture.md).
- **Hard rules:** no backwards compatibility, no schema versioning, no upstream lockstep, breaking changes are fine. See [`fork_docs/development-policy.md`](fork_docs/development-policy.md). Pin exact versions everywhere (no ranges, no `latest`), including HLAE exact release + SHA-256. See [`fork_docs/adr/0009-version-pinning.md`](fork_docs/adr/0009-version-pinning.md).
- **Tooling:** pnpm only (`pnpm install`, `pnpm check`); lockfile committed with 7-day release-age policy; Dependabot manages bumps; oxlint/oxfmt + lint-staged hook. See [`fork_docs/tooling.md`](fork_docs/tooling.md).
- **Security posture:** considered safe after static vetting of the repo-vet bundle. No malware, credential harvesting, or exfiltration found; the two repo-vet `SIG-*` findings are false positives. Remaining items are dependency CVEs (`fork_docs/dependencies.md`), the upstream auto-updater (must not target upstream), and the vendored demoparser binary (to be recompiled). Do not add hidden network calls, credential exfiltration, or upstream auto-updates.
- **Git push / credentials:** pushing works via the user's `GH_TOKEN` (active account has `repo`/`workflow` scopes). In the sandboxed AI jail, `gh auth status` may exit 1 because of an invalid default account entry, and `git push` may lack credentials. **Never print, inspect, copy, or log tokens/credentials; never try to fix auth from the agent.**
- **Target:** Windows 10/11 desktop for the friend; Linux for development. Web/Docker exposure is only an investigation topic for now.
