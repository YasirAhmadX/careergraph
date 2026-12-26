/**
 * Puts a finished build into a local clone of a GitHub Pages repository and commits it. It never pushes.
 *
 *     node scripts/publish.mjs DIST CLONE
 *
 * The first time, what the clone held before is kept in the branch "old-site".
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { remove } from "./remove.mjs";

const [dist, clone] = process.argv.slice(2).map((folder) => resolve(folder));
const stop = (why) => {
  console.error(why);
  process.exit(1);
};
const git = (...args) => execFileSync("git", ["-C", clone, ...args], { encoding: "utf8" }).trim();

if (!dist || !clone) stop("usage: node scripts/publish.mjs DIST CLONE");
if (!existsSync(join(dist, "index.html"))) stop(`${dist} holds no build`);
if (!existsSync(join(clone, ".git"))) stop(`${clone} is not a clone`);
if (git("status", "--porcelain")) stop(`${clone} has changes that are not committed`);

// A build for this computer must not go out. Scripts and links count, a quoted text that names such an address does not.
const files = readdirSync(dist, { recursive: true }).map(String).filter((f) => statSync(join(dist, f)).isFile());
const HERE = { ".js": /\/\/(?:localhost|127\.0\.0\.1)\b/, ".html": /="https?:\/\/(?:localhost|127\.0\.0\.1)\b/ };
const local = files.filter((f) => HERE[extname(f)]?.test(readFileSync(join(dist, f), "utf8")));
if (local.length > 0) stop(`these files point at this computer: ${local.join(", ")}`);

const first = !existsSync(join(clone, ".nojekyll"));
if (first && !git("branch", "--list", "old-site")) git("branch", "old-site");
for (const name of readdirSync(clone)) if (name !== ".git") remove(join(clone, name));
cpSync(dist, clone, { recursive: true });
// GitHub publishes a repository either with a workflow or straight from a branch. These two files cover both.
mkdirSync(join(clone, ".github", "workflows"), { recursive: true });
cpSync(join(dirname(fileURLToPath(import.meta.url)), "pages.yml"), join(clone, ".github", "workflows", "pages.yml"));
writeFileSync(join(clone, ".nojekyll"), ""); // or GitHub leaves out the _astro folder
git("add", "--all");
if (!git("status", "--porcelain")) {
  console.log("nothing changed");
} else {
  git("commit", "--quiet", "-m", first ? "Replace the Jekyll site with the CareerGraph portfolio\n\nThe old site stays in the branch old-site." : "Update the portfolio");
  console.log(`committed ${files.length} files to ${git("branch", "--show-current")}. Nothing is public until you push:`);
  console.log(`  git push origin ${git("branch", "--show-current")}${first ? " old-site" : ""}`);
}
