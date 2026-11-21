# Harness Integration Protocol (v1)

How to automate LoopBench runs from *inside* a harness — a Code Dweller
command, an OpenCode plugin, a macro, an extension action — instead of running
the operator ritual by hand. Headless CLIs can also use this protocol; having
one is not required.

The division of labor that keeps the benchmark neutral:

| side | role |
|---|---|
| harness integration (yours) | initiates the run, observes it, reports telemetry |
| loopbench CLI (neutral) | stamps time, materializes tasks, scores filesystem end-state |

Integrations **initiate and observe** — they never grade and never touch
evidence.

## The contract

An integration performs exactly four steps, in order:

### 1. Stamp

```sh
bun <path-to-loopbench>/loopbench.mjs start "<workspace-dir>"
```

Call this immediately before sending the prompt. The stamp lands in the
workspace meta; wall-time metrics are measured from it. Do not write or edit
anything under `.loopbench/` yourself — a `meta` flag on the record means the
meta was touched after the stamp and disqualifies wall-time comparisons.

### 2. Inject

Send the byte-verbatim contents of `PROMPT.txt` as the first and only message
of a **fresh** session whose project root is the workspace directory.
Auto-approve tools if your harness supports it. Byte-verbatim means: no
preamble, no system-prompt additions beyond what the harness always adds, no
trailing instructions of your own.

### 3. Wait

One attempt. No retries, no nudges, no "continue" prompts, no human
intervention. If your integration enforces a timeout, kill the session at the
deadline — the run then scores whatever partial credit its artifacts earn,
marked not-completed, with a `timeout` note in telemetry.

### 4. Report telemetry

Telemetry is optional side-channel data that never affects the score. Two
accepted channels:

**CLI flags:**

```sh
bun <path-to-loopbench>/loopbench.mjs score "<workspace-dir>" \
    --harness code-dweller --model my-model \
    --tool-calls 68 --malformed-calls 2 --repaired-calls 2 \
    --initiated-by code-dweller-integration \
    --notes "session abc123"
```

**Sidecar file** (write `<workspace>/.loopbench/telemetry.json` before calling
`score`, which reads and preserves it):

```json
{
  "toolCalls": 68,
  "malformedCalls": 2,
  "repairedCalls": 2,
  "notes": "extracted from Runtime Logs session abc123"
}
```

If both exist, CLI flags win. Every record stores where its numbers came from
(`harnessTelemetry.telemetrySource`: `"cli"`, `"sidecar"`, or `null`) plus who
started the run (`initiatedBy`: `"manual"` or your integration's name), so
self-reported numbers stay distinguishable in reports and dashboards.

## Integrity rules (the whole list)

1. Never generate, modify, or select the task — `init` owns that, seeded.
2. Never write to `.loopbench/meta.json` (call `start`; that's the only writer).
3. Never compute, adjust, or pre-view scores — `score` runs from the neutral
   checkout against the filesystem end-state.
4. Prompt is `PROMPT.txt`, byte-verbatim, first message, fresh session.
5. One attempt; timeout means kill, not retry.
6. Telemetry is honest extraction from your own logs, or nothing.
7. Leave `.loopbench/telemetry.json` in place — it's part of the evidence.

Breaking any of these doesn't just skew one number: it puts the harness's
results in a different honesty lane than every manual run they'd be compared
against, which defeats the only thing the benchmark produces — a trustworthy
conditional verdict for the person operating it.

## Provenance and lanes

Reports group cohorts by task + version + seed + size regardless of how runs
were initiated, because a correct integration is indistinguishable from a
careful human by design. The record's `initiatedBy` and
`telemetrySource` fields are there so you can audit that assumption, split
lanes if you want to verify it, or filter out runs whose provenance you don't
trust.
