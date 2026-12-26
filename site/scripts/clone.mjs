/** What publish.mjs and redirect.mjs share: opening a local repository safely, and committing to it. Neither pushes. */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** @param {string} why @returns {never} */
export const stop = (why) => {
  console.error(why);
  process.exit(1);
};

/** Runs git in the folder, once it is known to be a repository without uncommitted changes. */
export function open(folder) {
  const git = (...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (!existsSync(join(folder, ".git"))) stop(`${folder} is not a Git repository`);
  if (git("status", "--porcelain")) stop(`${folder} has changes that are not committed`);
  return git;
}

/** The answer of a git command, or "" when it fails, for example because there is no remote yet. */
export function ask(git, ...args) {
  try {
    return git(...args);
  } catch {
    return "";
  }
}

export function commit(git, message, branches = []) {
  git("add", "--all");
  if (!git("status", "--porcelain")) return console.log("nothing changed");
  git("commit", "--quiet", "-m", message);
  const names = [git("branch", "--show-current"), ...branches].join(" ");
  console.log(`committed ${git("rev-parse", "--short", "HEAD")}. Nothing is online until you push:\n  git push origin ${names}`);
}
