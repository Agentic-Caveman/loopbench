import { expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import * as relayLedger from "../tasks/relay-ledger.mjs";
import * as patchParade from "../tasks/patch-parade.mjs";
import * as factWeave from "../tasks/fact-weave.mjs";
import * as resumeWreck from "../tasks/resume-wreck.mjs";

const sourceRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function withIsolatedCli(runTest) {
  const root = mkdtempSync(join(tmpdir(), "loopbench-regression-"));
  try {
    cpSync(join(sourceRoot, "lib"), join(root, "lib"), { recursive: true });
    cpSync(join(sourceRoot, "tasks"), join(root, "tasks"), { recursive: true });
    cpSync(join(sourceRoot, "loopbench.mjs"), join(root, "loopbench.mjs"));
    const run = (...args) => spawnSync(process.execPath, [join(root, "loopbench.mjs"), ...args], {
      cwd: root, encoding: "utf8",
    });
    runTest(root, run);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

function result(overrides = {}) {
  return {
    loopbench: "1.1.0", task: "relay-ledger", seed: "7", size: "m",
    model: "my-model", label: "alpha", harness: "harness-a",
    scoredUtc: "2026-11-21T12:00:00.000Z", correctnessPct: 100,
    completed: true, timing: { wallSeconds: 10 },
    flags: { usedStartStamp: true, inputsModified: 0, scriptedBurst: false, metaModifiedAfterStart: false },
    harnessTelemetry: { toolCalls: null, repairedCalls: null },
    ...overrides,
  };
}

function writeResult(root, record, name) {
  const folder = join(root, "results", record.task);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name + ".json"), JSON.stringify(record), "utf8");
}

function speedIndex(table, label) {
  const row = table.split(/\r?\n/).find(line => line.startsWith(`| ${label} |`));
  expect(row).toBeDefined();
  return row.split("|").map(field => field.trim())[7];
}

test("start and score reject incompatible workspace versions before emitting results", () => {
  withIsolatedCli((root, run) => {
    const workspace = join(root, "workspace");
    const init = run("init", "--task", "relay-ledger", "--label", "alpha", "--seed", "7", "--dest", workspace);
    expect(init.status).toBe(0);
    const metaPath = join(workspace, ".loopbench", "meta.json");
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    meta.loopbench = "1.0.0";
    writeFileSync(metaPath, JSON.stringify(meta), "utf8");
    for (const command of ["start", "score"]) {
      const response = run(command, workspace);
      expect(response.status).not.toBe(0);
      expect(response.stderr).toContain("workspace uses LoopBench 1.0.0");
    }
    expect(existsSync(join(root, "results", "relay-ledger"))).toBe(false);
  });
});

test("CLI report and comparison exclude flagged timing and isolate model and size", () => {
  withIsolatedCli((root, run) => {
    writeResult(root, result(), "a-medium");
    writeResult(root, result({ label: "beta", harness: "harness-b", timing: { wallSeconds: 1 }, flags: {
      usedStartStamp: true, inputsModified: 0, scriptedBurst: true, metaModifiedAfterStart: false,
    } }), "b-burst");
    writeResult(root, result({ label: "meta", timing: { wallSeconds: 2 }, flags: {
      usedStartStamp: true, inputsModified: 0, scriptedBurst: false, metaModifiedAfterStart: true,
    } }), "c-meta");
    writeResult(root, result({ label: "unstamped", timing: { wallSeconds: 3 }, flags: {
      usedStartStamp: false, inputsModified: 0, scriptedBurst: false, metaModifiedAfterStart: false,
    } }), "d-nostart");
    writeResult(root, result({ label: "tampered", timing: { wallSeconds: 4 }, flags: {
      usedStartStamp: true, inputsModified: 1, scriptedBurst: false, metaModifiedAfterStart: false,
    } }), "e-tamper");
    writeResult(root, result({ label: "beta", size: "s", timing: { wallSeconds: 0.5 } }), "f-small");
    writeResult(root, result({ label: "alpha", model: "other-model", timing: { wallSeconds: 0.2 } }), "g-other-model");

    const report = run("report", "--task", "relay-ledger");
    expect(report.status).toBe(0);
    expect(speedIndex(report.stdout, "alpha")).toBe("100");
    for (const bad of ["beta", "meta", "unstamped", "tampered"]) {
      // beta appears twice; its medium size has a burst, and small size is a separate cohort.
      const medium = report.stdout.split("## relay-ledger v1.1.0 (seed 7, size m, model my-model)")[1].split("##")[0];
      expect(speedIndex(medium, bad)).toBe("-");
    }
    expect(report.stdout).toContain("size s, model my-model");
    expect(report.stdout).toContain("size m, model other-model");

    const compare = run("compare", "alpha", "beta");
    expect(compare.status).toBe(0);
    expect(compare.stdout).toContain("summary over 1 shared cohort(s)");
    expect(compare.stdout).toContain("no cohort with comparable timing on both sides");
    expect(compare.stdout).toContain("only in beta: relay-ledger v1.1.0 (seed 7, size s, model my-model)");
    expect(compare.stdout).toContain("only in alpha: relay-ledger v1.1.0 (seed 7, size m, model other-model)");
  });
});

test("full init-start-score-report-export workflow accepts all four benchmark tasks", () => {
  withIsolatedCli((root, run) => {
    const tasks = [relayLedger, patchParade, factWeave, resumeWreck];
    for (const task of tasks) {
      const workspace = join(root, "workspaces", task.id);
      const init = run("init", "--task", task.id, "--size", "s", "--seed", "7",
        "--label", `harness-${task.id}`, "--dest", workspace);
      expect(init.status).toBe(0);
      expect(run("start", workspace).status).toBe(0);
      const generated = task.generate("7", { size: "s" });
      // All oracle files are written only in the isolated temp checkout.
      for (const file of task.solve(generated.expected)) {
        const path = join(workspace, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.content, "utf8");
      }
      const scored = run("score", workspace, "--harness", "test-harness", "--model", "fixture-model");
      expect(scored.status).toBe(0);
      expect(scored.stdout).toContain("correctness   100%");
      const recordsDir = join(root, "results", task.id);
      expect(existsSync(recordsDir)).toBe(true);
    }
    const report = run("report");
    expect(report.status).toBe(0);
    for (const task of tasks) expect(report.stdout).toContain(`## ${task.id} v1.1.0`);
    const exportResult = run("export-html");
    expect(exportResult.status).toBe(0);
    const html = readFileSync(join(root, "results.html"), "utf8");
    for (const task of tasks) expect(html).toContain(`harness-${task.id}`);
  });
});
