/**
 * Loads the site's data at build time. SITE_DATA points at a folder with
 * content.json and facts.json. The default is the fictional sample person.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Content, Fact, SiteData } from "./types";

const folder = resolve(process.cwd(), process.env.SITE_DATA ?? "../sample_data/site");
const read = (name: string) => JSON.parse(readFileSync(resolve(folder, `${name}.json`), "utf8"));

export const content: Content = read("content");
const { avatar } = content.person;
if (avatar?.endsWith(".svg")) content.person.drawing = readFileSync(resolve(folder, "public", avatar.replace(/^\//, "")), "utf8");
export const facts: Fact[] = read("facts");
export const data: SiteData = { content, facts };
export const firstName = content.person.name.split(" ")[0] ?? content.person.name;
