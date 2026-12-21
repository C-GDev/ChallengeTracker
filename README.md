# ChallengeTracker

Ranked progress for our challenge: three of us, six games, one goal rank per game.

| Game | Goal |
|---|---|
| Overwatch | Grandmaster |
| Valorant | Ascendant |
| Marvel Rivals | Celestial |
| Counter-Strike 2 | 16,000 Premier |
| Apex Legends | Platinum |
| Deadlock | Sentinel |

Goals, names and usernames can be changed in the page under **Settings**. Saving asks for the edit passcode.

## How ranks update

Ranks and stats are pulled every day at 09:00 UTC. **Refresh ranks** pulls them on demand (at most once a minute). Each pull is saved, which is what the trend chart draws from. Click a game for its own page: stats, top heroes or agents, and recent matches.

| Game | Source | Needs |
|---|---|---|
| Overwatch | OverFast API | Public career profile |
| Valorant | HenrikDev API | `HENRIK_KEY` |
| Marvel Rivals | MarvelRivalsAPI | `RIVALS_KEY` |
| CS2 | Rating typed in on the CS2 page, or Leetify if signed up. Lifetime stats from Steam | `STEAM_KEY` (stats), `LEETIFY_KEY` (optional) |
| Apex Legends | Mozambique Here | `APEX_KEY` |
| Deadlock | deadlock-api | Nothing (rank is an estimate) |

Keys are Cloudflare secrets on the worker (Settings → Variables and Secrets), along with `EDIT_PASSCODE`.

## Code

- `public/` — the page (`index.html`, `styles.css`, `app.js`) and the rank ladders (`ladders.js`)
- `src/worker.js` — API: `/api/state`, `/api/config`, `/api/refresh`, `/api/manual`, plus the daily cron
- `src/providers.js` — one fetch function per tracker; fix it here if a tracker changes

Pushing to `main` deploys.

## Run locally

```
npm install
npx wrangler dev
```

Put keys in a `.dev.vars` file to test lookups locally.
