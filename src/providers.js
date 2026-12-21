// One fetcher per game. Each returns { status, stats, ... }:
//   ranked    { score, label, detail }  a current rank
//   unranked  { note }                  the account is fine but has no rank right now
//   manual    {}                        no rank source, a typed-in rating stays (CS2)
// or throws an Error whose short message the dashboard shows next to that player.
//
// stats is already formatted for the page, the same shape for every game:
//   { kpis: [{ label, value }], lists: [{ title, headers, rows: [[...]] }],
//     recent: { title, headers, rows: [{ win, cells: [...] }] } }
// win is true, false, or null for a draw.
// All of these are community APIs: if one changes shape, fix it here.

import { game, scoreFor, parseRankText, labelFor, bandFor } from "../public/ladders.js";

// Shown in Settings so it's clear which trackers still need a key.
export const SOURCES = [
  { games: "Overwatch", name: "OverFast", key: null },
  { games: "Valorant", name: "HenrikDev", key: "HENRIK_KEY" },
  { games: "Marvel Rivals", name: "MarvelRivalsAPI", key: "RIVALS_KEY" },
  { games: "CS2 lifetime stats", name: "Steam", key: "STEAM_KEY" },
  { games: "CS2 automatic rating", name: "Leetify", key: "LEETIFY_KEY", optional: true },
  { games: "Apex Legends", name: "Mozambique Here", key: "APEX_KEY" },
  { games: "Deadlock", name: "deadlock-api", key: null },
];

const UA = { "User-Agent": "ranked-challenge-dashboard/2.0" };
const TIMEOUT_MS = 20_000;

// The Apex tracker answers 406 to a strict "application/json", so accept anything as a fallback.
async function getJSON(url, headers = {}) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: "application/json, */*;q=0.5", ...UA, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Error("Tracker unreachable, try again later");
  }
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!res.ok) {
    if (res.status === 429) throw new Error("Tracker is busy, try again in a few minutes");
    if (res.status >= 500) throw new Error("Tracker is down, try again later");
    if (res.status === 401 || res.status === 403) throw new Error("Tracker refused the API key");
    const msg = body?.error?.message || body?.error || body?.message || body?.errors?.[0]?.message || body?.Error || `HTTP ${res.status}`;
    const err = new Error(res.status === 404 ? "Player not found" : String(msg).slice(0, 120));
    err.status = res.status;
    throw err;
  }
  if (body == null) throw new Error(String(text).trim().slice(0, 120) || "Unexpected reply from tracker");
  return body;
}

// Swallow errors for optional extras so one failing call doesn't lose the rank.
const soft = (p) => p.catch(() => null);

function needKey(env, name) {
  if (!env[name]) throw new Error("Tracker key not added yet");
  return env[name];
}

const ranked = (g, score, detail, stats) => ({ status: "ranked", score, label: labelFor(g, score), detail, stats });
const unranked = (stats, note = "Not ranked this season") => ({ status: "unranked", note, stats });

function need(v, what) {
  if (!v || !String(v).trim()) throw new Error(`Add ${what} in Settings`);
  return String(v).trim();
}

// ---------- formatting ----------
const n = (v, d = 0) => (v == null || !isFinite(v) ? "–" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v, d = 0) => (v == null || !isFinite(v) ? "–" : `${n(v, d)}%`);
const ratio = (a, b) => (b ? a / b : a || 0);
const hours = (sec) => (sec == null || !isFinite(sec) ? "–" : sec >= 3600 ? `${n(sec / 3600, 1)} h` : `${Math.round(sec / 60)} min`);
const title = (k) => String(k).replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const day = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const kda = (k, d, a) => `${k ?? 0} / ${d ?? 0} / ${a ?? 0}`;

const signed = (v) => (v == null ? "–" : `${v > 0 ? "+" : ""}${n(v)}`);

// Steam64 -> Steam32 account id (Deadlock uses the 32-bit id).
const STEAM_BASE = 76561197960265728n;
function steam32(id64) {
  if (!/^7656\d{13}$/.test(id64)) throw new Error("Steam ID isn't valid, check Settings");
  return (BigInt(id64) - STEAM_BASE).toString();
}

