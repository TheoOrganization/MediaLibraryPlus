# Contributing to MLA+

Short version: run `npm test` before you push; CI runs the same thing.
[docs/architecture.md](docs/architecture.md) maps the codebase,
[docs/testing.md](docs/testing.md) maps the tests and the two-runtime ABI
dance, and [docs/search.md](docs/search.md) documents the search stack.

## The enforcement stack (doc contracts, ABI contract)

This repo keeps three layers of guards so its documented contracts cannot
silently rot. Each catches a different class of drift, at a different time:

| Layer | Lives in | Runs when | Catches |
|---|---|---|---|
| 1. Static drift tests | `app/renderer/src/__tests__/docsSearchRefs.test.ts` | Every `npm test` (locally and in CI's unit job) | Docs that cite things that no longer exist — and package.json/ci.yml/database.ts changes that contradict what the docs promise |
| 2. CI-structure checks | `.github/workflows/ci.yml` (the `pretest` gate in the unit job, the direct `verify:abi:electron` in the e2e job) | Every push and PR | A broken or wrong-ABI native binding — before vitest or Playwright spend any time |
| 3. Behavioral drill | `scripts/drill-abi-contract.cjs` via `npm run drill:abi`; scheduled weekly in `.github/workflows/drill.yml` | On demand (~2 min), plus weekly on Windows, Ubuntu, and macOS clean checkouts; local runs append a per-leg history entry, and scheduled CI runs append one summary line per OS, to `GUARDS-LOG.md` | Behavior regressions the static layers cannot see: a gate that stops aborting, a hook that silently repairs the binding, `diagnose:abi -- --fix` claiming success falsely |

**Layer 1 — the doc-drift lint.** The three deep-dives under `docs/` are
linted, not just written: every path, filename, identifier, anchor, and npm
script they cite must exist (and every package.json script must be cited by
some doc, both directions). On top of that sit three contract classes, each
added after a real drift: the ABI-dance section's rule count and hook-behavior
claims must match `package.json`; its CI paragraph must match what ci.yml
actually runs (step order, no `test:e2e` in CI, bold step names verbatim); and
search.md's FTS write-path table must match the `ftsIndexMovie` /
`ftsUnindexMovieRowid` call sites in database.ts — in both directions, so an
undocumented write path with index maintenance also fails. If your PR fails
here, the fix is almost always to update the doc and the code **together**.

**Layer 2 — the gates.** `npm test` is `pretest` (a pure gate:
`scripts/abi-check.cjs` instantiates a real DB and runs FTS5, because
`require()` succeeding proves nothing) followed by vitest. The e2e flow's
`pretest:e2e` hook self-heals instead — the asymmetry is deliberate and
documented as rule 3 of the ABI dance. CI's unit job rebuilds explicitly so
the gate can stay pure; the e2e job proves the postinstall state directly.
You never run this layer by hand; you just never skip `npm test`.

**Layer 3 — the drill.** Static checks read files; the drill flips the
better-sqlite3 binding between ABIs and proves the contract *by runs*: the
gate must abort with the binding untouched (mtime-checked), `pretest:e2e`
must heal the identical state, and `diagnose:abi -- --fix` must restore
Node-ABI on demand — then it restores your machine in a `finally` block,
even when a leg fails.

### When to run which

- **Always**: `npm test` — it runs layer 1 and exercises layer 2's gate.
  There is no scenario where you push without it.
- **On demand**: `npm run drill:abi` — run it whenever you touch
  `package.json` lifecycle hooks, `scripts/abi-check.cjs`, the rebuild
  scripts, or `scripts/diagnose-abi.cjs`, and whenever a machine's ABI state
  feels untrustworthy. It drives the contract's own commands internally —
  `npm run rebuild:node`, `npm run rebuild:electron`, `npm run verify:abi`,
  `npm run verify:abi:electron`, the `pretest`/`pretest:e2e` hooks, and
  `npm run diagnose:abi` with `--fix` — then restores your machine. It
  deliberately flips the binding between ABIs, so don't run it concurrently
  with another test process.
- **Never by hand**: layer 2's CI jobs — but if you rename a workflow step,
  remember the doc's bold step names must be renamed with it (layer 1 will
  remind you).

