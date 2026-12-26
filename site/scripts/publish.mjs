/**
 * Puts a finished build into a local Git repository that a static host such as Vercel reads, and commits it.
 * It never pushes.
 *
 *     node scripts/publish.mjs DIST REPOSITORY ["Commit message"]
 *
 * The build goes to public/, with vercel.json and a README next to it. It holds the whole graph as files, so the
 * repository should be private.
 */
import { cpSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ask, commit, open, stop } from "./clone.mjs";
import { remove } from "./remove.mjs";

const [from, to, message] = process.argv.slice(2);
if (!from || !to) stop('usage: node scripts/publish.mjs DIST REPOSITORY ["Commit message"]');
const [dist, repository] = [resolve(from), resolve(to)];
if (!existsSync(join(dist, "index.html"))) stop(`${dist} holds no build`);
const git = open(repository);
if (/\.github\.io(\.git)?\/?$/im.test(ask(git, "remote", "get-url", "origin"))) stop("this is a GitHub Pages repository, which is public. Use redirect.mjs for it");

// A build for this computer must not go out. Scripts and links count, a quoted text that names such an address does not.
const files = readdirSync(dist, { recursive: true }).map(String).filter((f) => statSync(join(dist, f)).isFile());
const HERE = { ".js": /\/\/(?:localhost|127\.0\.0\.1)\b/, ".html": /="https?:\/\/(?:localhost|127\.0\.0\.1)\b/ };
const local = files.filter((f) => HERE[extname(f)]?.test(readFileSync(join(dist, f), "utf8")));
if (local.length > 0) stop(`these files point at this computer: ${local.join(", ")}`);

const first = !existsSync(join(repository, "public"));
remove(join(repository, "public"));
cpSync(dist, join(repository, "public"), { recursive: true });
cpSync(fileURLToPath(new URL("hosted", import.meta.url)), repository, { recursive: true });
commit(git, message ?? (first ? "Add the built portfolio site\n\nVercel serves public/ as it is. The build uses private data, so it is made on the owner's computer." : "Update the built portfolio site"));
