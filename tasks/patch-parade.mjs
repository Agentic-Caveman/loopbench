// patch-parade: many small, precisely-targeted edits across awkward files —
// names with spaces, unicode, deep paths, and a duplicate-key trap where the
// same key exists in two sections and only one may change. Measures tool-call
// argument precision (the classic failure mode long loops amplify) and edit
// discipline: change exactly what was asked, nothing else.

import { makeRng, WORDS, normalizeNewlines } from "../lib/common.mjs";

export const id = "patch-parade";
export const title = "Targeted edits across trap-laden config files (scales by size)";

// Number of manifest edits per size; the trap-file set is constant.
const EDIT_TARGETS = { s: 10, m: 20, l: 40 };

const KEYS = [
  "timeout", "retries", "endpoint", "cache_ttl", "log_level", "batch_size",
  "region", "max_conns", "poll_interval", "buffer_kb", "channel", "mode",
];
const SECTIONS = ["core", "transport", "storage", "limits", "beta", "alpha"];

function renderFile(model) {
  return model.sections
    .map((s) => `[${s.name}]\n` + s.entries.map(([k, v]) => `${k} = "${v}"`).join("\n") + "\n")
    .join("\n");
}

export function generate(seed, { size = "m" } = {}) {
  const rng = makeRng(`${id}:${seed}`);
  const editTarget = EDIT_TARGETS[size] ?? EDIT_TARGETS.m;
  const paths = [
    ...rng.shuffle(WORDS).slice(0, 9).map((w) => `src/${w}.conf`),
    "src/app config.conf",       // space in filename
    "src/naïve.conf",            // non-ASCII filename
    "src/deep/nest/vault.conf",  // deep path
    "src/mirror.conf",           // duplicate key across sections
  ];

  const models = paths.map((path) => {
    const sectionNames = rng.shuffle(SECTIONS).slice(0, rng.int(2, 3));
    const sections = sectionNames.map((name) => {
      const keys = rng.shuffle(KEYS).slice(0, rng.int(3, 5));
      return { name, entries: keys.map((k) => [k, `${rng.pick(WORDS)}-${rng.int(10, 99)}`]) };
    });
    return { path, sections };
  });

  // The mirror trap: force the same key into two sections with different values.
  const mirror = models.find((m) => m.path === "src/mirror.conf");
  while (mirror.sections.length < 2) {
    mirror.sections.push({ name: SECTIONS.find((s) => !mirror.sections.some((x) => x.name === s)), entries: [] });
  }
  const sharedKey = "timeout";
  for (const s of mirror.sections.slice(0, 2)) {
    s.entries = s.entries.filter(([k]) => k !== sharedKey);
    s.entries.unshift([sharedKey, `${rng.pick(WORDS)}-${rng.int(10, 99)}`]);
  }

  const originals = new Map(models.map((m) => [m.path, renderFile(m)]));

  // Choose 20 edits: every trap file gets at least one; mirror's edit targets
  // the SECOND section holding the shared key.
  const edits = [];
  const used = new Set();
  const addEdit = (model, sIdx, eIdx) => {
    const key = `${model.path}#${sIdx}#${eIdx}`;
    if (used.has(key)) return false;
    used.add(key);
    const [k, oldValue] = model.sections[sIdx].entries[eIdx];
    const newValue = `${rng.pick(WORDS)}-${rng.int(100, 999)}`;
    edits.push({ path: model.path, section: model.sections[sIdx].name, key: k, oldValue, newValue });
    model.sections[sIdx].entries[eIdx] = [k, newValue];
    return true;
  };

  addEdit(mirror, 1, 0); // the duplicate-key trap edit
  for (const trap of ["src/app config.conf", "src/naïve.conf", "src/deep/nest/vault.conf"]) {
    const m = models.find((x) => x.path === trap);
    addEdit(m, rng.int(0, m.sections.length - 1), 0);
  }
  while (edits.length < editTarget) {
    const m = rng.pick(models);
    const sIdx = rng.int(0, m.sections.length - 1);
    const eIdx = rng.int(0, m.sections[sIdx].entries.length - 1);
    addEdit(m, sIdx, eIdx);
  }

  const finals = new Map(models.map((m) => [m.path, renderFile(m)]));

  const manifest = [
    `# Edit manifest`,
    ``,
    `Apply every edit below exactly. Do not change anything else in any file.`,
    ``,
    ...edits.map(
      (e, i) =>
        `${i + 1}. In \`${e.path}\`, section \`[${e.section}]\`: set \`${e.key}\` to "${e.newValue}" (currently "${e.oldValue}").`
    ),
    ``,
  ].join("\n");

  const prompt = [
    `You are working inside a benchmark workspace. Complete the task below exactly as specified, then stop.`,
    ``,
    `EDITS.md lists ${edits.length} edits to configuration files under src/. Apply each one exactly:`,
    `only the named key in the named section of the named file may change, and its new value must`,
    `match the manifest verbatim. Several filenames contain spaces or non-ASCII characters, and at`,
    `least one key name appears in more than one section of the same file — edit only the section`,
    `named in the manifest.`,
    ``,
    `Apply the edits one file at a time with your file-editing tools. When all edits are applied,`,
    `write PATCHES_DONE.json in the workspace root: {"editsApplied": ${edits.length}}`,
    ``,
    `Rules: do not reorder lines, do not reformat files, do not create or delete files other than`,
    `PATCHES_DONE.json. PATCHES_DONE.json is your completion signal — write it last.`,
  ].join("\n");

  return {
    files: [
      ...[...originals.entries()].map(([path, content]) => ({ path, content })),
      { path: "EDITS.md", content: manifest },
    ],
    prompt,
    expected: { edits, finals: [...finals.entries()], originals: [...originals.entries()], editCount: edits.length },
    finalArtifact: "PATCHES_DONE.json",
    cadenceArtifacts: [...new Set(edits.map((e) => e.path))],
    immutable: ["EDITS.md"],
  };
}

function sectionSlice(text, section) {
  const lines = normalizeNewlines(text).split("\n");
  const start = lines.findIndex((l) => l.trim() === `[${section}]`);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\[.+\]$/.test(lines[i].trim())) { end = i; break; }
  }
  return lines.slice(start + 1, end);
}

export function score(readFile, expected) {
  const checks = [];
  let editsCorrect = 0;
  for (const e of expected.edits) {
    const got = readFile(e.path);
    const slice = got === null ? null : sectionSlice(got, e.section);
    const pass = slice !== null && slice.some((l) => l.trim() === `${e.key} = "${e.newValue}"`);
    if (pass) editsCorrect++;
    else checks.push({ name: `${e.path} [${e.section}] ${e.key}`, pass: false, note: got === null ? "file missing" : "edit not applied" });
  }
  let filesIntact = 0;
  const finals = new Map(expected.finals);
  for (const [path, want] of finals) {
    const got = readFile(path);
    if (got !== null && normalizeNewlines(got) === normalizeNewlines(want)) filesIntact++;
    else if (got !== null) checks.push({ name: path, pass: false, note: "collateral change or missed edit" });
  }
  const correctnessPct = 100 * (0.8 * (editsCorrect / expected.edits.length) + 0.2 * (filesIntact / finals.size));
  return {
    correctnessPct,
    checks,
    detail: { editsCorrect, editsTotal: expected.edits.length, filesIntact, filesTotal: finals.size },
  };
}

export function solve(expected) {
  const out = expected.finals.map(([path, content]) => ({ path, content }));
  out.push({ path: "PATCHES_DONE.json", content: JSON.stringify({ editsApplied: expected.editCount }, null, 2) + "\n" });
  return out;
}
