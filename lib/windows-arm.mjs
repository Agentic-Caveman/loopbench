import { Buffer } from "node:buffer";

const ffi = process.platform === "win32" ? await import("bun:ffi") : null;
const CF_UNICODETEXT = 13;
const GMEM_MOVEABLE = 0x0002;
const WS_POPUP = 0x8000_0000;
const MAX_CLIPBOARD_BYTES = 8 * 1024 * 1024; // UTF-16LE, including its terminator
const TITLE_CHARS = 1024;

export function openWindowsArm() {
  if (!ffi) throw new Error("The Windows arm adapter is only available on Windows.");
  const { dlopen, ptr, toArrayBuffer } = ffi;
  const user32 = dlopen("user32.dll", {
    GetAsyncKeyState: { args: ["i32"], returns: "i16" },
    GetForegroundWindow: { args: [], returns: "ptr" },
    GetWindowThreadProcessId: { args: ["ptr", "ptr"], returns: "u32" },
    GetWindowTextW: { args: ["ptr", "ptr", "i32"], returns: "i32" },
    CreateWindowExW: {
      args: ["u32", "ptr", "ptr", "u32", "i32", "i32", "i32", "i32", "ptr", "ptr", "ptr", "ptr"],
      returns: "ptr",
    },
    DestroyWindow: { args: ["ptr"], returns: "i32" },
    OpenClipboard: { args: ["ptr"], returns: "i32" },
    CloseClipboard: { args: [], returns: "i32" },
    GetClipboardData: { args: ["u32"], returns: "ptr" },
    EmptyClipboard: { args: [], returns: "i32" },
    SetClipboardData: { args: ["u32", "ptr"], returns: "ptr" },
  });
  const user = user32.symbols;
  let kernel32;
  try {
    kernel32 = dlopen("kernel32.dll", {
      GetModuleHandleW: { args: ["ptr"], returns: "ptr" },
      // Bun on Windows is 64-bit, so SIZE_T is u64.
      GlobalAlloc: { args: ["u32", "u64"], returns: "ptr" },
      GlobalSize: { args: ["ptr"], returns: "u64" },
      GlobalLock: { args: ["ptr"], returns: "ptr" },
      GlobalUnlock: { args: ["ptr"], returns: "i32" },
      GlobalFree: { args: ["ptr"], returns: "ptr" },
    });
  } catch (error) {
    try {
      kernel32?.close();
    } finally {
      user32.close();
    }
    throw error;
  }
  const kernel = kernel32.symbols;
  const titleBuffer = Buffer.alloc(TITLE_CHARS * 2);
  const pidBuffer = Buffer.alloc(4);

  let closed = false;
  function requireOpen() {
    if (closed) throw new Error("The Windows arm adapter is closed.");
  }

  function readKeys() {
    requireOpen();
    const down = (vk) => (user.GetAsyncKeyState(vk) & 0x8000) !== 0;
    return { ctrl: down(0x11), shift: down(0x10), v: down(0x56), enter: down(0x0d) };
  }

  function readClipboard() {
    requireOpen();
    if (!user.OpenClipboard(null)) return null;
    try {
      const handle = user.GetClipboardData(CF_UNICODETEXT);
      if (!handle) return null;
      // Scan at most the allocation size and our text cap, even if the data is
      // malformed and has no aligned UTF-16 NUL. Never free a clipboard handle.
      const size = kernel.GlobalSize(handle);
      const length = size > MAX_CLIPBOARD_BYTES ? MAX_CLIPBOARD_BYTES : Number(size);
      if (length < 2) return null;
      const address = kernel.GlobalLock(handle);
      if (!address) return null;
      try {
        const data = Buffer.from(toArrayBuffer(address, 0, length));
        for (let end = 0; end + 1 < length; end += 2) {
          if (data[end] !== 0 || data[end + 1] !== 0) continue;
          const text = data.toString("utf16le", 0, end);
          const bytes = Buffer.from(text, "utf8");
          // Compare to the original code units so even a lossy decode cannot
          // turn malformed UTF-16 into apparently valid replacement text.
          const roundTrip = Buffer.from(bytes.toString("utf8"), "utf16le");
          return roundTrip.equals(data.subarray(0, end)) ? bytes : null;
        }
        return null;
      } finally {
        kernel.GlobalUnlock(handle);
      }
    } finally {
      user.CloseClipboard();
    }
  }

  function readWindow() {
    requireOpen();
    const hwnd = user.GetForegroundWindow();
    if (!hwnd || !user.GetWindowThreadProcessId(hwnd, ptr(pidBuffer))) return null;
    const pid = pidBuffer.readUInt32LE(0);
    if (!pid) return null;
    const length = user.GetWindowTextW(hwnd, ptr(titleBuffer), TITLE_CHARS);
    return { hwnd, pid, title: titleBuffer.toString("utf16le", 0, length * 2) };
  }

  function writeClipboard(bytes) {
    requireOpen();
    if (!Buffer.isBuffer(bytes)) throw new TypeError("Clipboard prompt must be a Buffer.");
    const text = bytes.toString("utf8");
    // Buffer decoding keeps a UTF-8 BOM and does not normalize newlines.
    if (!Buffer.from(text, "utf8").equals(bytes) || text.includes("\0")) {
      throw new Error("Clipboard prompt must be valid UTF-8 without embedded NULs.");
    }
    if (text.length * 2 + 2 > MAX_CLIPBOARD_BYTES) throw new Error("Clipboard prompt is too large.");
    const encoded = Buffer.from(text + "\0", "utf16le");
    const handle = kernel.GlobalAlloc(GMEM_MOVEABLE | 0x0040 /* GMEM_ZEROINIT */, BigInt(encoded.length));
    if (!handle) throw new Error("GlobalAlloc failed for the clipboard prompt.");
    let transferred = false;
    let owner;
    try {
      const address = kernel.GlobalLock(handle);
      if (!address) throw new Error("GlobalLock failed for the clipboard prompt.");
      try {
        encoded.copy(Buffer.from(toArrayBuffer(address, 0, encoded.length)));
      } finally {
        kernel.GlobalUnlock(handle);
      }
      // EmptyClipboard needs a real owner before SetClipboardData. Publish
      // eagerly and destroy the temporary window before returning, so we
      // need not service clipboard-owner window messages while polling keys.
      const windowClass = Buffer.from("STATIC\0", "utf16le");
      owner = user.CreateWindowExW(0, ptr(windowClass), null, WS_POPUP, 0, 0, 0, 0,
        null, null, kernel.GetModuleHandleW(null), null);
      if (!owner) throw new Error("Could not create the hidden Win32 clipboard owner window.");
      if (!user.OpenClipboard(owner)) throw new Error("OpenClipboard failed; the clipboard may be busy.");
      try {
        if (!user.EmptyClipboard()) throw new Error("EmptyClipboard failed.");
        if (!user.SetClipboardData(CF_UNICODETEXT, handle)) throw new Error("SetClipboardData failed.");
        transferred = true; // Windows owns the allocation from here on.
      } finally {
        user.CloseClipboard();
      }
    } finally {
      try {
        if (owner) user.DestroyWindow(owner);
      } finally {
        if (!transferred) kernel.GlobalFree(handle);
      }
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    try {
      kernel32.close();
    } finally {
      user32.close();
    }
  }

  return { readKeys, readClipboard, readWindow, writeClipboard, close };
}
