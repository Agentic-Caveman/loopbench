import { Buffer } from "node:buffer";

export const POLL_MS = 10;

// Classify the V/Enter down edge, not the whole chord's edge. Pressing a
// modifier after V/Enter is already down must not turn a held key into a tap.
export function createKeyEdges(readKeys) {
  let { v: vWasDown, enter: enterWasDown } = readKeys();
  return function pollEdges() {
    const { ctrl, shift, v, enter } = readKeys();
    const freshEnter = enter && !enterWasDown;
    const edges = {
      enter: freshEnter && !ctrl && !shift,
      ctrlEnter: freshEnter && ctrl && !shift,
      shiftEnter: freshEnter && shift, // includes Ctrl+Shift+Enter
      ctrlV: v && !vWasDown && ctrl,
    };
    vWasDown = v;
    enterWasDown = enter;
    return edges;
  };
}

function validWindow(window) {
  return Boolean(window && Number.isSafeInteger(window.hwnd) && window.hwnd > 0 &&
    Number.isInteger(window.pid) && window.pid > 0 && window.pid <= 0xffff_ffff);
}

export function keypressWindowVerified(startWindow) {
  const { paste, send } = startWindow ?? {};
  return validWindow(paste) && validWindow(send) &&
    paste.hwnd === send.hwnd && paste.pid === send.pid;
}

export function createArm({
  readKeys, readClipboard, readWindow, now, wallNow, promptBytes,
  windowMs, idleMs, writeStamp, onStatus = () => {},
}) {
  const pollEdges = createKeyEdges(readKeys);
  let waitingUntil = now() + idleMs;
  let armedUntil = null;
  let pasteWindow = null;
  let finished = false;

  function snapshotWindow() {
    const window = readWindow();
    return window === null ? null : { hwnd: window.hwnd, pid: window.pid, title: window.title };
  }

  function waitFrom(at, message) {
    armedUntil = null;
    pasteWindow = null;
    waitingUntil = at + idleMs;
    onStatus(message);
  }

  return {
    poll() {
      if (finished) return null;
      const edges = pollEdges();
      const at = now();

      if (armedUntil !== null && at >= armedUntil) {
        waitFrom(armedUntil, "WAITING: ARMED window expired. Clear the draft and press Ctrl+V again.");
      }
      if (armedUntil === null && at >= waitingUntil) {
        finished = true;
        throw new Error("No start recorded: timed out waiting for a verified Ctrl+V.");
      }

      // When both down edges arrive in one sample, there is no reliable order.
      // Process the paste only; an Enter must be a subsequent down edge.
      if (edges.ctrlV) {
        const clipboard = readClipboard();
        if (!Buffer.isBuffer(clipboard) || !promptBytes.equals(clipboard)) {
          const message = "WAITING: Could not verify the pasted prompt. Clear the draft, recopy the exact prompt, and press Ctrl+V again.";
          if (armedUntil !== null) waitFrom(at, message);
          else onStatus(message);
        } else if (armedUntil === null) {
          pasteWindow = snapshotWindow();
          armedUntil = at + windowMs;
          onStatus("ARMED: Press Enter or Ctrl+Enter to record the start.");
        }
        // A matching repeat paste does not move the original window or deadline.
        return null;
      }

      if (armedUntil === null || (!edges.enter && !edges.ctrlEnter)) return null;
      const startedUtc = new Date(wallNow()).toISOString();
      const stamp = {
        startedUtc,
        startSource: "keypress",
        startWindow: { paste: pasteWindow, send: snapshotWindow() },
      };
      finished = true;
      writeStamp(stamp);
      return stamp;
    },
  };
}
