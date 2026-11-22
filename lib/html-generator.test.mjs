import { expect, test } from "bun:test";

import { generateHtmlDashboard } from "./html-generator.mjs";
import { Script, runInNewContext } from "node:vm";

test("renders the wide LoopBench wordmark without a duplicate title", () => {
  const html = generateHtmlDashboard([]);

  expect(html).toContain(
    '<img class="brand-logo" src="logo.png" alt="LoopBench logo" />',
  );
  expect(html).toContain("width: min(260px, 52vw);");
  expect(html).toContain("@media (max-width: 720px)");
  expect(html).toContain(
    '<p class="brand-subtitle">Cross-Harness Long-Tool-Loop Performance Analytics</p>',
  );
  expect(html).not.toContain(
    '<h1 class="brand-title">LoopBench Dashboard</h1>',
  );
});

test("dashboard ships the head-to-head comparison panel", () => {
  const html = generateHtmlDashboard([]);

  expect(html).toContain('<h3 class="modal-title">Head-to-Head</h3>');
  expect(html).toContain('id="cmpLabelA"');
  expect(html).toContain('id="cmpLabelB"');
  expect(html).toContain('id="cmpRun"');
  expect(html).toContain("function renderCompare");
  expect(html).toContain("verdict is conditional on this machine, model, seed and loopbench version");
});

test("inline result JSON cannot escape the script element or introduce JavaScript", () => {
  const malicious = '</script><img src=x onerror="loopbench_attack()">';
  const html = generateHtmlDashboard([{ task: "relay-ledger", label: malicious, notes: "\u2028\u2029" }]);
  expect(html).not.toContain(malicious);
  expect(html).toContain(String.raw`\u003C/script\u003E`);
  expect(html).toContain(String.raw`\u2028\u2029`);
  expect(html.match(/<script>/g)).toHaveLength(1);
  expect(html.match(/<\/script>/g)).toHaveLength(1);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  expect(() => new Script(script)).not.toThrow();
});

test("dashboard embeds the CLI's exact cohort and timing predicates", () => {
  const html = generateHtmlDashboard([]);
  expect(html).toContain("function cohortIdentity(record)");
  expect(html).toContain("function isComparableTiming(record)");
  expect(html).toContain("return cohortIdentity(r);");
  expect(html).toContain("const completedTimes = records.filter(isComparableTiming)");
  expect(html).toContain("if (isComparableTiming(r))");
  expect(html).toContain("if (!isComparableTiming(r) || !cohortFastest)");
  expect(html).toContain("if (isComparableTiming(a) && isComparableTiming(b))");
  expect(html).toContain("const flags = timingFlagLabels(r).map");
});

test("dashboard runtime separates sizes and models and suppresses flagged timing", () => {
  const flags = { usedStartStamp: true, scriptedBurst: false, metaModifiedAfterStart: false, inputsModified: 0 };
  const create = (label, size, model, seconds, changedFlags = {}) => ({
    task: "relay-ledger", loopbench: "1.2.0", seed: "7", label, size, model,
    completed: true, correctnessPct: 100, scoredUtc: "2026-11-21T12:00:00Z",
    timing: { wallSeconds: seconds },
    flags: { ...flags, ...changedFlags }, harnessTelemetry: {}, detail: {}, failures: [],
  });
  const records = [
    create("alpha", "m", "my-model", 10),
    create("beta", "m", "my-model", 1, { startUnverified: true, startSource: "keypress" }),
    create("older-meta", "m", "my-model", 0.8, { metaModifiedAfterStart: true }),
    create("beta", "s", "my-model", 0.5),
    create("alpha", "m", "other-model", 0.2),
  ];
  const elements = new Map();
  function node(id) {
    if (!elements.has(id)) elements.set(id, {
      value: id === "cmpLabelA" ? "alpha" : id === "cmpLabelB" ? "beta"
        : id === "searchInput" ? "" : id === "sortBy" ? "score_desc" : "ALL",
      innerHTML: "", style: {}, options: [], addEventListener() {},
      classList: { add() {}, remove() {} },
    });
    return elements.get(id);
  }
  const script = generateHtmlDashboard(records).match(/<script>([\s\S]*?)<\/script>/)[1];
  const beforeInit = script.slice(0, script.lastIndexOf("    // Init"));
  const context = { document: { getElementById: node }, window: { addEventListener() {} } };
  runInNewContext(beforeInit + "\nglobalThis.testApi = { getCohortStats, renderCompare, renderTable };", context);
  const { getCohortStats, renderCompare, renderTable } = context.testApi;
  const stats = getCohortStats(records);
  expect(Object.keys(stats.fastest)).toHaveLength(3);
  expect(Object.values(stats.fastest).sort((a, b) => a - b)).toEqual([0.2, 0.5, 10]);

  renderCompare();
  expect(node("compareBody").innerHTML).toContain("summary over 1 shared cohort(s)");
  expect(node("compareBody").innerHTML).toContain("no cohort with comparable timing on both sides");
  expect(node("compareBody").innerHTML).toContain("beta: 1&times;start-unverified");
  expect(node("compareBody").innerHTML).toContain('<td>wall s</td><td>10</td><td>1</td><td style="color: var(--text-muted)">-</td>');
  expect(node("compareBody").innerHTML).toContain('<td>correct %</td><td>100</td><td>100</td>');

  renderTable();
  const table = node("resultsTbody").innerHTML;
  expect(table).toContain("size s");
  expect(table).toContain("size m");
  expect(table).toContain("badge badge-flag\">meta");
  expect(table).toMatch(/>1s<\/td>\s*<td[^>]*>-<\/td>[^]*?badge badge-flag">start-unverified/);
});
