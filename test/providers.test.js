import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { PROVIDERS, resolveSteam } from "../src/providers.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// routes: [[piece of the URL, body, status]], first match wins
let calls = [];
function mock(routes) {
  calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), headers: opts?.headers || {} });
    const r = routes.find(([part]) => String(url).includes(part));
    if (!r) return new Response("{}", { status: 404 });
    return new Response(typeof r[1] === "string" ? r[1] : JSON.stringify(r[1]), { status: r[2] || 200 });
  };
}

test("Overwatch: best role wins, Emerald is read", async () => {
  mock([["/stats/summary", { general: { games_played: 3, winrate: 50, kda: 2, average: {} } }],
    ["/summary", { competitive: { pc: { season: 25, tank: { division: "platinum", tier: 1 }, damage: { division: "emerald", tier: 3 }, support: null, open: null } } }]]);
  const r = await PROVIDERS.ow({ battletag: "A#1" }, {});
  assert.equal(r.status, "ranked"); assert.equal(r.label, "Emerald 3"); assert.equal(r.detail, "Damage role");
});

test("Overwatch: a tier this page doesn't know is an error, not 'unranked'", async () => {
  mock([["/summary", { competitive: { pc: { damage: { division: "mythril", tier: 3 } } } }]]);
  await assert.rejects(PROVIDERS.ow({ battletag: "A#1" }, {}), /Unknown rank "Mythril"/);
});

const valMatch = { metadata: { match_id: "m1", started_at: "2026-12-20T10:00:00Z", map: { name: "Ascent" } }, rounds: Array(20).fill({}),
  teams: [{ team_id: "Red", won: true, rounds: { won: 13, lost: 7 } }],
  players: [{ name: "Me", tag: "NA1", team_id: "Red", agent: { name: "Jett" }, stats: { kills: 20, deaths: 10, assists: 5, score: 5000, headshots: 10, bodyshots: 30, legshots: 0, damage: { dealt: 3000 } } }] };
test("Valorant: rank, RR and match stats", async () => {
  mock([["/v3/mmr/", { data: { current: { tier: { id: 20, name: "Diamond 3" }, rr: 40 }, peak: { tier: { name: "Ascendant 1" } } } }],
    ["/v4/matches/", { data: [valMatch] }], ["/mmr-history/", { data: { history: [{ match_id: "m1", last_change: 21 }] } }]]);
  const r = await PROVIDERS.val({ riotId: "Me#NA1", region: "na" }, { HENRIK_KEY: "k" });
  assert.equal(r.label, "Diamond 3"); assert.equal(r.detail, "40 RR");
  assert.deepEqual(r.stats.recent.rows[0], { win: true, cells: ["Dec 20", "Ascent", "Jett", "13–7", "20 / 10 / 5", "250", "+21"] });
  assert.equal(r.stats.kpis.find((k) => k.label.startsWith("Headshot")).value, "25.0%");
});

test("Valorant: no rank this act is not an error; no key is", async () => {
  mock([["/v3/mmr/", { data: { current: { tier: { id: 0 } } } }]]);
  assert.equal((await PROVIDERS.val({ riotId: "Me#NA1" }, { HENRIK_KEY: "k" })).status, "unranked");
  await assert.rejects(PROVIDERS.val({ riotId: "Me#NA1" }, {}), /API key missing/);
});

test("Marvel Rivals: rank text, level fallback, text play time, and asks for an update", async () => {
  const body = { player: { level: "50", rank: { rank: "Diamond II" }, info: {} }, overall_stats: { ranked: { total_matches: 10, total_wins: 5, total_time_played: "3h 2m", total_time_played_raw: 0, total_kills: 10, total_deaths: 5, total_assists: 5 } } };
  mock([["/update", { success: true }], ["/player/", body]]);
  const r = await PROVIDERS.mr({ username: "x" }, { RIVALS_KEY: "k" });
  assert.equal(r.label, "Diamond II");
  assert.equal(r.stats.kpis.find((k) => k.label === "Time played").value, "3h 2m");
  assert.ok(calls.some((c) => c.url.endsWith("/player/x/update")));
  body.player.rank.rank = "Invalid level"; body.player.info.rank_game_season = { 1001001: { level: 3 }, 1001002: { level: 13 } };
  assert.equal((await PROVIDERS.mr({ username: "x" }, { RIVALS_KEY: "k" })).label, "Diamond III");
});

test("CS2: Leetify rating when there is one, otherwise the typed-in one stays", async () => {
  mock([["leetify", { ranks: { premier: 15420 }, recent_matches: [{ outcome: "tie", map_name: "de_mirage", score: [12, 12] }] }]]);
  const id = "76561198000000001";
  const r = await PROVIDERS.cs({ steamId: id }, { LEETIFY_KEY: "k" });
  assert.equal(r.score, 15.42); assert.equal(r.stats.recent.rows[0].win, null); assert.equal(r.stats.recent.rows[0].cells[1], "Mirage");
  assert.equal((await PROVIDERS.cs({ steamId: id }, {})).status, "manual");
});

test("Apex: doesn't insist on JSON (the tracker answers 406), key stays out of the URL", async () => {
  mock([["/bridge", { global: { rank: { rankName: "Gold", rankDiv: 2, rankScore: 6900 } } }]]);
  const r = await PROVIDERS.apex({ username: "x", platform: "PC" }, { APEX_KEY: "secret" });
  assert.equal(r.label, "Gold II"); assert.equal(r.detail, "6,900 RP");
  assert.match(calls[0].headers.Accept, /\*\/\*/); assert.ok(!calls[0].url.includes("secret"));
});

test("Deadlock: progress inside the subrank, and an outage isn't 'unranked'", async () => {
  const id = { steamId: "76561198000000001" };
  mock([["/rank", { badge: 46, rank: 4, subrank: 6, last_match: { player_rank_final_flat_progress: 25335 } }]]);
  const r = await PROVIDERS.dl(id, {});
  assert.equal(r.label, "Sentinel 6"); assert.equal(r.detail, "835 / 1,500 points");
  mock([["/rank", { error: "x" }, 503]]);
  await assert.rejects(PROVIDERS.dl(id, {}), /down/);
  await assert.rejects(PROVIDERS.dl({ steamId: "nope" }, {}), /Invalid Steam ID/);
});

test("Steam ids from whatever gets pasted", async () => {
  mock([["/id/gaben", "<profile><steamID64>76561197960287930</steamID64></profile>"]]);
  assert.equal(await resolveSteam("https://steamcommunity.com/profiles/76561198000000001/"), "76561198000000001");
  assert.equal(await resolveSteam("https://steamcommunity.com/id/gaben/"), "76561197960287930");
  assert.equal(await resolveSteam("gaben"), "76561197960287930");
  assert.equal(await resolveSteam("not a profile!"), null);
});
