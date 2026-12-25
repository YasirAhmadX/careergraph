import { cpSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import { defineConfig } from "astro/config";

/** Copies the owner's own files, such as an avatar or a resume, from the data folder's public/. */
const ownerFiles = {
  name: "owner-files",
  hooks: {
    "astro:build:done": ({ dir }) => {
      const from = resolve(process.env.SITE_DATA ?? "../sample_data/site", "public");
      if (existsSync(from)) cpSync(from, fileURLToPath(dir), { recursive: true });
    },
  },
};

export default defineConfig({
  site: process.env.SITE_URL ?? "https://example.github.io",
  integrations: [react(), ownerFiles],
  // Astro loses the stylesheet file when a folder name contains "#", so styles go in the page.
  build: { inlineStylesheets: "always" },
  devToolbar: { enabled: false },
});
