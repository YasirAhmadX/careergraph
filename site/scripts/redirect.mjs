/**
 * Turns a local clone of a GitHub Pages repository into a page that sends visitors to another address, and commits
 * that. It never pushes.
 *
 *     node scripts/redirect.mjs https://new.example CLONE
 *
 * GitHub shows 404.html for every address it does not know, so old links end up at the new site's first page too.
 * What the clone held before is kept in the branch "old-site".
 */
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ask, commit, open, stop } from "./clone.mjs";
import { remove } from "./remove.mjs";

const [address, folder] = process.argv.slice(2);
if (!address || !folder) stop("usage: node scripts/redirect.mjs https://new.example CLONE");
const target = URL.canParse(address) ? new URL(address) : stop(`${address} is not an address`);
if (target.protocol !== "https:" || target.href !== `${target.origin}/`) stop("give the address as https://name.example, without a path");
const clone = resolve(folder);
const git = open(clone);
// Everything in a Pages repository is public, and so is every commit on the way there.
const waiting = ask(git, "log", "--format=%h %s", "@{upstream}..HEAD");
if (waiting) stop(`${clone} has commits that were not pushed. Look at them first:\n${waiting}`);

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>This site has moved</title>
    <link rel="canonical" href="${target.href}">
    <meta http-equiv="refresh" content="0; url=${target.href}">
    <meta name="viewport" content="width=device-width">
    <meta name="color-scheme" content="light dark">
  </head>
  <body>
    <p>This site has moved to <a href="${target.href}">${target.host}</a>.</p>
  </body>
</html>
`;
const first = !existsSync(join(clone, ".nojekyll"));
if (first && !git("branch", "--list", "old-site")) git("branch", "old-site");
for (const name of readdirSync(clone)) if (name !== ".git") remove(join(clone, name));
for (const name of ["index.html", "404.html"]) writeFileSync(join(clone, name), page);
// GitHub publishes a repository either with a workflow or straight from a branch. These two files cover both.
mkdirSync(join(clone, ".github", "workflows"), { recursive: true });
cpSync(fileURLToPath(new URL("pages.yml", import.meta.url)), join(clone, ".github", "workflows", "pages.yml"));
writeFileSync(join(clone, ".nojekyll"), "");
commit(git, `Send visitors to ${target.host}\n\nThe portfolio has moved there. Old links arrive at its first page.${first ? "\nThe old site stays in the branch old-site." : ""}`, first ? ["old-site"] : []);
