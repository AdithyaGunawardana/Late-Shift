// Run the project's verify command against a branch without touching the user's working tree.
// The branch is checked out into a temporary git worktree under .late-shift/, so uncommitted files in the main
// tree neither block verification nor leak into it. Being inside the project, tools that search parent folders
// for dependencies (Node's module resolution, for example) still find them.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const TAIL_LINES = 15;

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

function runAt(root, ref, cmd, timeoutMs) {
  const dir = join(root, ".late-shift", `verify-${process.pid}`);
  mkdirSync(join(root, ".late-shift"), { recursive: true });
  const add = git(root, ["worktree", "add", "--detach", "--quiet", dir, ref]);
  if (!add.ok) throw new Error(`cannot check out "${ref}": ${add.out}`);
  try {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // lets a Node test run inside another Node test report normally
    const r = spawnSync(cmd, { cwd: dir, shell: true, encoding: "utf8", timeout: timeoutMs, env, maxBuffer: 32 * 1024 * 1024 });
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trimEnd().split("\n").slice(-TAIL_LINES).join("\n");
    return { ok: r.status === 0, timedOut: r.error?.code === "ETIMEDOUT", output };
  } finally {
    const removed = git(root, ["worktree", "remove", "--force", dir]);
    if (!removed.ok) {
      rmSync(dir, { recursive: true, force: true });
      git(root, ["worktree", "prune"]);
    }
  }
}

/**
 * pass:         the command succeeds on the branch.
 * fail:         it fails on the branch, and succeeds on the base (or no base was given).
 * inconclusive: it fails on the branch but also on the base, so the failure may not be this branch's doing.
 */
export function verifyBranch({ root, branch, cmd, base = null, timeoutMs = 10 * 60 * 1000 }) {
  const onBranch = runAt(root, branch, cmd, timeoutMs);
  if (onBranch.ok) return { result: "pass", branch, reason: `"${cmd}" succeeded`, output: onBranch.output };
  const why = onBranch.timedOut ? "timed out" : "failed";
  if (base && base !== branch) {
    const onBase = runAt(root, base, cmd, timeoutMs);
    if (!onBase.ok) {
      return { result: "inconclusive", branch, reason: `"${cmd}" ${why}, but it also fails on ${base}`, output: onBranch.output };
    }
  }
  return { result: "fail", branch, reason: `"${cmd}" ${why}`, output: onBranch.output };
}
