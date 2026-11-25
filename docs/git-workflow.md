# Git Workflow

## Long-lived branches

| Branch        | Purpose                                                        | Who writes to it                          |
|---------------|----------------------------------------------------------------|-------------------------------------------|
| `main`        | Production-ready code only. Every commit is a release.         | Merges from `development` (or `hotfix/*`) |
| `development` | Integration branch. All work lands here first.                 | Merges from topic branches                |

Never commit directly to `main`. Avoid committing directly to `development`; use a topic branch.

## Topic branch naming

Format: `<type>/<short-kebab-case-name>` — lowercase, hyphens, no spaces, ideally 2-5 words.
Optionally include an issue number: `fix/42-worker-timeout`.

| Prefix      | Use for                                              | Branch from   | Merge into                 | Example                      |
|-------------|------------------------------------------------------|---------------|----------------------------|------------------------------|
| `feat/`     | New features or major capabilities                   | `development` | `development`              | `feat/strategist-agent`      |
| `fix/`      | Bug fixes                                            | `development` | `development`              | `fix/limit-policy-overflow`  |
| `hotfix/`   | Urgent production fix                                | `main`        | `main` **and** `development` | `hotfix/crash-on-startup`  |
| `refactor/` | Code restructuring, no behavior change               | `development` | `development`              | `refactor/run-mode-config`   |
| `docs/`     | Documentation only                                   | `development` | `development`              | `docs/git-workflow`          |
| `test/`     | Adding or fixing tests                               | `development` | `development`              | `test/platform-matrix`       |
| `chore/`    | Tooling, deps, config, CI, packaging                 | `development` | `development`              | `chore/gitignore-cleanup`    |
| `perf/`     | Performance improvements                             | `development` | `development`              | `perf/faster-worker-spawn`   |
| `release/`  | Release stabilization (version bump, final fixes)    | `development` | `main` **and** `development` | `release/v0.1.0`           |
| `exp/`      | Throwaway experiments / spikes (never merged as-is)  | `development` | —                          | `exp/new-manager-loop`       |

## Commit messages (Conventional Commits)

`<type>(optional-scope): <summary>` — imperative mood, ≤72 chars.
Types match the branch prefixes: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`.
Example: `feat(strategist): add run-mode selection`

## Flow

1. `git checkout development && git pull`
2. `git checkout -b feat/my-feature`
3. Commit small, focused changes.
4. Open a PR into `development`; squash-merge (keeps history linear); delete the branch.
5. When `development` is stable and production-ready: PR `development` → `main` with a **merge commit**, then tag `vX.Y.Z` (SemVer).
6. Hotfixes: branch from `main`, PR into `main`, tag a patch release, then merge `main` back into `development`.

## Recommended GitHub settings (once pushed)

- Protect `main`: require PR, no direct pushes, no force pushes.
- Protect `development`: require PR, no force pushes.
- Auto-delete head branches after merge.