// Turn whatever people paste (17-digit ID, profile link, custom name) into a Steam64 id.
export async function resolveSteam(input) {
  const v = String(input).trim();
  const id = v.match(/7656\d{13}(?!\d)/)?.[0];
  if (id) return id;
  const name = v.match(/steamcommunity\.com\/id\/([\w-]+)/i)?.[1] || (/^[\w-]{2,32}$/.test(v) ? v : null);
  if (!name) return null;
  try {
    const res = await fetch(`https://steamcommunity.com/id/${encodeURIComponent(name)}/?xml=1`, { headers: UA, signal: AbortSignal.timeout(8000) });
    return (await res.text()).match(/<steamID64>(7656\d{13})<\/steamID64>/)?.[1] || null;
  } catch { return null; }
}

// ---------- Overwatch: OverFast API (public career profile) ----------
async function overwatch(acc) {
  const g = game("ow");
  const tag = encodeURIComponent(need(acc.battletag, "a BattleTag").replace("#", "-"));
  const [data, st] = await Promise.all([
    getJSON(`https://overfast-api.tekrop.fr/players/${tag}/summary`),
    soft(getJSON(`https://overfast-api.tekrop.fr/players/${tag}/stats/summary?gamemode=competitive`)),
  ]);
  if (data.privacy === "private") throw new Error("Career profile is private");
  const comp = data.competitive || {};
  let best = null;
  const roleRanks = [];
  for (const plat of ["pc", "console"]) {
    for (const [role, r] of Object.entries(comp[plat] || {})) {
      if (!r || typeof r !== "object" || !r.division) continue;
      const score = scoreFor(g, r.division, r.tier);
      if (score == null) throw new Error(`Unknown rank "${title(r.division)}"`);
      roleRanks.push([`${role === "open" ? "Open queue" : title(role)}${plat === "console" ? " (console)" : ""}`, labelFor(g, score)]);
      if (!best || score > best.score) best = { score, role };
    }
  }

  let stats = null;
  if (st?.general) {
    const G = st.general;
    stats = {
      kpis: [
        { label: "Games played", value: n(G.games_played) },
        { label: "Win rate", value: pct(G.winrate, 1) },
        { label: "KDA", value: n(G.kda, 2) },
        { label: "Eliminations / 10 min", value: n(G.average?.eliminations, 1) },
        { label: "Deaths / 10 min", value: n(G.average?.deaths, 1) },
        { label: "Damage / 10 min", value: n(G.average?.damage) },
        { label: "Healing / 10 min", value: n(G.average?.healing) },
        { label: "Time played", value: hours(G.time_played) },
      ],
      lists: [
        { title: "Rank by role", headers: ["Role", "Rank"], rows: roleRanks },
        {
          title: "Roles",
          headers: ["Role", "Games", "Win rate", "KDA"],
          rows: Object.entries(st.roles || {}).sort((a, b) => b[1].time_played - a[1].time_played)
            .map(([r, v]) => [title(r), n(v.games_played), pct(v.winrate), n(v.kda, 2)]),
        },
        {
          title: "Top heroes",
          headers: ["Hero", "Time", "Win rate", "KDA"],
          rows: Object.entries(st.heroes || {}).sort((a, b) => b[1].time_played - a[1].time_played).slice(0, 5)
            .map(([h, v]) => [title(h), hours(v.time_played), v.games_played ? pct(v.winrate) : "–", n(v.kda, 2)]),
        },
      ],
    };
  }
  if (!best) return unranked(stats);
  return ranked(g, best.score, best.role === "open" ? "Open queue" : `${title(best.role)} role`, stats);
}

