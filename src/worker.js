import { GAMES } from "../public/ladders.js";
import { PROVIDERS } from "./providers.js";

// Everything lives in one KV key so a refresh is a single write.
// state = { config, latest: {player: {game: entry}}, history: {player: {game: [[day, score]]}}, refreshedAt }
const KEY = "state";
const HISTORY_DAYS = 400;
const MIN_REFRESH_MS = 60_000;

function defaultConfig() {
  return {
    title: "Ranked challenge",
    players: [
      { id: "p1", name: "Player 1", accounts: {} },
      { id: "p2", name: "Player 2", accounts: {} },
      { id: "p3", name: "Player 3", accounts: {} },
    ],
    goals: Object.fromEntries(GAMES.map((g) => [g.id, g.defaultGoal])),
    enabled: Object.fromEntries(GAMES.map((g) => [g.id, true])),
  };
}

async function load(env) {
  const s = (await env.DB.get(KEY, "json")) || {};
  return { config: s.config || defaultConfig(), latest: s.latest || {}, history: s.history || {}, stats: s.stats || {}, refreshedAt: s.refreshedAt || null };
}
const save = (env, s) => env.DB.put(KEY, JSON.stringify(s));

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// Keep only what a person may type, so a bad save can't break the page.
function clean(input) {
  const str = (v, n = 80) => (typeof v === "string" ? v.slice(0, n) : "");
  const base = defaultConfig();
  const players = (Array.isArray(input.players) ? input.players : base.players).slice(0, 6).map((p, i) => ({
    id: str(p.id, 12).replace(/[^a-z0-9]/gi, "") || `p${i + 1}`,
    name: str(p.name, 32) || `Player ${i + 1}`,
    accounts: Object.fromEntries(GAMES.map((g) => [g.id, Object.fromEntries(g.account.map((f) => [f.key, str(p.accounts?.[g.id]?.[f.key])]))])),
  }));
  const goals = {}, enabled = {};
  for (const g of GAMES) {
    const v = input.goals?.[g.id];
    goals[g.id] = g.numeric ? Math.max(0, Math.min(g.max, Number(v) || g.defaultGoal)) : (g.steps.some((s) => s.tier === v) ? v : g.defaultGoal);
    enabled[g.id] = input.enabled?.[g.id] !== false;
  }
  return { title: str(input.title, 60) || base.title, players, goals, enabled };
}

async function refresh(env, onlyPlayer) {
  const s = await load(env);
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const jobs = [];
  for (const p of s.config.players) {
    if (onlyPlayer && p.id !== onlyPlayer) continue;
    for (const g of GAMES) {
      if (!s.config.enabled[g.id]) continue;
      const acc = p.accounts?.[g.id] || {};
      if (!Object.values(acc).some((v) => v && String(v).trim() && !["na", "PC"].includes(v))) continue; // nothing entered
      jobs.push(
        PROVIDERS[g.id](acc, env).then(
          (r) => ({ p: p.id, g: g.id, ok: true, ...r }),
          (e) => ({ p: p.id, g: g.id, ok: false, error: e.message || "Lookup failed", stats: e.stats || null }),
        ),
      );
    }
  }
  const results = await Promise.all(jobs);
  for (const r of results) {
    s.latest[r.p] ||= {};
    const prev = s.latest[r.p][r.g];
    if (r.stats) ((s.stats[r.p] ||= {})[r.g] = { ...r.stats, at: now.toISOString() });
    if (r.ok && r.manualOnly) {
      // rating is typed in by hand (CS2 without Leetify): keep it, clear any old error
      if (prev) { delete prev.error; delete prev.errorAt; }
    } else if (r.ok) {
      const peak = Math.max(r.score, prev?.peak ?? -1);
      s.latest[r.p][r.g] = { score: r.score, label: r.label, detail: r.detail || null, peak, at: now.toISOString() };
      s.history[r.p] ||= {};
      const h = (s.history[r.p][r.g] ||= []);
      if (h.length && h[h.length - 1][0] === day) h[h.length - 1][1] = r.score; else h.push([day, r.score]);
      if (h.length > HISTORY_DAYS) h.splice(0, h.length - HISTORY_DAYS);
    } else {
      // keep the last good rank, just flag the error
      s.latest[r.p][r.g] = { ...(prev || {}), error: r.error, errorAt: now.toISOString() };
    }
  }
  s.refreshedAt = now.toISOString();
  await save(env, s);
  return s;
}

// Save a rank typed in by hand (used for CS2 Premier when Leetify isn't set up).
async function manual(env, body) {
  const s = await load(env);
  const g = GAMES.find((x) => x.id === body.game);
  const p = s.config.players.find((x) => x.id === body.player);
  if (!g || !p || !g.numeric) throw new Error("Unknown player or game");
  const rating = Math.round(Number(body.rating));
  if (!(rating >= 1000 && rating <= g.max)) throw new Error(`Enter a rating between 1,000 and ${g.max.toLocaleString("en-US")}`);
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const score = rating / 1000;
  s.latest[p.id] ||= {};
  const prev = s.latest[p.id][g.id];
  s.latest[p.id][g.id] = { score, label: rating.toLocaleString("en-US"), detail: "entered by hand", peak: Math.max(score, prev?.peak ?? -1), at: now.toISOString() };
  s.history[p.id] ||= {};
  const h = (s.history[p.id][g.id] ||= []);
  if (h.length && h[h.length - 1][0] === day) h[h.length - 1][1] = score; else h.push([day, score]);
  await save(env, s);
  return s;
}

function authorized(req, env) {
  if (!env.EDIT_PASSCODE) return true; // no passcode set yet: open editing
  return req.headers.get("x-passcode") === env.EDIT_PASSCODE;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

    try {
      if (url.pathname === "/api/state" && req.method === "GET") {
        const s = await load(env);
        return json({ ...s, passcodeRequired: !!env.EDIT_PASSCODE });
      }
      if (url.pathname === "/api/config" && req.method === "POST") {
        if (!authorized(req, env)) return json({ error: "Wrong passcode" }, 401);
        const s = await load(env);
        s.config = clean(await req.json());
        // drop data for players that were removed
        const ids = new Set(s.config.players.map((p) => p.id));
        for (const k of Object.keys(s.latest)) if (!ids.has(k)) delete s.latest[k];
        for (const k of Object.keys(s.history)) if (!ids.has(k)) delete s.history[k];
        for (const k of Object.keys(s.stats)) if (!ids.has(k)) delete s.stats[k];
        await save(env, s);
        return json({ ...s, passcodeRequired: !!env.EDIT_PASSCODE });
      }
      if (url.pathname === "/api/manual" && req.method === "POST") {
        if (!authorized(req, env)) return json({ error: "Wrong passcode" }, 401);
        try {
          const s = await manual(env, await req.json());
          return json({ ...s, passcodeRequired: !!env.EDIT_PASSCODE });
        } catch (e) {
          return json({ error: e.message }, 400);
        }
      }
      if (url.pathname === "/api/refresh" && req.method === "POST") {
        const cur = await load(env);
        const player = url.searchParams.get("player");
        if (!player && cur.refreshedAt && Date.now() - Date.parse(cur.refreshedAt) < MIN_REFRESH_MS) {
          return json({ ...cur, passcodeRequired: !!env.EDIT_PASSCODE, note: "Refreshed less than a minute ago" });
        }
        const s = await refresh(env, player);
        return json({ ...s, passcodeRequired: !!env.EDIT_PASSCODE });
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      return json({ error: e.message || "Server error" }, 500);
    }
  },

  // Daily snapshot, set by the cron trigger in wrangler.jsonc.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(refresh(env));
  },
};
