#!/usr/bin/env node
import { main } from "../lib/cli.mjs";

try {
  main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`late-shift: ${e.message}\n`);
  process.exitCode = e.usage ? 2 : 1;
}
