<p align="center">
  <img src="./logo.png" alt="LoopBench" width="720">
</p>

**A neutral cross-harness benchmark for measuring how AI agents sustain long tool loops.**

MIT licensed. Run benchmarks locally to decide which harness works best with
**your model, your hardware, and your workload**. LoopBench does not publish
results or rank harnesses globally.

It measures how well **agent harnesses** (not models) sustain long tool
loops. The same seeded task, the same prompt, and the same model are run inside
each harness under test — Code Dweller, OpenClaw, Hermes Agent, OpenCode, or
anything else that can open a directory and use file tools. Scoring happens
**outside every harness**, from the filesystem end-state of a sandbox
workspace, so no harness grades itself — and results stay directly comparable
inside a cohort.

## Why LoopBench exists

There are a million benchmarks that measure LLMs and almost none that measure
the harness — yet when a local model drives through a real task, the harness is
half the battle: how it shapes tool calls, repairs its own failures, sequences
work, and sustains sixty-plus steps without degrading. LoopBench was born out
of testing exactly that — Code Dweller against every other harness we could
run — and published as OSS in case anyone else faces the same decision.

It is a tool for **deciding**, not a leaderboard. Fix the model, the hardware,
and the task, and whatever still differs between two runs is the harness's
doing — that residual is what LoopBench scores. It follows that no score means
anything outside its experiment: a number is only valid within one machine,
one model file, one seed, one loopbench version. A vendor claiming "fastest on
LoopBench" would be citing a result dominated by someone else's model quant
and GPU — it wouldn't mean anything, and that's by design. The question
LoopBench answers is narrower and more useful: *given my model and my machine,
which harness should I run my work on?*

```sh
bun loopbench.mjs compare <label-a> <label-b>
```

is the head-to-head answer for two labels across every cohort they share.

## Neutrality

LoopBench is deliberately a standalone project, hosted in no harness's
repository:

- **No harness owns the benchmark.** Keeping the suite outside every
  harness's development loop makes tuning-to-the-benchmark a visible choice
  rather than a default — a vendor fixing failures against these exact task
  shapes is overfitting, and it should have to happen in the open.
- **Frozen task versions.** Result records carry the `loopbench` version;
  cohorts are only comparable within one version. Any change to a generator
  or scorer bumps it — old and new results never mix. Use the matching version
  of LoopBench to re-score an older workspace.
- **Neutral workspaces.** `init` materializes workspaces under
  `~/loopbench-runs/` by default — outside this repo and outside any
  harness's repo — so the agent under test never has generator or scorer
  source reachable above its project root. Preserve that property when
  overriding with `--dest`.
- **Re-scorable evidence.** Scoring is a pure function of workspace + seed;
  anyone can re-run `score` on a preserved workspace and reproduce the
  numbers.

## Design principle

Every harness differs in transcripts, telemetry, and tool formats, but they all
touch files. So the core metrics are derived from files and mtimes only:

| metric | source |
|---|---|
| correctness (0–100) | task-specific verification of required artifacts |
| completed | the task's completion-signal file exists |
| wall seconds | `start` stamp → final artifact mtime |
| first-output latency | `start` stamp → earliest required artifact mtime |
| step cadence / max stall | mtime gaps across per-step artifacts written after `start` |
| pre-existing artifacts | required artifacts whose mtime predates the run (untouched prior state) |
| scripted-burst flag | ≥10 post-start artifacts landing inside a 2-second span |
| tamper flag | read-only input files modified |
| meta flag | `.loopbench/meta.json` modified after the start stamp — treat wall time as untrusted |

Harness-side telemetry (tool-call count, malformed calls, repaired calls) is
recorded as optional `--tool-calls / --malformed-calls / --repaired-calls`
inputs at scoring time — get them from whatever the harness exposes (Code
Dweller: Runtime Logs; OpenCode: session JSON; etc.). They enrich the report
but never affect the file-derived score.

## Tasks

All tasks are generated deterministically from a seed; the scorer regenerates
the expected model from the seed in the workspace's `.loopbench/meta.json`.
There are no answer keys on disk.

Every task ships in three sizes — `--size s|m|l`, default `m` (the original
fixed shape). Size is recorded in the workspace meta and is part of cohort
identity: an `m` run never ranks against an `l` run.

- **relay-ledger** — sequential pointer chase through chain files (m: 32 hops,
  12 decoys in cycles; s: 16/6, l: 64/24). Each hop's `next` pointer is only in
  that hop's file, so the loop is strictly sequential: read → write → read.
  Per-hop artifact files give a full cadence trace. Measures loop stamina and
  per-step format fidelity.
- **patch-parade** — targeted edits across config files with trap names
  (spaces, non-ASCII, deep paths) and a duplicate-key-across-sections trap
  (m: 20 edits; s: 10, l: 40). Measures tool-call argument precision and edit
  discipline (change exactly what was asked). Collateral changes cost points.
- **fact-weave** — questions answerable only from facts scattered across note
  files (m: 10 questions over 40 notes; s: 5/20, l: 12/80), with near-name
  decoy entities holding different codes. Measures sustained retrieval accuracy
  over a wide read loop.
