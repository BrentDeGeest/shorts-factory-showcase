import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { load } from "js-yaml";

const manifest = JSON.parse(await readFile("package.json", "utf8"));
const info = load(await readFile(".release/latest.yml", "utf8"));
const name = `Shorts-Factory-Setup-${manifest.version}.exe`;
assert.equal(info.version, manifest.version);
assert.equal(info.path, name);
assert.equal(info.files.length, 1);
assert.equal(info.files[0].url, name);
assert.equal(
  info.files[0].size,
  (await stat(path.join(".release", name))).size,
);
const sha512 = createHash("sha512");
const sha256 = createHash("sha256");
for await (const chunk of createReadStream(path.join(".release", name))) {
  sha512.update(chunk);
  sha256.update(chunk);
}
const checksum = sha512.digest("base64");
assert.equal(info.sha512, checksum);
assert.equal(info.files[0].sha512, checksum);
const feed = load(
  await readFile(
    ".desktop-build/Shorts Factory/resources/app-update.yml",
    "utf8",
  ),
);
assert.deepEqual(
  {
    provider: feed.provider,
    owner: feed.owner,
    repo: feed.repo,
    private: feed.private,
  },
  {
    provider: "github",
    owner: "BrentDeGeest",
    repo: "shorts-factory",
    private: true,
  },
);
assert.equal("token" in feed, false);
assert.ok((await stat(path.join(".release", name + ".blockmap"))).size > 0);
const lines = [`${sha256.digest("hex")}  ${name}`];
for (const file of ["latest.yml", name + ".blockmap"])
  lines.push(
    `${createHash("sha256")
      .update(await readFile(path.join(".release", file)))
      .digest("hex")}  ${file}`,
  );
await writeFile(".release/SHA256SUMS.txt", lines.join("\n") + "\n");
console.log(
  "Release verified: version, installer size/SHA-512, private feed, blockmap, and SHA256SUMS.",
);
