import { expect, test } from "bun:test";
import { cohortIdentity, isComparableTiming } from "./common.mjs";

const fixture = {
  task: "relay-ledger", loopbench: "1.2.0", seed: "7", size: "m",
  model: "my-model", completed: true, timing: { wallSeconds: 10 },
  flags: { usedStartStamp: true, scriptedBurst: false, inputsModified: 0, metaModifiedAfterStart: false },
};

test("cohorts isolate size, model, version, and seed", () => {
  const original = cohortIdentity(fixture);
  for (const change of [
    { size: "s" }, { model: "other-model" }, { loopbench: "1.0.0" },
    { seed: "8" }, { task: "patch-parade" },
  ]) expect(cohortIdentity({ ...fixture, ...change })).not.toBe(original);
  expect(cohortIdentity({ ...fixture, size: undefined })).toBe(original);
  expect(cohortIdentity({ ...fixture, seed: 7 })).toBe(original);
});

test("only integrity-clean, post-start completed runs participate in speed ranking", () => {
  expect(isComparableTiming(fixture)).toBe(true);
  for (const flags of [
    { usedStartStamp: false }, { metaModifiedAfterStart: true },
    { scriptedBurst: true }, { inputsModified: 1 }, { startUnverified: true },
  ]) expect(isComparableTiming({ ...fixture, flags: { ...fixture.flags, ...flags } })).toBe(false);
  for (const wallSeconds of [0, -1, null, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(isComparableTiming({ ...fixture, timing: { wallSeconds } })).toBe(false);
  }
  expect(isComparableTiming({ ...fixture, completed: false })).toBe(false);
  expect(isComparableTiming({ ...fixture, flags: undefined })).toBe(false);
});
