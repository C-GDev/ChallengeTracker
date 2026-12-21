// One fetcher per game. Each returns { score, label, detail } or throws an Error
// with a short message the dashboard can show next to that player.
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
    const msg = body?.error?.message || body?.message || body?.errors?.[0]?.message || body?.Error || `HTTP ${res.status}`;
    const err = new Error(res.status === 404 ? "Player not found" : String(msg).slice(0, 120));
    err.status = res.status;
    throw err;
  }
  if (body == null) throw new Error("Unexpected reply from tracker");
  return body;
}

function need(v, what) {
  if (!v || !String(v).trim()) throw new Error(`Add ${what} in Settings`);
  return String(v).trim();
}

// Steam64 -> Steam32 account id (Deadlock uses the 32-bit id).
function steam32(id64) {
  return (BigInt(id64) - 76561197960265728n).toString();
}

// Overwatch: OverFast API reads the public Blizzard career page. Uses the best role.
async function overwatch(acc) {
  const g = game("ow");
  const tag = need(acc.battletag, "a BattleTag").replace("#", "-");
  const data = await getJSON(`https://overfast-api.tekrop.fr/players/${encodeURIComponent(tag)}/summary`);
  if (data.privacy === "private") throw new Error("Career profile is private");
  const comp = data.competitive || {};
  let best = null;
  for (const plat of ["pc", "console"]) {
    for (const [role, r] of Object.entries(comp[plat] || {})) {
      if (!r || typeof r !== "object" || !r.division) continue;
      const score = scoreFor(g, r.division, r.tier);
      if (score != null && (!best || score > best.score)) best = { score, role, plat };
    }
  }
  if (!best) throw new Error("No competitive rank this season");
  return { score: best.score, label: labelFor(g, best.score), detail: `best role: ${best.role}` };
}

// Valorant: HenrikDev API v3.
async function valorant(acc, env) {
  const g = game("val");
  const [name, tag] = need(acc.riotId, "a Riot ID").split("#");
  if (!tag) throw new Error("Riot ID needs a #tag");
  const region = (acc.region || "na").toLowerCase();
  if (!env.HENRIK_KEY) throw new Error("HENRIK_KEY secret is not set");
  const data = await getJSON(
    `https://api.henrikdev.xyz/valorant/v3/mmr/${region}/pc/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`,
    { Authorization: env.HENRIK_KEY },
  );
  const cur = data.data?.current;
  const id = cur?.tier?.id;
  if (!id || id < 3) throw new Error("Unranked this act");
  const score = Math.min(id - 3, g.steps.length - 1) + Math.min(0.99, (cur.rr || 0) / 100);
  return { score, label: labelFor(g, score), detail: `${cur.rr ?? 0} RR` };
}

// Marvel Rivals: marvelrivalsapi.com. The reply shape has changed before, so we look for the
// first rank-looking string anywhere in it.
function findRank(g, obj, depth = 0) {
  if (obj == null || depth > 6) return null;
  if (typeof obj === "string") return parseRankText(g, obj);
  if (Array.isArray(obj)) { for (const v of obj) { const r = findRank(g, v, depth + 1); if (r != null) return r; } return null; }
  if (typeof obj === "object") {
    const keys = Object.keys(obj).sort((a, b) => (/rank|tier|level/i.test(b) ? 1 : 0) - (/rank|tier|level/i.test(a) ? 1 : 0));
    for (const k of keys) {
      if (/history|season_history|match/i.test(k)) continue;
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
  if (score == null) throw new Error("No ranked data found");
  return { score, label: labelFor(g, score) };
}

// CS2 Premier rating: Leetify public API. Key is optional.
async function cs2(acc, env) {
  const id = need(acc.steamId, "a Steam ID");
  const headers = env.LEETIFY_KEY ? { _leetify_key: env.LEETIFY_KEY } : {};
  const data = await getJSON(`https://api-public.cs-prod.leetify.com/v3/profile?steam64_id=${encodeURIComponent(id)}`, headers);
  const rating = data.ranks?.premier ?? data.premier ?? null;
  if (!rating) throw new Error("No Premier rating on Leetify");
  return { score: rating / 1000, label: Number(rating).toLocaleString("en-US"), detail: bandFor(game("cs"), rating) };
}

// Apex: Mozambique Here API.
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
  if (!r?.rankName || /unranked/i.test(r.rankName)) throw new Error("Unranked this split");
  const score = scoreFor(g, r.rankName, r.rankDiv || null);
  if (score == null) throw new Error(`Unknown rank ${r.rankName}`);
  return { score, label: labelFor(g, score), detail: r.rankScore != null ? `${r.rankScore.toLocaleString("en-US")} RP` : undefined };
}

// Deadlock: deadlock-api.com MMR estimate. rank = tier * 10 + subrank (1..6).
async function deadlock(acc, env) {
  const g = game("dl");
  const id = steam32(need(acc.steamId, "a Steam ID"));
  const headers = env.DEADLOCK_KEY ? { "X-API-Key": env.DEADLOCK_KEY } : {};
  const data = await getJSON(`https://api.deadlock-api.com/v1/players/mmr?account_ids=${id}`, headers);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("No ranked matches found");
  const rank = Number(row.rank ?? row.division * 10 + row.division_tier);
  const tier = row.division ?? Math.floor(rank / 10);
  const sub = row.division_tier ?? rank % 10;
  if (!tier) throw new Error("No ranked matches found");
  const score = Math.min(g.steps.length - 1, (tier - 1) * 6 + Math.max(0, sub - 1));
  return { score, label: labelFor(g, score), detail: "estimated" };
}

export const PROVIDERS = { ow: overwatch, val: valorant, mr: rivals, cs: cs2, apex, dl: deadlock };
