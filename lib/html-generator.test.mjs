import { expect, test } from "bun:test";

import { generateHtmlDashboard } from "./html-generator.mjs";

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
