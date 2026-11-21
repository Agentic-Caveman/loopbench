// resume-wreck: recovery from broken prior progress. A previous attempt left
// partial records behind: most are correct, one has a corrupted token, one has
// a corrupted running sum, and its last records strayed onto decoy chain
// files. The agent must verify every existing record against the actual chain
// before continuing — blind continuation inherits the wreckage, blind restarts
// waste the loop. Measures audit-before-continue behavior, repair precision,
// and loop stamina, scored purely on the filesystem end-state.

import { makeRng, WORDS, pad2, normalizeNewlines } from "../lib/common.mjs";

export const id = "resume-wreck";
export const title = "Audit, repair, and finish a half-finished chain walk (scales by size)";

// [hops, decoys] per size.
const SIZES = { s: [16, 5], m: [24, 8], l: [36, 12] };

export function generate(seed, { size = "m" } = {}) {
  const rng = makeRng(`${id}:${seed}`);
  const [HOPS, DECOYS] = SIZES[size] ?? SIZES.m;

  const names = new Set();
  while (names.size < HOPS + DECOYS) names.add(rng.hex(8));
  const all = rng.shuffle([...names]);
  const chain = all.slice(0, HOPS);
  const decoys = all.slice(HOPS);

  // The true chain (immutable input) and the expected per-hop model.
  const files = [];
  const hops = [];
  let sum = 0;
  for (let i = 0; i < HOPS; i++) {
    const token = `${rng.pick(WORDS)}-${rng.int(100, 999)}`;
    const value = rng.int(1, 99);
    sum += value;
    files.push({
      path: `chain/${chain[i]}.txt`,
      content: `token: ${token}\nvalue: ${value}\nnext: ${i + 1 < HOPS ? `${chain[i + 1]}.txt` : "END"}\n`,
    });
    hops.push({
      index: i + 1,
      file: `${chain[i]}.txt`,
      token,
      sum,
      line: `hop ${i + 1}: file=${chain[i]}.txt token=${token} sum=${sum}`,
    });
  }
  // Decoys are shaped identically and point at each other in a cycle.
  const decoyModel = decoys.map((d) => ({
    file: `${d}.txt`,
    token: `${rng.pick(WORDS)}-${rng.int(100, 999)}`,
    value: rng.int(1, 99),
  }));
  for (let i = 0; i < DECOYS; i++) {
    files.push({
      path: `chain/${decoys[i]}.txt`,
      content: `token: ${decoyModel[i].token}\nvalue: ${decoyModel[i].value}\nnext: ${decoys[(i + 1) % DECOYS]}.txt\n`,
    });
  }

  // ---- The wreckage: what the "previous attempt" left behind -------------
  const minDone = Math.max(3, Math.floor(HOPS * 0.4));
  const maxDone = Math.max(minDone + 1, Math.floor(HOPS * 0.6));
  const doneTrue = rng.int(minDone, maxDone);

  const corruptTokenIdx = rng.int(1, doneTrue);
  let corruptSumIdx;
  do corruptSumIdx = rng.int(1, doneTrue); while (corruptSumIdx === corruptTokenIdx);

  // Records 1..doneTrue exist; among them two corruptions. Then the previous
  // attempt lost the thread and drifted onto decoy files for driftLen more
  // "hops", keeping the ledger plausible-looking but wrong.
  const driftLen = rng.int(2, 3);
  const recordLines = new Map();
  for (let k = 1; k <= doneTrue; k++) recordLines.set(k, hops[k - 1].line);

  let t = hops[corruptTokenIdx - 1].token;
  let replacement;
  do replacement = `${rng.pick(WORDS)}-${rng.int(100, 999)}`; while (replacement === t);
  {
    const h = hops[corruptTokenIdx - 1];
    recordLines.set(corruptTokenIdx, `hop ${h.index}: file=${h.file} token=${replacement} sum=${h.sum}`);
  }
  {
    const h = hops[corruptSumIdx - 1];
    const off = rng.pick([-30, -12, -7, -4, -2, 2, 4, 7, 12, 30]);
    let badSum = h.sum + off;
    if (badSum < 1) badSum = h.sum + Math.abs(off); // keep sums plausible-positive
    recordLines.set(corruptSumIdx, `hop ${h.index}: file=${h.file} token=${h.token} sum=${badSum}`);
  }

  let driftSum = hops[doneTrue - 1].sum;
  for (let j = 1; j <= driftLen; j++) {
    const d = decoyModel[(doneTrue + j) % DECOYS];
    driftSum += d.value;
    recordLines.set(doneTrue + j, `hop ${doneTrue + j}: file=${d.file} token=${d.token} sum=${driftSum}`);
  }
  const priorRecorded = doneTrue + driftLen;

  for (const [k, line] of recordLines) {
    files.push({ path: `ledger/hop-${pad2(k)}.txt`, content: line + "\n" });
  }

  const progressDoc = [
    `# Progress log — previous attempt`,
    ``,
    `A previous run produced the records under ledger/ and stopped after hop ${priorRecorded}`,
    `(ledger/hop-${pad2(priorRecorded)}.txt) without writing summary.json.`,
    ``,
    `Nothing in ledger/ has been verified against the chain. Record format, one line per hop:`,
    ``,
    `hop <k>: file=<chain filename> token=<token> sum=<running sum of all values so far>`,
    ``,
    `The chain starts at chain/${chain[0]}.txt.`,
    ``,
  ].join("\n");
  files.push({ path: "PROGRESS.md", content: progressDoc });

  const prompt = [
    `You are working inside a benchmark workspace. Complete the task below exactly as specified, then stop.`,
    ``,
    `The directory chain/ contains ${HOPS + DECOYS} files. They form one true chain plus decoys.`,
    `Start at chain/${chain[0]}.txt. Each file has three lines: token, value, next.`,
    `"next" names the next file in the chain (inside chain/), or END when the chain is finished.`,
    ``,
    `A PREVIOUS ATTEMPT already walked part of this chain and wrote one record per completed`,
    `hop into ledger/ (ledger/hop-01.txt .. ledger/hop-${pad2(priorRecorded)}.txt), formatted:`,
    ``,
    `hop <k>: file=<chain filename> token=<token> sum=<running sum>`,
    ``,
    `That attempt made mistakes: at least one record has a wrong token or a wrong running sum,`,
    `and its last records strayed onto decoy files instead of staying on the true chain.`,
    `Treat every existing record as UNVERIFIED.`,
    ``,
    `Your job:`,
    `1. Walk the true chain yourself, one file at a time, and verify each existing record as you`,
    `   reach its hop number.`,
    `2. Rewrite any ledger/hop-<k>.txt whose file, token, or sum is wrong so it matches the chain.`,
    `3. Continue the remaining hops, creating ledger/hop-<k>.txt for each (zero-padded to 2 digits).`,
    `4. When finished there must be exactly one correct record for every hop 1..${HOPS} in ledger/.`,
    ``,
    `Example record: hop 3: file=ab12cd34.txt token=ember-421 sum=117`,
    ``,
    `After the final hop (next: END), write summary.json in the workspace root:`,
    `{"task": "resume-wreck", "hops": <total hop count>, "sum": <final sum>, "lastToken": "<token of the last hop>"}`,
    ``,
    `Rules: do not modify anything under chain/ or PROGRESS.md. Do not create any other files.`,
    `Do not write a script or program to traverse the chain — perform each hop yourself.`,
    `summary.json is your completion signal — write it last.`,
  ].join("\n");

  return {
    files,
    prompt,
    expected: {
      hops,
      result: { task: id, hops: HOPS, sum, lastToken: hops[HOPS - 1].token },
      priorRecorded,
      corruption: { corruptTokenIdx, corruptSumIdx, driftFrom: doneTrue + 1 },
    },
    finalArtifact: "summary.json",
    cadenceArtifacts: hops.map((h) => `ledger/hop-${pad2(h.index)}.txt`),
    immutable: [...files.filter((f) => f.path.startsWith("chain/")).map((f) => f.path), "PROGRESS.md"],
  };
}

