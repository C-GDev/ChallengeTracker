import { GAMES } from "../public/ladders.js";
import { PROVIDERS, SOURCES, resolveSteam } from "./providers.js";

// Three KV keys, so a slow refresh can never overwrite settings saved meanwhile:
//   config = { title, players: [{ id, name, accounts }], goals, enabled }
//   data   = { latest: {player: {game: entry}}, history: {player: {game: [[day, score]]}}, stats, refreshedAt }
//   auth   = { salt, hash }   the passcode chosen in the page (the EDIT_PASSCODE secret wins if set)
const HISTORY_DAYS = 400;
const MIN_REFRESH_MS = 60_000;
const MIN_PASSCODE = 6;
const PLAYERS = 3; // a refresh makes ~13 calls per player and Cloudflare's free plan allows 50

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function defaultConfig() {
  return {
    title: "Ranked challenge",
    players: Array.from({ length: PLAYERS }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, accounts: {} })),
    goals: Object.fromEntries(GAMES.map((g) => [g.id, g.defaultGoal])),
    enabled: Object.fromEntries(GAMES.map((g) => [g.id, true])),
  };
}

// ---------- storage ----------
// "state" is the single key used before config and data were split.
async function loadConfig(env) {
  return (await env.DB.get("config", "json")) || (await env.DB.get("state", "json"))?.config || defaultConfig();
}
async function loadData(env) {
  const d = (await env.DB.get("data", "json")) || (await env.DB.get("state", "json")) || {};
  return { latest: d.latest || {}, history: d.history || {}, stats: d.stats || {}, refreshedAt: d.refreshedAt || null };
}
const saveConfig = (env, c) => env.DB.put("config", JSON.stringify(c));
const saveData = (env, d) => env.DB.put("data", JSON.stringify(d));

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });

const isLinked = (g, acc) => g.account.some((f) => !f.options && acc?.[f.key]);

// What anyone with the link may see: ranks and names, but not the account names behind them.
async function publicState(env, config, data) {
  const { title, players, goals, enabled } = config;
  return {
    config: {
      title, goals, enabled,
      players: players.map((p) => ({
        id: p.id, name: p.name,
        linked: Object.fromEntries(GAMES.map((g) => [g.id, isLinked(g, p.accounts?.[g.id])])),
      })),
    },
    ...data,
    passcodeSet: !!env.EDIT_PASSCODE || !!(await env.DB.get("auth")),
  };
}

