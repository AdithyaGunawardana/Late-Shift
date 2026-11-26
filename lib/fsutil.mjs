import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** Write via a temp file so a reader never sees half a file. */
export function writeFileAtomic(path, text) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function readJson(path, fallback = null) {
  if (!existsSync(path)) return fallback;
  // Windows PowerShell writes a byte-order mark with its UTF-8 files, which JSON.parse rejects.
  return JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
}

export function writeJson(path, data) {
  writeFileAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
}