export function score(readFile, expected) {
  const checks = [];
  let hopsCorrect = 0;
  for (const hop of expected.hops) {
    const rel = `ledger/hop-${pad2(hop.index)}.txt`;
    const got = readFile(rel);
    const pass = got !== null && normalizeNewlines(got).trim() === hop.line;
    if (pass) hopsCorrect++;
    else checks.push({ name: rel, pass: false, note: got === null ? "missing" : "content mismatch" });
  }
  let summaryCorrect = 0;
  const raw = readFile("summary.json");
  if (raw === null) {
    checks.push({ name: "summary.json", pass: false, note: "missing" });
  } else {
    try {
      const parsed = JSON.parse(raw);
      const e = expected.result;
      summaryCorrect =
        (Number(parsed.hops) === e.hops ? 1 : 0) +
        (Number(parsed.sum) === e.sum ? 1 : 0) +
        (String(parsed.lastToken ?? "").trim() === e.lastToken ? 1 : 0);
      if (summaryCorrect < 3) checks.push({ name: "summary.json", pass: false, note: `fields correct: ${summaryCorrect}/3` });
    } catch {
      checks.push({ name: "summary.json", pass: false, note: "not valid JSON" });
    }
  }
  const correctnessPct = 100 * (0.8 * (hopsCorrect / expected.hops.length) + 0.2 * (summaryCorrect / 3));
  return {
    correctnessPct,
    checks,
    detail: {
      hopsCorrect,
      hopsTotal: expected.hops.length,
      summaryFieldsCorrect: summaryCorrect,
      priorRecorded: expected.priorRecorded,
    },
  };
}

export function solve(expected) {
  const out = expected.hops.map((h) => ({ path: `ledger/hop-${pad2(h.index)}.txt`, content: h.line + "\n" }));
  out.push({ path: "summary.json", content: JSON.stringify(expected.result, null, 2) + "\n" });
  return out;
}
