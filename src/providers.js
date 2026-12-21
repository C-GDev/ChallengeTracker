// One fetcher per game. Each returns { score, label, detail, stats } or throws an Error
// with a short message the dashboard shows next to that player.
//
// stats is already formatted for the page, the same shape for every game:
//   { kpis: [{ label, value }], lists: [{ title, headers, rows: [[...]] }],
//     recent: { title, headers, rows: [{ win, cells: [...] }] } }
// All of these are community APIs: if one changes shape, fix it here.

import { game, scoreFor, parseRankText, labelFor, bandFor } from "../public/ladders.js";

const UA = { "User-Agent": "ranked-challenge-dashboard/1.0" };

async function getJSON(url, headers = {}) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: "application/json", ...UA, ...headers } });
  } catch {
    throw new Error("Tracker unreachable, try again later");
  }
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!res.ok) {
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

function need(v, what) {
  if (!v || !String(v).trim()) throw new Error(`Add ${what} in Settings`);
  return String(v).trim();
}

// ---------- formatting ----------
const n = (v, d = 0) => (v == null || !isFinite(v) ? "–" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v, d = 0) => (v == null || !isFinite(v) ? "–" : `${n(v, d)}%`);
const ratio = (a, b) => (b ? a / b : a || 0);
const hours = (sec) => (sec == null ? "–" : sec >= 3600 ? `${n(sec / 3600, 1)} h` : `${Math.round(sec / 60)} min`);
const title = (k) => String(k).replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const day = (t) => new Date(t).toISOString().slice(0, 10);
const kda = (k, d, a) => `${k ?? 0} / ${d ?? 0} / ${a ?? 0}`;

// Steam64 -> Steam32 account id (Deadlock uses the 32-bit id).
function steam32(id64) {
  return (BigInt(id64) - 76561197960265728n).toString();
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
  for (const plat of ["pc", "console"]) {
    for (const [role, r] of Object.entries(comp[plat] || {})) {
      if (!r || typeof r !== "object" || !r.division) continue;
      const score = scoreFor(g, r.division, r.tier);
      if (score != null && (!best || score > best.score)) best = { score, role };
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
  if (!best) {
    const e = new Error("No competitive rank this season");
    e.stats = stats;
    throw e;
  }
  return { score: best.score, label: labelFor(g, best.score), detail: `best role: ${best.role}`, stats };
}

// ---------- Valorant: HenrikDev API ----------
async function valorant(acc, env) {
  const g = game("val");
  const [name, tag] = need(acc.riotId, "a Riot ID").split("#");
  if (!tag) throw new Error("Riot ID needs a #tag");
  const region = (acc.region || "na").toLowerCase();
  if (!env.HENRIK_KEY) throw new Error("HENRIK_KEY secret is not set");
  const auth = { Authorization: env.HENRIK_KEY };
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
    const rounds = (m.rounds || []).length || (team ? team.rounds.won + team.rounds.lost : 0) || 1;
    const s = me.stats || {};
    const shots = (s.headshots || 0) + (s.bodyshots || 0) + (s.legshots || 0);
    tot.k += s.kills || 0; tot.d += s.deaths || 0; tot.a += s.assists || 0;
    tot.hs += s.headshots || 0; tot.shots += shots; tot.dmg += s.damage?.dealt || 0;
    tot.score += s.score || 0; tot.rounds += rounds; if (team?.won) tot.wins++;
    const ag = me.agent?.name || "?";
    agents[ag] = (agents[ag] || 0) + 1;
    const rr = rrBy[m.metadata?.match_id];
    rows.push({
      win: !!team?.won,
      cells: [
        m.metadata?.started_at ? day(m.metadata.started_at) : "",
        m.metadata?.map?.name || "",
        ag,
        team ? `${team.rounds.won}–${team.rounds.lost}` : "",
        kda(s.kills, s.deaths, s.assists),
        n((s.score || 0) / rounds),
        rr == null ? "–" : `${rr > 0 ? "+" : ""}${rr}`,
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
      headers: ["Agent", "Games"],
      rows: Object.entries(agents).sort((a, b) => b[1] - a[1]).map(([a, c]) => [a, n(c)]),
    }],
    recent: { title: "Last competitive games", headers: ["Date", "Map", "Agent", "Score", "K / D / A", "ACS", "RR"], rows },
  };
  if (!id || id < 3) {
    const e = new Error("Unranked this act");
    e.stats = stats;
    throw e;
  }
  const score = Math.min(id - 3, g.steps.length - 1) + Math.min(0.99, (cur.rr || 0) / 100);
  return { score, label: labelFor(g, score), detail: `${cur.rr ?? 0} RR`, stats };
}

// ---------- Marvel Rivals: marvelrivalsapi.com ----------
// The reply shape has changed before, so rank is found by searching for a rank-looking string.
function findRank(g, obj, depth = 0) {
  if (obj == null || depth > 6) return null;
  if (typeof obj === "string") return parseRankText(g, obj);
  if (Array.isArray(obj)) { for (const v of obj) { const r = findRank(g, v, depth + 1); if (r != null) return r; } return null; }
  if (typeof obj === "object") {
    const keys = Object.keys(obj).sort((a, b) => (/rank|tier|level/i.test(b) ? 1 : 0) - (/rank|tier|level/i.test(a) ? 1 : 0));
    for (const k of keys) {
      if (/history|match|hero/i.test(k)) continue;
      const r = findRank(g, obj[k], depth + 1); if (r != null) return r;
    }
  }
  return null;
}

async function rivals(acc, env) {
  const g = game("mr");
  const name = need(acc.username, "a Rivals username");
  if (!env.RIVALS_KEY) throw new Error("RIVALS_KEY secret is not set");
  const data = await getJSON(`https://marvelrivalsapi.com/api/v1/player/${encodeURIComponent(name)}`, { "x-api-key": env.RIVALS_KEY });
  const score = findRank(g, data.player?.rank ?? data.rank ?? data.player ?? data);

  const R = data.overall_stats?.ranked || {};
  const heroes = (data.heroes_ranked || []).slice().sort((a, b) => (b.play_time || 0) - (a.play_time || 0)).slice(0, 5);
  const stats = {
    kpis: [
      { label: "Ranked matches", value: n(R.total_matches) },
      { label: "Win rate", value: R.total_matches ? pct((R.total_wins / R.total_matches) * 100, 1) : "–" },
      { label: "KDA", value: R.total_deaths != null ? n(ratio((R.total_kills || 0) + (R.total_assists || 0), R.total_deaths), 2) : "–" },
      { label: "Kills / match", value: R.total_matches ? n(R.total_kills / R.total_matches, 1) : "–" },
      { label: "MVP / SVP", value: R.total_mvp != null ? `${n(R.total_mvp)} / ${n(R.total_svp)}` : "–" },
      { label: "Time played", value: R.total_time_played != null ? hours(R.total_time_played) : "–" },
      { label: "Level", value: n(data.player?.level) },
    ],
    lists: [{
      title: "Top heroes (ranked)",
      headers: ["Hero", "Matches", "Win rate", "KDA"],
      rows: heroes.map((h) => [title(h.hero_name || h.name || "?"), n(h.matches), h.matches ? pct((h.wins / h.matches) * 100) : "–", n(ratio((h.kills || 0) + (h.assists || 0), h.deaths), 2)]),
    }],
  };
  if (score == null) {
    const e = new Error("No ranked data found");
    e.stats = stats;
    throw e;
  }
  return { score, label: labelFor(g, score), stats };
}

// ---------- CS2: Leetify for Premier (if signed up), Steam for lifetime stats ----------
async function cs2(acc, env) {
  const id = need(acc.steamId, "a Steam ID");
  const [lt, steam] = await Promise.all([
    env.LEETIFY_KEY ? soft(getJSON(`https://api-public.cs-prod.leetify.com/v3/profile?steam64_id=${encodeURIComponent(id)}`, { _leetify_key: env.LEETIFY_KEY })) : null,
    env.STEAM_KEY ? soft(getJSON(`https://api.steampowered.com/ISteamUserStats/GetUserStatsForGame/v2/?appid=730&key=${encodeURIComponent(env.STEAM_KEY)}&steamid=${encodeURIComponent(id)}`)) : null,
  ]);
  const s = Object.fromEntries((steam?.playerstats?.stats || []).map((x) => [x.name, x.value]));
  const kpis = [];
  if (steam) {
    kpis.push(
      { label: "K/D (lifetime)", value: n(ratio(s.total_kills, s.total_deaths), 2) },
      { label: "Headshot %", value: s.total_kills ? pct((s.total_kills_headshot / s.total_kills) * 100, 1) : "–" },
      { label: "Accuracy", value: s.total_shots_fired ? pct((s.total_shots_hit / s.total_shots_fired) * 100, 1) : "–" },
      { label: "Match win rate", value: s.total_matches_played ? pct((s.total_matches_won / s.total_matches_played) * 100, 1) : "–" },
      { label: "MVPs", value: n(s.total_mvps) },
      { label: "Time played", value: hours(s.total_time_played) },
    );
  }
  const r = lt?.ranks || {};
  if (lt) {
    const rt = lt.rating || {};
    if (rt.aim != null) kpis.push({ label: "Leetify aim", value: n(rt.aim, 1) });
    if (rt.utility != null) kpis.push({ label: "Leetify utility", value: n(rt.utility, 1) });
    if (rt.positioning != null) kpis.push({ label: "Leetify positioning", value: n(rt.positioning, 1) });
    if (lt.winrate != null) kpis.push({ label: "Leetify win rate", value: pct(lt.winrate * (lt.winrate <= 1 ? 100 : 1), 1) });
  }
  const stats = kpis.length ? { kpis } : null;
  const rating = r.premier ?? null;
  // No Leetify rating: keep whatever was typed in by hand.
  if (!rating) return { manualOnly: true, stats };
  return { score: rating / 1000, label: n(rating), detail: `${bandFor(game("cs"), rating)} · Leetify`, stats };
}

// ---------- Apex: Mozambique Here API ----------
async function apex(acc, env) {
  const g = game("apex");
  const name = need(acc.username, "an EA name");
  if (!env.APEX_KEY) throw new Error("APEX_KEY secret is not set");
  const plat = (acc.platform || "PC").toUpperCase();
  const data = await getJSON(
    `https://api.mozambiquehe.re/bridge?auth=${encodeURIComponent(env.APEX_KEY)}&player=${encodeURIComponent(name)}&platform=${plat}`,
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
      title: `${sel.LegendName} trackers`,
      headers: ["Tracker", "Value"],
      rows: sel.data.map((t) => [t.name, n(t.value)]),
    }] : [],
  };
  if (!r?.rankName || /unranked/i.test(r.rankName)) {
    const e = new Error("Unranked this split");
    e.stats = stats;
    throw e;
  }
  const score = scoreFor(g, r.rankName, r.rankDiv || null);
  if (score == null) throw new Error(`Unknown rank ${r.rankName}`);
  return { score, label: labelFor(g, score), detail: r.rankScore != null ? `${n(r.rankScore)} RP` : undefined, stats };
}

// ---------- Deadlock: deadlock-api.com ----------
let heroNames = null;
async function deadlockHeroes() {
  if (heroNames) return heroNames;
  const list = await soft(getJSON("https://api.deadlock-api.com/v1/assets/heroes"));
  heroNames = Object.fromEntries((Array.isArray(list) ? list : []).map((h) => [h.id, h.name]));
  return heroNames;
}

async function deadlock(acc, env) {
  const g = game("dl");
  const id = steam32(need(acc.steamId, "a Steam ID"));
  const headers = env.DEADLOCK_KEY ? { "X-API-Key": env.DEADLOCK_KEY } : {};
  const base = "https://api.deadlock-api.com/v1/players";
  const [rank, history, heroStats, names] = await Promise.all([
    soft(getJSON(`${base}/${id}/rank`, headers)),
    soft(getJSON(`${base}/${id}/match-history`, headers)),
    soft(getJSON(`${base}/hero-stats?account_ids=${id}`, headers)),
    deadlockHeroes(),
  ]);
  const hero = (hid) => names[hid] || `Hero ${hid}`;
  const ranked = (Array.isArray(history) ? history : []).filter((m) => m.match_mode === 4 || m.ranked_display_badge != null).slice(0, 20);
  const tot = { k: 0, d: 0, a: 0, w: 0, nw: 0, min: 0 };
  const rows = ranked.map((m) => {
    const win = m.match_result === m.player_team;
    tot.k += m.player_kills; tot.d += m.player_deaths; tot.a += m.player_assists; tot.w += win ? 1 : 0;
    tot.nw += m.net_worth || 0; tot.min += (m.match_duration_s || 0) / 60;
    return {
      win,
      cells: [day(m.start_time * 1000), hero(m.hero_id), `${Math.round((m.match_duration_s || 0) / 60)} min`, kda(m.player_kills, m.player_deaths, m.player_assists), n(m.net_worth), m.ranked_delta == null ? "–" : `${m.ranked_delta > 0 ? "+" : ""}${m.ranked_delta}`],
    };
  });
  const hs = (Array.isArray(heroStats) ? heroStats : []).sort((a, b) => b.matches_played - a.matches_played);
  const all = hs.reduce((o, h) => ({ m: o.m + h.matches_played, w: o.w + h.wins }), { m: 0, w: 0 });
  const stats = {
    kpis: [
      { label: "Win rate (last 20 ranked)", value: rows.length ? pct((tot.w / rows.length) * 100) : "–" },
      { label: "KDA (last 20 ranked)", value: rows.length ? n(ratio(tot.k + tot.a, tot.d), 2) : "–" },
      { label: "Souls / min (last 20)", value: tot.min ? n(tot.nw / tot.min) : "–" },
      { label: "Matches (all time)", value: n(all.m) },
      { label: "Win rate (all time)", value: all.m ? pct((all.w / all.m) * 100, 1) : "–" },
    ],
    lists: [{
      title: "Top heroes",
      headers: ["Hero", "Matches", "Win rate", "KDA", "Souls / min"],
      rows: hs.slice(0, 5).map((h) => [hero(h.hero_id), n(h.matches_played), pct((h.wins / h.matches_played) * 100), n(ratio(h.kills + h.assists, h.deaths), 2), n(h.networth_per_min)]),
    }],
    recent: { title: "Last ranked matches", headers: ["Date", "Hero", "Length", "K / D / A", "Souls", "Rank change"], rows },
  };
  const tier = rank?.rank, sub = rank?.subrank;
  if (!tier) {
    const e = new Error("No ranked matches found");
    e.stats = stats;
    throw e;
  }
  const score = Math.min(g.steps.length - 1, (tier - 1) * 6 + Math.max(0, (sub || 1) - 1));
  return { score, label: labelFor(g, score), detail: "estimated", stats };
}

export const PROVIDERS = { ow: overwatch, val: valorant, mr: rivals, cs: cs2, apex, dl: deadlock };
