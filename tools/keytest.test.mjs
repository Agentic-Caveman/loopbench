import { expect, test } from "bun:test";
import { createKeyTest } from "./keytest.mjs";

const up = { ctrl: false, shift: false, v: false, enter: false };
const rounds = [
  ["Ctrl+V", { ctrl: true, v: true }],
  ["Enter", { enter: true }],
  ["Ctrl+Enter", { ctrl: true, enter: true }],
  ["Shift+Enter", { shift: true, enter: true }],
];

function fixture(only) {
  let mono = 0;
  let keys = up;
  const lines = [];
  const poll = createKeyTest({
    readKeys: () => keys,
    now: () => mono,
    report(line) { lines.push(line); },
    ...(only === undefined ? {} : { only }),
  });
  return {
    lines,
    tick(at, down = {}) { mono = at; keys = { ...up, ...down }; return poll(); },
  };
}

function expectStop(line, label, detected, result) {
  const prefix = `STOP: ${label}: ${detected} detected / 20 expected`;
  expect(line?.slice(0, prefix.length)).toBe(prefix);
  expect(line).toMatch(result);
  expect(line).toMatch(/\b[1-9]\d* polls\b/);
}

test("one key test runs all four rounds and passes with 20 taps each", () => {
  const f = fixture();
  for (const [i, [label, down]] of rounds.entries()) {
    const goAt = i * 13_000 + 3_000;
    const stopAt = goAt + 10_000;
    const ready = f.lines.at(-1);
    expect(ready).toContain(`Get ready for ${label}`);
    f.tick(goAt - 1);
    expect(f.lines.at(-1)).toBe(ready);

    f.tick(goAt, down); // The GO sample is not one of the 20 taps.
    const go = f.lines.at(-1);
    expect(go).toContain(`GO: ${label} `);
    f.tick(goAt + 10);
    for (let tap = 0; tap < 20; tap++) {
      const at = goAt + 100 + tap * 500;
      f.tick(at, down);
      f.tick(at + 10);
    }
    f.tick(stopAt - 1);
    expect(f.lines.at(-1)).toBe(go);

    const stopIndex = f.lines.length;
    expect(f.tick(stopAt)).toBe(i === rounds.length - 1 ? true : null);
    expectStop(f.lines[stopIndex], label, 20, /\bPASS\b/);
  }
  expect(f.lines.at(-1)).toMatch(/^DONE\b/);
});

test("a selected round ignores a key held from countdown and reports polling on failure", () => {
  const f = fixture("ctrl-enter");
  const held = { ctrl: true, enter: true };
  expect(f.lines.at(-1)).toMatch(/^Get ready for Ctrl\+Enter\b/);
  f.tick(2_990, held);
  f.tick(3_000, held);
  expect(f.lines.at(-1)).toMatch(/^GO: Ctrl\+Enter\b/);
  f.tick(3_010, held);
  f.tick(8_000, held);
  f.tick(12_999, held);

  const stopIndex = f.lines.length;
  expect(f.tick(13_000)).toBe(false);
  expectStop(f.lines[stopIndex], "Ctrl+Enter", 0, /\bFAIL\b/);
  expect(f.lines.at(-1)).toMatch(/^DONE\b/);
  expect(f.lines.filter((line) => line.startsWith("Get ready for "))).toHaveLength(1);
});
