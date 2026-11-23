#!/usr/bin/env bun
// LoopBench — cross-harness long-tool-loop benchmark for local agent apps.
//
// The same seeded task is materialized into a sandbox workspace, the same
// prompt is pasted into each harness (Code Dweller, OpenClaw, Hermes Agent,
// OpenCode, ...), and this script scores the filesystem end-state afterwards.
// All core metrics are derived from files and mtimes so no harness gets to
// grade itself; harness-reported telemetry (tool calls, repairs) is recorded
// as optional side-channel data.
//
//   bun loopbench.mjs list
//   bun loopbench.mjs init  --task relay-ledger --label code-dweller-run --seed 7
//   bun loopbench.mjs start <workspace>
//   bun loopbench.mjs arm <workspace> [--harness x --model y] (Windows)
//   bun loopbench.mjs score <workspace> --harness code-dweller --model my-model
//   bun loopbench.mjs report [--task relay-ledger]
//   bun loopbench.mjs compare <label-a> <label-b> [--task relay-ledger]
//   bun loopbench.mjs selftest
//
// Workspaces default to ~/loopbench-runs/ — deliberately OUTSIDE this repo and
// outside any harness's repo, so the agent under test never has the generator
// or scorer source sitting in a parent directory of its project root.

import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync, mkdtempSync, rmSync, realpathSync } from "node:fs";
import { join, dirname, resolve, relative, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir, homedir } from "node:os";
import { normalizeNewlines, cohortIdentity, isComparableTiming, timingFlagLabels } from "./lib/common.mjs";
import { createArm, keypressWindowVerified, POLL_MS } from "./lib/arm.mjs";
import { waitForCompletion, workspaceSnapshot } from "./lib/arm-completion.mjs";
import { generateHtmlDashboard } from "./lib/html-generator.mjs";
import * as relayLedger from "./tasks/relay-ledger.mjs";
import * as patchParade from "./tasks/patch-parade.mjs";
import * as factWeave from "./tasks/fact-weave.mjs";
import * as resumeWreck from "./tasks/resume-wreck.mjs";

const BENCH_DIR = dirname(fileURLToPath(import.meta.url));
const VERSION = "1.2.0";
const SIZES = ["s", "m", "l"];
const TASKS = new Map([relayLedger, patchParade, factWeave, resumeWreck].map((t) => [t.id, t]));
const META_REL = ".loopbench/meta.json";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { args[key] = next; i++; }
      else args[key] = true;
    } else args._.push(argv[i]);
  }
  return args;
}

function writeWorkspaceFile(root, rel, content) {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function readWorkspaceFile(root, rel) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return null;
  try { return readFileSync(abs, "utf8"); } catch { return null; }
}

function mtimeMs(root, rel) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return null;
  return statSync(abs).mtimeMs;
}

// ---------------------------------------------------------------- commands

function cmdList() {
  console.log("LoopBench tasks:\n");
  for (const t of TASKS.values()) console.log(`  ${t.id.padEnd(14)} ${t.title}`);
  console.log("\nSizes: --size s|m|l scales task length (default m). Cohorts are per task+version+seed+size.");
  console.log("Protocol: init -> open workspace in the harness -> start -> paste PROMPT.txt -> score");
  console.log("Experimental Windows alternative: arm observes paste/send and scores after the final artifact settles.");
  console.log("Decision:  bun loopbench.mjs compare <label-a> <label-b>  — head-to-head across shared cohorts");
}

function cmdInit(args) {
  const task = TASKS.get(args.task);
  if (!task) fail(`unknown --task (have: ${[...TASKS.keys()].join(", ")})`);
  const label = args.label ?? fail("--label is required (names this run, e.g. code-dweller-run)");
  const seed = String(args.seed ?? "1");
  const size = args.size ?? "m";
  if (!SIZES.includes(size)) fail(`unknown --size "${size}" (have: ${SIZES.join(", ")})`);
  const dest = resolve(args.dest ?? join(homedir(), "loopbench-runs", `${task.id}__${label}__seed${seed}`));
  if (existsSync(dest) && readdirSync(dest).length > 0) fail(`destination not empty: ${dest}`);

  const gen = task.generate(seed, { size });
  for (const f of gen.files) writeWorkspaceFile(dest, f.path, f.content);
  writeWorkspaceFile(dest, "PROMPT.txt", gen.prompt + "\n");
  writeWorkspaceFile(dest, META_REL, JSON.stringify({
    loopbench: VERSION, task: task.id, seed, size, label, initUtc: new Date().toISOString(),
  }, null, 2));

  console.log(`Workspace ready: ${dest} (size: ${size})`);
  console.log(`\nNext steps:`);
  console.log(`  1. Open this directory as the project/workspace in the harness under test.`);
  console.log(`  2. Immediately before sending the prompt, run:  bun loopbench.mjs start "${dest}"`);
  console.log(`  3. Paste the contents of PROMPT.txt verbatim as the first and only message.`);
  console.log(`  4. When the agent stops, run:  bun loopbench.mjs score "${dest}" --harness <name> --model <name>`);
  console.log(`  Windows alternative to steps 2–4 (experimental): bun loopbench.mjs arm "${dest}" --harness <name> --model <name>`);
}

