import { expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
    loopbench: "1.2.0", task: "relay-ledger", seed: "7", size: "m",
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
    meta.loopbench = "1.1.0";
    writeFileSync(metaPath, JSON.stringify(meta), "utf8");
    for (const command of process.platform === "win32" ? ["start", "score", "arm"] : ["start", "score"]) {
      const response = run(command, workspace);
      expect(response.status).not.toBe(0);
      expect(response.stderr).toContain("workspace uses LoopBench 1.1.0");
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
    writeResult(root, result({ label: "bad-start", correctnessPct: 90, timing: { wallSeconds: 0.1 }, flags: {
      ...result().flags, startSource: "keypress", startUnverified: true,
    } }), "h-unverified");

    const report = run("report", "--task", "relay-ledger");
    expect(report.status).toBe(0);
    expect(speedIndex(report.stdout, "alpha")).toBe("100");
    for (const bad of ["beta", "meta", "unstamped", "tampered", "bad-start"]) {
      // beta appears twice; its medium size has a burst, and small size is a separate cohort.
      const medium = report.stdout.split("## relay-ledger v1.2.0 (seed 7, size m, model my-model)")[1].split("##")[0];
      expect(speedIndex(medium, bad)).toBe("-");
    }
    expect(report.stdout).toContain("size s, model my-model");
    expect(report.stdout).toContain("size m, model other-model");

    const compare = run("compare", "alpha", "beta");
    expect(compare.status).toBe(0);
    expect(compare.stdout).toContain("summary over 1 shared cohort(s)");
    expect(compare.stdout).toContain("no cohort with comparable timing on both sides");
    expect(compare.stdout).toContain("only in beta: relay-ledger v1.2.0 (seed 7, size s, model my-model)");
    expect(compare.stdout).toContain("only in alpha: relay-ledger v1.2.0 (seed 7, size m, model other-model)");

    const unverified = run("compare", "alpha", "bad-start");
    expect(unverified.status).toBe(0);
    expect(unverified.stdout).toContain("| wall s | 10 | 0.1 | - |");
    expect(unverified.stdout).toContain("| correct % | 100 | 90 | -10 |");
    expect(unverified.stdout).toContain("| flags | - | start-unverified | - |");
    expect(unverified.stdout).toContain("no cohort with comparable timing on both sides");
    expect(unverified.stdout).toContain("bad-start: 1×start-unverified");
  });
});

test("CLI compare counts equal wall times as ties in either label order", () => {
  withIsolatedCli((root, run) => {
    const older = "2026-11-20T12:00:00.000Z";
    const add = (name, label, seed, wallSeconds, extra = {}) => {
      writeResult(root, result({ label, seed, timing: { wallSeconds }, ...extra }), name);
    };
    const flagged = { ...result().flags, scriptedBurst: true };
    // Only the latest run for each label participates.
    add("alpha-old", "alpha", "7", 8, { scoredUtc: older, correctnessPct: 60 });
    add("alpha-new", "alpha", "7", 10);
    add("beta-tied", "beta", "7", 10, { correctnessPct: 90 });

    const orders = [["alpha", "beta"], ["beta", "alpha"]];
    for (const [a, b] of orders) {
      const tied = run("compare", a, b);
      expect(tied.status).toBe(0);
      expect(tied.stdout).toContain("| wall s | 10 | 10 | 0% |");
      expect(tied.stdout).toContain("wall time    even (0–0) · ties 1 · avg Δ(B−A) 0%");
      const [correctA, correctB] = a === "alpha" ? [1, 0] : [0, 1];
      expect(tied.stdout).toContain(`correctness  ${a} higher in ${correctA} · tie 0 · ${b} higher in ${correctB}`);
    }

    // A delta that rounds to zero still gives alpha a win.
    add("alpha-near", "alpha", "8", 10);
    add("beta-near", "beta", "8", 10.001);
    add("alpha-faster", "alpha", "9", 10);
    add("beta-slower", "beta", "9", 20);
    add("alpha-eligible", "alpha", "10", 10);
    add("beta-previously-eligible", "beta", "10", 10, { scoredUtc: older });
    add("beta-ineligible", "beta", "10", 10, { flags: flagged });
    for (const [a, b] of orders) {
      const mixed = run("compare", a, b);
      expect(mixed.status).toBe(0);
      expect(mixed.stdout).toContain("summary over 4 shared cohort(s)");
      expect(mixed.stdout).toContain("| wall s | 10 | 10 | - |");
      const ending = a === "alpha" ? "(2–0) · ties 1 · avg Δ(B−A) +33.3%" : "(0–2) · ties 1 · avg Δ(B−A) -16.7%";
      expect(mixed.stdout).toContain(`wall time    alpha ${ending}`);
    }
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
      expect(scored.stdout).toContain("start stamp: manual");
      expect(scored.stdout).not.toContain("start-unverified");
      const recordsDir = join(root, "results", task.id);
      expect(existsSync(recordsDir)).toBe(true);
    }
    const report = run("report");
    expect(report.status).toBe(0);
    for (const task of tasks) expect(report.stdout).toContain(`## ${task.id} v1.2.0`);
    const exportResult = run("export-html");
    expect(exportResult.status).toBe(0);
    expect(exportResult.stderr).toContain("keep results.html private");
    expect(exportResult.stderr).toContain("embeds all exported results");
    const html = readFileSync(join(root, "results.html"), "utf8");
    for (const task of tasks) expect(html).toContain(`harness-${task.id}`);
  });
});

