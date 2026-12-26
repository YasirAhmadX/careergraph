# Putting it online

Three free services share the work. Nothing here needs a card.

| Part | Where | What it holds |
|---|---|---|
| Site | GitHub Pages | The built pages, the 3D graph and the prepared answers |
| Question service | Vercel Hobby | This repository, and the keys in its settings |
| Graph | Neo4j AuraDB Free | Entities, evidence and vectors |

The site also works alone. Without the other two it gives prepared answers and says so.

## 1. The graph

1. Create an AuraDB Free database at [console.neo4j.io](https://console.neo4j.io). Pick the
   region closest to your visitors, and keep the credentials file it offers: the password
   is shown only once.
2. Load that file into the environment, together with `GEMINI_API_KEY`, and run

   ```
   python -m careergraph.graph.store graph.json --cache FOLDER
   ```

   The command replaces the whole graph in one step, so it is also how you update it.
   Texts that were embedded before are read from the cache folder.

## 2. The question service

1. Push this repository to GitHub and import it at [vercel.com/new](https://vercel.com/new).
   `vercel.json` and `server.py` tell Vercel the rest.
2. Set `regions` in `vercel.json` to the one next to your database. One question reads the
   database many times, so distance adds up. `sin1` is Singapore, `bom1` Mumbai, `fra1`
   Frankfurt, `iad1` Washington.
3. Add these under Settings, Environment Variables, before the first deployment. The
   service does not start without them and its log names what is missing.

   | Name | Value |
   |---|---|
   | `GEMINI_API_KEY` | A key made for this service only |
   | `GROQ_API_KEY` | Optional, for when Gemini is over its limit |
   | `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD` | From the credentials file |
   | `ALLOWED_ORIGINS` | The address of the site, such as `https://you.github.io` |
   | `VISITOR_SALT` | A long random text |
   | `CRON_SECRET` | Another long random text |

   `python -c "import secrets; print(secrets.token_urlsafe(32))"` prints a random text.
4. Open `/health` on the new address. `{"live":true}` means it runs.

AuraDB Free pauses a database after three days without use, and deletes one that stays
paused for 30 days. Vercel calls `/wake` once a day, with `CRON_SECRET`, to prevent that.

## 3. The site

```
cd site
PUBLIC_API_URL=https://your-service.vercel.app SITE_URL=https://you.github.io SITE_DATA=YOUR_FOLDER npm run build
node scripts/publish.mjs dist PATH_TO_YOUR_PAGES_CLONE
```

`publish.mjs` commits the build to a local clone of your `you.github.io` repository. What
was there before stays in the branch `old-site`. It refuses a build that points at your own
computer, and it does not push. Look at the result, then push the clone.

## Afterwards

- **Turn live answers off:** set `LIVE_ANSWERS` to `off` in Vercel and deploy again.
- **Go back to the old site:** in the clone, `git revert` the commit that replaced it, and push.
- **New facts or projects:** build the graph, load it as in step 1, then repeat step 3. The
  service needs no new deployment.
- **Limits:** `VISITOR_LIMIT` and `DAILY_LIMIT` cap the questions per day.
