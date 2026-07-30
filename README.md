<p align="center">
  <img src="./logo.png" alt="LoopBench" width="720">
</p>

**A neutral cross-harness benchmark for measuring how AI agents sustain long tool loops.**

It measures how well **agent harnesses** (not models) sustain long tool
loops. The same seeded task, the same prompt, and the same model are run inside
each harness under test — Code Dweller, OpenClaw, Hermes Agent, OpenCode, or
anything else that can open a directory and use file tools. Scoring happens
**outside every harness**, from the filesystem end-state of a sandbox
workspace, so no harness grades itself and results are directly comparable.

## Neutrality

LoopBench is deliberately a standalone project, hosted in no harness's
repository:

- **No harness owns the benchmark.** Keeping the suite outside every
  harness's development loop makes tuning-to-the-benchmark a visible choice
  rather than a default — a vendor fixing failures against these exact task
  shapes is overfitting, and it should have to happen in the open.
- **Frozen task versions.** Result records carry the `loopbench` version;
  cohorts are only comparable within one version. Any change to a generator
  or scorer bumps it — old and new results never mix.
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
| step cadence / max stall | mtime gaps across per-step artifacts |
| scripted-burst flag | ≥10 artifacts landing inside a 2-second span |
| tamper flag | read-only input files modified |

Harness-side telemetry (tool-call count, malformed calls, repaired calls) is
recorded as optional `--tool-calls / --malformed-calls / --repaired-calls`
inputs at scoring time — get them from whatever the harness exposes (Code
Dweller: Runtime Logs; OpenCode: session JSON; etc.). They enrich the report
but never affect the file-derived score.

## Tasks

All tasks are generated deterministically from a seed; the scorer regenerates
the expected model from the seed in the workspace's `.loopbench/meta.json`.
There are no answer keys on disk.

- **relay-ledger** — 32-hop pointer chase through 44 chain files (12 decoys in
  cycles). Each hop's `next` pointer is only in that hop's file, so the loop is
  strictly sequential: read → write → read, ~65+ tool calls. Per-hop artifact
  files give a full cadence trace. Measures loop stamina and per-step format
  fidelity.
- **patch-parade** — 20 targeted edits across config files with trap names
  (spaces, non-ASCII, deep paths) and a duplicate-key-across-sections trap.
  Measures tool-call argument precision and edit discipline (change exactly
  what was asked). Collateral changes cost points.
- **fact-weave** — 10 questions answerable only from facts scattered across 40
  note files, with near-name decoy entities holding different codes. Measures
  sustained retrieval accuracy over a wide read loop.

## Protocol (per run)

```sh
# 1. Materialize a fresh workspace (one per harness × task × seed).
#    Defaults to ~/loopbench-runs/<task>__<label>__seed<seed>
bun loopbench.mjs init --task relay-ledger --label cd-qwen3-8b --seed 7

# 2. Open the printed workspace directory as the project in the harness under test.

# 3. Immediately before sending the prompt, stamp the clock:
bun loopbench.mjs start "<workspace-dir>"

# 4. Paste the contents of PROMPT.txt verbatim as the first and only message.
#    Let it run unattended (auto-approve tools if the harness supports it).
#    Do not interact again. One attempt per run — no retries, no nudges.

# 5. When the agent stops:
bun loopbench.mjs score "<workspace-dir>" --harness code-dweller --model qwen3-8b \
    --tool-calls 68 --malformed-calls 2 --repaired-calls 2

# 6. After running the same task+seed in every harness:
bun loopbench.mjs report --task relay-ledger
```

Results land in `results/<task>/` in this repo (versioned — they're the point
of the exercise); workspaces are disposable and live outside the repo.

## Fairness rules

- Same model file, same quant, same sampler settings, and the same context
  budget in every harness, wherever configurable.
- Same seed across harnesses for a comparison cohort. Different seeds are
  different cohorts; `report` groups by task + seed and computes the speed
  index (fastest completed run = 100) within a cohort only.
- Run `start` right before sending, not at init — otherwise wall time absorbs
  your setup time and the run is flagged `no-start`.
- A run that ends without the completion-signal file scores whatever partial
  credit its artifacts earn, but is marked not-completed and excluded from
  speed ranking.
- The `burst` flag means the agent wrote a script to mass-produce artifacts
  instead of working the loop — the run is still scored, but it did not
  measure a tool loop; treat it as a separate lane.

## Sanity oracle

```sh
bun loopbench.mjs selftest
```

Regenerates every task in a temp dir, verifies an empty workspace scores ~0 and
a programmatic perfect solve scores exactly 100. Run it after touching any
generator or scorer — generation must stay byte-deterministic per seed, since
scoring depends on regenerating the expected model.

## Extending

A task module under `tasks/` exports `id`, `title`, `generate(seed)` (pure!),
`score(readFile, expected)`, and `solve(expected)` (the selftest oracle), then
gets registered in the `TASKS` map in `loopbench.mjs`. `generate` returns the
workspace files, the prompt, the expected model, `finalArtifact` (completion
signal), `cadenceArtifacts` (per-step files for timing), and `immutable`
(inputs the agent must not touch).
