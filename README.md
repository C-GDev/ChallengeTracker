# Ranked challenge dashboard

Three players, six competitive games, one goal rank each. The page shows where everyone sits on every ladder, how far is left, and the trend over time. Usernames and goals are edited in the page (Settings).

Runs as one Cloudflare Worker: static page in `public/`, API in `src/`, data in a KV namespace (created automatically on first deploy). A cron saves a snapshot every day at 09:00 UTC; the Refresh button pulls fresh ranks any time (at most once a minute).

## Deploy (one time)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a repository** → pick this repo. Build command: leave empty. Deploy command: `npx wrangler deploy`.
2. After the first deploy, open the worker → **Settings** → **Variables and Secrets** and add these as **Secrets**:

| Name | What it's for | Where to get it |
|---|---|---|
| `EDIT_PASSCODE` | Needed to save Settings. Share it with the group. | Make one up |
| `HENRIK_KEY` | Valorant | https://docs.henrikdev.xyz (free key, see their docs) |
| `APEX_KEY` | Apex Legends | https://apexlegendsapi.com |
| `RIVALS_KEY` | Marvel Rivals | https://marvelrivalsapi.com |
| `LEETIFY_KEY` | CS2 (optional, raises limits) | Leetify (developer settings on leetify.com) |
| `DEADLOCK_KEY` | Deadlock (optional) | https://deadlock-api.com |

Overwatch (OverFast) needs no key.

3. Open the `*.workers.dev` URL, press **Settings**, enter everyone's accounts, save, then **Refresh ranks**.

## What each player needs

- Overwatch: career profile set to **Public** (Options → Social → Career profile visibility).
- CS2: a Leetify account linked to Steam, so Premier rating is tracked.
- Deadlock and CS2: Steam game details public. Use the 64-bit Steam ID (starts with 7656119…).
- Valorant: Riot ID with tag and the right region.
- Apex: EA name and platform.

## Local dev

```
npm install
echo 'EDIT_PASSCODE=test' > .dev.vars   # plus any keys
npx wrangler dev
```

Rank ladders live in `public/ladders.js`; each tracker's fetch code is in `src/providers.js`.
