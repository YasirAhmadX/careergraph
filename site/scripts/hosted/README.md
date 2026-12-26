# Built portfolio site

Keep this repository private: `public/` holds the whole graph and its evidence as files.

Everything here is written by `site/scripts/publish.mjs` in the careergraph repository, so a
change made by hand is lost with the next build. Vercel serves `public/` as it is and builds
nothing. `vercel.json` asks search engines to leave the three data files out.
