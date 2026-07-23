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
//   bun loopbench.mjs init  --task relay-ledger --label cd-qwen3 [--seed 7]
//   bun loopbench.mjs start <workspace>
//   bun loopbench.mjs score <workspace> [--harness code-dweller --model qwen3-8b ...]
//   bun loopbench.mjs report [--task relay-ledger]
//   bun loopbench.mjs selftest
//
// Workspaces default to ~/loopbench-runs/ — deliberately OUTSIDE this repo and
// outside any harness's repo, so the agent under test never has the generator
// or scorer source sitting in a parent directory of its project root.

import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir, homedir } from "node:os";
import { normalizeNewlines } from "./lib/common.mjs";
import { generateHtmlDashboard } from "./lib/html-generator.mjs";
import * as relayLedger from "./tasks/relay-ledger.mjs";
import * as patchParade from "./tasks/patch-parade.mjs";
import * as factWeave from "./tasks/fact-weave.mjs";

const BENCH_DIR = dirname(fileURLToPath(import.meta.url));
const VERSION = "1.0.0";
const TASKS = new Map([relayLedger, patchParade, factWeave].map((t) => [t.id, t]));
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
  console.log("\nProtocol: init -> open workspace in the harness -> start -> paste PROMPT.txt -> score");
}

function cmdInit(args) {
  const task = TASKS.get(args.task);
  if (!task) fail(`unknown --task (have: ${[...TASKS.keys()].join(", ")})`);
  const label = args.label ?? fail("--label is required (names this run, e.g. cd-qwen3-8b)");
  const seed = String(args.seed ?? "1");
  const dest = resolve(args.dest ?? join(homedir(), "loopbench-runs", `${task.id}__${label}__seed${seed}`));
  if (existsSync(dest) && readdirSync(dest).length > 0) fail(`destination not empty: ${dest}`);

  const gen = task.generate(seed);
  for (const f of gen.files) writeWorkspaceFile(dest, f.path, f.content);
  writeWorkspaceFile(dest, "PROMPT.txt", gen.prompt + "\n");
  writeWorkspaceFile(dest, META_REL, JSON.stringify({
    loopbench: VERSION, task: task.id, seed, label, initUtc: new Date().toISOString(),
  }, null, 2));

  console.log(`Workspace ready: ${dest}`);
  console.log(`\nNext steps:`);
  console.log(`  1. Open this directory as the project/workspace in the harness under test.`);
  console.log(`  2. Immediately before sending the prompt, run:  bun loopbench.mjs start "${dest}"`);
  console.log(`  3. Paste the contents of PROMPT.txt verbatim as the first and only message.`);
  console.log(`  4. When the agent stops, run:  bun loopbench.mjs score "${dest}" --harness <name> --model <name>`);
}

function loadMeta(root) {
  const raw = readWorkspaceFile(root, META_REL);
  if (raw === null) fail(`not a LoopBench workspace (missing ${META_REL}): ${root}`);
  return JSON.parse(raw);
}

