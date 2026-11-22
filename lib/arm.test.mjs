import { Buffer } from "node:buffer";
import { expect, test } from "bun:test";
import { createArm, createKeyEdges, keypressWindowVerified } from "./arm.mjs";

const up = { ctrl: false, shift: false, v: false, enter: false };
const paste = { ctrl: true, v: true };
const send = { enter: true };
const prompt = Buffer.from("\uFEFFfirst\r\nsecond\n");
const target = { hwnd: 622, pid: 31, title: "Draft" };
const epoch = Date.UTC(2026, 0, 1);

function fixture({ initialKeys = {}, windowMs = 50, idleMs = 100 } = {}) {
  let mono = 0;
  let wall = epoch;
  let keys = { ...up, ...initialKeys };
  let clipboard = Buffer.from(prompt);
  let window = target;
  const calls = [];
  const stamps = [];
  const statuses = [];
  const arm = createArm({
    readKeys() { calls.push("keys"); return keys; },
    readClipboard() { calls.push("clipboard"); return clipboard; },
    readWindow() { calls.push("window"); wall += 250; return window; },
    now: () => mono,
    wallNow() { calls.push("wall"); return wall; },
    promptBytes: prompt,
    windowMs,
    idleMs,
    writeStamp(stamp) { calls.push("stamp"); stamps.push(stamp); },
    onStatus(status) { statuses.push(status); },
  });
  return {
    calls, stamps, statuses,
    setClipboard(value) { clipboard = value; },
    setWindow(value) { window = value; },
    setWall(value) { wall = value; },
    tick(at, down = {}) { mono = at; keys = { ...up, ...down }; return arm.poll(); },
  };
}

test("held keys and late modifiers are not taps; a co-sampled Enter cannot stamp", () => {
  const f = fixture({ initialKeys: { ...paste, ...send } });
  expect(f.calls).toEqual(["keys"]); // primed at construction
  expect(f.tick(1, { ...paste, ...send })).toBeNull();
  f.tick(2, { v: true, enter: true });
  f.tick(3, { ...paste, ...send });
  expect(f.calls).not.toContain("clipboard");
  f.tick(4, { ctrl: true });
  expect(f.tick(5, { ...paste, ...send })).toBeNull();
  expect(f.statuses).toEqual([expect.stringMatching(/^ARMED:/)]);
  expect(f.tick(6, send)).toBeNull();
  f.tick(7);
  expect(f.tick(8, send)?.startSource).toBe("keypress");
});

test("only byte-identical clipboard contents arm; plain V and waiting Enter do not", () => {
  const f = fixture();
  f.tick(1, { v: true });
  f.tick(2, send);
  expect(f.calls).not.toContain("clipboard");
  const mismatches = [null, Buffer.from("first\r\nsecond\n"), Buffer.from("\uFEFFfirst\nsecond\n")];
  mismatches.forEach((clipboard, i) => {
    f.setClipboard(clipboard);
    f.tick(3 + i * 3, paste);
    f.tick(4 + i * 3, send);
    f.tick(5 + i * 3);
  });
  expect(f.calls).not.toContain("window");
  expect(f.statuses).toEqual(mismatches.map(() => expect.stringMatching(/^WAITING:/)));
  f.setClipboard(Buffer.from(prompt));
  f.tick(12, paste);
  expect(f.statuses.at(-1)).toMatch(/^ARMED:/);
  expect(f.stamps).toEqual([]);
});

test("captures UTC before send window lookup, ignores any Shift+Enter and stamps only once", () => {
  const f = fixture();
  f.tick(1, paste);
  f.tick(2, { ...send, shift: true });
  f.tick(3);
  f.tick(4, { ...send, shift: true, ctrl: true });
  f.tick(5, { ...send, ctrl: true }); // releasing Shift while Enter stays held
  expect(f.stamps).toEqual([]);
  expect(f.calls).not.toContain("wall");
  f.tick(6, { ctrl: true });
  const sent = { ...target, title: "Conversation" };
  f.setWindow(sent);
  f.setWall(epoch + 42);
  const stamp = f.tick(7, { ...send, ctrl: true });
  expect(f.calls.slice(-3)).toEqual(["wall", "window", "stamp"]);
  expect(stamp).toEqual({
    startedUtc: new Date(epoch + 42).toISOString(),
    startSource: "keypress",
    startWindow: { paste: target, send: sent },
  });
  expect(f.stamps).toEqual([stamp]);
  const n = f.calls.length;
  expect(f.tick(8, paste)).toBeNull();
  expect(f.tick(1000, send)).toBeNull();
  expect(f.calls).toHaveLength(n);
});