test.skipIf(process.platform === "win32")("arm reports that it is Windows-only before opening a workspace", () => {
  withIsolatedCli((root, run) => {
    const arm = run("arm", join(root, "missing-workspace"));
    expect(arm.status).toBe(1);
    expect(arm.stderr).toContain("only supported on Windows (win32)");
  });
});

test("score distinguishes seeded cadence from late stamps and checks keypress windows", () => {
  withIsolatedCli((root, run) => {
    const workspace = join(root, "workspace");
    expect(run("init", "--task", "resume-wreck", "--label", "synthetic", "--size", "s", "--dest", workspace).status).toBe(0);
    const metaPath = join(workspace, ".loopbench", "meta.json");
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    const t = Date.now() + 10000;
    const sample = { hwnd: 0x123, pid: 123, title: "Draft" };
    Object.assign(meta, { startedUtc: new Date(t).toISOString(), startSource: "keypress",
      startWindow: { paste: sample, send: { ...sample, title: "Sent" } } });
    const score = () => {
      const result = run("score", workspace);
      expect(result.status).toBe(0);
      const file = result.stdout.split("Saved: ").at(-1).trim();
      return { record: JSON.parse(readFileSync(file, "utf8")), stdout: result.stdout };
    };
    writeFileSync(metaPath, JSON.stringify(meta));
    const seeded = score().record;
    expect(seeded.timing.preExistingArtifacts).toBeGreaterThan(0);
    expect(seeded.flags).toMatchObject({ usedStartStamp: true, startSource: "keypress", startUnverified: false });
    expect(seeded.timing.startWindow).toEqual(meta.startWindow);

    for (const mismatch of [{ hwnd: 0x456 }, { pid: 456 }]) {
      meta.startWindow.send = { ...sample, ...mismatch };
      writeFileSync(metaPath, JSON.stringify(meta));
      const mismatched = score();
      expect(mismatched.record.flags.startUnverified).toBe(true);
      expect(mismatched.record.correctnessPct).toBe(seeded.correctnessPct);
      expect(mismatched.stdout).toContain("FLAG          start-unverified");
    }

    meta.startWindow.send = sample;
    writeFileSync(metaPath, JSON.stringify(meta));
    const gen = resumeWreck.generate(meta.seed, { size: meta.size });
    const seededPaths = new Set(gen.files.map(file => file.path));
    const late = gen.cadenceArtifacts.find(rel => !seededPaths.has(rel));
    const path = join(workspace, late);
    writeFileSync(path, "non-seeded cadence file");
    utimesSync(path, new Date(t - 1000), new Date(t - 1000));
    expect(score().record.flags.startUnverified).toBe(true);

    meta.startedUtc = "not a timestamp";
    writeFileSync(metaPath, JSON.stringify(meta));
    const invalid = score();
    expect(invalid.record.flags).toMatchObject({ usedStartStamp: false, startUnverified: true });
    expect(invalid.stdout).toContain("FLAG          no-start");
  });
});
