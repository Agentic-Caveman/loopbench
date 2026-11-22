import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Snapshot names and metadata, including directories (for creates/deletes).
// Do not follow symlinks or junctions out of the benchmark workspace.
export function workspaceSnapshot(root) {
  const entries = [];
  function walk(rel) {
    const path = join(root, rel);
    const s = lstatSync(path, { throwIfNoEntry: false });
    if (!s) return;
    entries.push([rel, s.mode, s.size, s.ino, s.mtimeMs, s.ctimeMs]);
    if (!s.isDirectory()) return;
    let names;
    try { names = readdirSync(path).sort(); }
    catch (e) {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return; // raced a workspace edit
      throw e;
    }
    for (const name of names) walk(join(rel, name));
  }
  walk("");
  return JSON.stringify(entries);
}

export async function waitForCompletion({ snapshot, finalExists, now, sleep, idleMs, finalArtifact,
  quietMs = 5000, pollMs = 250 }) {
  let lastChange = now();
  let previous = snapshot();
  let finalSince = null;
  for (;;) {
    // Give the final artifact its own quiet period even if it appears between
    // a scan and this existence check.
    const current = snapshot();
    const exists = finalExists();
    const time = now();
    if (current !== previous) {
      previous = current;
      lastChange = time;
    }
    if (exists) {
      finalSince ??= time;
      if (time - Math.max(lastChange, finalSince) >= quietMs) return;
    } else {
      finalSince = null;
    }
    if (time - lastChange >= idleMs) {
      throw new Error(`workspace idle timeout waiting for ${finalArtifact} and workspace quiet; start was recorded, no score was written`);
    }
    await sleep(pollMs);
  }
}
