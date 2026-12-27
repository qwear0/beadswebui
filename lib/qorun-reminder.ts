import "server-only";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

// A missing projection is unknown, never a zero or an instruction to reset.
export async function qorunReminder(): Promise<{ due: number | null } | null> {
  const root = process.env.QORUN_HOME || join(homedir(), ".local/state/qorun");
  if (!isAbsolute(root)) return null;
  const file = join(root, "improve/reminder.json");
  try {
    if (await realpath(file) !== file) return null;
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 || (stat.mode & 0o077)) return null;
      const value = JSON.parse(await handle.readFile("utf8"));
      if (value?.version !== 1 || !(value.due === null || (Number.isSafeInteger(value.due) && value.due > 0))) return null;
      return { due: value.due };
    } finally { await handle.close(); }
  } catch { return null; } // Unavailable; never send filesystem diagnostics to the browser.
}