// ---------- Valorant: HenrikDev API ----------
async function valorant(acc, env) {
  const g = game("val");
  const [name, tag] = need(acc.riotId, "a Riot ID").split("#");
  if (!tag) throw new Error("Riot ID needs a #tag");
  const region = (acc.region || "na").toLowerCase();
  const auth = { Authorization: needKey(env, "HENRIK_KEY") };
  const who = `${region}/pc/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`;
  const [mmr, matches, hist] = await Promise.all([
    getJSON(`https://api.henrikdev.xyz/valorant/v3/mmr/${who}`, auth),
    soft(getJSON(`https://api.henrikdev.xyz/valorant/v4/matches/${who}?mode=competitive&size=10`, auth)),
    soft(getJSON(`https://api.henrikdev.xyz/valorant/v2/mmr-history/${who}`, auth)),
  ]);
  const cur = mmr.data?.current;
  const id = cur?.tier?.id;

  const rrBy = Object.fromEntries((hist?.data?.history || []).map((h) => [h.match_id, h.last_change]));
  const rows = [];
  const tot = { k: 0, d: 0, a: 0, hs: 0, shots: 0, dmg: 0, score: 0, rounds: 0, wins: 0 };
  const agents = {};
  for (const m of matches?.data || []) {
    const me = (m.players || []).find((p) => p.name?.toLowerCase() === name.toLowerCase() && p.tag?.toLowerCase() === tag.toLowerCase());
    if (!me) continue;
    const team = (m.teams || []).find((t) => t.team_id === me.team_id);
    const rounds = (m.rounds || []).length || (team?.rounds ? team.rounds.won + team.rounds.lost : 0) || 1;
    const s = me.stats || {};
    const shots = (s.headshots || 0) + (s.bodyshots || 0) + (s.legshots || 0);
    tot.k += s.kills || 0; tot.d += s.deaths || 0; tot.a += s.assists || 0;
    tot.hs += s.headshots || 0; tot.shots += shots; tot.dmg += s.damage?.dealt || 0;
    tot.score += s.score || 0; tot.rounds += rounds; if (team?.won) tot.wins++;
    const draw = team && team.rounds?.won === team.rounds?.lost;
    const ag = me.agent?.name || "?";
    const A = (agents[ag] ||= { games: 0, wins: 0, k: 0, d: 0 });
    A.games++; A.wins += team?.won ? 1 : 0; A.k += s.kills || 0; A.d += s.deaths || 0;
    const rr = rrBy[m.metadata?.match_id];
    rows.push({
      win: draw ? null : !!team?.won,
      cells: [
        m.metadata?.started_at ? day(m.metadata.started_at) : "",
        m.metadata?.map?.name || "",
        ag,
        team?.rounds ? `${team.rounds.won}–${team.rounds.lost}` : "",
        kda(s.kills, s.deaths, s.assists),
        n((s.score || 0) / rounds),
        signed(rr),
      ],
    });
  }
  const stats = {
    kpis: [
      { label: "Peak rank", value: mmr.data?.peak?.tier?.name || "–" },
      { label: "RR", value: n(cur?.rr) },
      { label: "Win rate (last 10)", value: rows.length ? pct((tot.wins / rows.length) * 100) : "–" },
      { label: "K/D (last 10)", value: rows.length ? n(ratio(tot.k, tot.d), 2) : "–" },
      { label: "ACS (last 10)", value: rows.length ? n(tot.score / tot.rounds) : "–" },
      { label: "ADR (last 10)", value: rows.length ? n(tot.dmg / tot.rounds) : "–" },
      { label: "Headshot % (last 10)", value: tot.shots ? pct((tot.hs / tot.shots) * 100, 1) : "–" },
    ],
    lists: [{
      title: "Agents (last 10)",
      headers: ["Agent", "Games", "Win rate", "K/D"],
      rows: Object.entries(agents).sort((a, b) => b[1].games - a[1].games).slice(0, 5)
        .map(([a, v]) => [a, n(v.games), pct((v.wins / v.games) * 100), n(ratio(v.k, v.d), 2)]),
    }],
    recent: { title: "Last competitive games", headers: ["Date", "Map", "Agent", "Score", "K / D / A", "ACS", "RR"], rows },
  };
  if (!id || id < 3) return unranked(stats, "Not ranked this act");
  const score = Math.min(id - 3, g.steps.length - 1) + Math.min(0.99, Math.max(0, (cur.rr || 0) / 100));
  return ranked(g, score, `${cur.rr ?? 0} RR`, stats);
}

