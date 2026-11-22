import { expect, test } from "bun:test";
import { waitForCompletion } from "./arm-completion.mjs";

function fixture({ at, changes = [], idleMs = 6000 }) {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms) => { time += ms; },
    snapshot: () => String(changes.filter((change) => time >= change).length),
    finalExists: () => time >= at,
    finalArtifact: "answer.json",
    idleMs,
  };
}

test("completion requires the final artifact and five quiet seconds after the last workspace change", async () => {
  const io = fixture({ at: 1000, changes: [1000, 3000] });
  await waitForCompletion(io);
  expect(io.now()).toBe(8000);
});

test("completion inactivity timeout resets on workspace activity and says the start was recorded", async () => {
  const io = fixture({ at: Infinity, changes: [500, 2500], idleMs: 3000 });
  await expect(waitForCompletion(io)).rejects.toThrow(/idle timeout waiting for answer\.json.*start was recorded, no score/);
  expect(io.now()).toBe(5500);
});
