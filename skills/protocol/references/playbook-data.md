# Playbook: data processing

1. Never modify the inputs. Read from the input location; write outputs to the place the brief names, or to
   `runs/<id>/scratch/<ID>/` if none is named.
2. Make the process a script, not a one-off command, so it can be re-run: put it where the brief says (default
   `scratch/<ID>/`), with a docstring that says what it reads, what it writes and how to run it.
3. Look at the data before transforming it: row counts, sample rows, obvious anomalies (missing values,
   duplicates, encodings). Record the counts.
4. Run on a small sample first, then the full set. Long runs go detached with a log file; note how to check them.
5. Validate the output against the done-when items: counts match, spot-check rows against the source, check for
   empty or malformed output. Record the checks and their results.
6. If the profile has a verify command, run it.
7. Report row counts in and out, anything dropped and why, and where the script and outputs are.

Do not install packages. Use what is already available; if something is missing, that is a blocker entry.
