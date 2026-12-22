# ADR-0017: Static-first development and reference-driven validation

- **Status:** accepted
- **Date:** 2026-12-22

## Context

Real-life validation — logging in with the actual Steam user and using the app with real demos/CS2/HLAE — will be delayed. Most work for now will be done statically: web searching and reading references from known CS2 repositories, CS2/Half-Life wikis, cloning the `LaihoE/demoparser` upstream repository (`https://github.com/LaihoE/demoparser`) locally to work against its source, and reviewing other prior-art repositories brought in by the user.

The user will provide real CS2 demos in the repo under gitignored `/demos/` (`*.dem`/`*.dem.info` ignored). This machine has CS2 installed under Windows; the actual app build is Windows-oriented for the friend, so real-life validation depends on running under Windows. Parse/analysis validation can be tied into a Windows Docker image/container where the demo corpus is provided, parsed, and normalized output inspected; Linux hosts cannot run Windows containers. Full Electron/Steam/HLAE validation still needs the Windows host with CS2/Steam installed.

The fork also has credential/security constraints: agents must not ask for, inspect or print Steam credentials, and live Steam/CS2/HLAE smoke tests are not available during this phase.

## Decision

- **Static-first is the default validation mode.** Do not block planning, implementation or tests on live Steam login, CS2, HLAE recording, or a real friendly-demo corpus.
- **Use and record references:** CS2/Half-Life wikis for game/engine semantics, known CS2 repositories and prior-art repos for algorithms/data models, and a local clone of `LaihoE/demoparser` at the exact commit for parser behavior/patch work.
- **Maintain a research log** in [`../references.md`](../references.md): source URL/path, commit/version, date, what it was used for, findings and confidence. Record prior-art repositories and any code/ideas borrowed, including license/provenance notes.
- **Verify what can be verified statically:** source reading, upstream code/tests, unit tests/fixtures, lint/format/check. Clearly label runtime assumptions and unverified behavior as such; do not present inferred behavior as tested fact.
- **Keep local upstream/prior-art clones outside the tracked repo** (or ignored), pinned to exact commits where relevant. Do not vendor/copy upstream code blindly; keep the existing patch/provenance discipline for demoparser (ADR-0006).
- **Never request, inspect, print or log real credentials.** Steam login/storage smoke tests remain deferred; use source study/mocks/unit tests until real validation is possible.
- **Planned Windows validation path:** use user-provided gitignored `/demos/` with a Windows Docker image/container (or Windows host) to parse demos and inspect normalized `demo-data`/analysis output; keep real demos uncommitted. Full app/Steam/HLAE/recording validation runs on the Windows host with CS2 installed.
- When real-life validation becomes available, run the deferred smoke tests (Steam login/storage, HLAE/CS2 recording, real demo parsing/review) and update the docs/TODO accordingly.

## Consequences

- Work can progress without live Steam/CS2/HLAE access.
- Static findings and runtime assumptions must be clearly distinguished; some behavior will remain unverified until the validation backlog is cleared.
- Research/prior-art provenance is tracked instead of lost in chat history.
- Deferred manual validation includes real Steam login/storage, HLAE/CS2 clip recording, and parsing/analysis against real friendly demos; the Windows Docker/demo-corpus harness is the first planned runtime step.
- Demo corpus and local upstream/prior-art clones stay gitignored/uncommitted.

## See also

- [`../references.md`](../references.md)
- [`../ci-validation.md`](../ci-validation.md)
- [`../demoparser.md`](../demoparser.md)
- [`0006-demoparser-rebuild.md`](0006-demoparser-rebuild.md)
- [`0007-ci-windows-validation.md`](0007-ci-windows-validation.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
