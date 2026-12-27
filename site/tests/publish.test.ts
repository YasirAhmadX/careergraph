/** Putting a build into the private repository a host reads, and a redirect into a clone of a Pages repository. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { remove } from "../scripts/remove.mjs";
import { VIEWS } from "../src/lib/views/view.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const run = (script: string, ...args: string[]) => spawnSync(process.execPath, [here(`../scripts/${script}`), ...args], { encoding: "utf8" });

function setUp(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "publish-"));
  t.after(() => remove(base));
  const clone = join(base, "clone");
  const git = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  mkdirSync(clone);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Maya");
  git("config", "user.email", "maya@example.com");
  return { base, clone, git };
}

test("a build goes into public/ with its settings, and nothing is pushed", (t) => {
  const { base, clone, git } = setUp(t);
  const dist = join(base, "dist");
  mkdirSync(join(dist, "_astro"), { recursive: true });
  writeFileSync(join(dist, "_astro", "app.js"), "fetch('http://127.0.0.1:8000/ask')");
  writeFileSync(join(dist, "index.html"), "<h1>new</h1><p>Its README says to open http://localhost:8501</p>");
  assert.match(run("publish.mjs", dist, clone).stderr, /point at this computer: _astro/);
  assert.deepEqual(readdirSync(clone), [".git"], "a refused build changes nothing");

  writeFileSync(join(dist, "_astro", "app.js"), "fetch('https://api.example/ask')");
  assert.match(run("publish.mjs", dist, clone).stdout, /git push origin main$/m);
  assert.deepEqual(readdirSync(clone).sort(), [".git", "README.md", "public", "settings.mjs", "vercel.json"]);
  assert.deepEqual(readdirSync(join(clone, "public")).sort(), ["_astro", "index.html"]);
  assert.match(run("publish.mjs", dist, clone).stdout, /nothing changed/);

  remove(join(dist, "_astro"));
  writeFileSync(join(dist, "index.html"), "<h1>newer</h1>");
  run("publish.mjs", dist, clone, "Connect the question service");
  assert.deepEqual(readdirSync(join(clone, "public")), ["index.html"], "files of the last build are gone");
  assert.equal(git("log", "--format=%s"), "Connect the question service\nAdd the built portfolio site");
});

test("a build never goes into a Pages repository, because that one is public", (t) => {
  const { base, clone, git } = setUp(t);
  writeFileSync(join(base, "index.html"), "<h1>new</h1>");
  for (const address of ["https://github.com/maya/maya.github.io.git", "git@github.com:Maya/Maya.GitHub.io"]) {
    git("remote", "add", "origin", address);
    assert.match(run("publish.mjs", base, clone).stderr, /Pages repository, which is public/);
    git("remote", "remove", "origin");
  }
  assert.deepEqual(readdirSync(clone), [".git"]);
});

test("the host only applies its settings and keeps every data file out of search engines", () => {
  const settings = JSON.parse(readFileSync(here("../scripts/hosted/vercel.json"), "utf8"));
  const { framework, installCommand, buildCommand, outputDirectory } = settings;
  assert.deepEqual({ framework, installCommand, buildCommand, outputDirectory }, { framework: null, installCommand: "", buildCommand: "node settings.mjs", outputDirectory: "public" });
  const hidden = settings.headers.filter((h: { headers: object[] }) => h.headers.some((x) => JSON.stringify(x) === '{"key":"X-Robots-Tag","value":"noindex"}'));
  const written = readdirSync(here("../src/pages")).filter((f) => f.endsWith(".json.ts")).map((f) => `/${f.slice(0, -3)}`);
  assert.deepEqual(hidden.map((h: { source: string }) => h.source).sort(), written.sort());
  assert.equal(written.length, 3);
});

test("the host's settings choose how a new visitor sees the graph", (t) => {
  const { clone } = setUp(t);
  const page = join(clone, "public", "graph", "index.html");
  const html = `<div class="graph-page" data-view="random" data-views="${VIEWS.join(" ")}"><p>random</p></div>`;
  mkdirSync(join(clone, "public", "graph"), { recursive: true });
  copyFileSync(here("../scripts/hosted/settings.mjs"), join(clone, "settings.mjs"));
  const deploy = (view?: string) => {
    writeFileSync(page, html);
    const { GRAPH_VIEW: _, ...env } = process.env;
    return spawnSync(process.execPath, ["settings.mjs"], { cwd: clone, encoding: "utf8", env: view === undefined ? env : { ...env, GRAPH_VIEW: view } });
  };
  for (const [set, drawn] of [[undefined, "random"], ["", "random"], ["city", "city"], [" Sky ", "sky"]] as const) {
    assert.equal(deploy(set).status, 0, set);
    assert.equal(readFileSync(page, "utf8"), html.replace('data-view="random"', `data-view="${drawn}"`), "only the choice changes");
  }
  const wrong = deploy("town");
  assert.equal(wrong.status, 1, "the host keeps the last deployment");
  assert.match(wrong.stderr, /"town", but it must be one of: cloud, city, sky/);
  assert.equal(readFileSync(page, "utf8"), html);
});

test("a Pages clone becomes a redirect that also catches old links, and the old site stays in a branch", (t) => {
  const { base, clone, git } = setUp(t);
  writeFileSync(join(clone, "_config.yml"), "title: old");
  git("add", ".");
  git("commit", "-qm", "old");
  execFileSync("git", ["init", "-q", "--bare", join(base, "origin")]);
  git("remote", "add", "origin", join(base, "origin"));
  git("push", "-qu", "origin", "main");
  for (const wrong of ["http://new.example", "https://new.example/path", "new.example"]) assert.notEqual(run("redirect.mjs", wrong, clone).status, 0, wrong);
  assert.ok(existsSync(join(clone, "_config.yml")), "a refused address changes nothing");

  assert.match(run("redirect.mjs", "https://new.example", clone).stdout, /git push origin main old-site/);
  assert.deepEqual(readdirSync(clone).sort(), [".git", ".github", ".nojekyll", "404.html", "index.html"]);
  assert.ok(existsSync(join(clone, ".github", "workflows", "pages.yml")));
  for (const name of ["index.html", "404.html"]) assert.match(readFileSync(join(clone, name), "utf8"), /http-equiv="refresh" content="0; url=https:\/\/new\.example\/"/);
  assert.equal(git("show", "old-site:_config.yml"), "title: old");
  assert.equal(git("rev-parse", "HEAD~1"), git("rev-parse", "origin/main"), "the commit starts from what is online");

  // An unpushed commit would go public together with the next one, so somebody has to look at it.
  assert.match(run("redirect.mjs", "https://newer.example", clone).stderr, /were not pushed[^]*Send visitors to new\.example/);
  git("push", "-q", "origin", "main");
  assert.doesNotMatch(run("redirect.mjs", "https://newer.example", clone).stdout, /old-site/);
  assert.match(readFileSync(join(clone, "404.html"), "utf8"), /newer\.example/);
});
