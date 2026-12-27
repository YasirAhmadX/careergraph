# Built portfolio site

Keep this repository private: `public/` holds the whole graph and its evidence as files.

Everything here is written by `site/scripts/publish.mjs` in the careergraph repository, so a
change made by hand is lost with the next build. Vercel serves `public/` and builds
nothing. `vercel.json` asks search engines to leave the three data files out.

`settings.mjs` applies the project's environment variables in Vercel at each deployment:

| Name | Value |
|---|---|
| `GRAPH_VIEW` | How the graph is drawn for new visitors: `cloud`, `city` or `sky`. Not set: `cloud` or `city`, by chance |

A visitor who was there before keeps the view they had. After changing a variable, deploy again:
Deployments, the menu of the newest one, Redeploy. A name that does not exist stops the
deployment, and the site stays as it was.
