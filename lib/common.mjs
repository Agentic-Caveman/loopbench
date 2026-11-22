// Shared deterministic primitives for LoopBench task generators.
// Everything here must be pure: the scorer regenerates the expected model
// from the seed recorded in the workspace meta, so generate(seed) has to
// produce byte-identical output on every machine and every run.

// Shared by the CLI and the generated dashboard. Keep model and size in the
// cohort identity: neither different task sizes nor different models are
// directly comparable even when the task, version and seed match.
export function cohortIdentity(record) {
  return JSON.stringify([
    record.task, record.loopbench ?? "?", String(record.seed),
    record.size ?? "m", record.model ?? null,
  ]);
}

// A run may still have a correctness result even when its wall time cannot
// fairly enter the tool-loop speed lane. Never use such times for a ranking or
// a head-to-head time delta.
export function isComparableTiming(record) {
  const flags = record?.flags;
  return record?.completed === true
    && Number.isFinite(record?.timing?.wallSeconds)
    && record.timing.wallSeconds > 0
    && flags?.usedStartStamp === true
    && flags.startUnverified !== true
    && flags.metaModifiedAfterStart !== true
    && flags.scriptedBurst !== true
    && !(flags.inputsModified > 0);
}

// Keep the CLI and the offline dashboard's presentation and tallies in sync.
export function timingFlagLabels(record) {
  const flags = record.flags;
  return [
    flags?.scriptedBurst ? "burst" : null,
    flags?.inputsModified > 0 ? "tamper" : null,
    flags?.metaModifiedAfterStart ? "meta" : null,
    !flags?.usedStartStamp ? "no-start" : null,
    flags?.startUnverified === true ? "start-unverified" : null,
  ].filter(Boolean);
}

export function hashSeed(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}

export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRng(seedString) {
  const next = mulberry32(hashSeed(seedString));
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(arr) {
      return arr[Math.floor(next() * arr.length)];
    },
    shuffle(arr) {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    hex(len) {
      let s = "";
      for (let i = 0; i < len; i++) s += "0123456789abcdef"[Math.floor(next() * 16)];
      return s;
    },
  };
}

export const WORDS = [
  "ember", "basalt", "lantern", "quarry", "drift", "ochre", "flint", "hollow",
  "cinder", "moss", "granite", "tallow", "riven", "spore", "umber", "kestrel",
  "bramble", "sable", "warden", "tundra", "pyrite", "gloam", "vireo", "chert",
  "marrow", "onyx", "petrel", "russet", "shale", "tarn", "wick", "yarrow",
  "azide", "boreal", "cairn", "delta", "eddy", "fjord", "grotto", "heath",
  "inlet", "juniper", "knoll", "loam", "mesa", "nadir", "osprey", "pumice",
];

export const FILLER = [
  "Routine maintenance completed without incident during the overnight window.",
  "The survey team logged ambient readings within expected tolerances.",
  "Archive rotation proceeded on schedule; no anomalies were flagged.",
  "Field calibration was deferred pending the quarterly equipment review.",
  "Telemetry uplink remained stable across all monitored intervals.",
  "The relay checkpoint reported nominal throughput for the period.",
  "Inventory reconciliation matched the ledger to within one unit.",
  "Perimeter sensors recorded only routine wildlife activity.",
  "The backup generator test concluded after the standard duration.",
  "Shift handover notes were filed with no outstanding action items.",
  "Condensation levels in the storage bay stayed below the alert threshold.",
  "The transport manifest was countersigned and archived per procedure.",
];

export function normalizeNewlines(text) {
  return text.replace(/\r\n/g, "\n");
}

export function pad2(n) {
  return String(n).padStart(2, "0");
}
