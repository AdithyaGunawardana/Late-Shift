// Run the project's verify command against a branch without touching the user's working tree.
// The branch is checked out into a temporary git worktree under .late-shift/, so uncommitted files in the main
// tree neither block verification nor leak into it.
//
// Dependency folders (node_modules and the like) are not part of git, so a fresh checkout has none and every
// command fails. They are linked in from the main working tree instead. A link is a Windows junction or a symlink;
// it is removed before the worktree is, and the worktree is never deleted while a link is still in it, because
// deleting through a link would delete the real dependencies.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const TAIL_LINES = 15;
const DEFAULT_LINKS = ["node_modules"];
const NEVER_ENTER = new Set([".git", ".late-shift", "node_modules", ".next", "dist", "build", "coverage", ".expo", "target"]);

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

/** Folders called `name` in the main working tree, up to `maxDepth` levels down (monorepo packages included). */
export function findDirs(root, name, maxDepth = 3) {
  const found = [];
  (function walk(dir, depth) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const path = join(dir, e.name);
      if (e.name === name) found.push(path);
      else if (!NEVER_ENTER.has(e.name) && depth < maxDepth) walk(path, depth + 1);
    }
  })(root, 0);
  return found;
}

function linkDependencies(root, worktree, names) {
  const links = [];
  for (const name of names) {
    for (const source of findDirs(root, name)) {
      const target = join(worktree, relative(root, source));
      if (existsSync(target) || !existsSync(dirname(target))) continue;
      try {
        symlinkSync(source, target, "junction"); // "junction" needs no admin rights on Windows; ignored elsewhere
        links.push(target);
      } catch {
        /* a missing link only makes verification less useful, never unsafe */
      }
    }
  }
  return links;
}

function removeLink(link) {
  for (const remove of [unlinkSync, rmdirSync]) {
    try {
      remove(link);
      return true;
    } catch {
      /* try the next way */
    }
  }
  return false;
}

const stillThere = (path) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

function runAt(root, ref, cmd, timeoutMs, linkNames) {
  const dir = join(root, ".late-shift", `verify-${process.pid}`);
  mkdirSync(join(root, ".late-shift"), { recursive: true });
  const add = git(root, ["worktree", "add", "--detach", "--quiet", dir, ref]);
  if (!add.ok) throw new Error(`cannot check out "${ref}": ${add.out}`);
  const links = linkDependencies(root, dir, linkNames);
  try {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // lets a Node test run inside another Node test report normally
    const r = spawnSync(cmd, { cwd: dir, shell: true, encoding: "utf8", timeout: timeoutMs, env, maxBuffer: 32 * 1024 * 1024 });
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trimEnd().split("\n").slice(-TAIL_LINES).join("\n");
    return { ok: r.status === 0, timedOut: r.error?.code === "ETIMEDOUT", output, linked: links.length };
  } finally {
    for (const link of links) removeLink(link);
    const leftover = links.filter(stillThere);
    if (leftover.length > 0) {
      // Never delete a folder that still holds a link into the real dependencies.
      process.stderr.write(`late-shift: could not remove the link(s) ${leftover.join(", ")}; leaving ${dir} in place. Remove the link first, then the folder.\n`);
    } else {
      const removed = git(root, ["worktree", "remove", "--force", dir]);
      if (!removed.ok) {
        rmSync(dir, { recursive: true, force: true });
        git(root, ["worktree", "prune"]);
      }
    }
  }
}

/**
 * pass:         the command succeeds on the branch.
 * fail:         it fails on the branch, and succeeds on the base (or no base was given).
 * inconclusive: it fails on the branch but also on the base, so the failure may not be this branch's doing.
 *
 * `links` names dependency folders to link in from the main working tree (default: node_modules).
 */
export function verifyBranch({ root, branch, cmd, base = null, links = [], timeoutMs = 10 * 60 * 1000 }) {
  const names = [...new Set([...DEFAULT_LINKS, ...links])];
  const onBranch = runAt(root, branch, cmd, timeoutMs, names);
  const linked = onBranch.linked;
  if (onBranch.ok) return { result: "pass", branch, reason: `"${cmd}" succeeded`, output: onBranch.output, linked };
  const why = onBranch.timedOut ? "timed out" : "failed";
  if (base && base !== branch) {
    const onBase = runAt(root, base, cmd, timeoutMs, names);
    if (!onBase.ok) {
      return { result: "inconclusive", branch, reason: `"${cmd}" ${why}, but it also fails on ${base}`, output: onBranch.output, linked };
    }
  }
  return { result: "fail", branch, reason: `"${cmd}" ${why}`, output: onBranch.output, linked };
}