// ---------- Marvel Rivals: marvelrivalsapi.com ----------
// player.rank.rank is text like "Diamond II". rank_game_season has a level per season
// (1 = Bronze III, 23 = One Above All), used when the text is missing or unreadable.
function rivalsScore(g, player) {
  const text = parseRankText(g, player?.rank?.rank);
  if (text != null) return text;
  const seasons = Object.entries(player?.info?.rank_game_season || {}).sort((a, b) => Number(b[0]) - Number(a[0]));
  const level = seasons[0]?.[1]?.level;
  return level >= 1 && level <= g.steps.length ? level - 1 : null;
}

async function rivals(acc, env) {
  const g = game("mr");
  const name = need(acc.username, "a Rivals username");
  const auth = { "x-api-key": needKey(env, "RIVALS_KEY") };
  const url = `https://marvelrivalsapi.com/api/v1/player/${encodeURIComponent(name)}`;
  const data = await getJSON(url, auth);
  // This tracker only re-reads a player when asked, at most every 30 minutes. The new
  // numbers arrive a few minutes later, so the next refresh picks them up.
  await soft(getJSON(`${url}/update`, auth));
  if (data.isPrivate || data.player?.isPrivate) throw new Error("Rivals profile is private");
  const score = rivalsScore(g, data.player);

  const R = data.overall_stats?.ranked || {};
  const heroes = (data.heroes_ranked || []).slice().sort((a, b) => (b.play_time || 0) - (a.play_time || 0)).slice(0, 5);
  const stats = {
    kpis: [
      { label: "Ranked matches", value: n(R.total_matches) },
      { label: "Win rate", value: R.total_matches ? pct((R.total_wins / R.total_matches) * 100, 1) : "–" },
      { label: "KDA", value: R.total_deaths != null ? n(ratio((R.total_kills || 0) + (R.total_assists || 0), R.total_deaths), 2) : "–" },
      { label: "Kills / match", value: R.total_matches ? n(R.total_kills / R.total_matches, 1) : "–" },
      { label: "MVP / SVP", value: R.total_mvp != null ? `${n(R.total_mvp)} / ${n(R.total_svp)}` : "–" },
      { label: "Time played", value: R.total_time_played_raw ? hours(R.total_time_played_raw) : R.total_time_played || "–" },
      { label: "Level", value: n(data.player?.level) },
    ],
    lists: [{
      title: "Top heroes (ranked)",
      headers: ["Hero", "Matches", "Win rate", "KDA"],
      rows: heroes.map((h) => [title(h.hero_name || h.name || "?"), n(h.matches), h.matches ? pct((h.wins / h.matches) * 100) : "–", n(ratio((h.kills || 0) + (h.assists || 0), h.deaths), 2)]),
    }],
  };
  if (score == null) return unranked(stats);
  return ranked(g, score, null, stats);
}

