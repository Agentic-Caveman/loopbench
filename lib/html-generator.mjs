// HTML Dashboard Generator for LoopBench
// Produces a local HTML dashboard for exploring benchmark results. The logo
// remains a sibling asset (logo.png) when the HTML is moved elsewhere.
import { cohortIdentity, isComparableTiming, timingFlagLabels } from "./common.mjs";

// Escapes JSON before embedding it in a <script> block so a hostile string
// value (e.g. a run label containing "</script>") cannot break out of the
// script context or exploit U+2028/U+2029 line-terminator quirks.
function escapeForInlineScript(json) {
  return json
    .replace(/</g, "\\u003C")
    .replace(/>/g, "\\u003E")
    .replace(new RegExp(String.fromCharCode(0x2028), "g"), "\\u2028")
    .replace(new RegExp(String.fromCharCode(0x2029), "g"), "\\u2029");
}

export function generateHtmlDashboard(records) {
  const jsonEmbedded = escapeForInlineScript(JSON.stringify(records, null, 2));

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>LoopBench — Cross-Harness Benchmark Dashboard</title>
  <style>
    :root {
      --bg-dark: #090d16;
      --bg-card: #111827;
      --bg-card-hover: #1f293d;
      --border-color: #1f293d;
      --text-main: #f3f4f6;
      --text-muted: #9ca3af;
      --primary: #6366f1;
      --primary-hover: #4f46e5;
      --accent-cyan: #06b6d4;
      --emerald: #10b981;
      --amber: #f59e0b;
      --rose: #f43f5e;
      --font-sans: 'Inter', system-ui, -apple-system, sans-serif;
      --font-mono: 'JetBrains Mono', monospace;
      --ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1);
      --focus-ring: 0 0 0 2px var(--bg-dark), 0 0 0 4px var(--primary);

      /* Type scale: fixed rem, ~1.125 ratio (product register — no fluid clamp()). */
      --text-2xs: 0.6875rem;  /* 11px — cadence index numbers */
      --text-xs: 0.75rem;     /* 12px — badges, legends, dropzone, subtitle */
      --text-sm: 0.8125rem;   /* 13px — labels, table head, secondary UI */
      --text-base: 0.9375rem; /* 15px — body, table cells, evidence text */
      --text-md: 1.0625rem;   /* 17px — emphasized evidence headers */
      --text-lg: 1.25rem;     /* 20px — modal title */
      --text-xl: 1.5rem;      /* 24px — page title */
      --text-2xl: 1.875rem;   /* 30px — aggregate KPI values */
      --text-3xl: 2.25rem;    /* 36px */
      --text-4xl: 3rem;       /* 48px — the single-run headline numbers, unmistakably the biggest thing on screen */
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation-duration: 0.001ms !important;
        transition-duration: 0.001ms !important;
      }
    }

    :focus-visible {
      outline: none;
      box-shadow: var(--focus-ring);
    }
    body {
      background-color: var(--bg-dark);
      color: var(--text-main);
      font-family: var(--font-sans);
      min-height: 100vh;
      line-height: 1.5;
      padding-bottom: 40px;
    }

    /* Container */
    .container {
      max-width: 1320px;
      margin: 0 auto;
      padding: 24px 20px;
    }

    /* Header */
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--border-color);
      margin-bottom: 28px;
    }
    .brand {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      min-width: 0;
    }
    .brand-logo {
      width: min(260px, 52vw);
      height: auto;
      object-fit: contain;
      display: block;
    }
    .brand-subtitle {
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .privacy-note {
      color: var(--text-muted);
      font-size: var(--text-sm);
      margin-bottom: 18px;
    }
    .privacy-note strong { color: var(--amber); }

    .dropzone-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      background: rgba(99, 102, 241, 0.1);
      border: 1px dashed rgba(99, 102, 241, 0.4);
      border-radius: 8px;
      font-size: var(--text-xs);
      font-family: inherit;
      color: #a5b4fc;
      cursor: pointer;
      transition: background-color 150ms var(--ease-out-expo), border-color 150ms var(--ease-out-expo);
    }
    .dropzone-badge:hover {
      background: rgba(99, 102, 241, 0.2);
    }
    .dropzone-badge.drag-active {
      background: rgba(99, 102, 241, 0.28);
      border-color: var(--primary);
      border-style: solid;
    }

    /* Summary Stats Grid */
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 16px;
      margin-bottom: 28px;
    }
    .stat-card {
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 12px;
      padding: 18px 20px;
      border-top: 3px solid var(--stat-accent, var(--border-color));
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
    }
    .stat-label {
      font-size: var(--text-sm);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      margin-bottom: 6px;
      font-weight: 600;
    }
    .stat-value {
      font-size: var(--text-2xl);
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .stat-value-primary {
      font-size: var(--text-4xl);
      font-weight: 800;
      letter-spacing: -0.03em;
      line-height: 1.1;
    }
    /* Secondary evidence cluster: a visually distinct quiet region (its own
       recessed surface + border), not just smaller text, so supporting detail
       reads as structurally separate from the two headline evidence sections
       above it — not another entry in the same flat list. */
    .evidence-secondary {
      background: var(--bg-dark);
      border: 1px solid var(--border-color);
      border-radius: 10px;
      padding: 16px 18px;
      margin-bottom: 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .evidence-secondary-item h4 {
      font-size: var(--text-xs);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      margin-bottom: 4px;
      font-weight: 600;
    }
    .evidence-secondary-item p {
      font-size: var(--text-sm);
      color: var(--text-muted);
    }
    .stat-sub {
      font-size: var(--text-sm);
      color: var(--text-muted);
      margin-top: 4px;
    }

    /* Controls / Query Bar */
    .query-bar {
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 12px;
      padding: 16px 20px;
      margin-bottom: 24px;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
    }
    .search-box {
      flex: 1 1 240px;
      position: relative;
    }
    .search-box input {
      width: 100%;
      background: var(--bg-dark);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 9px 12px 9px 36px;
      color: var(--text-main);
      font-size: var(--text-base);
      outline: none;
      transition: border-color 0.2s ease;
    }
    .search-box input:focus {
      border-color: var(--primary);
    }
    .search-icon {
      position: absolute;
      left: 12px;
      top: 50%;
      transform: translateY(-50%);
      color: var(--text-muted);
      font-size: 14px;
    }
    .filter-select {
      background: var(--bg-dark);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 9px 12px;
      color: var(--text-main);
      font-size: var(--text-base);
      outline: none;
      cursor: pointer;
    }
    .filter-select:focus {
      border-color: var(--primary);
    }

    /* Table */
    .table-card {
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.25);
    }
    .table-wrapper {
      overflow-x: auto;
    }
    table {
      width: 100%;
      min-width: max-content;
      border-collapse: collapse;
      text-align: left;
      font-size: var(--text-base);
    }
    th {
      background: rgba(17, 24, 39, 0.95);
      padding: 14px 16px;
      font-weight: 600;
      color: var(--text-muted);
      border-bottom: 1px solid var(--border-color);
      font-size: var(--text-sm);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    td {
      padding: 14px 16px;
      border-bottom: 1px solid var(--border-color);
      vertical-align: middle;
    }
    tr:last-child td {
      border-bottom: none;
    }
    tr {
      transition: background-color 150ms var(--ease-out-expo);
    }
    tr:hover td {
      background-color: var(--bg-card-hover);
      cursor: pointer;
    }
    tr[data-run-key]:focus-visible {
      outline: none;
      box-shadow: inset var(--focus-ring);
    }

    /* Badges & Pills */
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: var(--text-xs);
      font-weight: 600;
      white-space: nowrap;
    }
    .badge-pass { background: rgba(16, 185, 129, 0.15); color: #34d399; }
    .badge-partial { background: rgba(245, 158, 11, 0.15); color: #fbbf24; }
    .badge-fail { background: rgba(244, 63, 94, 0.15); color: #fb7185; }
    .badge-flag { background: rgba(245, 158, 11, 0.15); color: #fbbf24; }
    .badge-task { background: rgba(99, 102, 241, 0.15); color: #a5b4fc; font-family: var(--font-mono); }

    /* Progress bar */
    .progress-bar-bg {
      width: 80px;
      height: 6px;
      background: rgba(255, 255, 255, 0.1);
      border-radius: 3px;
      overflow: hidden;
      display: inline-block;
      vertical-align: middle;
      margin-right: 8px;
    }
    .progress-bar-fill {
      height: 100%;
      border-radius: 3px;
      background: linear-gradient(90deg, var(--primary), var(--accent-cyan));
    }

    .mono { font-family: var(--font-mono); }

    /* Modal / Inspector Drawer */
    .modal-overlay {
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0, 0, 0, 0.7);
      backdrop-filter: blur(4px);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 1000;
      opacity: 0;
      pointer-events: none;
      transition: opacity 200ms var(--ease-out-expo);
    }
    .modal-overlay.active {
      opacity: 1;
      pointer-events: auto;
    }
    .modal-box {
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 16px;
      width: 90%;
      max-width: 840px;
      max-height: 85vh;
      display: flex;
      flex-direction: column;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.5);
      overflow: hidden;
      transform: scale(0.96) translateY(8px);
      transition: transform 200ms var(--ease-out-expo);
    }
    .modal-overlay.active .modal-box {
      transform: scale(1) translateY(0);
    }
    .modal-header {
      padding: 20px 24px;
      border-bottom: 1px solid var(--border-color);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .modal-title {
      font-size: var(--text-lg);
      font-weight: 700;
    }
    .modal-close {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-size: var(--text-xl);
      cursor: pointer;
      padding: 4px 8px;
      border-radius: 6px;
    }
    .modal-close:hover { color: var(--text-main); background: var(--bg-dark); }
    .modal-body {
      padding: 24px;
      overflow-y: auto;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
      margin-bottom: 20px;
    }
    .json-container {
      background: var(--bg-dark);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 14px;
      font-family: var(--font-mono);
      font-size: var(--text-sm);
      color: #e5e7eb;
      max-height: 280px;
      overflow-y: auto;
      white-space: pre-wrap;
    }

    .empty-state {
      text-align: center;
      padding: 48px 20px;
      color: var(--text-muted);
      line-height: 1.8;
    }
    .clear-filters-btn {
      margin-top: 8px;
      background: transparent;
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 7px 14px;
      color: var(--text-main);
      font-size: var(--text-xs);
      font-family: inherit;
      cursor: pointer;
      transition: border-color 150ms var(--ease-out-expo), background-color 150ms var(--ease-out-expo);
    }
    .clear-filters-btn:hover {
      background: var(--bg-card-hover);
      border-color: var(--primary);
    }

    /* Artifact cadence strip */
    .cadence-strip {
      display: flex;
      align-items: flex-end;
      gap: 3px;
      overflow-x: auto;
      padding: 12px 4px 4px 4px;
      min-height: 76px;
    }
    .cadence-item {
      display: flex;
      flex-direction: column;
      align-items: center;
      flex: 0 0 auto;
      width: 22px;
    }
    .cadence-gap-bar {
      width: 6px;
      min-height: 0;
      border-radius: 3px;
      background: var(--primary);
    }
    .cadence-gap-bar.largest { background: var(--rose); }
    .cadence-node {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: var(--accent-cyan);
      border: 2px solid var(--bg-card);
      margin-top: 4px;
      cursor: default;
    }
    .cadence-node.final {
      background: var(--emerald);
      box-shadow: 0 0 0 2px var(--emerald);
    }
    .cadence-index {
      font-size: var(--text-2xs);
      color: var(--text-muted);
      margin-top: 3px;
    }
    .cadence-legend {
      font-size: var(--text-xs);
      color: var(--text-muted);
      margin-top: 6px;
    }

    @media (max-width: 720px) {
      header {
        flex-direction: column;
        align-items: stretch;
        gap: 16px;
      }
      .brand-logo {
        width: min(260px, 80vw);
      }
      .dropzone-badge {
        justify-content: center;
        width: 100%;
      }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <img class="brand-logo" src="logo.png" alt="LoopBench logo" />
        <p class="brand-subtitle">Cross-Harness Long-Tool-Loop Performance Analytics</p>
      </div>
      <button type="button" class="dropzone-badge" id="dropzone">
        📂 Drag &amp; Drop or click to import result .json files
      </button>
      <input type="file" id="fileInput" accept=".json" multiple style="display: none;" />
    </header>
    <div id="importStatus" style="font-size: var(--text-sm); color: var(--text-muted); margin-top: -18px; margin-bottom: 18px; text-align: right;"></div>

    <p class="privacy-note"><strong>Local use only.</strong> Keep this file private.
      It embeds all exported results, including any window titles and telemetry notes.
      Filters hide data; they do not remove it from the file.</p>

    <!-- KPI Summary Grid -->
    <div class="stats-grid" id="statsGrid"></div>

    <!-- Query & Filter Controls -->
    <div class="query-bar">
      <div class="search-box">
        <span class="search-icon">🔍</span>
        <input type="text" id="searchInput" placeholder="Search by run label, model, task..." />
      </div>
      <select class="filter-select" id="taskFilter">
        <option value="ALL">All Tasks</option>
      </select>
      <select class="filter-select" id="harnessFilter">
        <option value="ALL">All Harnesses</option>
      </select>
      <select class="filter-select" id="modelFilter">
        <option value="ALL">All Models</option>
      </select>
      <select class="filter-select" id="statusFilter">
        <option value="ALL">All Statuses</option>
        <option value="PASS">Pass (100%)</option>
        <option value="PARTIAL">Partial</option>
        <option value="INCOMPLETE">Incomplete</option>
      </select>
      <select class="filter-select" id="sortBy">
        <option value="score_desc">Highest Correctness</option>
        <option value="time_asc">Fastest Wall Time</option>
        <option value="date_desc">Newest First</option>
        <option value="date_asc">Oldest First</option>
      </select>
    </div>

    <!-- Results Table -->
    <div class="table-card">
      <div class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Status</th>
              <th>Task (Seed)</th>
              <th>Run Label</th>
              <th>Harness</th>
              <th>Model</th>
              <th>Correctness</th>
              <th>Wall Time</th>
              <th>Speed Index</th>
              <th>Step Gap</th>
              <th>Flags</th>
            </tr>
          </thead>
          <tbody id="resultsTbody"></tbody>
        </table>
      </div>
    </div>

    <!-- Head-to-Head Comparison -->
    <div class="table-card" id="comparePanel" style="margin-top: 24px;">
      <div class="modal-header">
        <h3 class="modal-title">Head-to-Head</h3>
        <span style="font-size: var(--text-xs); color: var(--text-muted);">latest run per label &middot; shared task+version+seed+size+model cohorts only</span>
      </div>
      <div style="display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding: 14px 16px; border-bottom: 1px solid var(--border-color);">
        <select class="filter-select" id="cmpLabelA"><option value="">Label A&hellip;</option></select>
        <span style="color: var(--text-muted); font-size: var(--text-sm);">vs</span>
        <select class="filter-select" id="cmpLabelB"><option value="">Label B&hellip;</option></select>
        <button type="button" class="clear-filters-btn" id="cmpRun">Compare</button>
      </div>
      <div class="modal-body" id="compareBody"></div>
    </div>

    <!-- Single-run inline evidence panel (shown only when the loaded dataset has exactly one result) -->
    <div class="table-card" id="singleRunPanel" style="display: none; margin-top: 24px;">
      <div class="modal-header">
        <h3 class="modal-title" id="singleRunTitle">Run Evidence</h3>
      </div>
      <div class="modal-body" id="singleRunBody"></div>
    </div>
  </div>

  <!-- Run Inspector Modal -->
  <div class="modal-overlay" id="modalOverlay">
    <div class="modal-box">
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Run Evidence</h3>
        <button class="modal-close" id="modalClose" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body" id="modalBody"></div>
    </div>
  </div>

  <script>
    // Embedded benchmark records dataset
    let dataset = ${jsonEmbedded};

    // Use the exact same cohort/timing rules as the CLI, embedded here so the
    // dashboard works offline without importing JavaScript modules.
    ${cohortIdentity.toString()}
    ${isComparableTiming.toString()}
    ${timingFlagLabels.toString()}

    // DOM Elements
    const statsGrid = document.getElementById('statsGrid');
    const searchInput = document.getElementById('searchInput');
    const taskFilter = document.getElementById('taskFilter');
    const harnessFilter = document.getElementById('harnessFilter');
    const modelFilter = document.getElementById('modelFilter');
    const statusFilter = document.getElementById('statusFilter');
    const sortBy = document.getElementById('sortBy');
    const resultsTbody = document.getElementById('resultsTbody');
    const modalOverlay = document.getElementById('modalOverlay');
    const modalTitle = document.getElementById('modalTitle');
    const modalBody = document.getElementById('modalBody');
    const modalClose = document.getElementById('modalClose');
    const importStatusEl = document.getElementById('importStatus');

    // Escape untrusted record fields before inserting via innerHTML.
    function escapeHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    // completed = the completion-signal artifact exists (LoopBench's definition).
    // Correctness is tracked separately: PASS (100%), PARTIAL (<100%, completed), INCOMPLETE (no signal).
    function statusOf(r) {
      if (!r.completed) return 'INCOMPLETE';
      return r.correctnessPct === 100 ? 'PASS' : 'PARTIAL';
    }

    function statusBadge(status) {
      if (status === 'PASS') return '<span class="badge badge-pass">&check; PASS</span>';
      if (status === 'PARTIAL') return '<span class="badge badge-partial">&#9679; PARTIAL</span>';
      return '<span class="badge badge-fail">&cross; INCOMPLETE</span>';
    }

    // Per-task phrasing for record.detail. Falls back to a generic key:value
    // dump for any task that isn't explicitly handled, so a new task never
    // breaks the inspector — it just looks plainer until a case is added.
    function formatTaskEvidence(record) {
      const d = record.detail ?? {};
      switch (record.task) {
        case 'relay-ledger':
          return [
            \`\${d.hopsCorrect} / \${d.hopsTotal} hops correct\`,
            \`\${d.resultFieldsCorrect} / 3 result fields correct\`,
          ];
        case 'patch-parade':
          return [
            \`\${d.editsCorrect} / \${d.editsTotal} edits correct\`,
            \`\${d.filesIntact} / \${d.filesTotal} files intact\`,
          ];
        case 'fact-weave':
          return [\`\${d.answersCorrect} / \${d.answersTotal} answers correct\`];
        default:
          return Object.entries(d).map(([key, value]) => \`\${key}: \${JSON.stringify(value)}\`);
      }
    }

    // Stable identity for a run, used for dedup and modal lookup.
    function runKey(r) {
      return JSON.stringify([cohortIdentity(r), r.label, r.scoredUtc]);
    }

    function cohortKey(r) {
      return cohortIdentity(r);
    }

    // Populate dropdown options. Safe to call repeatedly — clears prior
    // options first so re-importing files doesn't duplicate entries.
    function initFilters() {
      const tasks = new Set();
      const harnesses = new Set();
      const models = new Set();

      dataset.forEach(r => {
        if (r.task) tasks.add(r.task);
        if (r.harness) harnesses.add(r.harness);
        if (r.model) models.add(r.model);
      });

      for (const [select, values] of [[taskFilter, tasks], [harnessFilter, harnesses], [modelFilter, models]]) {
        const current = select.value;
        while (select.options.length > 1) select.remove(1);
        [...values].sort().forEach(v => select.add(new Option(v, v)));
        if ([...select.options].some(o => o.value === current)) select.value = current;
      }
      populateCompareLabels();
    }

    // Render Stats
    function renderStats(records) {
      const total = records.length;
      if (total === 0) {
        statsGrid.innerHTML = '';
        return;
      }

      const completedCount = records.filter(r => r.completed).length;
      const completionRate = Math.round((completedCount / total) * 100);
      const avgCorrectness = (records.reduce((acc, r) => acc + (r.correctnessPct || 0), 0) / total).toFixed(1);

      const cohorts = new Set(records.map(cohortKey));
      const completedTimes = records.filter(isComparableTiming).map(r => r.timing.wallSeconds);
      let fastestCardLabel = 'Fastest Wall Time';
      let fastestLabel, fastestSub;
      if (cohorts.size > 1) {
        fastestLabel = '&mdash;';
        fastestSub = 'Mixed cohorts &mdash; filter to one task+version+seed+size+model to compare';
      } else if (completedTimes.length === 1) {
        fastestCardLabel = 'Baseline Wall Time';
        fastestLabel = completedTimes[0] + 's';
        fastestSub = 'Baseline established &mdash; add another run in this cohort to compare';
      } else if (completedTimes.length > 1) {
        fastestLabel = Math.min(...completedTimes) + 's';
        fastestSub = 'Cohort benchmark peak';
      } else {
        fastestLabel = 'N/A';
        fastestSub = 'No runs with comparable timing in cohort';
      }

      const completionColor = completionRate > 80 ? 'var(--emerald)' : 'var(--amber)';
      const correctnessColor = avgCorrectness == 100 ? 'var(--emerald)' : 'var(--amber)';

      statsGrid.innerHTML = \`
        <div class="stat-card" style="--stat-accent: var(--primary);">
          <div class="stat-label">Total Runs</div>
          <div class="stat-value">\${total}</div>
          <div class="stat-sub">Recorded benchmarks</div>
        </div>
        <div class="stat-card" style="--stat-accent: \${completionColor};">
          <div class="stat-label">Completion Signal Rate</div>
          <div class="stat-value" style="color: \${completionColor}">\${completionRate}%</div>
          <div class="stat-sub">\${completedCount} / \${total} produced a completion signal</div>
        </div>
        <div class="stat-card" style="--stat-accent: \${correctnessColor};">
          <div class="stat-label">Avg Correctness</div>
          <div class="stat-value" style="color: \${correctnessColor}">\${avgCorrectness}%</div>
          <div class="stat-sub">Target: 100.0%</div>
        </div>
        <div class="stat-card" style="--stat-accent: var(--accent-cyan);">
          <div class="stat-label">\${fastestCardLabel}</div>
          <div class="stat-value" style="color: var(--accent-cyan)">\${fastestLabel}</div>
          <div class="stat-sub">\${fastestSub}</div>
        </div>
      \`;
    }

    // Calculate the fastest completed wall time per task+seed cohort, and
    // how many completed runs exist in each cohort (a cohort of 1 has no
    // real comparison — it's a baseline, not a "100" score).
    function getCohortStats(records) {
      const fastest = {};
      const count = {};
      records.forEach(r => {
        if (isComparableTiming(r)) {
          const key = cohortKey(r);
          count[key] = (count[key] || 0) + 1;
          if (!fastest[key] || r.timing.wallSeconds < fastest[key]) {
            fastest[key] = r.timing.wallSeconds;
          }
        }
      });
      return { fastest, count };
    }

    // Filter & Sort Dataset
    function getFilteredRecords() {
      const query = searchInput.value.toLowerCase().trim();
      const taskVal = taskFilter.value;
      const harnessVal = harnessFilter.value;
      const modelVal = modelFilter.value;
      const statusVal = statusFilter.value;

      let filtered = dataset.filter(r => {
        if (taskVal !== 'ALL' && r.task !== taskVal) return false;
        if (harnessVal !== 'ALL' && r.harness !== harnessVal) return false;
        if (modelVal !== 'ALL' && r.model !== modelVal) return false;
        if (statusVal !== 'ALL' && statusOf(r) !== statusVal) return false;

        if (query) {
          const matchText = \`\${r.label} \${r.task} \${r.harness} \${r.model} seed:\${r.seed}\`.toLowerCase();
          if (!matchText.includes(query)) return false;
        }
        return true;
      });

      const sortVal = sortBy.value;
      filtered.sort((a, b) => {
        if (sortVal === 'score_desc') return (b.correctnessPct || 0) - (a.correctnessPct || 0);
        if (sortVal === 'time_asc') return (isComparableTiming(a) ? a.timing.wallSeconds : Infinity)
          - (isComparableTiming(b) ? b.timing.wallSeconds : Infinity);
        if (sortVal === 'date_desc') return new Date(b.scoredUtc || 0) - new Date(a.scoredUtc || 0);
        if (sortVal === 'date_asc') return new Date(a.scoredUtc || 0) - new Date(b.scoredUtc || 0);
        return 0;
      });

      return filtered;
    }

    // Render Table
    function renderTable() {
      const records = getFilteredRecords();
      renderStats(records);
      renderSingleRunPanel();

      if (records.length === 0) {
        resultsTbody.innerHTML = dataset.length === 0
          ? \`<tr><td colspan="10" class="empty-state">No results loaded yet — drag a result .json file in, or use the import button above.</td></tr>\`
          : \`<tr><td colspan="10" class="empty-state">No runs match the current filters.<br><button type="button" class="clear-filters-btn" id="clearFiltersBtn">Clear filters</button></td></tr>\`;
        return;
      }

      const { fastest, count } = getCohortStats(dataset);

      resultsTbody.innerHTML = records.map(r => {
        const key = cohortKey(r);
        const cohortFastest = fastest[key];
        const cohortSize = count[key] || 0;
        let speedIdx;
        if (!isComparableTiming(r) || !cohortFastest) {
          speedIdx = '-';
        } else if (cohortSize <= 1) {
          speedIdx = 'BASELINE';
        } else {
          speedIdx = String(Math.round((cohortFastest / r.timing.wallSeconds) * 100));
        }

        const flags = timingFlagLabels(r).map(flag =>
          \`<span class="badge \${flag === 'tamper' ? 'badge-fail' : 'badge-flag'}">\${flag}</span>\`);
        const flagsHtml = flags.length > 0 ? flags.join(' ') : '<span style="color: var(--text-muted)">-</span>';

        return \`
          <tr data-run-key="\${escapeHtml(runKey(r))}" tabindex="0" role="button" aria-label="\${escapeHtml(\`Open evidence for \${r.label}\`)}">
            <td>\${statusBadge(statusOf(r))}</td>
            <td><span class="badge badge-task">\${escapeHtml(r.task)} (seed \${escapeHtml(r.seed)}, size \${escapeHtml(r.size ?? 'm')})</span></td>
            <td style="font-weight: 600;">\${escapeHtml(r.label)}</td>
            <td>\${escapeHtml(r.harness || '-')}</td>
            <td>\${escapeHtml(r.model || '-')}</td>
            <td>
              <div class="progress-bar-bg">
                <div class="progress-bar-fill" style="width: \${r.correctnessPct || 0}%"></div>
              </div>
              <span class="mono" style="font-size: var(--text-md); font-weight: 700; color: \${r.correctnessPct === 100 ? 'var(--emerald)' : 'var(--amber)'};">\${r.correctnessPct}%</span>
            </td>
            <td class="mono">\${r.timing?.wallSeconds ? r.timing.wallSeconds + 's' : '-'}</td>
            <td class="mono" style="font-weight: 600; color: \${speedIdx === 'BASELINE' ? 'var(--text-muted)' : speedIdx === '100' ? 'var(--emerald)' : 'var(--text-main)'}">\${speedIdx}</td>
            <td class="mono">\${r.timing?.medianStepGapSeconds ? r.timing.medianStepGapSeconds + 's' : '-'}</td>
            <td>\${flagsHtml}</td>
          </tr>
        \`;
      }).join('');
    }

    // Renders a chronological strip of every observed artifact: a node per
    // artifact, a bar showing its gap from the previous one (sized relative
    // to the largest gap in this run), and a tooltip with the exact path,
    // elapsed time, and gap. This does not attempt to say what happened
    // during a gap — only when artifacts appeared.
    function buildCadenceHtml(record) {
      const cadence = record.timing?.cadence;
      if (!Array.isArray(cadence) || cadence.length === 0) {
        return '<p style="font-size: var(--text-sm); color: var(--text-muted);">Detailed cadence was not recorded for this result.</p>';
      }

      const gapValues = cadence.map(c => c.gapSeconds).filter(g => typeof g === 'number');
      const maxGap = gapValues.length > 0 ? Math.max(...gapValues) : 0;
      const lastIndex = cadence.length - 1;

      const items = cadence.map((c, i) => {
        const isFinal = i === lastIndex;
        const isLargestGap = typeof c.gapSeconds === 'number' && maxGap > 0 && c.gapSeconds === maxGap;
        const barHeight = typeof c.gapSeconds === 'number' && maxGap > 0
          ? Math.max(4, Math.round((c.gapSeconds / maxGap) * 56))
          : 0;
        const gapLabel = typeof c.gapSeconds === 'number' ? \`Artifact Gap: \${c.gapSeconds}s\` : 'First artifact';
        const title = \`\${c.artifact}\\nElapsed Time: \${c.elapsedSeconds}s\\n\${gapLabel}\${isFinal ? '\\nFinal artifact' : ''}\`;
        return \`
          <div class="cadence-item" title="\${escapeHtml(title)}">
            <div class="cadence-gap-bar\${isLargestGap ? ' largest' : ''}" style="height: \${barHeight}px; \${c.gapSeconds === null ? 'visibility: hidden;' : ''}"></div>
            <div class="cadence-node\${isFinal ? ' final' : ''}"></div>
            <div class="cadence-index">\${i + 1}</div>
          </div>
        \`;
      }).join('');

      return \`
        <div class="cadence-strip">\${items}</div>
        <p class="cadence-legend">Hover a marker for its full path, elapsed time, and gap. Emerald marker = final artifact. Rose bar = largest artifact gap.</p>
      \`;
    }

    // Shared evidence body for both the modal inspector and the inline
    // single-run panel, so an evidence-field change only touches one place.
    function buildEvidenceHtml(record) {
      const status = statusOf(record);
      const evidenceLines = record.detail && typeof record.detail === 'object' ? formatTaskEvidence(record) : [];
      const detailHtml = evidenceLines.length > 0 ? evidenceLines.map(escapeHtml).join('<br>') : null;

      const telemetry = record.harnessTelemetry || {};
      const hasTelemetry = telemetry.toolCalls !== null && telemetry.toolCalls !== undefined
        || telemetry.malformedCalls !== null && telemetry.malformedCalls !== undefined
        || telemetry.repairedCalls !== null && telemetry.repairedCalls !== undefined
        || Boolean(telemetry.notes);

      // Two evidence tiers, not six identical blocks: Task Evidence and Timing
      // Evidence are the headline facts for THIS run (larger, brighter, more
      // air around them). Integrity, Harness Telemetry, Artifact Cadence, and
      // Failed Checks are supporting detail — grouped tighter and quieter, so
      // the panel doesn't read as an undifferentiated stack.
      return \`
        <div class="grid-2">
          <div class="stat-card">
            <div class="stat-label">Correctness</div>
            <div class="stat-value-primary" style="color: \${record.correctnessPct === 100 ? 'var(--emerald)' : 'var(--amber)'}">
              \${record.correctnessPct}%
            </div>
            <div class="stat-sub">Status: \${escapeHtml(status)}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Time to Final Artifact</div>
            <div class="stat-value-primary" style="color: var(--accent-cyan)">\${record.timing?.wallSeconds ? record.timing.wallSeconds + 's' : 'N/A'}</div>
            <div class="stat-sub">First artifact: \${record.timing?.firstArtifactSeconds || '-'}s</div>
          </div>
        </div>

        \${detailHtml ? \`
          <div style="margin-bottom: 28px;">
            <h4 style="font-size: var(--text-md); color: var(--text-main); margin-bottom: 8px;">Task Evidence</h4>
            <p style="font-size: var(--text-base); line-height: 1.8;">\${detailHtml}</p>
          </div>
        \` : ''}

        <div style="margin-bottom: 28px;">
          <h4 style="font-size: var(--text-md); color: var(--text-main); margin-bottom: 8px;">Timing Evidence</h4>
          <p style="font-size: var(--text-base);">
            Median Artifact Gap: <strong class="mono">\${record.timing?.medianStepGapSeconds ?? '-'}s</strong> &bull;
            Largest Artifact Gap: <strong class="mono">\${record.timing?.maxStallSeconds ?? '-'}s</strong> &bull;
            Artifacts Observed: <strong class="mono">\${record.timing?.artifactsObserved || 0}</strong>
          </p>
        </div>

        <div class="evidence-secondary">
          <div class="evidence-secondary-item">
            <h4>Integrity</h4>
            <p>
              Start stamp used: <strong class="mono">\${record.flags?.usedStartStamp ? 'Yes' : 'No'}</strong> &bull;
              Start source: <strong class="mono">\${escapeHtml(record.flags?.startSource ?? 'Not recorded')}</strong> &bull;
              Start unverified: <strong class="mono">\${record.flags?.startUnverified === true ? 'Yes' : 'No'}</strong> &bull;
              Inputs modified: <strong class="mono">\${record.flags?.inputsModified ?? 0}</strong> &bull;
              Scripted burst: <strong class="mono">\${record.flags?.scriptedBurst ? 'Yes' : 'No'}</strong> &bull;
              Meta modified: <strong class="mono">\${record.flags?.metaModifiedAfterStart ? 'Yes' : 'No'}</strong> &bull;
              Timing comparable: <strong class="mono">\${isComparableTiming(record) ? 'Yes' : 'No'}</strong>
            </p>
          </div>

          <div class="evidence-secondary-item">
            <h4>Harness Telemetry</h4>
            \${hasTelemetry ? \`
              <p>
                Tool calls: <strong class="mono">\${telemetry.toolCalls ?? '-'}</strong> &bull;
                Malformed calls: <strong class="mono">\${telemetry.malformedCalls ?? '-'}</strong> &bull;
                Repaired calls: <strong class="mono">\${telemetry.repairedCalls ?? '-'}</strong>
                \${telemetry.notes ? \`<br>Notes: \${escapeHtml(telemetry.notes)}\` : ''}
              </p>
            \` : '<p>Not supplied</p>'}
          </div>

          <div class="evidence-secondary-item">
            <h4>Artifact Cadence</h4>
            \${buildCadenceHtml(record)}
          </div>
        </div>

        \${record.failures && record.failures.length > 0 ? \`
          <div style="margin-bottom: 20px;">
            <h4 style="font-size: var(--text-md); color: var(--rose); margin-bottom: 8px;">Failed Scoring Checks (\${record.failures.length})</h4>
            <div class="json-container" style="color: #fda4af;">
              \${record.failures.map(f => \`&bull; \${escapeHtml(f.name)}: \${escapeHtml(f.note)}\`).join('\\n')}
            </div>
          </div>
        \` : ''}

        <details>
          <summary style="cursor: pointer; font-size: var(--text-sm); color: var(--text-muted); margin-bottom: 8px;">Raw JSON Record</summary>
          <div class="json-container">\${escapeHtml(JSON.stringify(record, null, 2))}</div>
        </details>
      \`;
    }

    // Modal Inspector
    function openInspector(key) {
      const record = dataset.find(r => runKey(r) === key);
      if (!record) return;

      modalTitle.innerText = \`Run Evidence: \${record.label}\`;
      modalBody.innerHTML = buildEvidenceHtml(record);
      modalOverlay.classList.add('active');
    }

    resultsTbody.addEventListener('click', (e) => {
      if (e.target.closest('#clearFiltersBtn')) {
        searchInput.value = '';
        taskFilter.value = 'ALL';
        harnessFilter.value = 'ALL';
        modelFilter.value = 'ALL';
        statusFilter.value = 'ALL';
        renderTable();
        return;
      }
      const row = e.target.closest('tr[data-run-key]');
      if (row) openInspector(row.dataset.runKey);
    });
    resultsTbody.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const row = e.target.closest('tr[data-run-key]');
      if (!row) return;
      e.preventDefault();
      openInspector(row.dataset.runKey);
    });

    // Single-run inline panel: shown only when the whole loaded dataset
    // (not the filtered view) has exactly one result, so a first-ever run
    // doesn't need a click to see its evidence.
    const singleRunPanel = document.getElementById('singleRunPanel');
    const singleRunTitle = document.getElementById('singleRunTitle');
    const singleRunBody = document.getElementById('singleRunBody');

    function renderSingleRunPanel() {
      if (dataset.length === 1) {
        const record = dataset[0];
        singleRunTitle.innerText = \`Run Evidence: \${record.label}\`;
        singleRunBody.innerHTML = buildEvidenceHtml(record);
        singleRunPanel.style.display = '';
      } else {
        singleRunPanel.style.display = 'none';
        singleRunBody.innerHTML = '';
      }
    }

    modalClose.onclick = () => modalOverlay.classList.remove('active');
    modalOverlay.onclick = (e) => { if (e.target === modalOverlay) modalOverlay.classList.remove('active'); };

    // Checks the record shape actually relied on by rendering code — string
    // identity fields, a numeric correctnessPct, and (if present) numeric
    // timing/telemetry fields. Not a full schema validator; just enough that
    // a malformed or hand-edited file can't put non-numeric junk where the
    // table math expects a number.
    function isValidRecord(r) {
      if (!r || typeof r !== 'object') return false;
      if (typeof r.task !== 'string' || typeof r.scoredUtc !== 'string') return false;
      if (typeof r.label !== 'string') return false;
      if (typeof r.completed !== 'boolean') return false;
      if (typeof r.correctnessPct !== 'number' || Number.isNaN(r.correctnessPct)) return false;
      const numericOrNull = (v) => v === null || v === undefined || typeof v === 'number';
      if (r.timing && typeof r.timing === 'object') {
        const t = r.timing;
        if (!numericOrNull(t.wallSeconds) || !numericOrNull(t.firstArtifactSeconds)
          || !numericOrNull(t.medianStepGapSeconds) || !numericOrNull(t.maxStallSeconds)
          || !numericOrNull(t.artifactsObserved)) return false;
        if (t.cadence !== undefined) {
          if (!Array.isArray(t.cadence)) return false;
          for (const c of t.cadence) {
            if (!c || typeof c !== 'object') return false;
            if (typeof c.artifact !== 'string') return false;
            if (typeof c.elapsedSeconds !== 'number' || !Number.isFinite(c.elapsedSeconds)) return false;
            if (c.gapSeconds !== null && (typeof c.gapSeconds !== 'number' || !Number.isFinite(c.gapSeconds))) return false;
          }
        }
      }
      if (r.harnessTelemetry && typeof r.harnessTelemetry === 'object') {
        const h = r.harnessTelemetry;
        if (!numericOrNull(h.toolCalls) || !numericOrNull(h.malformedCalls) || !numericOrNull(h.repairedCalls)) return false;
      }
      return true;
    }

    // Import handling: accept files via drag-and-drop or the hidden file
    // input, dedupe against the existing dataset by run identity, and
    // surface any file that fails to parse or doesn't look like a record.
    function importFiles(files) {
      const jsonFiles = Array.from(files).filter(f => f.name.endsWith('.json'));
      if (jsonFiles.length === 0) return;

      Promise.all(jsonFiles.map(f => f.text().then(t => ({ name: f.name, text: t })))).then(entries => {
        const existingKeys = new Set(dataset.map(runKey));
        let added = 0, duplicates = 0;
        const rejected = [];

        entries.forEach(({ name, text }) => {
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch (err) {
            rejected.push(\`\${name}: invalid JSON\`);
            return;
          }
          if (!isValidRecord(parsed)) {
            rejected.push(\`\${name}: not a valid LoopBench result record\`);
            return;
          }
          const key = runKey(parsed);
          if (existingKeys.has(key)) {
            duplicates++;
            return;
          }
          existingKeys.add(key);
          dataset.push(parsed);
          added++;
        });

        const parts = [];
        if (added > 0) parts.push(\`\${added} imported\`);
        if (duplicates > 0) parts.push(\`\${duplicates} duplicate\${duplicates === 1 ? '' : 's'} skipped\`);
        if (rejected.length > 0) parts.push(\`\${rejected.length} rejected: \${rejected.join('; ')}\`);
        if (importStatusEl) importStatusEl.textContent = parts.length > 0 ? parts.join(\` \${String.fromCharCode(8226)} \`) : '';

        initFilters();
        renderTable();
      });
    }

    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('fileInput');
    dropzone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      importFiles(fileInput.files);
      fileInput.value = '';
    });

    // A depth counter avoids the classic drag-leave flicker (dragleave fires
    // when the pointer crosses onto a child element, not just off the window).
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth++;
      dropzone.classList.add('drag-active');
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropzone.classList.remove('drag-active');
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropzone.classList.remove('drag-active');
      importFiles(e.dataTransfer.files);
    });

    // Event Listeners
    [searchInput, taskFilter, harnessFilter, modelFilter, statusFilter, sortBy].forEach(el => {
      el.addEventListener('input', renderTable);
      el.addEventListener('change', renderTable);
    });

    // ---- Head-to-Head comparison (mirrors the CLI "compare" command) ----
    const cmpLabelA = document.getElementById('cmpLabelA');
    const cmpLabelB = document.getElementById('cmpLabelB');
    const cmpRun = document.getElementById('cmpRun');
    const compareBody = document.getElementById('compareBody');

    function populateCompareLabels() {
      const labels = [...new Set(dataset.map(r => r.label).filter(Boolean))].sort();
      for (const sel of [cmpLabelA, cmpLabelB]) {
        const current = sel.value;
        while (sel.options.length > 1) sel.remove(1);
        labels.forEach(v => sel.add(new Option(v, v)));
        if ([...sel.options].some(o => o.value === current)) sel.value = current;
      }
    }

    function latestRunOf(runs) {
      return runs.reduce((a, b) =>
        ((Date.parse(b.scoredUtc || '') || 0) >= (Date.parse(a.scoredUtc || '') || 0) ? b : a));
    }

    function cohortName(r) {
      return \`\${r.task} v\${r.loopbench || '?'} (seed \${r.seed}, size \${r.size ?? 'm'}, model \${r.model ?? 'unknown'})\`;
    }

    // frac is a ratio delta (e.g. -0.2 = B is 20% lower). lowerBetter flips
    // which sign counts as a win; correctness uses absolute points instead.
    function deltaCellHtml(frac, lowerBetter) {
      if (frac === null || !isFinite(frac)) return '<td style="color: var(--text-muted)">-</td>';
      const abs = Math.round(frac * 1000) / 10;
      if (Math.abs(abs) < 0.05) return '<td style="color: var(--text-muted)">~0%</td>';
      const good = lowerBetter ? frac < 0 : frac > 0;
      return \`<td style="color: \${good ? 'var(--emerald)' : 'var(--rose)'}">\${abs > 0 ? '+' : ''}\${abs}%</td>\`;
    }

    function ratioDelta(a, b) {
      if (a == null || b == null || !a) return null;
      return (b - a) / a;
    }

    function flagsOfRecord(r) {
      return timingFlagLabels(r).join(', ') || '-';
    }

    function renderCompare() {
      const labelA = cmpLabelA.value;
      const labelB = cmpLabelB.value;
      if (!labelA || !labelB) {
        compareBody.innerHTML = '<p style="color: var(--text-muted); font-size: var(--text-sm);">Pick two run labels to compare. Only cohorts with the same task+version+seed+size+model are compared — on your machine and under matching settings.</p>';
        return;
      }
      const byCohort = new Map();
      dataset.filter(r => r.label === labelA || r.label === labelB).forEach(r => {
        const key = cohortKey(r);
        if (!byCohort.has(key)) byCohort.set(key, []);
        byCohort.get(key).push(r);
      });
      const shared = [];
      const onlyA = [];
      const onlyB = [];
      [...byCohort.entries()].sort((x, y) => x[0] < y[0] ? -1 : 1).forEach(([, runs]) => {
        const aRuns = runs.filter(r => r.label === labelA);
        const bRuns = runs.filter(r => r.label === labelB);
        if (aRuns.length && bRuns.length) shared.push([latestRunOf(aRuns), latestRunOf(bRuns)]);
        else if (aRuns.length) onlyA.push(cohortName(aRuns[0]));
        else onlyB.push(cohortName(bRuns[0]));
      });

      if (!shared.length) {
        compareBody.innerHTML = \`<p style="color: var(--amber); font-size: var(--text-sm);">\${escapeHtml(labelA)} and \${escapeHtml(labelB)} share no cohort\${onlyA.length || onlyB.length ? ' — their runs differ in task/version/seed/size/model' : ''}.</p>\`;
        return;
      }

      let html = '';
      shared.forEach(([a, b]) => {
        const comparable = isComparableTiming(a) && isComparableTiming(b);
        // Cells are precomputed so the page-runtime template below stays flat.
        const pctDelta = Math.round(((b.correctnessPct || 0) - (a.correctnessPct || 0)) * 10) / 10;
        const pctCell = Math.abs(pctDelta) < 0.05
          ? '<td style="color: var(--text-muted)">~0 pts</td>'
          : \`<td style="color: \${pctDelta > 0 ? 'var(--emerald)' : 'var(--rose)'}">\${pctDelta > 0 ? '+' : ''}\${pctDelta} pts</td>\`;
        const doneCell = r => r.completed ? 'yes' : '<span style="color: var(--rose)">NO</span>';
        const numCell = v => v == null ? '-' : v;
        html += \`<h4 style="font-size: var(--text-md); margin: 18px 0 8px;">\${escapeHtml(cohortName(a))}</h4>
          <div class="table-wrapper"><table>
            <thead><tr><th>metric</th><th>\${escapeHtml(labelA)}</th><th>\${escapeHtml(labelB)}</th><th>delta (B vs A)</th></tr></thead>
            <tbody>
              <tr><td>correct %</td><td>\${numCell(a.correctnessPct)}</td><td>\${numCell(b.correctnessPct)}</td>\${pctCell}</tr>
              <tr><td>completed</td><td>\${doneCell(a)}</td><td>\${doneCell(b)}</td><td>-</td></tr>
              <tr><td>wall s</td><td>\${numCell(a.timing && a.timing.wallSeconds)}</td><td>\${numCell(b.timing && b.timing.wallSeconds)}</td>\${deltaCellHtml(comparable ? ratioDelta(a.timing && a.timing.wallSeconds, b.timing && b.timing.wallSeconds) : null, true)}</tr>
              <tr><td>med step gap s</td><td>\${numCell(a.timing && a.timing.medianStepGapSeconds)}</td><td>\${numCell(b.timing && b.timing.medianStepGapSeconds)}</td>\${deltaCellHtml(comparable ? ratioDelta(a.timing && a.timing.medianStepGapSeconds, b.timing && b.timing.medianStepGapSeconds) : null, true)}</tr>
              <tr><td>max stall s</td><td>\${numCell(a.timing && a.timing.maxStallSeconds)}</td><td>\${numCell(b.timing && b.timing.maxStallSeconds)}</td>\${deltaCellHtml(comparable ? ratioDelta(a.timing && a.timing.maxStallSeconds, b.timing && b.timing.maxStallSeconds) : null, true)}</tr>
              <tr><td>tool calls</td><td>\${numCell(a.harnessTelemetry && a.harnessTelemetry.toolCalls)}</td><td>\${numCell(b.harnessTelemetry && b.harnessTelemetry.toolCalls)}</td><td>-</td></tr>
              <tr><td>repaired calls</td><td>\${numCell(a.harnessTelemetry && a.harnessTelemetry.repairedCalls)}</td><td>\${numCell(b.harnessTelemetry && b.harnessTelemetry.repairedCalls)}</td><td>-</td></tr>
              <tr><td>flags</td><td>\${flagsOfRecord(a)}</td><td>\${flagsOfRecord(b)}</td><td>-</td></tr>
            </tbody>
          </table></div>\`;
      });
      if (onlyA.length) html += \`<p style="font-size: var(--text-xs); color: var(--text-muted); margin-top: 10px;">only in \${escapeHtml(labelA)}: \${escapeHtml(onlyA.join(', '))}</p>\`;
      if (onlyB.length) html += \`<p style="font-size: var(--text-xs); color: var(--text-muted); margin-top: 10px;">only in \${escapeHtml(labelB)}: \${escapeHtml(onlyB.join(', '))}</p>\`;

      const tally = { aCorrect: 0, bCorrect: 0, ties: 0, aFaster: 0, bFaster: 0, wallTies: 0 };
      const wallFracs = [];
      const flagCounts = {};
      [labelA, labelB].forEach(l => flagCounts[l] = {});
      shared.forEach(([a, b]) => {
        const d = (b.correctnessPct || 0) - (a.correctnessPct || 0);
        if (Math.abs(d) < 0.05) tally.ties++; else if (d > 0) tally.bCorrect++; else tally.aCorrect++;
        if (isComparableTiming(a) && isComparableTiming(b)) {
          const wallA = a.timing.wallSeconds, wallB = b.timing.wallSeconds;
          wallFracs.push((wallB - wallA) / wallA);
          if (wallA === wallB) tally.wallTies++;
          else if (wallA < wallB) tally.aFaster++;
          else tally.bFaster++;
        }
        [[labelA, a], [labelB, b]].forEach(([l, r]) => {
          for (const flag of timingFlagLabels(r)) flagCounts[l][flag] = (flagCounts[l][flag] || 0) + 1;
        });
      });
      const flagStr = l => Object.entries(flagCounts[l]).map(([k, n]) => n + '&times;' + k).join(', ') || 'none';
      const flagsA = flagStr(labelA);
      const flagsB = flagStr(labelB);
      const avgWallPct = wallFracs.length
        ? Math.round((wallFracs.reduce((s, f) => s + f, 0) / wallFracs.length) * 1000) / 10
        : null;
      const leader = tally.aFaster === tally.bFaster
        ? 'even'
        : (tally.aFaster > tally.bFaster ? escapeHtml(labelA) : escapeHtml(labelB));
      const wallLine = avgWallPct !== null
        ? \`\${leader} (\${tally.aFaster}&ndash;\${tally.bFaster}) &middot; ties \${tally.wallTies} &middot; avg &Delta;(B&minus;A) \${avgWallPct > 0 ? "+" : ""}\${avgWallPct}%\`
        : 'no cohort with comparable timing on both sides';
      const doneCount = (idx) => shared.filter(pair => pair[idx].completed).length;
      html += \`<div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border-color); font-size: var(--text-sm);">
          <strong>summary over \${shared.length} shared cohort(s):</strong><br>
          completion &nbsp;\${escapeHtml(labelA)} \${doneCount(0)}/\${shared.length} &middot; \${escapeHtml(labelB)} \${doneCount(1)}/\${shared.length}<br>
          correctness &nbsp;\${escapeHtml(labelA)} higher in \${tally.aCorrect} &middot; tie \${tally.ties} &middot; \${escapeHtml(labelB)} higher in \${tally.bCorrect}<br>
          wall time &nbsp;\${wallLine}<br>
          flags &nbsp;\${escapeHtml(labelA)}: \${flagsA} &middot; \${escapeHtml(labelB)}: \${flagsB}
        </div>
        <p style="font-size: var(--text-2xs); color: var(--text-muted); margin-top: 10px;">verdict is conditional on this machine, model, seed and loopbench version — rerun the cohort yourself before trusting it.</p>\`;
      compareBody.innerHTML = html;
    }
    cmpRun.addEventListener('click', renderCompare);

    // Init
    initFilters();
    renderTable();
    renderCompare();
  </script>
</body>
</html>`;
}
