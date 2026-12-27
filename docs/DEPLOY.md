# Putting it online

Three free services share the work. Nothing here needs a card.

| Part | Where | What it holds |
|---|---|---|
| Site | Vercel Hobby, from a private repository | The built pages, the graph and the prepared answers |
| Question service | Vercel Hobby, from this repository | The code, and the keys in its settings |
| Graph | Neo4j AuraDB Free | Entities, evidence and vectors |

The two Vercel projects are separate. The site also works alone: without the other two it gives
prepared answers and says so.

The built site holds the whole graph as `graph.json`, `evidence.json` and `data.json`. A visitor can
download these files, because the pages need them. A private repository keeps them and their older
versions out of GitHub, and `vercel.json` asks search engines not to list them.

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

## 2. The site

It is built on your computer, because the build reads your private data. Vercel only serves the result.

1. Create an empty private repository on GitHub, such as `careergraph-site`, and a local one for it:

   ```
   git init -b main ../careergraph-site
   git -C ../careergraph-site remote add origin https://github.com/YOU/careergraph-site.git
   ```
2. Choose the address. A Vercel project called `NAME` gets `https://NAME.vercel.app` if nobody has it
   yet. Build with that address and commit the result:

   ```
   cd site
   SITE_URL=https://NAME.vercel.app SITE_DATA=YOUR_FOLDER npm run build
   node scripts/publish.mjs dist ../../careergraph-site
   ```

   `publish.mjs` writes the build to `public/` and adds the settings from
   [scripts/hosted](../site/scripts/hosted). It refuses a build that points at your own computer and a
   GitHub Pages repository, and it does not push. Look at the result, then push it.
3. Import the repository at [vercel.com/new](https://vercel.com/new) and set the project name to `NAME`.
   Leave the other settings alone: `vercel.json` says that nothing is installed, and that
   `settings.mjs` applies the project's settings.
4. Look at the address Vercel shows. If the name was taken, build again with the real one.

Vercel's rules for this, read on 27 December 2026:

- Hobby deploys a private repository of a personal account, but
  [not one of an organization](https://vercel.com/docs/git). The author of a commit
  [must be the owner of the Vercel account](https://vercel.com/docs/deployments/troubleshoot-project-collaboration),
  which it checks through the connected GitHub login. So commit with the email of that GitHub account
  or its `noreply` address. The documentation does not say how co-authors count, so `publish.mjs`
  names none.
- Hobby is for [personal or non-commercial use](https://vercel.com/legal/terms).
- The [limits](https://vercel.com/docs/limits) are far away for a site of about 4 MB: 100 GB of traffic
  and a million requests a month, 100 deployments a day. After a limit is reached, the account can be
  paused, and [it does not start again by itself](https://vercel.com/docs/limits/fair-use-guidelines).

## 3. The question service

1. Push this repository to GitHub and import it at [vercel.com/new](https://vercel.com/new) as a second project.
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
   | `ALLOWED_ORIGINS` | The address of the site, without a `/` at the end: `https://NAME.vercel.app` |
   | `VISITOR_SALT` | A long random text |
   | `CRON_SECRET` | Another long random text |

   `python -c "import secrets; print(secrets.token_urlsafe(32))"` prints a random text.
4. Open `/health` on the new address. `{"live":true}` means it runs.

AuraDB Free pauses a database after three days without use, and deletes one that stays
paused for 30 days. Vercel calls `/wake` once a day, with `CRON_SECRET`, to prevent that.

## 4. Connect them

Build the site again with the address of the service, commit it and push. Vercel puts it online by itself.

```
PUBLIC_API_URL=https://YOUR-SERVICE.vercel.app SITE_URL=https://NAME.vercel.app SITE_DATA=YOUR_FOLDER npm run build
node scripts/publish.mjs dist ../../careergraph-site "Connect the question service"
```

## 5. An old GitHub Pages address

If people know your site as `you.github.io`, turn that repository into a redirect:

```
node scripts/redirect.mjs https://NAME.vercel.app PATH_TO_YOUR_PAGES_CLONE
```

It commits one small page, which GitHub also shows for every old link, and keeps the old site in the
branch `old-site`. It does not push, and stops if the clone has other commits that were not pushed. Do this
last, when the new address works. Other repositories with their own Pages, such as `you.github.io/project`,
are not affected.

## Afterwards

- **Choose the graph's first view:** each new visitor starts on the glass cloud or the city, by chance. To start
  all of them on the same, set `GRAPH_VIEW` in the site's project in Vercel, under Settings, Environment
  Variables, to `cloud`, `city` or `sky`, and deploy again. A visitor who was there before keeps the view they
  had. A wrong name stops the deployment and says so in its log.
- **Turn live answers off:** set `LIVE_ANSWERS` to `off` in Vercel and deploy again.
- **Go back to the old site:** in the Pages clone, `git revert` the redirect and push.
- **Another address:** rename the project in Vercel and check under Settings, Domains, which address it has
  now. Build the site again with that `SITE_URL`, change `ALLOWED_ORIGINS` and deploy the service again, then
  run `redirect.mjs` once more.
- **New facts or projects:** build the graph, load it as in step 1, then repeat step 4. The
  service needs no new deployment.
- **Limits:** `VISITOR_LIMIT` and `DAILY_LIMIT` cap the questions per day.