- **resume-wreck** — recovery from broken prior progress. A previous attempt
  left records behind: most correct, one with a corrupted token, one with a
  corrupted running sum, and its last records strayed onto decoy chain files
  (m: 24 hops, ~40–60% pre-done). The agent must verify every existing record
  against the actual chain, repair it, and finish. Measures audit-before-
  continue behavior — blind continuation inherits the wreckage, blind restarts
  waste the loop.

## Protocol (per run)

```sh
# 1. Materialize a fresh workspace (one per harness × task × seed × size).
#    Defaults to ~/loopbench-runs/<task>__<label>__seed<seed>
bun loopbench.mjs init --task relay-ledger --label code-dweller-run --seed 7 --size m

# 2. Open the printed workspace directory as the project in the harness under test.

# 3. Immediately before sending the prompt, stamp the clock:
bun loopbench.mjs start "<workspace-dir>"

# 4. Paste the contents of PROMPT.txt verbatim as the first and only message.
#    Let it run unattended (auto-approve tools if the harness supports it).
#    Do not interact again. One attempt per run — no retries, no nudges.

# 5. When the agent stops:
bun loopbench.mjs score "<workspace-dir>" --harness code-dweller --model my-model

# 6. After running the same task+seed in every harness:
bun loopbench.mjs report --task relay-ledger

# 7. Or get the head-to-head verdict for two labels across all shared cohorts:
bun loopbench.mjs compare code-dweller-run opencode-run
```

Replace `"<workspace-dir>"` with the directory printed by `init`, and replace
`my-model` with the exact same model identifier for every harness in the
comparison. The example labels are arbitrary names for runs. `--size m` is
optional (medium is the default). Optional telemetry counts can be passed
using `--tool-calls`, `--malformed-calls`, and `--repaired-calls` when measured.

Results are saved locally under `results/<task>/` and ignored by Git. They are
**not uploaded or published** by LoopBench. Each record contains its suite
version; workspaces live outside this repository. To view a local dashboard,
run `bun loopbench.mjs export-html` and open `results.html` with the adjacent
`logo.png` file available.

Steps 2–5 can be automated from inside a harness you control — a Code Dweller
command, an OpenCode plugin, or any headless CLI. Integrations stamp, inject
`PROMPT.txt` byte-verbatim, wait exactly one attempt, and report telemetry via
flags or a `.loopbench/telemetry.json` sidecar; records carry `initiatedBy`
provenance either way. See `docs/harness-integration.md`.

## Fairness rules

- Same model file, same quant, same sampler settings, and the same context
  budget in every harness, wherever configurable.
- Same seed across harnesses for a comparison cohort. Different seeds are
  different cohorts; `report` groups by task + version + seed + size + model
  and computes the speed index (fastest eligible completed run = 100) within
  a cohort only. Keep the machine and other settings fixed yourself; recorded
  model identifiers alone cannot prove an otherwise identical setup.
- Run `start` right before sending, not at init — otherwise wall time absorbs
  your setup time and the run is flagged `no-start`.
- Don't touch `.loopbench/` after `start`. The workspace meta carries the
  clock stamp, and a `meta` flag means it was modified mid-run — the record
  still scores, but its wall time must not be used for comparisons.
- A run that ends without the completion-signal file scores whatever partial
  credit its artifacts earn, but is marked not-completed and excluded from
  speed ranking.
- The `burst` flag means the agent wrote a script to mass-produce artifacts
  instead of working the loop — the run is still scored, but it did not
  measure a tool loop; treat it as a separate lane. `burst`, `tamper`, `meta`,
  and `no-start` runs still show correctness but are excluded from timing
  rankings and head-to-head timing deltas.

## License

LoopBench is released under the [MIT License](LICENSE). You may use, modify,
and redistribute it, including for commercial purposes, while retaining the
license and copyright notice. Your benchmark results remain your own.

## Sanity oracle

```sh
bun loopbench.mjs selftest
```

For every task × size: verifies generation is byte-deterministic across seeds
(two generate calls must agree), that a bare workspace scores ~0, that an
inputs-only workspace never counts as completed, and that a programmatic
perfect solve scores exactly 100 with no tamper flags. Run it after touching
any generator or scorer — generation must stay byte-deterministic per seed,
since scoring depends on regenerating the expected model.

## Extending

A task module under `tasks/` exports `id`, `title`, `generate(seed, opts)`
(pure!), `score(readFile, expected)`, and `solve(expected)` (the selftest
oracle), then gets registered in the `TASKS` map in `loopbench.mjs`.
`generate` receives `{ size }` (`"s" | "m" | "l"`, default `"m"`) and returns
the workspace files, the prompt, the expected model, `finalArtifact`
(completion signal), `cadenceArtifacts` (per-step files for timing), and
`immutable` (inputs the agent must not touch).

Size discipline: the `m` shape should stay stable within a version; s/l are
free to scale task length. Any change that alters any generator's byte output
— including size tables — bumps the suite version so old cohorts stay frozen.

If your task pre-seeds agent-facing artifacts (partial progress, prior
attempts), put them in `files` and list them in `cadenceArtifacts`: the scorer
automatically detects which ones were written before `start` and reports them
as `timing.preExistingArtifacts` instead of polluting cadence aggregates.