// ---------- CS2: Leetify for Premier (if signed up), Steam for lifetime stats ----------
async function cs2(acc, env) {
  const id = need(acc.steamId, "a Steam profile");
  const [lt, steam] = await Promise.all([
    env.LEETIFY_KEY ? soft(getJSON(`https://api-public.cs-prod.leetify.com/v3/profile?steam64_id=${encodeURIComponent(id)}`, { _leetify_key: env.LEETIFY_KEY })) : null,
    env.STEAM_KEY ? soft(getJSON(`https://api.steampowered.com/ISteamUserStats/GetUserStatsForGame/v2/?appid=730&key=${encodeURIComponent(env.STEAM_KEY)}&steamid=${encodeURIComponent(id)}`)) : null,
  ]);
  const s = Object.fromEntries((steam?.playerstats?.stats || []).map((x) => [x.name, x.value]));
  const kpis = [];
  if (s.total_kills) {
    kpis.push(
      { label: "K/D (lifetime)", value: n(ratio(s.total_kills, s.total_deaths), 2) },
      { label: "Headshot % (lifetime)", value: pct((s.total_kills_headshot / s.total_kills) * 100, 1) },
      { label: "Accuracy (lifetime)", value: s.total_shots_fired ? pct((s.total_shots_hit / s.total_shots_fired) * 100, 1) : "–" },
      { label: "Match win rate (lifetime)", value: s.total_matches_played ? pct((s.total_matches_won / s.total_matches_played) * 100, 1) : "–" },
      { label: "MVPs", value: n(s.total_mvps) },
      { label: "Time played", value: hours(s.total_time_played) },
    );
  }
  let recent = null;
  if (lt) {
    const rt = lt.rating || {}, st = lt.stats || {};
    const add = (label, v, d = 1, unit = "") => { if (v != null) kpis.push({ label, value: `${n(v, d)}${unit}` }); };
    add("Leetify aim", rt.aim);
    add("Leetify utility", rt.utility);
    add("Leetify positioning", rt.positioning);
    add("Reaction time", st.reaction_time_ms, 0, " ms");
    add("Crosshair placement error", st.preaim, 1, "°");
    recent = {
      title: "Recent matches",
      headers: ["Date", "Map", "Score", "Reaction"],
      rows: (lt.recent_matches || []).slice(0, 20).map((m) => ({
        win: m.outcome === "win" ? true : m.outcome === "loss" ? false : null,
        cells: [m.finished_at ? day(m.finished_at) : "", title(String(m.map_name || "").replace(/^(de|cs)_/, "")), (m.score || []).join("–"), m.reaction_time_ms ? `${n(m.reaction_time_ms)} ms` : "–"],
      })),
    };
  }
  const stats = kpis.length || recent ? { kpis, recent } : null;
  const rating = lt?.ranks?.premier;
  if (!rating) return { status: "manual", stats };
  return ranked(game("cs"), rating / 1000, `${bandFor(game("cs"), rating)}, from Leetify`, stats);
}

// ---------- Apex: Mozambique Here API ----------
async function apex(acc, env) {
  const g = game("apex");
  const name = need(acc.username, "an EA name");
  const auth = { Authorization: needKey(env, "APEX_KEY") };
  const plat = (acc.platform || "PC").toUpperCase();
  const data = await getJSON(
    `https://api.mozambiquehe.re/bridge?player=${encodeURIComponent(name)}&platform=${encodeURIComponent(plat)}`, auth,
  );
  if (data.Error) throw new Error(String(data.Error).slice(0, 120));
  const r = data.global?.rank;
  const sel = data.legends?.selected;
  const stats = {
    kpis: [
      { label: "Ranked points", value: n(r?.rankScore) },
      { label: "Account level", value: n(data.global?.level) },
      { label: "Total kills (trackers)", value: n(data.total?.kills?.value) },
      { label: "Damage (trackers)", value: n(data.total?.damage?.value) },
      { label: "Selected legend", value: sel?.LegendName || "–" },
    ],
    lists: sel?.data?.length ? [{
      title: "Selected legend's trackers",
      headers: ["Tracker", "Value"],
      rows: sel.data.map((t) => [t.name, n(t.value)]),
    }] : [],
  };
  if (!r?.rankName || /unranked/i.test(r.rankName)) return unranked(stats, "Not ranked this split");
  const score = scoreFor(g, r.rankName, r.rankDiv || null);
  if (score == null) throw new Error(`Unknown rank "${r.rankName}"`);
  return ranked(g, score, r.rankScore != null ? `${n(r.rankScore)} RP` : null, stats);
}

// ---------- Deadlock: deadlock-api.com ----------
let heroNames = null;
async function deadlockHeroes() {
  if (heroNames) return heroNames;
  const list = await soft(getJSON("https://api.deadlock-api.com/v1/assets/heroes"));
  if (!Array.isArray(list) || !list.length) return {}; // don't remember a failed lookup
  heroNames = Object.fromEntries(list.map((h) => [h.id, h.name]));
  return heroNames;
}

