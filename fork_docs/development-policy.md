# Development policy

Status: **accepted** (see ADR-0002).

This is a small, private-ish tool for a few friends. Optimize for speed of iteration and clarity, not compatibility.

## Rules

- **No backwards compatibility.** Breaking old settings, cached demo data, clip libraries or share codes is fine.
- **No schema versioning / migration code.** If stored data changes shape, delete/reset it and move on. Cache/version fields can be removed or ignored unless they directly prevent a bug. Version stamps for cache invalidation are fine; migration code is not.
- **Recompute derived data from raw facts.** Keep raw demo facts separate from derived signals, candidate scores and clip segments. Changing thresholds/scoring/heuristics must not require re-parsing `.dem` files unless the raw facts changed (ADR-0010).
- **No upstream lockstep.** We do not track upstream `Ze-Chr0ME/demo_lab` changes. Upstream is a one-time source; the fork evolves independently.
- **No deprecation notices, feature flags, compatibility shims, or corporate process.** Delete dead code and unused dependencies immediately.
- **Breaking changes are accepted.** If a change makes the app simpler or better for the friend group, do it.
- **Few users.** No multi-user migration paths, no upgrade matrices, no release notes bureaucracy. A short ADR/TODO entry is enough.
- **Docs can keep upstream naming/history** where it is not functionally misleading. Rebranding is about identity, links, updater and install paths, not a blind repo-wide find/replace.
- **Tests** should protect current behavior and the core demo/highlight pipeline, not old formats. Add tests where they save time; delete tests for removed features.
- **Keep the trust boundary clean.** No credential exfiltration, no hidden network calls, no auto-updates from upstream. Retained sensitive local features (Steam login/inventory/download, cookie partitions) stay explicit and local; only CS.Money/FACEIT are removed (ADR-0015).
- **Inherited-feature freeze.** Active development is the demo creation/parsing/demo-intelligence pipeline. Do not iterate on, redesign, update or expand inherited upstream features (Steam login/inventory/comparison/downloads, training, gallery/sharing, HLTV, 3D viewer, themes) unless they block the core workflow or have a security issue.
- **Tooling bootstrap is done; app code is still unbuilt/unrun.** Do not build the installer or run the app unless the user asks; planning/docs work can continue.
- **Static-first validation (ADR-0017).** Real-life validation with the actual Steam user/app/CS2/HLAE is delayed. Work from web research, CS2/Half-Life wikis, known CS2 repos, a local upstream `LaihoE/demoparser` clone and prior-art repos; log sources/findings in `fork_docs/references.md`. Verify what can be verified with source/tests; label runtime assumptions clearly. Never ask for, inspect or print real credentials; Steam login/storage smoke tests stay deferred.

## Local gate

- `pnpm install` (installs hooks via `simple-git-hooks`; 7-day release-age policy enforced).
- `pnpm check` runs oxlint + oxfmt check + tests; pre-commit runs lint-staged on staged files.

## What “done” looks like for a change

1. Code is simpler or the friend workflow is better.
2. Dead IPC/preload/renderer/dependency paths are removed together.
3. The app still starts / relevant tests pass (once we start building).
4. No new unexplained dependency or outbound endpoint.
5. Short note in `fork_docs/` only if the decision is non-obvious.
