import { rmSync } from "node:fs";

/** Deletes a file or folder. On Windows a scanner can hold a new folder for a moment, and rmSync does not wait for that. */
export function remove(path, tries = 40) {
  for (let n = 1; ; n++) {
    try {
      return rmSync(path, { recursive: true, force: true });
    } catch (error) {
      if (n === tries || !["EBUSY", "EPERM", "ENOTEMPTY"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}