function loadMeta(root) {
  const raw = readWorkspaceFile(root, META_REL);
  if (raw === null) fail(`not a LoopBench workspace (missing ${META_REL}): ${root}`);
  let meta;
  try { meta = JSON.parse(raw); } catch { fail(`invalid ${META_REL}: ${root}`); }
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) fail(`invalid ${META_REL}: ${root}`);
  if (meta.loopbench !== VERSION) fail(`workspace uses LoopBench ${meta.loopbench ?? "unknown"}, but this checkout is ${VERSION}; use the matching LoopBench version to start or score it`);
  if (!SIZES.includes(meta.size ?? "m")) fail(`invalid workspace size in ${META_REL}: ${meta.size}`);
  if (typeof meta.seed !== "string" || typeof meta.label !== "string") fail(`invalid workspace seed or label in ${META_REL}`);
  return meta;
}

function cmdStart(args) {
  const root = resolve(args._[0] ?? fail("usage: start <workspace-dir>"));
  const meta = loadMeta(root);
  meta.startedUtc = new Date().toISOString();
  meta.startSource = "manual";
  delete meta.startWindow;
  writeWorkspaceFile(root, META_REL, JSON.stringify(meta, null, 2));
  console.log(`Clock started for ${meta.task} (${meta.label}). Paste PROMPT.txt into the harness now.`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function durationMs(value, flag, fallback) {
  if (value === undefined) return fallback * 1000;
  const ms = typeof value === "string" ? Number(value) * 1000 : NaN;
  if (!Number.isFinite(ms) || ms <= 0) fail(`--${flag} must be a positive number of seconds`);
  return ms;
}

async function cmdArm(args) {
  if (process.platform !== "win32") fail("arm is experimental and only supported on Windows (win32)");
  if (args._.length !== 1) fail("usage: arm <workspace-dir> [--window 60] [--idle-timeout 600] [--harness X --model Y] [--no-score]");
  const windowMs = durationMs(args.window, "window", 60);
  const idleMs = durationMs(args["idle-timeout"], "idle-timeout", 600);
  for (const flag of ["harness", "model"]) {
    if (args[flag] !== undefined && (typeof args[flag] !== "string" || !args[flag].trim())) fail(`--${flag} requires a name`);
  }
  if (args["no-score"] !== undefined && args["no-score"] !== true) fail("--no-score does not take a value");

  const root = realpathSync(resolve(args._[0]));
  const contains = (path) => {
    const rel = relative(root, realpathSync(path));
    return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
  };
  if (contains(process.cwd()) || contains(BENCH_DIR)) fail("run arm from the neutral LoopBench checkout outside the benchmark workspace");
  const meta = loadMeta(root);
  if (meta.startedUtc != null) fail("arm requires a fresh workspace without a start stamp; no new start was recorded");
  const task = TASKS.get(meta.task) ?? fail(`workspace names unknown task: ${meta.task}`);
  const { finalArtifact } = task.generate(meta.seed, { size: meta.size ?? "m" });
  const promptBytes = readFileSync(join(root, "PROMPT.txt"));

  const { openWindowsArm } = await import("./lib/windows-arm.mjs");
  const desktop = openWindowsArm();
  let stamp = null;
  try {
    desktop.writeClipboard(promptBytes);
    const roundTrip = desktop.readClipboard();
    if (!roundTrip || !promptBytes.equals(roundTrip)) throw new Error("PROMPT.txt clipboard verification failed; no start was recorded");
    const arm = createArm({
      ...desktop, now: () => performance.now(), wallNow: Date.now,
      promptBytes, windowMs, idleMs, onStatus: (message) => console.log(message),
      writeStamp(fields) {
        const current = loadMeta(root);
        if (current.startedUtc != null) throw new Error("workspace already has a start stamp; arm did not overwrite it");
        writeWorkspaceFile(root, META_REL, JSON.stringify({ ...current, ...fields }, null, 2));
      },
    });
    console.log(`WAITING (${meta.task} / ${meta.label}): PROMPT.txt copied and verified. Focus the fresh harness session, paste with Ctrl+V, then send with Enter or Ctrl+Enter. No LoopBench command is needed.`);
    while (!stamp) {
      stamp = arm.poll();
      if (!stamp) await sleep(POLL_MS);
    }
  } finally {
    desktop.close();
  }
  console.log(`Start recorded: ${stamp.startedUtc} (observed send keystroke; provider receipt not confirmed).`);
  if (!keypressWindowVerified(stamp.startWindow)) console.log("FLAG          start-unverified — paste/send foreground window differed or could not be identified");
  console.log(`Waiting for ${finalArtifact} and about 5 seconds of workspace quiet${args["no-score"] ? " (auto-score disabled)" : " before scoring"}.`);
  await waitForCompletion({
    snapshot: () => workspaceSnapshot(root), finalExists: () => existsSync(join(root, finalArtifact)),
    now: () => performance.now(), sleep, idleMs, finalArtifact,
  });
  if (args["no-score"]) console.log(`Final artifact settled: ${join(root, finalArtifact)}. No score was written (--no-score).`);
  else cmdScore({ ...args, _: [root], "initiated-by": "keypress-controller" });
}

function median(nums) {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function scoreWorkspace(root, args = {}) {
  const meta = loadMeta(root);
  const task = TASKS.get(meta.task) ?? fail(`workspace names unknown task: ${meta.task}`);
  const gen = task.generate(meta.seed, { size: meta.size ?? "m" });
  const readFile = (rel) => readWorkspaceFile(root, rel);

  const result = task.score(readFile, gen.expected);

  // Integrity: input files the task declared read-only must be byte-identical.
  const generated = new Map(gen.files.map((f) => [f.path, f.content]));
  let inputsModified = 0;
  for (const rel of gen.immutable) {
    const got = readFile(rel);
    if (got === null || normalizeNewlines(got) !== normalizeNewlines(generated.get(rel))) inputsModified++;
  }

  // Clock integrity: meta.json is inside the workspace, so the agent could in
  // principle edit it (e.g. backdate startedUtc or otherwise fudge evidence).
  // Both start and arm write meta right at stamp time, so any mtime meaningfully later
  // than the stamp means something touched it afterwards. Flagged, not fatal —
  // but a meta-flagged run should not be trusted for wall-time comparisons.
  const rawStartMs = typeof meta.startedUtc === "string" ? Date.parse(meta.startedUtc) : NaN;
  const usedStartStamp = Number.isFinite(rawStartMs);
  const startMs = usedStartStamp ? rawStartMs : meta.startedUtc == null ? Date.parse(meta.initUtc) : NaN;
  const startSource = meta.startSource === "manual" || meta.startSource === "keypress" ? meta.startSource : null;
  let metaModifiedAfterStart = false;
  try {
    const metaMtime = statSync(join(root, META_REL)).mtimeMs;
    metaModifiedAfterStart = usedStartStamp && metaMtime - startMs > 2000;
  } catch { /* stat failed: leave flag unset */ }

  // Timing, from file mtimes against the start stamp.
  const finalMs = mtimeMs(root, gen.finalArtifact);
  const roundTenth = (n) => Math.round(n * 10) / 10;
  const declaredArtifactOrder = [...gen.cadenceArtifacts, gen.finalArtifact];
  // Sort by mtime; ties broken by the task's declared artifact order so
  // cadence is deterministic even when a filesystem's mtime resolution is
  // too coarse to distinguish two writes.
  const artifactObservations = declaredArtifactOrder
    .map((rel, declaredIndex) => ({ rel, ms: mtimeMs(root, rel), declaredIndex }))
    .filter((o) => o.ms !== null)
    .sort((a, b) => a.ms - b.ms || a.declaredIndex - b.declaredIndex);
  // Artifacts whose mtime is not after the start stamp pre-date the run
  // (materialized at init, or left untouched by this attempt). They stay in
  // the cadence trace flagged `preStart`, but are excluded from every
  // aggregate — gaps, stalls, burst detection — which describe THIS loop.
  const postStart = artifactObservations.filter((o) => o.ms > startMs);
  // The temporal pre-start set alone doesn't distinguish seeded files from
  // late stamps. Generated paths are the explicit exemption (including the
  // partial resume-wreck ledger and patch-parade's editable input files).
  const lateStamp = usedStartStamp && artifactObservations.some((o) => o.ms < startMs && !generated.has(o.rel));
  const startUnverified = (meta.startedUtc != null && (!usedStartStamp || startSource === null))
    || (startSource === "keypress" && !keypressWindowVerified(meta.startWindow)) || lateStamp;
  const artifactTimes = postStart.map((o) => o.ms);
  const gaps = artifactTimes.slice(1).map((t, i) => (t - artifactTimes[i]) / 1000);
  const spanSeconds = artifactTimes.length >= 2 ? (artifactTimes[artifactTimes.length - 1] - artifactTimes[0]) / 1000 : null;
  const scriptedBurst = artifactTimes.length >= 10 && spanSeconds !== null && spanSeconds < 2;
  const cadence = !Number.isNaN(startMs)
    ? artifactObservations.map((o, i) => ({
        artifact: o.rel,
        elapsedSeconds: roundTenth((o.ms - startMs) / 1000),
        gapSeconds: i === 0 ? null : roundTenth((o.ms - artifactObservations[i - 1].ms) / 1000),
        preStart: o.ms <= startMs,
      }))
    : [];

  const record = {
    loopbench: VERSION,
    task: meta.task,
    seed: meta.seed,
    size: meta.size ?? "m",
    label: meta.label,
    harness: args.harness ?? null,
    model: args.model ?? null,
    scoredUtc: new Date().toISOString(),
    completed: finalMs !== null,
    correctnessPct: Math.round(result.correctnessPct * 10) / 10,
    detail: result.detail,
    failures: result.checks.slice(0, 25),
    timing: {
      startedUtc: meta.startedUtc ?? null,
      startWindow: startSource === "keypress" ? meta.startWindow ?? null : null,
      wallSeconds: finalMs !== null && !Number.isNaN(startMs) ? Math.round((finalMs - startMs) / 100) / 10 : null,
      firstArtifactSeconds: artifactTimes.length > 0 && !Number.isNaN(startMs) ? Math.round((artifactTimes[0] - startMs) / 100) / 10 : null,
      medianStepGapSeconds: median(gaps) !== null ? Math.round(median(gaps) * 10) / 10 : null,
      maxStallSeconds: gaps.length > 0 ? Math.round(Math.max(...gaps) * 10) / 10 : null,
      artifactsObserved: artifactObservations.length,
      preExistingArtifacts: artifactObservations.length - postStart.length,
      cadence,
    },
    flags: {
      scriptedBurst,
      inputsModified,
      metaModifiedAfterStart,
      usedStartStamp,
      startSource,
      startUnverified,
    },
    initiatedBy: typeof args["initiated-by"] === "string" && args["initiated-by"].trim()
      ? args["initiated-by"].trim()
      : "manual",
    harnessTelemetry: (() => {
      // Harness-side integrations may either pass counts on the CLI or drop a
      // telemetry sidecar at .loopbench/telemetry.json. CLI wins when both
      // exist; provenance is recorded so self-reported numbers stay
      // distinguishable (they never affect the file-derived score).
      const sidecar = loadTelemetrySidecar(root);
      const pick = (cliVal, scVal) => {
        if (cliVal !== undefined) return Number(cliVal);
        const n = Number(scVal);
        return Number.isFinite(n) ? n : null;
      };
      const fromCli = args["tool-calls"] !== undefined || args["malformed-calls"] !== undefined || args["repaired-calls"] !== undefined;
      return {
        toolCalls: pick(args["tool-calls"], sidecar?.toolCalls),
        malformedCalls: pick(args["malformed-calls"], sidecar?.malformedCalls),
        repairedCalls: pick(args["repaired-calls"], sidecar?.repairedCalls),
        notes: args.notes ?? (typeof sidecar?.notes === "string" ? sidecar.notes : null),
        telemetrySource: fromCli ? "cli" : sidecar ? "sidecar" : null,
      };
    })(),
  };
  return { record };
}

// Optional harness-integration sidecar: <workspace>/.loopbench/telemetry.json
// with { toolCalls?, malformedCalls?, repairedCalls?, notes? }.
function loadTelemetrySidecar(root) {
  const raw = readWorkspaceFile(root, join(".loopbench", "telemetry.json"));
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function cmdScore(args) {
  const root = resolve(args._[0] ?? fail("usage: score <workspace-dir> [--harness x --model y ...]"));
  const { record } = scoreWorkspace(root, args);

  const stamp = record.scoredUtc.replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const outDir = join(BENCH_DIR, "results", record.task);
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${record.label}__seed${record.seed}__${stamp}.json`);
  writeFileSync(outPath, JSON.stringify(record, null, 2) + "\n", "utf8");

  console.log(`\n=== LoopBench: ${record.task} / ${record.label} ===`);
  console.log(`correctness   ${record.correctnessPct}%   ${JSON.stringify(record.detail)}`);
  console.log(`completed     ${record.completed}`);
  const startLabel = record.flags.usedStartStamp ? record.flags.startSource ?? "unknown source"
    : record.timing.startedUtc == null ? "NO — init time used, treat wall as upper bound" : "INVALID";
  console.log(`wall          ${record.timing.wallSeconds ?? "n/a"}s (start stamp: ${startLabel})`);
  if (!record.flags.usedStartStamp) console.log("FLAG          no-start — no valid start stamp; excluded from timing comparisons");
  if (record.flags.startUnverified) console.log("FLAG          start-unverified — start evidence could not be verified; excluded from timing comparisons");
  console.log(`first output  ${record.timing.firstArtifactSeconds ?? "n/a"}s   median step gap ${record.timing.medianStepGapSeconds ?? "n/a"}s   max stall ${record.timing.maxStallSeconds ?? "n/a"}s`);
  if (record.flags.scriptedBurst) console.log(`FLAG          artifacts appeared in a <2s burst — likely scripted, not a tool loop`);
  if (record.flags.inputsModified > 0) console.log(`FLAG          ${record.flags.inputsModified} read-only input file(s) were modified`);
  if (record.flags.metaModifiedAfterStart) console.log(`FLAG          .loopbench/meta.json was modified after the start stamp — treat wall time as untrusted`);
  if (record.failures.length > 0) {
    console.log(`failures (first ${record.failures.length}):`);
    for (const c of record.failures) console.log(`  - ${c.name}: ${c.note}`);
  }
  console.log(`\nSaved: ${outPath}`);
}

function getAllResultRecords() {
  const resultsDir = join(BENCH_DIR, "results");
  if (!existsSync(resultsDir)) return [];
  const records = [];
  for (const entry of readdirSync(resultsDir)) {
    const entryPath = join(resultsDir, entry);
    if (statSync(entryPath).isDirectory()) {
      for (const f of readdirSync(entryPath)) {
        if (f.endsWith(".json")) {
          try { records.push(JSON.parse(readFileSync(join(entryPath, f), "utf8"))); } catch {}
        }
      }
    } else if (entry.endsWith(".json")) {
      try { records.push(JSON.parse(readFileSync(entryPath, "utf8"))); } catch {}
    }
  }
  return records;
}

function cmdExportHtml(args) {
  const records = getAllResultRecords();
  if (records.length === 0) fail("no results yet — run `score` first");
  const html = generateHtmlDashboard(records);
  const outPath = join(BENCH_DIR, "results.html");
  writeFileSync(outPath, html, "utf8");
  console.log(`Saved HTML dashboard: ${outPath}`);
  console.warn("Local use only: keep results.html private. It embeds all exported results, including any window titles and telemetry notes. Filters only hide data.");
}

function cmdReport(args) {
  if (args.html) {
    cmdExportHtml(args);
  }
  const resultsDir = join(BENCH_DIR, "results");
  if (!existsSync(resultsDir)) fail("no results yet — run `score` first");
  const records = [];
  for (const taskDir of readdirSync(resultsDir)) {
    if (args.task && taskDir !== args.task) continue;
    const dir = join(resultsDir, taskDir);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) {
      if (f.endsWith(".json")) records.push(JSON.parse(readFileSync(join(dir, f), "utf8")));
    }
  }
  if (records.length === 0) fail("no matching result files");

  const groups = new Map();
  for (const r of records) {
    const key = cohortIdentity(r);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const runs of groups.values()) {
    const { task, loopbench, seed, size, model } = runs[0];
    const key = `${task} v${loopbench ?? "?"} (seed ${seed}, size ${size ?? "m"}, model ${model ?? "unknown"})`;
    const completedWalls = runs.filter(isComparableTiming).map((r) => r.timing.wallSeconds);
    const fastest = completedWalls.length > 0 ? Math.min(...completedWalls) : null;
    console.log(`\n## ${key}\n`);
    console.log(`| run | harness | model | correct% | done | wall s | speed idx | step gap s | tool calls | repaired | flags |`);
    console.log(`|---|---|---|---|---|---|---|---|---|---|---|`);
    const sorted = [...runs].sort((a, b) => b.correctnessPct - a.correctnessPct
      || (isComparableTiming(a) ? a.timing.wallSeconds : Infinity)
         - (isComparableTiming(b) ? b.timing.wallSeconds : Infinity));
    for (const r of sorted) {
      const speedIdx = isComparableTiming(r) && fastest ? Math.round((fastest / r.timing.wallSeconds) * 100) : "-";
      const flags = timingFlagLabels(r).join(",") || "-";
      console.log(`| ${r.label} | ${r.harness ?? "-"} | ${r.model ?? "-"} | ${r.correctnessPct} | ${r.completed ? "yes" : "no"} | ${r.timing.wallSeconds ?? "-"} | ${speedIdx} | ${r.timing.medianStepGapSeconds ?? "-"} | ${r.harnessTelemetry.toolCalls ?? "-"} | ${r.harnessTelemetry.repairedCalls ?? "-"} | ${flags} |`);
    }
  }
  console.log("");
}

// Head-to-head comparison of two run labels across every cohort they share.
// This is the decision output: "is B at least as fast and correct as A, with
// fewer rough edges?" Only same task+version+seed+size+model cohorts are compared —
// a verdict is always conditional on the experiment it came from.
function latestRun(runs) {
  return runs.reduce((a, b) => ((Date.parse(b.scoredUtc ?? "") || 0) >= (Date.parse(a.scoredUtc ?? "") || 0) ? b : a));
}

function cmdCompare(args) {
  const [labelA, labelB] = args._;
  if (!labelA || !labelB) fail("usage: compare <label-a> <label-b> [--task x]");
  if (labelA === labelB) fail("compare needs two different labels");
  const records = getAllResultRecords().filter((r) => !args.task || r.task === args.task);
  const seen = records.filter((r) => r.label === labelA || r.label === labelB);
  if (!seen.some((r) => r.label === labelA)) fail(`no runs labeled "${labelA}"`);
  if (!seen.some((r) => r.label === labelB)) fail(`no runs labeled "${labelB}"`);

  const cohorts = new Map();
  for (const r of seen) {
    const key = cohortIdentity(r);
    if (!cohorts.has(key)) cohorts.set(key, []);
    cohorts.get(key).push(r);
  }

  const shared = [];
  const onlyA = [];
  const onlyB = [];
  for (const [key, runs] of [...cohorts.entries()].sort()) {
    const sample = runs[0];
    const name = `${sample.task} v${sample.loopbench ?? "?"} (seed ${sample.seed}, size ${sample.size ?? "m"}, model ${sample.model ?? "unknown"})`;
    const a = runs.filter((r) => r.label === labelA);
    const b = runs.filter((r) => r.label === labelB);
    if (a.length > 0 && b.length > 0) shared.push([name, latestRun(a), latestRun(b)]);
    else if (a.length > 0) onlyA.push(name);
    else onlyB.push(name);
  }

  console.log(`\n=== head-to-head: ${labelA} vs ${labelB} ===`);
  console.log(`(latest run per label within each shared task+version+seed+size+model cohort)\n`);

  for (const [name, a, b] of shared) {
    console.log(`## ${name}\n`);
    const comparable = isComparableTiming(a) && isComparableTiming(b);
    const pctDelta = (b.correctnessPct ?? 0) - (a.correctnessPct ?? 0);
    const wallDelta = comparable
      ? Math.round(((b.timing.wallSeconds - a.timing.wallSeconds) / a.timing.wallSeconds) * 1000) / 10
      : null;
    const gapDelta = comparable && a.timing?.medianStepGapSeconds != null && b.timing?.medianStepGapSeconds != null && a.timing.medianStepGapSeconds > 0
      ? Math.round(((b.timing.medianStepGapSeconds - a.timing.medianStepGapSeconds) / a.timing.medianStepGapSeconds) * 1000) / 10
      : null;
    const stallDelta = comparable && a.timing?.maxStallSeconds != null && b.timing?.maxStallSeconds != null && a.timing.maxStallSeconds > 0
      ? Math.round(((b.timing.maxStallSeconds - a.timing.maxStallSeconds) / a.timing.maxStallSeconds) * 1000) / 10
      : null;
    const flagsOf = (r) => timingFlagLabels(r).join(",") || "-";
    const callsOf = (r) => (r.harnessTelemetry.toolCalls != null ? String(r.harnessTelemetry.toolCalls) : "-");
    const repairedOf = (r) => (r.harnessTelemetry.repairedCalls != null ? String(r.harnessTelemetry.repairedCalls) : "-");
    const fmtPct = (n) => `${n > 0 ? "+" : ""}${Math.round(n * 10) / 10}`;
    console.log(`| metric | ${labelA} | ${labelB} | delta (B vs A) |`);
    console.log(`|---|---|---|---|`);
    console.log(`| correct % | ${a.correctnessPct} | ${b.correctnessPct} | ${fmtPct(pctDelta)} |`);
    console.log(`| completed | ${a.completed ? "yes" : "NO"} | ${b.completed ? "yes" : "NO"} | - |`);
    console.log(`| wall s | ${a.timing?.wallSeconds ?? "-"} | ${b.timing?.wallSeconds ?? "-"} | ${wallDelta !== null ? `${wallDelta > 0 ? "+" : ""}${wallDelta}%` : "-"} |`);
    console.log(`| med step gap s | ${a.timing?.medianStepGapSeconds ?? "-"} | ${b.timing?.medianStepGapSeconds ?? "-"} | ${gapDelta !== null ? `${gapDelta > 0 ? "+" : ""}${gapDelta}%` : "-"} |`);
    console.log(`| max stall s | ${a.timing?.maxStallSeconds ?? "-"} | ${b.timing?.maxStallSeconds ?? "-"} | ${stallDelta !== null ? `${stallDelta > 0 ? "+" : ""}${stallDelta}%` : "-"} |`);
    console.log(`| tool calls | ${callsOf(a)} | ${callsOf(b)} | - |`);
    console.log(`| repaired calls | ${repairedOf(a)} | ${repairedOf(b)} | - |`);
    console.log(`| flags | ${flagsOf(a)} | ${flagsOf(b)} | - |`);
    console.log("");
  }
  if (onlyA.length > 0) {
    console.log(`only in ${labelA}: ${onlyA.join(", ")}`);
  }
  if (onlyB.length > 0) {
    console.log(`only in ${labelB}: ${onlyB.join(", ")}`);
  }

  // Cohort-level verdict summary.
  const tally = { correctA: 0, correctB: 0, ties: 0, fasterA: 0, fasterB: 0, wallTies: 0 };
  const wallDeltas = [];
  const flagTally = { [labelA]: {}, [labelB]: {} };
  for (const [, a, b] of shared) {
    const d = (b.correctnessPct ?? 0) - (a.correctnessPct ?? 0);
    if (Math.abs(d) < 0.05) tally.ties++;
    else if (d > 0) tally.correctB++; else tally.correctA++;
    if (isComparableTiming(a) && isComparableTiming(b)) {
      const wallA = a.timing.wallSeconds, wallB = b.timing.wallSeconds;
      wallDeltas.push((wallB - wallA) / wallA);
      if (wallA === wallB) tally.wallTies++;
      else if (wallA < wallB) tally.fasterA++;
      else tally.fasterB++;
    }
    for (const [label, r] of [[labelA, a], [labelB, b]]) {
      for (const flag of timingFlagLabels(r)) flagTally[label][flag] = (flagTally[label][flag] ?? 0) + 1;
    }
  }
  const flagStr = (label) => Object.entries(flagTally[label]).map(([k, n]) => `${n}×${k}`).join(", ") || "none";
  const avgWallDeltaPct = wallDeltas.length > 0
    ? Math.round((wallDeltas.reduce((s, d) => s + d, 0) / wallDeltas.length) * 1000) / 10
    : null;
  console.log(`summary over ${shared.length} shared cohort(s):`);
  console.log(`  completion   ${labelA} ${shared.filter(([, a]) => a.completed).length}/${shared.length} · ${labelB} ${shared.filter(([, , b]) => b.completed).length}/${shared.length}`);
  console.log(`  correctness  ${labelA} higher in ${tally.correctA} · tie ${tally.ties} · ${labelB} higher in ${tally.correctB}`);
  if (avgWallDeltaPct !== null) {
    const leader = tally.fasterA === tally.fasterB ? "even" : tally.fasterA > tally.fasterB ? labelA : labelB;
    console.log(`  wall time    ${leader} (${tally.fasterA}–${tally.fasterB}) · ties ${tally.wallTies} · avg Δ(B−A) ${avgWallDeltaPct > 0 ? "+" : ""}${avgWallDeltaPct}%`);
  } else {
    console.log(`  wall time    no cohort with comparable timing on both sides`);
  }
  console.log(`  flags        ${labelA}: ${flagStr(labelA)} · ${labelB}: ${flagStr(labelB)}`);
  console.log(`\nverdict is conditional on this machine, model, seed and loopbench version — rerun the cohort yourself before trusting it.\n`);
}

async function cmdSelftest() {
  let failures = 0;
  const DETERMINISM_SEEDS = ["selftest", "7", "wreck-probe"];

  // 1. Generator determinism: every seed x size must regenerate identically.
  for (const task of TASKS.values()) {
    for (const seed of DETERMINISM_SEEDS) {
      for (const size of SIZES) {
        try {
          const a = JSON.stringify(task.generate(seed, { size }));
          const b = JSON.stringify(task.generate(seed, { size }));
          if (a !== b) {
            console.log(`FAIL ${task.id}: generate("${seed}", size ${size}) is not deterministic`);
            failures++;
          }
        } catch (e) {
          console.log(`FAIL ${task.id}: generate("${seed}", size ${size}) threw: ${e.message}`);
          failures++;
        }
      }
    }
  }

  // 2. Behavior checks per task x size on a temp workspace:
  //    bare workspace ~0 -> inputs-only not completed -> oracle solve exactly 100.
  for (const task of TASKS.values()) {
    for (const size of SIZES) {
      const root = mkdtempSync(join(tmpdir(), `loopbench-${task.id}-${size}-`));
      try {
        const gen = task.generate("selftest", { size });

        // Mirror the real protocol: init writes PROMPT + meta, then inputs
        // are materialized, and only afterwards is the clock stamped.
        writeWorkspaceFile(root, "PROMPT.txt", gen.prompt + "\n");
        writeWorkspaceFile(root, META_REL, JSON.stringify({
          loopbench: VERSION, task: task.id, seed: "selftest", size, label: "selftest",
          initUtc: new Date().toISOString(),
        }));
        const before = scoreWorkspace(root);
        if (before.record.completed || before.record.correctnessPct > 5 || before.record.flags.usedStartStamp) {
          console.log(`FAIL ${task.id} [${size}]: bare workspace scored ${before.record.correctnessPct}% completed=${before.record.completed}`);
          failures++;
        }

        // Materialize the generated inputs. Nothing may count as completed
        // until the agent's artifacts exist; for resume-wreck the pre-broken
        // progress must land strictly between 0 and 100.
        for (const f of gen.files) writeWorkspaceFile(root, f.path, f.content);
        await new Promise((r) => setTimeout(r, 15));
        // `start`: stamping now makes everything written at init pre-existing.
        writeWorkspaceFile(root, META_REL, JSON.stringify({
          loopbench: VERSION, task: task.id, seed: "selftest", size, label: "selftest",
          initUtc: new Date().toISOString(), startedUtc: new Date().toISOString(), startSource: "manual",
        }));
        const wrecked = scoreWorkspace(root);
        if (wrecked.record.completed || wrecked.record.flags.startUnverified) {
          console.log(`FAIL ${task.id} [${size}]: unattempted workspace completed=${wrecked.record.completed} startUnverified=${wrecked.record.flags.startUnverified}`);
          failures++;
        }
        if (task.id === "resume-wreck" && !(wrecked.record.correctnessPct > 0 && wrecked.record.correctnessPct < 100)) {
          console.log(`FAIL resume-wreck [${size}]: pristine wreck scored ${wrecked.record.correctnessPct}% (expected strictly between 0 and 100)`);
          failures++;
        }
        // The pre-seeded records were written before any later stamp could
        // move — exercise the pre-start artifact path where the task has
        // cadence artifacts present at materialization time.
        if (task.id === "resume-wreck" && wrecked.record.timing.preExistingArtifacts <= 0) {
          console.log(`FAIL resume-wreck [${size}]: expected pre-existing artifacts, got ${wrecked.record.timing.preExistingArtifacts}`);
          failures++;
        }

        await new Promise((r) => setTimeout(r, 30));
        for (const f of task.solve(gen.expected)) writeWorkspaceFile(root, f.path, f.content);

        const after = scoreWorkspace(root);
        const ok = after.record.completed
          && Math.abs(after.record.correctnessPct - 100) < 0.01
          && after.record.flags.inputsModified === 0
          && !after.record.flags.metaModifiedAfterStart
          && after.record.flags.usedStartStamp
          && after.record.flags.startSource === "manual"
          && !after.record.flags.startUnverified;
        if (!ok) {
          console.log(`FAIL ${task.id} [${size}]: perfect solve scored ${after.record.correctnessPct}% completed=${after.record.completed} tamper=${after.record.flags.inputsModified} meta=${after.record.flags.metaModifiedAfterStart}`);
          console.log(JSON.stringify(after.record.failures.slice(0, 5), null, 2));
          failures++;
        } else {
          console.log(`PASS ${task.id} [${size}] (oracle solve = 100%, bare = ${before.record.correctnessPct}%, wreck = ${wrecked.record.correctnessPct}%)`);
        }

        // Cadence contract: ordered, one entry per observed artifact, first
        // entry has no gap, and the stored aggregate max agrees with the
        // largest per-entry gap among POST-START artifacts (pre-existing
        // entries are excluded from stall aggregates by design).
        const cadence = after.record.timing.cadence;
        const postEntries = cadence.filter((c) => !c.preStart);
        const gapsOk = postEntries.length < 2
          || Math.abs(Math.max(...postEntries.slice(1).map((c) => c.gapSeconds)) - after.record.timing.maxStallSeconds) < 0.05;
        const cadenceOk = Array.isArray(cadence)
          && cadence.length === after.record.timing.artifactsObserved
          && cadence.every((c) => typeof c.artifact === "string" && typeof c.elapsedSeconds === "number" && typeof c.preStart === "boolean")
          && (cadence.length === 0 || cadence[0].gapSeconds === null)
          && cadence.slice(1).every((c) => typeof c.gapSeconds === "number")
          && gapsOk;
        if (!cadenceOk) {
          console.log(`FAIL ${task.id} [${size}]: cadence contract violated`);
          console.log(JSON.stringify(cadence, null, 2));
          failures++;
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
  if (failures > 0) { console.log(`\nselftest: ${failures} failure(s)`); process.exit(1); }
  console.log(`\nselftest: all ${TASKS.size} tasks pass (${SIZES.length} sizes each)`);
}

function fail(msg) {
  console.error(`loopbench: ${msg}`);
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const command = args._.shift();
switch (command) {
  case "list": cmdList(); break;
  case "init": cmdInit(args); break;
  case "start": cmdStart(args); break;
  case "arm":
    try { await cmdArm(args); } catch (err) { fail(`arm: ${err.message}`); }
    break;
  case "score": cmdScore(args); break;
  case "report": cmdReport(args); break;
  case "compare": cmdCompare(args); break;
  case "export-html": cmdExportHtml(args); break;
  case "selftest": await cmdSelftest(); break;
  default:
    fail(`unknown command "${command ?? ""}" (list | init | start | arm | score | report | compare | export-html | selftest)`);
}
