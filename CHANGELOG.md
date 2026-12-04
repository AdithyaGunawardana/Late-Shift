# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.1] - 2026-12-04

Fixes from the first real overnight runs (see `docs/platform-tests.md`).

### Changed

- The start, status, deadline and stop skills can be loaded from plain requests, so a run can no longer skip the
  kickoff, the heartbeat and the start confirmation.
- The kickoff checks the environment with the new `late-shift doctor`: usage data, Claude Code's wait-and-continue
  setting, and where it is running. It says plainly what "pause and resume" needs.
- Publishing (push, pull request) is no longer part of "done". A denied push leaves a finished task done, and the
  report lists the branches that are not pushed with the commands.
- Estimate-drift re-plans only happen when the queue could run dry before the deadline.

### Added

- `late-shift recover` and a STALLED state: a task cut off mid-work (usage limit, closed session) goes back to the
  front of the queue instead of blocking the run forever.
- A draft report that refreshes after every status change, including the unpushed branches. A run that is cut off
  still leaves a report.
- `late-shift verify` links `node_modules` (and `--link` folders) into its temporary checkout, so projects with
  dependencies outside git get real results.
- Wake-up and limit-failure procedures for the dispatcher.

## [0.1.0] - 2026-11-28

First release: strategist, manager and worker agents; the protocol skill; `/late-shift:start`, `status`, `deadline`
and `stop`; the CLI (clock, queue, usage forecast, verification in a temporary worktree); run modes; remembered
settings; morning report.