function cmdStart(args) {
  const root = resolve(args._[0] ?? fail("usage: start <workspace-dir>"));
  const meta = loadMeta(root);
  meta.startedUtc = new Date().toISOString();
  writeWorkspaceFile(root, META_REL, JSON.stringify(meta, null, 2));
  console.log(`Clock started for ${meta.task} (${meta.label}). Paste PROMPT.txt into the harness now.`);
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
  const gen = task.generate(meta.seed);
  const readFile = (rel) => readWorkspaceFile(root, rel);

  const result = task.score(readFile, gen.expected);

  // Integrity: input files the task declared read-only must be byte-identical.
  const generated = new Map(gen.files.map((f) => [f.path, f.content]));
  let inputsModified = 0;
  for (const rel of gen.immutable) {
    const got = readFile(rel);
    if (got === null || normalizeNewlines(got) !== normalizeNewlines(generated.get(rel))) inputsModified++;
  }

  // Timing, from file mtimes against the start stamp.
  const startMs = Date.parse(meta.startedUtc ?? meta.initUtc);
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
  const artifactTimes = artifactObservations.map((o) => o.ms);
  const gaps = artifactTimes.slice(1).map((t, i) => (t - artifactTimes[i]) / 1000);
  const spanSeconds = artifactTimes.length >= 2 ? (artifactTimes[artifactTimes.length - 1] - artifactTimes[0]) / 1000 : null;
  const scriptedBurst = artifactTimes.length >= 10 && spanSeconds !== null && spanSeconds < 2;
  const cadence = !Number.isNaN(startMs)
    ? artifactObservations.map((o, i) => ({
        artifact: o.rel,
        elapsedSeconds: roundTenth((o.ms - startMs) / 1000),
        gapSeconds: i === 0 ? null : roundTenth((o.ms - artifactObservations[i - 1].ms) / 1000),
      }))
    : [];

  const record = {
    loopbench: VERSION,
    task: meta.task,
    seed: meta.seed,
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
      wallSeconds: finalMs !== null && !Number.isNaN(startMs) ? Math.round((finalMs - startMs) / 100) / 10 : null,
      firstArtifactSeconds: artifactTimes.length > 0 && !Number.isNaN(startMs) ? Math.round((artifactTimes[0] - startMs) / 100) / 10 : null,
      medianStepGapSeconds: median(gaps) !== null ? Math.round(median(gaps) * 10) / 10 : null,
      maxStallSeconds: gaps.length > 0 ? Math.round(Math.max(...gaps) * 10) / 10 : null,
      artifactsObserved: artifactTimes.length,
      cadence,
    },
    flags: {
      scriptedBurst,
      inputsModified,
      usedStartStamp: Boolean(meta.startedUtc),
    },
    harnessTelemetry: {
      toolCalls: args["tool-calls"] !== undefined ? Number(args["tool-calls"]) : null,
      malformedCalls: args["malformed-calls"] !== undefined ? Number(args["malformed-calls"]) : null,
      repairedCalls: args["repaired-calls"] !== undefined ? Number(args["repaired-calls"]) : null,
      notes: args.notes ?? null,
    },
  };
  return { record };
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
  console.log(`wall          ${record.timing.wallSeconds ?? "n/a"}s (start stamp: ${record.flags.usedStartStamp ? "yes" : "NO — init time used, treat wall as upper bound"})`);
  console.log(`first output  ${record.timing.firstArtifactSeconds ?? "n/a"}s   median step gap ${record.timing.medianStepGapSeconds ?? "n/a"}s   max stall ${record.timing.maxStallSeconds ?? "n/a"}s`);
  if (record.flags.scriptedBurst) console.log(`FLAG          artifacts appeared in a <2s burst — likely scripted, not a tool loop`);
  if (record.flags.inputsModified > 0) console.log(`FLAG          ${record.flags.inputsModified} read-only input file(s) were modified`);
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
    const key = `${r.task} (seed ${r.seed})`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const [key, runs] of groups) {
    const completedWalls = runs.filter((r) => r.completed && r.timing.wallSeconds !== null).map((r) => r.timing.wallSeconds);
    const fastest = completedWalls.length > 0 ? Math.min(...completedWalls) : null;
    console.log(`\n## ${key}\n`);
    console.log(`| run | harness | model | correct% | done | wall s | speed idx | step gap s | tool calls | repaired | flags |`);
    console.log(`|---|---|---|---|---|---|---|---|---|---|---|`);
    const sorted = [...runs].sort((a, b) => b.correctnessPct - a.correctnessPct || (a.timing.wallSeconds ?? 1e9) - (b.timing.wallSeconds ?? 1e9));
    for (const r of sorted) {
      const speedIdx = r.completed && r.timing.wallSeconds && fastest ? Math.round((fastest / r.timing.wallSeconds) * 100) : "-";
      const flags = [r.flags.scriptedBurst ? "burst" : null, r.flags.inputsModified ? "tamper" : null, !r.flags.usedStartStamp ? "no-start" : null].filter(Boolean).join(",") || "-";
      console.log(`| ${r.label} | ${r.harness ?? "-"} | ${r.model ?? "-"} | ${r.correctnessPct} | ${r.completed ? "yes" : "no"} | ${r.timing.wallSeconds ?? "-"} | ${speedIdx} | ${r.timing.medianStepGapSeconds ?? "-"} | ${r.harnessTelemetry.toolCalls ?? "-"} | ${r.harnessTelemetry.repairedCalls ?? "-"} | ${flags} |`);
    }
  }
  console.log("");
}

