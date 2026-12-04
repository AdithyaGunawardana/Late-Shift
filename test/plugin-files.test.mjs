// Guards against silent plugin breakage: a frontmatter line that is not valid YAML makes Claude Code drop
// every field of that file at runtime (the agent loses its model and tools, the skill loses its description).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function frontmatter(file) {
  const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, `${file}: missing frontmatter`);
  const fields = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    assert.ok(kv, `${file}: cannot read frontmatter line "${line}"`);
    const [, key, value] = kv;
    // A plain (unquoted) YAML scalar may not contain ": " or " #".
    if (value && !/^["'[{]/.test(value)) {
      assert.ok(!/: /.test(value) && !/ #/.test(value), `${file}: quote the value of "${key}" (it contains ": " or " #")`);
    }
    if (value.startsWith('"')) assert.ok(value.endsWith('"') && value.length > 1, `${file}: unterminated quote in "${key}"`);
    fields[key] = value;
  }
  return fields;
}

const agentFiles = readdirSync(join(root, "agents")).filter((f) => f.endsWith(".md")).map((f) => join(root, "agents", f));
const skillFiles = readdirSync(join(root, "skills"), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => join(root, "skills", e.name, "SKILL.md"))
  .filter((f) => existsSync(f));

test("there are 3 agents and at least 5 skills", () => {
  assert.equal(agentFiles.length, 3);
  assert.ok(skillFiles.length >= 5);
});

for (const f of agentFiles) {
  test(`agent frontmatter parses: ${f.split(/[\\/]/).pop()}`, () => {
    const fm = frontmatter(f);
    for (const key of ["name", "description", "model", "tools"]) assert.ok(fm[key], `${f}: missing ${key}`);
    assert.ok(["haiku", "sonnet", "opus"].includes(fm.model), `${f}: unexpected model ${fm.model}`);
  });
}

for (const f of skillFiles) {
  test(`skill frontmatter parses: ${f.split(/[\\/]/).slice(-2, -1)[0]}`, () => {
    const fm = frontmatter(f);
    for (const key of ["name", "description"]) assert.ok(fm[key], `${f}: missing ${key}`);
  });
}

test("every file the skills and agents tell the reader to open exists", () => {
  const refs = join(root, "skills", "protocol", "references");
  for (const name of ["agenda", "brief", "limits", "profile", "report", "playbook-code", "playbook-research", "playbook-data", "playbook-writing"]) {
    assert.ok(existsSync(join(refs, `${name}.md`)), `missing references/${name}.md`);
  }
  assert.ok(existsSync(join(root, "bin", "late-shift.mjs")));
  assert.ok(existsSync(join(root, "statusline", "usage-tap.mjs")));
});

test("the run skills can be started from plain words, so the kickoff cannot be bypassed", () => {
  for (const name of ["start", "status", "deadline", "stop"]) {
    const fm = frontmatter(join(root, "skills", name, "SKILL.md"));
    assert.ok(!("disable-model-invocation" in fm), name + ": Claude must be able to load it from a plain request");
  }
  const start = frontmatter(join(root, "skills", "start", "SKILL.md"));
  assert.match(start.description, /while they are away|asleep/i);
});
