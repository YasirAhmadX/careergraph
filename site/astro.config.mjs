import react from "@astrojs/react";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: process.env.SITE_URL ?? "https://example.github.io",
  integrations: [react()],
  // Astro loses the stylesheet file when a folder name contains "#", so styles go in the page.
  build: { inlineStylesheets: "always" },
  devToolbar: { enabled: false },
});