async function cmdSelftest() {
  let failures = 0;
  for (const task of TASKS.values()) {
    const root = mkdtempSync(join(tmpdir(), `loopbench-${task.id}-`));
    try {
      const gen = task.generate("selftest");
      for (const f of gen.files) writeWorkspaceFile(root, f.path, f.content);
      writeWorkspaceFile(root, "PROMPT.txt", gen.prompt + "\n");
      writeWorkspaceFile(root, META_REL, JSON.stringify({
        loopbench: VERSION, task: task.id, seed: "selftest", label: "selftest",
        initUtc: new Date().toISOString(), startedUtc: new Date().toISOString(),
      }));

      // Empty workspace must score as incomplete and (near-)zero.
      const before = scoreWorkspace(root);
      if (before.record.completed || before.record.correctnessPct > 5) {
        console.log(`FAIL ${task.id}: empty workspace scored ${before.record.correctnessPct}% completed=${before.record.completed}`);
        failures++;
      }

      await new Promise((r) => setTimeout(r, 30));
      for (const f of task.solve(gen.expected)) writeWorkspaceFile(root, f.path, f.content);

      const after = scoreWorkspace(root);
      const ok = after.record.completed && Math.abs(after.record.correctnessPct - 100) < 0.01 && after.record.flags.inputsModified === 0;
      if (!ok) {
        console.log(`FAIL ${task.id}: perfect solve scored ${after.record.correctnessPct}% completed=${after.record.completed} tamper=${after.record.flags.inputsModified}`);
        console.log(JSON.stringify(after.record.failures.slice(0, 5), null, 2));
        failures++;
      } else {
        console.log(`PASS ${task.id} (oracle solve = 100%, empty = ${before.record.correctnessPct}%)`);
      }

      // Cadence contract: ordered, one entry per observed artifact, first
      // entry has no gap, and the stored aggregate max agrees with the
      // largest per-entry gap.
      const cadence = after.record.timing.cadence;
      const cadenceOk = Array.isArray(cadence)
        && cadence.length === after.record.timing.artifactsObserved
        && cadence.every((c) => typeof c.artifact === "string" && typeof c.elapsedSeconds === "number")
        && (cadence.length === 0 || cadence[0].gapSeconds === null)
        && cadence.slice(1).every((c) => typeof c.gapSeconds === "number")
        && (after.record.timing.maxStallSeconds === null
          || Math.abs(Math.max(...cadence.slice(1).map((c) => c.gapSeconds)) - after.record.timing.maxStallSeconds) < 0.05);
      if (!cadenceOk) {
        console.log(`FAIL ${task.id}: cadence contract violated`);
        console.log(JSON.stringify(cadence, null, 2));
        failures++;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  if (failures > 0) { console.log(`\nselftest: ${failures} failure(s)`); process.exit(1); }
  console.log(`\nselftest: all ${TASKS.size} tasks pass`);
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
  case "score": cmdScore(args); break;
  case "report": cmdReport(args); break;
  case "export-html": cmdExportHtml(args); break;
  case "selftest": await cmdSelftest(); break;
  default:
    fail(`unknown command "${command ?? ""}" (list | init | start | score | report | export-html | selftest)`);
}
