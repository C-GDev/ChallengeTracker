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

Goals, names and usernames can be changed in the page under **Settings**. The first save asks for a new passcode, and every edit after that needs it. Set it right after deploying, since whoever saves first picks it. Forgot it? Add an `EDIT_PASSCODE` secret in Cloudflare, which overrides the one chosen in the page.

Anyone with the link sees names, ranks and stats. The account names behind them are only shown with the passcode. Add `?demo` to the address to see the page with made-up data.

## How ranks update

Ranks and stats are pulled every 3 hours. **Refresh** pulls them on demand, at most once a minute. The last rank of each day is kept for the chart. A goal stays reached once someone gets there, even if they drop or the season resets.

| Game | Source | Needs |
|---|---|---|
| Overwatch | OverFast API | Public career profile |
| Valorant | HenrikDev API | `HENRIK_KEY` |
| Marvel Rivals | MarvelRivalsAPI, which runs one pull behind | `RIVALS_KEY` |
| CS2 | Rating typed in on the CS2 page, or Leetify if signed up. Lifetime stats from Steam | `STEAM_KEY` (stats), `LEETIFY_KEY` (optional) |
| Apex Legends | Mozambique Here | `APEX_KEY` |
| Deadlock | deadlock-api | Nothing |

Keys are Cloudflare secrets on the worker (Settings → Variables and Secrets). The Trackers list in the page's Settings shows which ones are in place.

## When a game changes its ranks

Ladders and who-can-queue-together rules are all in `public/ladders.js`. An unknown rank shows as an error on the page rather than as unranked. Next known change: Apex season 32 (early 2027) adds Emerald and Grandmaster, which will also need icons in `public/ranks/apex/`.

## Code

- `public/` - the page (`index.html`, `styles.css`, `app.js`), the rank ladders (`ladders.js`) and the `?demo` data (`demo.js`)
- `public/ranks/` - rank icons, which belong to each game's publisher
- `src/worker.js` - API: `/api/state`, `/api/config`, `/api/refresh`, `/api/manual`, plus the 3-hourly cron
- `src/providers.js` - one fetch function per tracker; fix it here if a tracker changes
- `test/` - `npm test`

Pushing to `main` deploys.

## Run locally

```
npm install
npx wrangler dev
```

Put keys in a `.dev.vars` file to test lookups locally.