### Extending the stackNew deep-dive docs go into the DOCS array in the lint's source (deliberately
excluded from its own identifier corpus, so the array name itself can't be
cited back) and should arrive with a drift class if they make
machine-checkable claims — the lint's header comment documents each existing
class and the pattern for adding one. The guiding rule the stack enforces: **if a doc states a contract, something in the repo
must fail when the code stops honoring it.**

## State of the guards

Every contract the docs promise, what fails at push time when the code stops
honoring it, and which runs prove the behavior still holds. Drill legs refer
to `scripts/drill-abi-contract.cjs` (legs 1–8 plus the R1–R2 restore).

| Contract | Stated in | Fails at push time via | Proven by runs |
|---|---|---|---|
| `require()` alone proves nothing — a gate must instantiate a DB and query FTS5 | testing.md, rule 1 | drift class 2: the hook bodies it asserts must gate | drill legs 1–2 and 4–5; the gate itself runs in every `npm test` |
| Skipped is not verified | testing.md, rule 2 | the lint's citation checks keep the claim honest | `abiSanity.test.ts` never skips and runs in every suite on every OS |
| The hooks are asymmetric: `pretest` is a pure gate, `pretest:e2e` self-heals | testing.md, rule 3 | drift class 2: package.json bodies must match the claims | drill legs 4 vs 6 — the identical broken state, two opposite behaviors — plus leg 5's mtime proof that the gate never touches the binding |
| CI rebuilds explicitly so the gate stays pure; the e2e job proves, never heals | testing.md ↔ `.github/workflows/ci.yml` | drift class 3: step order, no `npm run test:e2e` in CI, bold step names verbatim | drill leg 7; the scheduled drill starts from the postinstall state by design |
| `npm run diagnose:abi -- --fix` heals the case-1 state, exit 0 only if the gate is green | testing.md, entry 1 | the generic citation lint | drill leg 8: exit 0, FIX OK, binding rewritten, node gate green |
| The FTS write-path table matches the code, both directions | search.md | drift class 4: undocumented index maintenance fails too | the DB suites; the runtime integrity sweep is the backstop — deliberately not a drill leg |
| The IPC surface table matches preload.ts/main.ts | architecture.md | drift class 6: prefixes used, prefixes documented, named channels real | typecheck's five-link chain plus the e2e suite |
| The stack's self-description: layers, weekly cadence, exact OS matrix | CONTRIBUTING.md | drift class 5 (artifact paths, cron shape, matrix set equality) plus class 7 (the drill's script appetite) | the scheduled drill run itself — queued, three OSes, per-leg summary, 30-day artifacts, per-OS log lines committed to `GUARDS-LOG.md` |
| The committed guards log stays parseable: the latest entry matches the drill's leg catalog, and every CI summary line is well-formed | `GUARDS-LOG.md` (its header) | drift class 8: entry skeleton, metadata line, per-leg rows, and the CI-line format the drill workflow commits | every local `npm run drill:abi` plus the append-log job, whose committed lines must pass the same lint |
| Every cited path, filename, identifier, anchor, npm script, and README badge exists; every workflow action is SHA-pinned; every script is documented somewhere | all five policed docs | the generic lint (its nine checks) | every `npm test`, locally and in CI's unit job |

## Releases

A release is a tag plus a `gh release create vX.Y.Z --target master`. That
fires `.github/workflows/generator-generic-ossf-slsa3-publish.yml`, which
packages the Windows installer natively on a Windows runner, attaches it to
the release, and signs SLSA v3 provenance over its sha256 (builder ref
`@v2.1.0` — the generator rejects non-tag refs, the one lint-sanctioned
exception to SHA pinning). The repo is private, so the provenance skips the
public Rekor log (`private-repository: true`); it remains verifiable against
the workflow's OIDC identity with slsa-verifier.

Read the last two columns as different kinds of evidence: the push-time
column stops a drift from merging; the runs column is the proof that the
*behavior* — not just the text describing it — still holds today.
