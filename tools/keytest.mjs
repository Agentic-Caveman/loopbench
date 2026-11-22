import { createKeyEdges, POLL_MS } from "../lib/arm.mjs";

const TAP_COUNT = 20;
const WINDOW_MS = 10_000;
const READY_MS = 3_000;
const kinds = [
  ["ctrl-v", "ctrlV", "Ctrl+V"],
  ["enter", "enter", "Enter"],
  ["ctrl-enter", "ctrlEnter", "Ctrl+Enter"],
  ["shift-enter", "shiftEnter", "Shift+Enter"],
];
const usage = `Usage: bun tools/keytest.mjs [${kinds.map(([name]) => name).join(" | ")}]`;

export function createKeyTest({ readKeys, only, now = () => performance.now(), report = console.log }) {
  const rounds = only === undefined ? kinds : kinds.filter(([name]) => name === only);
  if (!rounds.length) throw new Error(usage);
  const pollEdges = createKeyEdges(readKeys);
  let index = 0;
  let counting, until, counts, polls;
  let allPassed = true;

  function prepareRound() {
    counting = false;
    counts = { enter: 0, ctrlEnter: 0, shiftEnter: 0, ctrlV: 0 };
    polls = 0;
    report(`Get ready for ${rounds[index][2]} (${TAP_COUNT} taps). Wait for GO.`);
    until = now() + READY_MS;
  }

  prepareRound();
  return function poll() {
    if (index === rounds.length) return allPassed;
    // Keep tracking releases during the countdown, but don't count taps yet.
    const edges = pollEdges();
    const [, expected, label] = rounds[index];
    if (now() < until) {
      if (counting) {
        polls++;
        for (const key of Object.keys(counts)) if (edges[key]) counts[key]++;
      }
      return null;
    }
    if (!counting) {
      report(`GO: ${label} exactly ${TAP_COUNT} times as fast as you can. Stop after ${TAP_COUNT} taps; this round lasts ${WINDOW_MS / 1000} seconds.`);
      until = now() + WINDOW_MS;
      counting = true;
      return null;
    }

    const passed = Object.keys(counts).every((key) => counts[key] === (key === expected ? TAP_COUNT : 0));
    const other = kinds.filter(([, key]) => key !== expected && counts[key] > 0)
      .map(([, key, name]) => `${name}: ${counts[key]}`).join(", ");
    report(`STOP: ${label}: ${counts[expected]} detected / ${TAP_COUNT} expected — ${passed ? "PASS" : "FAIL"} (${polls} polls${other ? `; unexpected: ${other}` : ""})`);
    allPassed = allPassed && passed;
    index++;
    if (index < rounds.length) {
      prepareRound();
      return null;
    }
    report(`DONE: ${allPassed ? "PASS" : "FAIL"}`);
    return allPassed;
  };
}

export function checkKeys(options) {
  const poll = createKeyTest(options);
  // One referenced interval keeps the process alive through every countdown
  // and capture window. Only stop it on the final result or on error.
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      try {
        const result = poll();
        if (result === null) return;
        clearInterval(timer);
        resolve(result);
      } catch (error) {
        clearInterval(timer);
        reject(error);
      }
    }, POLL_MS);
  });
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [only] = args;
  if (args.length === 1 && only === "--help") {
    console.log(usage);
  } else if (args.length > 1 || (only !== undefined && !kinds.some(([name]) => name === only))) {
    console.error(usage);
    process.exitCode = 1;
  } else if (process.platform !== "win32") {
    console.error("keytest is Windows-only; no Windows FFI was loaded.");
    process.exitCode = 1;
  } else {
    console.log("Focus a scratch editor, not a chat or terminal. This diagnostic does not inject keys or touch the clipboard.");
    console.log("Release the tap key between taps. Hold modifiers before tapping Enter or V.");
    const { openWindowsArm } = await import("../lib/windows-arm.mjs");
    const windows = openWindowsArm();
    try {
      if (!await checkKeys({ readKeys: windows.readKeys, only })) process.exitCode = 1;
    } finally {
      windows.close();
    }
  }
}
