# Project profile (`.claude/late-shift.md`)

The profile tells every role what to work on and how, for this project. It carries the project knowledge the
protocol deliberately lacks. Agents treat it as binding.

## Template

```markdown
# Late-Shift profile

## Task sources
- Backlog: .late-shift/backlog.md
- Also read: <TODO file, issue list, roadmap, "none">

## Definition of done
- Verify command: `<command that must pass, e.g. npm test>`   (or "evidence cited" for research and writing)
- Also required: <lint, build, docs updated, "none">

## Tracking files to update when a task finishes
- <e.g. TASKS.md status, CHANGELOG.md, docs/notes.md, "none">

## Git
- Mode: git | shadow | none        (shadow = private repo in .late-shift/shadow.git; none = changelog only)
- Protected branch: main
- Integration branch: development
- Branch names: <type>/<short-kebab-name>          (types: feat, fix, refactor, docs, test, chore, perf)
- Commit messages: <Conventional Commits | "[id] summary" | ...>
- Commit attribution: <"the committing agent's own session line" (default) or "none">   (never write a model name here)
- When a task is done: leave-branch | merge-local
- Publishing (push, pull requests): the user does it. Unattended runs are normally denied `git push` and
  `gh pr create`; the report lists the branches and the push commands. (Change this only if a permission rule allows
  pushes.)

## Allowed and forbidden
- Forbidden: <installs, global config, deleting data, network uploads, ...>
- Known to be denied here: <commands the permission system blocks, so agents avoid them>

## Tooling notes and pitfalls
- <how to run things, quirks, what not to touch>

## Defaults
- Default deadline: <HH:MM or "ask">
```

Run settings (limit policy, notifications and so on) are not part of the profile. The CLI remembers what the user
confirmed last time.

`leave-branch` keeps finished work on its own branch for the user to review; `merge-local` merges the branch
into the integration branch with the project's merge style. Default to `leave-branch` when unsure.

## Bootstrap interview (kickoff, no profile exists)

Ask at most six questions in one batch, with the detected value as the recommended option where there is one:

1. How should finished work be verified? (the detected test or build script, "evidence cited", or other)
2. Where do tasks come from besides the request? (detected TODO or issue files, "just the request")
3. What must agents never do here? (default: installs, global config, deleting data, uploads)
4. Which files must be updated when a task finishes? (default: none)
5. When a task is done: leave the branch for review, or merge it locally? (default: leave). Publishing stays with
   the user unless they say a permission rule allows pushes and pull requests.
6. Anything agents must know? (quirks, commands that are denied, folders to avoid)

Detect, then show for confirmation instead of asking: the git mode (is it a repo; if not, offer `shadow`), the
protected and integration branches (`git branch -a`, `docs/git-workflow.md`, `CONTRIBUTING.md`, `CLAUDE.md`),
the commit style (`git log -20`), and the test, build and lint scripts (`package.json`, `Makefile`, `pyproject.toml`,
`Cargo.toml`, and so on).

Approving an action in the interview does not grant the tool permission to do it. Anything that will prompt (an
install, a download) must be run during kickoff, or allowed by a permission rule, as the `start` skill describes.

Write the file, show the user its path, and add `.late-shift/` and `LATE_SHIFT_REPORT.md` to `.gitignore` (with the
user's approval, since it edits a tracked file).