// How far into the current subrank, 0..1. Progress is one running total: a tier is five
// subranks of 1,000 points and a last one of 1,500. Eternus works differently.
function deadlockPoints(rank) {
  const flat = rank?.last_match?.player_rank_final_flat_progress;
  if (flat == null || !rank.rank || rank.rank >= 11) return null;
  const size = rank.subrank === 6 ? 1500 : 1000;
  const into = flat - ((rank.rank - 1) * 6500 + (rank.subrank - 1) * 1000);
  return into >= 0 && into < size ? { into, size } : null;
}

async function deadlock(acc, env) {
  const g = game("dl");
  const id = steam32(need(acc.steamId, "a Steam profile"));
  const headers = env.DEADLOCK_KEY ? { "X-API-Key": env.DEADLOCK_KEY } : {};
  const base = "https://api.deadlock-api.com/v1/players";
  const [rank, history, heroStats, names] = await Promise.all([
    getJSON(`${base}/${id}/rank`, headers),
    soft(getJSON(`${base}/${id}/match-history`, headers)),
    soft(getJSON(`${base}/hero-stats?account_ids=${id}&match_mode=ranked`, headers)),
    deadlockHeroes(),
  ]);
  const hero = (hid) => names[hid] || `Hero ${hid}`;
  const played = (Array.isArray(history) ? history : []).filter((m) => m.match_mode === 4 || m.ranked_display_badge != null).slice(0, 20);
  const tot = { k: 0, d: 0, a: 0, w: 0, nw: 0, min: 0 };
  const rows = played.map((m) => {
    const win = m.match_result === m.player_team;
    tot.k += m.player_kills; tot.d += m.player_deaths; tot.a += m.player_assists; tot.w += win ? 1 : 0;
    tot.nw += m.net_worth || 0; tot.min += (m.match_duration_s || 0) / 60;
    return {
      win,
      cells: [day(m.start_time * 1000), hero(m.hero_id), `${Math.round((m.match_duration_s || 0) / 60)} min`, kda(m.player_kills, m.player_deaths, m.player_assists), n(m.net_worth), signed(m.ranked_delta)],
    };
  });
  const hs = (Array.isArray(heroStats) ? heroStats : []).sort((a, b) => b.matches_played - a.matches_played);
  const all = hs.reduce((o, h) => ({ m: o.m + h.matches_played, w: o.w + h.wins }), { m: 0, w: 0 });
  const stats = {
    kpis: [
      { label: "Win rate (last 20 ranked)", value: rows.length ? pct((tot.w / rows.length) * 100) : "–" },
      { label: "KDA (last 20 ranked)", value: rows.length ? n(ratio(tot.k + tot.a, tot.d), 2) : "–" },
      { label: "Souls / min (last 20)", value: tot.min ? n(tot.nw / tot.min) : "–" },
      { label: "Ranked matches", value: n(all.m) },
      { label: "Ranked win rate", value: all.m ? pct((all.w / all.m) * 100, 1) : "–" },
    ],
    lists: [{
      title: "Top heroes (ranked)",
      headers: ["Hero", "Matches", "Win rate", "KDA", "Souls / min"],
      rows: hs.slice(0, 5).map((h) => [hero(h.hero_id), n(h.matches_played), pct((h.wins / h.matches_played) * 100), n(ratio(h.kills + h.assists, h.deaths), 2), n(h.networth_per_min)]),
    }],
    recent: { title: "Last ranked matches", headers: ["Date", "Hero", "Length", "K / D / A", "Souls", "Points"], rows },
  };
  if (!rank?.rank) return unranked(stats, rows.length ? "Still in placements" : "No ranked matches yet");
  const pts = deadlockPoints(rank);
  const score = Math.min(g.steps.length - 1, (rank.rank - 1) * 6 + Math.max(0, (rank.subrank || 1) - 1)) + (pts ? Math.min(0.99, pts.into / pts.size) : 0);
  return ranked(g, score, pts ? `${n(pts.into)} / ${n(pts.size)} points` : null, stats);
}

export const PROVIDERS = { ow: overwatch, val: valorant, mr: rivals, cs: cs2, apex, dl: deadlock };