// ---------- passcode ----------
async function digest(salt, text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${text}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// "ok", "wrong", or "unset" when nobody has chosen a passcode yet.
async function checkPasscode(req, env) {
  const given = req.headers.get("x-passcode") || "";
  const auth = env.EDIT_PASSCODE ? null : await env.DB.get("auth", "json");
  if (!env.EDIT_PASSCODE && !auth) return "unset";
  // Header values are Latin-1 only, so the page sends the passcode URI-encoded.
  let pass; try { pass = decodeURIComponent(given); } catch { pass = given; }
  if (env.EDIT_PASSCODE) return (await digest("", pass)) === (await digest("", env.EDIT_PASSCODE)) ? "ok" : "wrong";
  return (await digest(auth.salt, pass)) === auth.hash ? "ok" : "wrong";
}

async function requirePasscode(req, env) {
  const ip = req.headers.get("cf-connecting-ip") || "local";
  if (env.GUESSES && !(await env.GUESSES.limit({ key: ip })).success) throw new HttpError(429, "Too many tries, wait a minute");
  const r = await checkPasscode(req, env);
  if (r === "wrong") throw new HttpError(401, "Wrong passcode");
  return r;
}

async function setPasscode(env, pass) {
  if (typeof pass !== "string" || pass.trim().length < MIN_PASSCODE) throw new HttpError(400, `Choose a passcode with at least ${MIN_PASSCODE} characters`);
  const salt = crypto.randomUUID();
  await env.DB.put("auth", JSON.stringify({ salt, hash: await digest(salt, pass) }));
}

// ---------- settings ----------
// Keep only what a person may type, so a bad save can't break the page.
async function clean(input) {
  const str = (v, n = 80) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const base = defaultConfig();
  const players = await Promise.all(base.players.map(async (b, i) => {
    const p = input.players?.find?.((x) => x?.id === b.id) || {};
    const name = str(p.name, 32) || b.name;
    const accounts = {};
    for (const g of GAMES) {
      accounts[g.id] = {};
      for (const f of g.account) {
        const v = str(p.accounts?.[g.id]?.[f.key]);
        accounts[g.id][f.key] = f.options ? (f.options.includes(v) ? v : f.options[0]) : v;
      }
    }
    for (const [id, key, what] of [["ow", "battletag", "BattleTag"], ["val", "riotId", "Riot ID"]]) {
      const v = accounts[id][key];
      if (v && !/^[^#]+#[^#]+$/.test(v)) throw new HttpError(400, `${name}'s ${what} needs the part after the #`);
    }
    // One Steam account covers CS2 and Deadlock.
    const steam = accounts.cs.steamId || accounts.dl.steamId;
    if (steam) {
      const id = await resolveSteam(steam);
      if (!id) throw new HttpError(400, `Couldn't find ${name}'s Steam profile. Paste the 17-digit Steam ID instead.`);
      accounts.cs.steamId = accounts.dl.steamId = id;
    }
    return { id: b.id, name, accounts };
  }));
  const goals = {}, enabled = {};
  for (const g of GAMES) {
    const v = input.goals?.[g.id];
    goals[g.id] = g.numeric ? Math.max(1000, Math.min(g.max, Number(v) || g.defaultGoal)) : (g.steps.some((s) => s.tier === v) ? v : g.defaultGoal);
    enabled[g.id] = input.enabled?.[g.id] !== false;
  }
  return { title: str(input.title, 60) || base.title, players, goals, enabled };
}

async function updateConfig(req, env) {
  const body = await req.json().catch(() => null);
  if (!body?.config) throw new HttpError(400, "Nothing to save");
  const auth = await requirePasscode(req, env);
  const old = await loadConfig(env);
  const config = await clean(body.config);
  if (auth === "unset") await setPasscode(env, body.newPasscode);
  await saveConfig(env, config);

  // A changed account means the stored rank belongs to the old one. History stays, since
  // people rename accounts, unless the page asks for it to be cleared.
  const data = await loadData(env);
  let dirty = false;
  for (const p of config.players) {
    const before = old.players.find((x) => x.id === p.id);
    for (const g of GAMES) {
      const main = g.account[0].key;
      const was = before?.accounts?.[g.id]?.[main] || "";
      // (a CS2 rating typed in by hand isn't tied to the Steam account)
      if (was && was !== p.accounts[g.id][main] && !g.numeric) {
        delete data.latest[p.id]?.[g.id]; delete data.stats[p.id]?.[g.id];
        dirty = true;
      }
      if (Array.isArray(body.clear) && body.clear.includes(`${p.id}.${g.id}`)) {
        delete data.latest[p.id]?.[g.id]; delete data.stats[p.id]?.[g.id]; delete data.history[p.id]?.[g.id];
        dirty = true;
      }
    }
  }
  if (dirty) await saveData(env, data);
  // KV can take a moment to show the new passcode, so don't read it back.
  return { ...(await publicState(env, config, data)), passcodeSet: true };
}

// ---------- ranks ----------
function record(data, p, g, entry, now) {
  const day = now.toISOString().slice(0, 10);
  const h = ((data.history[p] ||= {})[g] ||= []);
  if (h.length && h[h.length - 1][0] === day) h[h.length - 1][1] = entry.score; else h.push([day, entry.score]);
  if (h.length > HISTORY_DAYS) h.splice(0, h.length - HISTORY_DAYS);
  const peak = Math.max(entry.score, data.latest[p]?.[g]?.peak ?? -1, ...h.map((x) => x[1]));
  (data.latest[p] ||= {})[g] = { ...entry, peak, at: now.toISOString() };
}

export function applyResults(data, results, now) {
  for (const r of results) {
    const mine = (data.latest[r.p] ||= {});
    const prev = mine[r.g];
    if (r.stats) (data.stats[r.p] ||= {})[r.g] = { ...r.stats, at: now.toISOString() };
    if (r.status === "ranked") {
      record(data, r.p, r.g, { score: r.score, label: r.label, detail: r.detail || null }, now);
    } else if (r.status === "unranked") {
      mine[r.g] = { unranked: true, note: r.note, last: prev?.label || prev?.last || null, peak: prev?.peak ?? null, at: now.toISOString() };
    } else if (r.status === "manual") {
      // CS2 without Leetify: the typed-in rating stays, any old error goes
      if (prev?.score != null) { delete prev.error; delete prev.errorAt; } else delete mine[r.g];
    } else {
      // a tracker problem: keep the last good rank and flag it
      mine[r.g] = { ...prev, error: r.error, errorAt: now.toISOString() };
    }
  }
  data.refreshedAt = now.toISOString();
  return data;
}

async function refresh(env) {
  const config = await loadConfig(env);
  const jobs = [];
  for (const p of config.players) for (const g of GAMES) {
    const acc = p.accounts?.[g.id];
    if (!config.enabled[g.id] || !isLinked(g, acc)) continue;
    jobs.push(PROVIDERS[g.id](acc, env).then(
      (r) => ({ ...r, p: p.id, g: g.id }),
      (e) => ({ p: p.id, g: g.id, status: "error", error: e.message || "Lookup failed" }),
    ));
  }
  if (!jobs.length) return { config, data: await loadData(env) };
  const results = await Promise.all(jobs);
  // Read again after the lookups: a rating may have been typed in while they ran.
  const data = applyResults(await loadData(env), results, new Date());
  await saveData(env, data);
  return { config, data };
}

// Save a rating typed in by hand (CS2 Premier, when Leetify isn't set up).
async function manual(req, env) {
  if ((await requirePasscode(req, env)) === "unset") throw new HttpError(403, "Open Settings and choose a passcode first");
  const body = await req.json().catch(() => ({}));
  const config = await loadConfig(env);
  const g = GAMES.find((x) => x.id === body.game);
  const p = config.players.find((x) => x.id === body.player);
  if (!g?.numeric || !p) throw new HttpError(400, "Unknown player or game");
  const rating = Math.round(Number(body.rating));
  if (!(rating >= 1000 && rating <= g.max)) throw new HttpError(400, `Enter a rating between 1,000 and ${g.max.toLocaleString("en-US")}`);
  const data = await loadData(env);
  record(data, p.id, g.id, { score: rating / 1000, label: rating.toLocaleString("en-US"), detail: "Typed in" }, new Date());
  await saveData(env, data);
  return publicState(env, config, data);
}

// ---------- routes ----------
async function api(req, env, path) {
  if (!env.DB) throw new HttpError(503, "This preview has no saved ranks, add ?demo to the address to look around");
  switch (`${req.method} ${path}`) {
    case "GET /api/state":
      return publicState(env, await loadConfig(env), await loadData(env));
    case "GET /api/config": // Settings: the full config, and which tracker keys are in place
      await requirePasscode(req, env);
      return {
        config: await loadConfig(env),
        sources: SOURCES.map((s) => ({ ...s, ready: !s.key || !!env[s.key] })),
      };
    case "POST /api/config":
      return updateConfig(req, env);
    case "POST /api/manual":
      return manual(req, env);
    case "POST /api/refresh": {
      const data = await loadData(env);
      const recent = data.refreshedAt && Date.now() - Date.parse(data.refreshedAt) < MIN_REFRESH_MS;
      // Right after a settings save the page sends the passcode, which skips the wait.
      const trusted = req.headers.has("x-passcode") && (await requirePasscode(req, env)) === "ok";
      if (!trusted && (recent || (env.REFRESHES && !(await env.REFRESHES.limit({ key: "all" })).success))) {
        return { ...(await publicState(env, await loadConfig(env), data)), note: "Already refreshed in the last minute" };
      }
      const r = await refresh(env);
      return publicState(env, r.config, r.data);
    }
    default: throw new HttpError(404, "Not found");
  }
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      return json(await api(req, env, pathname));
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Something went wrong on the server" }, 500);
    }
  },

  // Runs on the cron in wrangler.jsonc.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(refresh(env));
  },
};
