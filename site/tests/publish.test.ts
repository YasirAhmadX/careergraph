/** Putting a build into a clone of a Pages repository. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { remove } from "../scripts/remove.mjs";

const script = fileURLToPath(new URL("../scripts/publish.mjs", import.meta.url));

test("a build replaces the old site, which stays in a branch, and nothing is pushed", (t) => {
  const base = mkdtempSync(join(tmpdir(), "publish-"));
  t.after(() => remove(base));
  const [dist, clone] = [join(base, "dist"), join(base, "clone")];
  mkdirSync(join(dist, "_astro"), { recursive: true });
  mkdirSync(clone);
  const git = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { encoding: "utf8" }).trim();
  const publish = () => spawnSync(process.execPath, [script, dist, clone], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Maya");
  git("config", "user.email", "maya@example.com");
  writeFileSync(join(clone, "_config.yml"), "title: old");
  git("add", ".");
  git("commit", "-qm", "old");

  writeFileSync(join(dist, "_astro", "app.js"), "fetch('http://127.0.0.1:8000/ask')");
  writeFileSync(join(dist, "index.html"), "<h1>new</h1><p>Its README says to open http://localhost:8501</p>");
  assert.match(publish().stderr, /point at this computer: _astro/);
  assert.ok(existsSync(join(clone, "_config.yml")), "a refused build changes nothing");

  writeFileSync(join(dist, "_astro", "app.js"), "fetch('https://api.example/ask')");
  assert.match(publish().stdout, /git push origin main old-site/);
  assert.deepEqual(readdirSync(clone).sort(), [".git", ".github", ".nojekyll", "_astro", "index.html"]);
  assert.ok(existsSync(join(clone, ".github", "workflows", "pages.yml")));
  assert.equal(git("show", "old-site:_config.yml"), "title: old");
  assert.match(publish().stdout, /nothing changed/);

  writeFileSync(join(dist, "index.html"), "<h1>newer</h1>");
  assert.doesNotMatch(publish().stdout, /old-site/);
  assert.equal(readFileSync(join(clone, "index.html"), "utf8"), "<h1>newer</h1>");
  assert.equal(git("rev-list", "--count", "HEAD"), "3");
});
