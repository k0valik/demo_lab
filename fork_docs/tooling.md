# Tooling and local/CI bootstrap

This repo was not fully bootstrapped upstream; these are the baseline tools added by the fork.

## Package manager: pnpm

- `packageManager`: `pnpm@12.30.1` (exact).
- `pnpm-lock.yaml` is committed (replaces `package-lock.json`).
- `pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (7 days) so installs do not pull brand-new releases, and allowlists build scripts for `koffi`, `protobufjs` and `simple-git-hooks`.
- `pnpm install --frozen-lockfile` is the CI/local reproducible install; it verifies the lockfile against the release-age policy.
- Direct dependencies are exact-pinned (no `^`, `~`, `latest`). Updates are left to Dependabot.

## Dependency updates: Dependabot

- `.github/dependabot.yml` covers npm (pnpm lockfile), Cargo (`/replay`) and GitHub Actions.
- Weekly on Mondays; `versioning-strategy: increase` so exact pins in `package.json` get bumped; `cooldown.default-days: 7` matches the 7-day release-age policy; minor/patch npm updates are grouped.
- Chosen over Renovate because it is native GitHub, needs no token/app, and supports pnpm lockfiles. It runs on GitHub after pushing; it cannot be run locally without credentials.
- `pnpm audit --audit-level high` is clean after the initial exact overrides (`adm-zip 0.6.1`, `steam-appticket 2.0.1`, `protobufjs 7.6.6`) and `electron 44.9.1`; CI runs it as a blocking job.

## Lint and format: oxlint + oxfmt

- `oxlint@1.98.0` and `oxfmt@0.83.0` are exact-pinned (both older than the 7-day cutoff).
- Configs: `.oxlintrc.json` and `.oxfmtrc.json` (single quotes, semicolons, no trailing commas, `arrowParens: avoid`, print width 140; ignores vendor/docs/data/repo-vet extraction).
- Scripts:
  - `pnpm lint` — `oxlint .` (warnings allowed, errors fail)
  - `pnpm format` — `oxfmt .`
  - `pnpm format:check` — `oxfmt --check .`
  - `pnpm test` — `node --test tests/`
  - `pnpm check` — lint + format check + tests
- The existing source was mass-formatted once with `oxfmt`; this is a mechanical baseline.

## Git hooks: simple-git-hooks + lint-staged

- `simple-git-hooks@2.14.0` installs a `pre-commit` hook via `prepare` on `pnpm install`.
- The hook runs `pnpm exec lint-staged`:
  - staged `*.{js,cjs,mjs}` → `oxlint` (check; no auto-fix), then `oxfmt --write`
  - staged JSON/CSS/HTML/Markdown/YAML/TOML → `oxfmt --write`
- Bypass when needed: `SKIP_SIMPLE_GIT_HOOKS=1 git commit ...`.

## CI: GitHub Actions

- `.github/workflows/ci.yml` runs on push to `main`, pull requests and manual dispatch.
- Matrix: `ubuntu-latest` and `windows-latest`; Node `22.12.0` exact; `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.
- Actions pinned by commit SHA: `actions/checkout@v7.0.1`, `pnpm/action-setup@v6.1.1`, `actions/setup-node@v7.2.0`.
- Steps: `pnpm install --frozen-lockfile` then `pnpm run check`; separate `audit` job runs `pnpm audit --audit-level high`.
- Planned release workflow (ADR-0018): on `v*` tags, build the NSIS installer on `windows-latest`, attest artifacts with GitHub OIDC build provenance, publish a GitHub Release on `k0valik/demo_lab` (not implemented yet).

## Git push / credentials

- Pushing works from the user side via `GH_TOKEN` (`repo` and `workflow` scopes). `gh auth status` may report an invalid default account entry and exit 1 even though the active `GH_TOKEN` account works.
- The sandboxed AI jail may not receive the token, so an agent-side `git push` can fail with `could not read Username for 'https://github.com'` even though the user can push.
- Never print, inspect, copy, or log tokens/credentials; never attempt to repair or switch auth from the agent.

## Typechecking

There is no TypeScript/typechecking setup. Source is plain CommonJS JavaScript. Oxlint catches syntax/correctness issues but is not a typechecker. A future option is `tsc --allowJs --checkJs --noEmit` with JSDoc annotations or a gradual TypeScript migration; not added now because the existing dynamic/global-heavy renderer would require broad annotation work.