test("a later unverified Ctrl+V disarms and starts a fresh waiting phase", () => {
  const f = fixture();
  f.tick(80, paste);
  f.tick(81);
  f.setClipboard(Buffer.from("other"));
  f.tick(90, paste);
  expect(f.statuses.at(-1)).toMatch(/^WAITING:.*Clear the draft.*Ctrl\+V/);
  expect(f.tick(91, send)).toBeNull();
  f.setClipboard(prompt);
  const second = { hwnd: 6, pid: 3, title: "New draft" };
  f.setWindow(second);
  f.tick(180, paste);
  const stamp = f.tick(181, send);
  expect(stamp?.startWindow).toEqual({ paste: second, send: second });
});

test("a matching repeat paste neither re-arms nor changes the original foreground snapshot", () => {
  const f = fixture();
  f.tick(10, paste);
  f.tick(11);
  const second = { hwnd: 6, pid: 3, title: "New draft" };
  f.setWindow(second);
  f.tick(58, paste);
  expect(f.statuses).toHaveLength(1);
  const stamp = f.tick(59, send);
  expect(stamp?.startWindow).toEqual({ paste: target, send: second });
  expect(keypressWindowVerified(stamp?.startWindow)).toBe(false);
});

test("expiry rejects Enter at the deadline and allows a fresh paste in the next waiting phase", () => {
  const f = fixture();
  f.tick(10, paste);
  f.tick(11);
  f.tick(59, paste);
  expect(f.tick(60, send)).toBeNull();
  expect(f.statuses.at(-1)).toMatch(/^WAITING:.*expired/);
  f.tick(159, paste);
  expect(f.statuses.at(-1)).toMatch(/^ARMED:/);
  expect(f.tick(208, send)?.startSource).toBe("keypress");
});

test("waiting times out even with unverified pastes or late expiry observation", () => {
  const idle = fixture();
  idle.setClipboard(null);
  idle.tick(99, paste);
  expect(() => idle.tick(100, send)).toThrow(/no start recorded/i);
  expect(idle.stamps).toEqual([]);
  const n = idle.calls.length;
  expect(idle.tick(101, paste)).toBeNull();
  expect(idle.calls).toHaveLength(n);

  const previouslyArmed = fixture();
  previouslyArmed.tick(10, paste);
  previouslyArmed.tick(120);
  expect(previouslyArmed.statuses.at(-1)).toMatch(/^WAITING:.*expired/);
  expect(() => previouslyArmed.tick(160, paste)).toThrow(/no start recorded/i);
  expect(previouslyArmed.stamps).toEqual([]);
});

test("missing foreground evidence does not block a stamp but cannot verify it", () => {
  const f = fixture();
  f.setWindow(null);
  f.tick(1, paste);
  f.setWindow(target);
  const stamp = f.tick(2, send);
  expect(stamp?.startWindow).toEqual({ paste: null, send: target });
  expect(keypressWindowVerified(stamp?.startWindow)).toBe(false);
});

test("window verification requires equal valid HWND and PID, not equal titles", () => {
  expect(keypressWindowVerified({ paste: target, send: { ...target, title: "Changed" } })).toBe(true);
  expect(keypressWindowVerified({ paste: target, send: { hwnd: target.hwnd, pid: target.pid } })).toBe(true);
  for (const sendWindow of [null, {}, { ...target, pid: target.pid + 1 }, { ...target, hwnd: target.hwnd + 1 }]) {
    expect(keypressWindowVerified({ paste: target, send: sendWindow })).toBe(false);
  }
  for (const invalid of [
    { ...target, hwnd: 0 }, { ...target, hwnd: "622" }, { ...target, hwnd: Infinity },
    { ...target, pid: 0 }, { ...target, pid: "31" }, { ...target, pid: 0x1_0000_0000 },
  ]) {
    expect(keypressWindowVerified({ paste: invalid, send: invalid })).toBe(false);
  }
  expect(keypressWindowVerified()).toBe(false);
});

test("the shared detector reports mutually exclusive Enter variants and one Ctrl+V per tap", () => {
  let keys = up;
  const readEdges = createKeyEdges(() => keys);
  for (const [down, edge] of [
    [send, "enter"], [{ ...send, ctrl: true }, "ctrlEnter"], [{ ...send, shift: true }, "shiftEnter"],
    [{ ...send, shift: true, ctrl: true }, "shiftEnter"], [paste, "ctrlV"],
  ]) {
    keys = { ...up, ...down };
    expect(Object.entries(readEdges()).filter(([, value]) => value).map(([name]) => name)).toEqual([edge]);
    expect(Object.values(readEdges()).some(Boolean)).toBe(false);
    keys = up;
    expect(Object.values(readEdges()).some(Boolean)).toBe(false);
  }
});
