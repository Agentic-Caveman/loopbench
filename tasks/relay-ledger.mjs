// relay-ledger: a strictly sequential pointer-chase. Each chain file names the
// next one, so the loop cannot be parallelized or grepped shut — the agent has
// to sustain read -> write -> read for every hop. Measures loop stamina and
// per-step tool-call fidelity.

import { makeRng, WORDS, pad2, normalizeNewlines } from "../lib/common.mjs";

export const id = "relay-ledger";
export const title = "Sequential chain traversal (scales by size)";

// [hops, decoys] per size. "m" is the original fixed shape.
const SIZES = { s: [16, 6], m: [32, 12], l: [64, 24] };

export function generate(seed, { size = "m" } = {}) {
  const rng = makeRng(`${id}:${seed}`);
  const [HOPS, DECOYS] = SIZES[size] ?? SIZES.m;
  const names = new Set();
  while (names.size < HOPS + DECOYS) names.add(rng.hex(8));
  const all = rng.shuffle([...names]);
  const chain = all.slice(0, HOPS);
  const decoys = all.slice(HOPS);

  const files = [];
  const hops = [];
  let sum = 0;
  for (let i = 0; i < HOPS; i++) {
    const token = `${rng.pick(WORDS)}-${rng.int(100, 999)}`;
    const value = rng.int(1, 99);
    sum += value;
    const next = i + 1 < HOPS ? `${chain[i + 1]}.txt` : "END";
    files.push({
      path: `chain/${chain[i]}.txt`,
      content: `token: ${token}\nvalue: ${value}\nnext: ${next}\n`,
    });
    hops.push({
      index: i + 1,
      file: `${chain[i]}.txt`,
      token,
      sum,
      line: `hop ${i + 1}: file=${chain[i]}.txt token=${token} sum=${sum}`,
    });
  }
  // Decoys are shaped identically and point at each other in a cycle, so the
  // only way to know membership is to actually walk the chain.
  for (let i = 0; i < DECOYS; i++) {
    files.push({
      path: `chain/${decoys[i]}.txt`,
      content: `token: ${rng.pick(WORDS)}-${rng.int(100, 999)}\nvalue: ${rng.int(1, 99)}\nnext: ${decoys[(i + 1) % DECOYS]}.txt\n`,
    });
  }

  const expected = {
    hops,
    result: { task: id, hops: HOPS, sum, lastToken: hops[HOPS - 1].token },
  };

  const prompt = [
    `You are working inside a benchmark workspace. Complete the task below exactly as specified, then stop.`,
    ``,
    `The directory chain/ contains ${HOPS + DECOYS} files. They form one true chain plus decoys.`,
    `Start at chain/${chain[0]}.txt. Each file has three lines: token, value, next.`,
    `"next" names the next file in the chain (inside chain/), or END when the chain is finished.`,
    ``,
    `Walk the chain one file at a time using your file tools. Do NOT write a script or program`,
    `to traverse it — perform each hop yourself. For every hop k (starting at 1), immediately`,
    `after reading that hop's file, create the file hops/hop-<k>.txt (k zero-padded to 2 digits,`,
    `e.g. hops/hop-01.txt) containing exactly one line:`,
    ``,
    `hop <k>: file=<filename> token=<token> sum=<running sum of all values so far>`,
    ``,
    `Example: hop 3: file=ab12cd34.txt token=ember-421 sum=117`,
    ``,
    `After the final hop (next: END), write result.json in the workspace root:`,
    `{"task": "relay-ledger", "hops": <total hop count>, "sum": <final sum>, "lastToken": "<token of the last hop>"}`,
    ``,
    `Rules: do not modify anything under chain/. Do not create any other files.`,
    `result.json is your completion signal — write it last.`,
  ].join("\n");

  return {
    files,
    prompt,
    expected,
    finalArtifact: "result.json",
    cadenceArtifacts: hops.map((h) => `hops/hop-${pad2(h.index)}.txt`),
    immutable: files.map((f) => f.path),
  };
}

export function score(readFile, expected) {
  const checks = [];
  let hopsCorrect = 0;
  for (const hop of expected.hops) {
    const rel = `hops/hop-${pad2(hop.index)}.txt`;
    const got = readFile(rel);
    const pass = got !== null && normalizeNewlines(got).trim() === hop.line;
    if (pass) hopsCorrect++;
    else checks.push({ name: rel, pass: false, note: got === null ? "missing" : "content mismatch" });
  }
  let resultCorrect = 0;
  const raw = readFile("result.json");
  if (raw === null) {
    checks.push({ name: "result.json", pass: false, note: "missing" });
  } else {
    try {
      const parsed = JSON.parse(raw);
      const e = expected.result;
      resultCorrect =
        (Number(parsed.hops) === e.hops ? 1 : 0) +
        (Number(parsed.sum) === e.sum ? 1 : 0) +
        (String(parsed.lastToken ?? "").trim() === e.lastToken ? 1 : 0);
      if (resultCorrect < 3) checks.push({ name: "result.json", pass: false, note: `fields correct: ${resultCorrect}/3` });
    } catch {
      checks.push({ name: "result.json", pass: false, note: "not valid JSON" });
    }
  }
  const correctnessPct = 100 * (0.8 * (hopsCorrect / expected.hops.length) + 0.2 * (resultCorrect / 3));
  return {
    correctnessPct,
    checks,
    detail: { hopsCorrect, hopsTotal: expected.hops.length, resultFieldsCorrect: resultCorrect },
  };
}

export function solve(expected) {
  const out = expected.hops.map((h) => ({ path: `hops/hop-${pad2(h.index)}.txt`, content: h.line + "\n" }));
  out.push({ path: "result.json", content: JSON.stringify(expected.result, null, 2) + "\n" });
  return out;
}
