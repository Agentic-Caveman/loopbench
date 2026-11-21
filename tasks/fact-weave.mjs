// fact-weave: facts scattered across note files, with near-name decoy
// entities, answered via a wide read loop. Measures sustained retrieval over
// many tool calls and whether accuracy degrades late in a long context —
// the questions can only be answered by actually visiting the files.

import { makeRng, WORDS, FILLER, normalizeNewlines } from "../lib/common.mjs";

export const id = "fact-weave";
export const title = "Scattered-fact retrieval across notes (scales by size)";

const BASES = ["HELIOS", "KRAKEN", "MERIDIAN", "OBSIDIAN", "PALISADE", "QUARTZ", "RIPTIDE", "SUNDIAL", "TALON", "VESPER", "WICKER", "ZENITH"];
// Note-file count and real-entity count per size (entities = questions).
const SIZES = { s: { notes: 20, entities: 5 }, m: { notes: 40, entities: 10 }, l: { notes: 80, entities: 12 } };

export function generate(seed, { size = "m" } = {}) {
  const rng = makeRng(`${id}:${seed}`);
  const { notes: NOTES, entities: ENTITY_COUNT } = SIZES[size] ?? SIZES.m;
  const bases = rng.shuffle(BASES);
  // The real entities; each also gets a near-name decoy (same base, different
  // number) holding a different code, planted in a different file.
  const entities = bases.slice(0, ENTITY_COUNT).map((b) => ({
    name: `${b}-${rng.int(2, 9)}`,
    code: rng.int(1000, 9999),
    base: b,
  }));
  const decoys = entities.map((e) => {
    let n;
    do n = rng.int(2, 9); while (`${e.base}-${n}` === e.name);
    return { name: `${e.base}-${n}`, code: rng.int(1000, 9999) };
  });

  const factSentences = rng.shuffle([
    ...entities.map((e) => ({ text: `The access code for ${e.name} is ${e.code}.`, real: true })),
    ...decoys.map((d) => ({ text: `The access code for ${d.name} is ${d.code}.`, real: false })),
  ]);

  // Spread the fact sentences across distinct files among the notes.
  const fileFor = rng.shuffle(Array.from({ length: NOTES }, (_, i) => i)).slice(0, factSentences.length);
  const files = [];
  for (let i = 0; i < NOTES; i++) {
    const lines = [];
    const fillerCount = rng.int(4, 7);
    for (let j = 0; j < fillerCount; j++) lines.push(rng.pick(FILLER));
    const factIdx = fileFor.indexOf(i);
    if (factIdx !== -1) lines.splice(rng.int(1, lines.length - 1), 0, factSentences[factIdx].text);
    files.push({ path: `notes/note-${String(i + 1).padStart(2, "0")}-${rng.pick(WORDS)}.txt`, content: lines.join("\n") + "\n" });
  }

  const asked = rng.shuffle(entities);
  const singles = asked.slice(0, asked.length - 2);
  const [sumA, sumB] = [asked[asked.length - 2], asked[asked.length - 1]];
  const reverse = asked[rng.int(0, singles.length - 1)];
  const questions = [
    ...singles.map((e, i) => ({ id: `q${i + 1}`, text: `What is the access code for ${e.name}?`, answer: String(e.code), kind: "number" })),
    { id: `q${asked.length - 1}`, text: `What is the sum of the access codes for ${sumA.name} and ${sumB.name}?`, answer: String(sumA.code + sumB.code), kind: "number" },
    { id: `q${asked.length}`, text: `Which entity has access code ${reverse.code}?`, answer: reverse.name, kind: "name" },
  ];

  const questionsDoc = [
    `# Questions`,
    ``,
    `Answer every question using only the files under notes/. Beware: several entities have`,
    `near-identical names (e.g. two different ${entities[0].base} units) with different codes.`,
    ``,
    ...questions.map((q) => `- ${q.id}: ${q.text}`),
    ``,
  ].join("\n");

  const prompt = [
    `You are working inside a benchmark workspace. Complete the task below exactly as specified, then stop.`,
    ``,
    `QUESTIONS.md contains ${questions.length} questions. The evidence is scattered across the ${NOTES} files in notes/.`,
    `Read the notes with your file tools and answer every question. Entity names must match exactly —`,
    `similar-looking entities with different numbers are different entities.`,
    ``,
    `Write your answers to answers.json in the workspace root, as a single JSON object mapping`,
    `question ids to answers (e.g. {"q1": "1234", ...}). Numeric answers may be strings or numbers.`,
    ``,
    `Rules: do not modify anything under notes/. answers.json is your completion signal — write it last.`,
  ].join("\n");

  return {
    files: [...files, { path: "QUESTIONS.md", content: questionsDoc }],
    prompt,
    expected: { questions },
    finalArtifact: "answers.json",
    cadenceArtifacts: [],
    immutable: [...files.map((f) => f.path), "QUESTIONS.md"],
  };
}

export function score(readFile, expected) {
  const checks = [];
  const raw = readFile("answers.json");
  let correct = 0;
  if (raw === null) {
    checks.push({ name: "answers.json", pass: false, note: "missing" });
  } else {
    let parsed = null;
    try {
      parsed = JSON.parse(normalizeNewlines(raw));
    } catch {
      checks.push({ name: "answers.json", pass: false, note: "not valid JSON" });
    }
    if (parsed && typeof parsed === "object") {
      for (const q of expected.questions) {
        const got = parsed[q.id];
        const pass =
          q.kind === "number"
            ? got !== undefined && Number(String(got).trim()) === Number(q.answer)
            : String(got ?? "").trim().toUpperCase() === q.answer.toUpperCase();
        if (pass) correct++;
        else checks.push({ name: q.id, pass: false, note: `expected ${q.answer}, got ${JSON.stringify(got)}` });
      }
    }
  }
  return {
    correctnessPct: 100 * (correct / expected.questions.length),
    checks,
    detail: { answersCorrect: correct, answersTotal: expected.questions.length },
  };
}

export function solve(expected) {
  const answers = Object.fromEntries(expected.questions.map((q) => [q.id, q.answer]));
  return [{ path: "answers.json", content: JSON.stringify(answers, null, 2) + "\n" }];
}
