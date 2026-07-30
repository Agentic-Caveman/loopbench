# LoopBench Dashboard Branding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the generated results dashboard render the new wide LoopBench wordmark prominently without a duplicate product title.

**Architecture:** Keep `logo.png` as the dashboard's relative asset. Update only the generated header HTML and CSS, preserving the existing dashboard behavior and the current uncommitted typography/evidence hierarchy work.

**Tech Stack:** Bun test runner; JavaScript template-generated HTML and CSS.

## Global Constraints

- Use `bun`, never npm or npx.
- Preserve the supplied `logo.png` bytes.
- Preserve the existing uncommitted changes in `lib/html-generator.mjs`.
- Do not change dashboard data, scoring, imports, or controls.

---

### Task 1: Render the wide wordmark in the generated dashboard

**Files:**
- Create: `lib/html-generator.test.mjs`
- Modify: `lib/html-generator.mjs`

**Interfaces:**
- Consumes: `generateHtmlDashboard(records)`
- Produces: dashboard HTML containing the root `logo.png`, the analytics subtitle, responsive wide-logo CSS, and no duplicate `LoopBench Dashboard` title

- [ ] **Step 1: Write the failing branding contract test**

```javascript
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
```

- [ ] **Step 2: Run the focused test and verify the red state**

Run:

```powershell
bun test lib/html-generator.test.mjs
```

Expected: failure because the generator still uses a 56-pixel square logo and includes
the duplicate `LoopBench Dashboard` heading.

- [ ] **Step 3: Implement the responsive header**

Change `.brand` to a vertical brand block, change `.brand-logo` to:

```css
width: min(260px, 52vw);
height: auto;
object-fit: contain;
display: block;
```

Remove `.brand-title` and its `<h1>`. Retain the subtitle directly below the image.
Add a `max-width: 720px` media query that stacks the overall header, stretches the
dropzone control, and allows the logo to use `min(260px, 80vw)`.

- [ ] **Step 4: Run focused and repository verification**

```powershell
bun test lib/html-generator.test.mjs
bun run selftest
```

Expected: the branding test passes and all three LoopBench self-test tasks pass.

- [ ] **Step 5: Commit the complete dashboard update**

Stage the design, plan, test, and existing generator work explicitly:

```powershell
git add -- docs/superpowers lib/html-generator.mjs lib/html-generator.test.mjs
git commit -m "feat: refine results dashboard hierarchy and branding"
```
