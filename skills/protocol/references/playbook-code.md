# Playbook: code

1. Read the profile's Git and Definition of done sections.
2. Start from a clean state: `git status`. If the tree is dirty, record it in the result and never discard or
   stash someone's changes; work on a new branch anyway.
3. Create the task branch from the brief's **Base branch** with the profile's naming (reuse it when the brief says
   "continue from").
4. Understand before changing: read the files in Inputs, find the existing patterns, and follow them.
5. Write or update a test first when the brief's done-when is behavioral. A test that fails for the right reason
   comes before the change that fixes it.
6. Make the smallest change that meets every done-when item. No unrelated refactors, renames or formatting.
7. Run the profile's verify command. Fix failures that your change caused; note failures that were already there
   (confirm by running on the base branch) and do not hide them. A failure that already exists on the base does not
   make your task unfinished: tick the item as "no new failures" with the evidence.
8. Update the profile's tracking files.
9. Commit in small focused commits using the profile's message style. For attribution use the line your own session
   gives you (it names the model that did the work), unless the profile says `none`.
10. If the profile says `merge-local` and every done-when item passed, merge into the integration branch with the
    profile's merge style and delete the task branch. Otherwise leave the branch and say so in the result.
11. Never push unless the brief says a permission rule allows it, and never touch the protected branch. A denied push
    or PR is not a failure of your task: leave the commits on the branch and write "unpublished: push pending".

Dependencies: do not install any. If the task needs one that is missing, that is a blocker entry.
Debugging for more than about 30 minutes without progress: stop, write what you tried and what to try next, and
return `partial`.
