// Local delivery only. No paid CI, embedded credentials or protection bypass.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import semver from "semver";

const repo = "BrentDeGeest/shorts-factory";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" }).trim();
const api = (endpoint) => JSON.parse(gh("api", `repos/${repo}/${endpoint}`));
function clean() {
  assert.equal(git("status", "--porcelain"), "", "Commit changes before shipping.");
}
// Every check that ran for this exact commit, recorded in the pull request.
const ran = [];
function task(name, env = {}) {
  const started = Date.now();
  // Invoke npm through Node directly: Windows .cmd needs a shell otherwise.
  const result = spawnSync(process.execPath, [process.env.npm_execpath, "run", name], {
    stdio: "inherit", env: { ...process.env, ...env },
  });
  assert.equal(result.status, 0, `${name} failed; nothing further will be delivered.`);
  ran.push({ name, seconds: Math.round((Date.now() - started) / 1000) });
}

assert.ok(process.env.npm_execpath, "Use npm run ship.");
assert.equal(process.platform, "win32", "Windows installer delivery requires Windows.");
clean();
const branch = git("branch", "--show-current");
assert.ok(branch && branch !== "main", "Ship from a feature branch.");
assert.match(git("remote", "get-url", "origin"), /^(?:https:\/\/github\.com\/|git@github\.com:)BrentDeGeest\/shorts-factory(?:\.git)?$/i);
assert.equal(JSON.parse(gh("api", `repos/${repo}`)).private, true, "Downloads must stay private.");
const manifest = JSON.parse(await readFile("package.json", "utf8"));
const version = manifest.version;
assert.equal(semver.valid(version), version);
assert.equal(semver.prerelease(version), null);
assert.equal(JSON.parse(await readFile("desktop/package.json", "utf8")).version, version);
const tag = `v${version}`;
const notes = `docs/releases/${tag}.md`;
await readFile(notes, "utf8");
// A failed/partial delivery is inspected explicitly, never overwritten on retry.
const releases = api("releases?per_page=100");
assert.ok(!releases.some(item => item.tag_name === tag), "Version already exists, including drafts.");
const published = releases.filter(item => !item.draft && !item.prerelease && semver.valid(item.tag_name.replace(/^v/, "")));
assert.ok(published.every(item => semver.gt(version, item.tag_name.replace(/^v/, ""))), "Use a higher version.");
git("fetch", "origin", "main", "--tags");
assert.equal(git("tag", "--list", tag), "", "Tag already exists.");
git("merge-base", "--is-ancestor", "origin/main", "HEAD");
const head = git("rev-parse", "HEAD");
const tree = git("rev-parse", "HEAD^{tree}");
const base = git("rev-parse", "origin/main");

// The whole gate, in the documented order. Any failure stops here: nothing is pushed, merged or published.
task("verify");
task("test:web", { BROWSER_CHANNEL: process.env.BROWSER_CHANNEL || "chrome" });
task("test:clip-memory");
task("release:build");
task("test:clip-browser");
task("test:shorts-media");
task("test:shorts-ui");
task("test:desktop");
if (process.env.SHORTS_FACTORY_CHAT_SMOKE === "1") task("test:chat-live");
if (process.env.SHORTS_FACTORY_LINK_SMOKE === "1") task("test:links");
task("release:verify");
clean();
assert.equal(git("rev-parse", "HEAD"), head, "Source changed while testing.");
git("push", "-u", "origin", branch);
await mkdir("artifacts", { recursive: true });
const bodyFile = path.resolve("artifacts/ship-pr.md");
await writeFile(bodyFile, `${await readFile(notes, "utf8")}\n## Checks run for this commit\n\nCommit ${head}, tree ${tree}, Node ${process.version}, ${process.platform}. All passed, in this order: ${ran.map(r => `${r.name} (${r.seconds}s)`).join(", ")}. Synthetic data and local stand-in servers only; no real YouTube upload or account was used.\n\n## Validation\n\nLocal build/types, unit/API/worker tests, browser checks, Windows packaged-app tests and installer/feed checksum verification passed. No hosted runner or paid service used.\n`);
let prs = JSON.parse(gh("pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--json", "number,isDraft,baseRefName,headRefOid"));
if (!prs.length) {
  gh("pr", "create", "--repo", repo, "--head", branch, "--base", "main", "--draft", "--title", `Release ${version}: ${manifest.description}`, "--body-file", bodyFile);
  prs = JSON.parse(gh("pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--json", "number,isDraft,baseRefName,headRefOid"));
}
assert.equal(prs.length, 1);
const pr = prs[0];
assert.equal(pr.baseRefName, "main");
assert.equal(pr.headRefOid, head);
gh("pr", "edit", String(pr.number), "--repo", repo, "--body-file", bodyFile);
git("fetch", "origin", "main");
assert.equal(git("rev-parse", "origin/main"), base, "Main changed; integrate and re-test first.");
if (pr.isDraft) gh("pr", "ready", String(pr.number), "--repo", repo);
// No --admin: required reviews/checks must be honored. Merge queues may defer this.
gh("pr", "merge", String(pr.number), "--repo", repo, "--merge", "--match-head-commit", head);
const merged = JSON.parse(gh("pr", "view", String(pr.number), "--repo", repo, "--json", "state,mergeCommit,url"));
assert.equal(merged.state, "MERGED", "Merge pending: finish required checks before release.");
git("fetch", "origin", "main");
assert.equal(git("rev-parse", `${merged.mergeCommit.oid}^{tree}`), tree, "Merged tree differs from the tested build. No release published.");
assert.equal(git("rev-parse", "origin/main"), merged.mergeCommit.oid, "Main advanced; inspect before releasing.");
assert.equal(JSON.parse(gh("api", `repos/${repo}`)).private, true);
const installer = `Shorts-Factory-Setup-${version}.exe`;
const names = [installer, `${installer}.blockmap`, "latest.yml", "SHA256SUMS.txt"];
const expected = await Promise.all(names.map(async name => {
  const bytes = await readFile(path.join(".release", name));
  return { name, size: bytes.length, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}` };
}));
gh("release", "create", tag, ...names.map(name => path.join(".release", name)), "--repo", repo, "--target", merged.mergeCommit.oid, "--draft", "--title", `Shorts Factory ${version}`, "--notes-file", notes);
const draft = api("releases?per_page=100").find(item => item.tag_name === tag);
assert.ok(draft?.draft && !draft.prerelease);
assert.equal(draft.target_commitish, merged.mergeCommit.oid);
assert.equal(draft.assets.length, expected.length);
for (const file of expected) {
  const asset = draft.assets.find(item => item.name === file.name);
  assert.ok(asset, `Missing uploaded asset ${file.name}`);
  assert.equal(asset.size, file.size);
  assert.equal(asset.digest, file.digest);
  assert.equal(asset.state, "uploaded");
}
gh("release", "edit", tag, "--repo", repo, "--draft=false", "--latest");
assert.equal(api("releases/latest").tag_name, tag);
assert.equal(api(`git/ref/tags/${tag}`).object.sha, merged.mergeCommit.oid);
// Older installers are on GitHub already; only this release's copy is kept on the PC (about 136 MB each).
for (const name of await readdir(".release")) {
  const m = /^Shorts-Factory-Setup-(\d+\.\d+\.\d+)\.exe(\.blockmap)?$/.exec(name);
  if (m && m[1] !== version) await rm(path.join(".release", name), { force: true });
}
console.log(`Delivered ${tag}: ${merged.url}\nhttps://github.com/${repo}/releases/tag/${tag}`);
