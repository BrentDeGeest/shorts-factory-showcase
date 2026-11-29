import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";

const agents = readdirSync(".claude/agents").filter((name) =>
  name.endsWith(".md"),
);
assert.equal(agents.length, 8);
for (const name of agents) {
  const text = readFileSync(`.claude/agents/${name}`, "utf8");
  assert.match(
    text,
    /^---\r?\nname: [a-z-]+\r?\ndescription: .+\r?\ntools: .+\r?\nmodel: (sonnet|haiku)\r?\n---/,
  );
}
const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter(Boolean);
for (const file of files) {
  assert.doesNotMatch(
    file,
    /(^|\/)(\.env(?:\..*)?|.*\.(?:key|pem)|credentials.*\.json)$/,
  );
  const text = readFileSync(file, "utf8");
  // Construct markers to avoid this scanner matching its own source.
  for (const marker of [
    new RegExp("gh[pousr]" + "_[A-Za-z0-9]{30,}"),
    new RegExp("sk-ant" + "-[A-Za-z0-9_-]{20,}"),
    new RegExp("-----BEGIN " + "(RSA |OPENSSH )?PRIVATE KEY-----"),
  ]) {
    assert.equal(marker.test(text), false, `Secret-like content in ${file}`);
  }
  if (file.endsWith(".md")) {
    for (const [, target] of text.matchAll(/\]\(([^)]+)\)/g)) {
      if (target.includes("://") || target.startsWith("#")) continue;
      assert.ok(
        existsSync(path.resolve(path.dirname(file), target.split("#")[0])),
        `Broken link: ${file}: ${target}`,
      );
    }
  }
}
console.log(
  "Repository checks passed: eight agents, local links and secret-pattern scan.",
);
