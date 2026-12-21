// Rank ladders for every game, shared by the page and the worker.
// Each ladder turns a rank into a "step" number so progress can be compared
// across games: score = step index (+ fraction inside the step).

const roman = ["I", "II", "III", "IV", "V", "VI"];

// tiers: [name, divisions, order, colour] where order "desc" means the highest number is the lowest
// division (Overwatch 5 -> 1, Rivals III -> I, Apex IV -> I), "asc" means 1 is lowest.
function build(tiers, fmt) {
  const steps = [];
  for (const [name, divs, order, color] of tiers) {
    for (let i = 0; i < divs; i++) {
      const d = divs === 1 ? null : order === "desc" ? divs - i : i + 1;
      steps.push({ tier: name, div: d, color, label: d == null ? name : `${name} ${fmt(d)}` });
    }
  }
  return steps;
}

// CS2 and Deadlock share one Steam account, so Settings asks for it once.
const STEAM = { key: "steamId", label: "Steam profile", placeholder: "Profile link or 17-digit Steam ID" };

export const GAMES = [
  {
    id: "ow", name: "Overwatch", defaultGoal: "Grandmaster",
    account: [{ key: "battletag", label: "BattleTag", placeholder: "Name#12345" }],
    // Emerald was added between Platinum and Diamond in August 2026.
    steps: build([
      ["Bronze", 5, "desc", "#a8683a"], ["Silver", 5, "desc", "#95a3b1"], ["Gold", 5, "desc", "#d9a321"],
      ["Platinum", 5, "desc", "#5fb0bd"], ["Emerald", 5, "desc", "#1fa36c"], ["Diamond", 5, "desc", "#4f86ea"],
      ["Master", 5, "desc", "#e0813a"], ["Grandmaster", 5, "desc", "#8a5cf0"], ["Champion", 5, "desc", "#cb3fae"],
    ], String),
    aliases: { ultimate: "champion" }, // Blizzard's internal name, which OverFast passes through
  },
  {
    id: "val", name: "Valorant", defaultGoal: "Ascendant",
    account: [
      { key: "riotId", label: "Riot ID", placeholder: "Name#TAG" },
      { key: "region", label: "Region", options: ["na", "eu", "ap", "kr", "latam", "br"] },
    ],
    steps: build([
      ["Iron", 3, "asc", "#7b7f86"], ["Bronze", 3, "asc", "#a8683a"], ["Silver", 3, "asc", "#95a3b1"],
      ["Gold", 3, "asc", "#d9a321"], ["Platinum", 3, "asc", "#3aa3b5"], ["Diamond", 3, "asc", "#b173e6"],
      ["Ascendant", 3, "asc", "#1fa36c"], ["Immortal", 3, "asc", "#c23a55"], ["Radiant", 1, "asc", "#e6c65a"],
    ], String),
  },
  {
    id: "mr", name: "Marvel Rivals", defaultGoal: "Celestial",
    account: [{ key: "username", label: "Username", placeholder: "Exact in-game name" }],
    steps: build([
      ["Bronze", 3, "desc", "#a8683a"], ["Silver", 3, "desc", "#95a3b1"], ["Gold", 3, "desc", "#d9a321"],
      ["Platinum", 3, "desc", "#45b0c2"], ["Diamond", 3, "desc", "#4a80ee"], ["Grandmaster", 3, "desc", "#a04fe0"],
      ["Celestial", 3, "desc", "#e5763a"], ["Eternity", 1, "desc", "#d63f73"], ["One Above All", 1, "desc", "#c2283f"],
    ], (d) => roman[d - 1]),
  },
  {
    id: "cs", name: "Counter-Strike 2", defaultGoal: 16000, numeric: true,
    account: [STEAM],
    // Premier rating with the in-game colour bands: [from, name, colour]
    bands: [
      [0, "Grey", "#8f9aa6"], [5000, "Light blue", "#6fa8dc"], [10000, "Blue", "#4468e0"], [15000, "Purple", "#8847ff"],
      [20000, "Pink", "#d32ce6"], [25000, "Red", "#eb4b4b"], [30000, "Gold", "#e4ae39"],
    ],
    max: 35000,
  },
  {
    id: "apex", name: "Apex Legends", defaultGoal: "Platinum",
    account: [
      { key: "username", label: "EA name", placeholder: "EA account name, not Steam" },
      { key: "platform", label: "Platform", options: ["PC", "PS4", "X1", "SWITCH"] },
    ],
    // Season 32 (early 2027) renames Rookie to Iron and adds Emerald above Platinum and
    // Grandmaster above Master. Add those two here when it goes live.
    steps: build([
      ["Rookie", 4, "desc", "#7b7f86"], ["Bronze", 4, "desc", "#a8683a"], ["Silver", 4, "desc", "#95a3b1"],
      ["Gold", 4, "desc", "#d9a321"], ["Platinum", 4, "desc", "#45b0c2"], ["Diamond", 4, "desc", "#4a80ee"],
      ["Master", 1, "desc", "#9a52e0"], ["Apex Predator", 1, "desc", "#d13a3a"],
    ], (d) => roman[d - 1]),
    aliases: { iron: "rookie" },
  },
  {
    id: "dl", name: "Deadlock", defaultGoal: "Sentinel",
    account: [STEAM],
    steps: build([
      ["Initiate", 6, "asc", "#8a5a35"], ["Seeker", 6, "asc", "#a83a6f"], ["Acolyte", 6, "asc", "#5c6dab"],
      ["Sentinel", 6, "asc", "#719c47"], ["Mystic", 6, "asc", "#dda326"], ["Ritualist", 6, "asc", "#ee4f57"],
      ["Emissary", 6, "asc", "#b47feb"], ["Oracle", 6, "asc", "#a65c41"], ["Phantom", 6, "asc", "#7c7c7c"],
      ["Ascendant", 6, "asc", "#c39751"], ["Eternus", 6, "asc", "#3fc48c"],
    ], String),
  },
];

export const game = (id) => GAMES.find((g) => g.id === id);

// Tier names a goal can be set to.
export function goalOptions(g) {
  if (g.numeric) return null;
  return [...new Set(g.steps.map((s) => s.tier))];
}

// Score of a goal: the lowest division of that tier.
export function goalScore(g, goal) {
  if (g.numeric) return Number(goal) / 1000;
  const i = g.steps.findIndex((s) => s.tier.toLowerCase() === String(goal).toLowerCase());
  return i < 0 ? g.steps.length : i;
}

// Score for a tier name + division (+ optional 0..1 fraction inside it).
export function scoreFor(g, tier, div, frac = 0) {
  let t = String(tier).toLowerCase().replace(/\s+/g, " ").trim();
  t = g.aliases?.[t] || t;
  const idx = g.steps.findIndex((s) => s.tier.toLowerCase() === t && (s.div == null || div == null || s.div === Number(div)));
  if (idx < 0) return null;
  return idx + Math.max(0, Math.min(0.99, frac || 0));
}

export function labelFor(g, score) {
  if (score == null) return "Unranked";
  if (g.numeric) return Math.round(score * 1000).toLocaleString("en-US");
  const s = g.steps[Math.min(g.steps.length - 1, Math.floor(score))];
  return s ? s.label : "Unranked";
}

export function bandFor(g, rating) {
  if (!g.bands) return null;
  let name = g.bands[0][1];
  for (const [min, n] of g.bands) if (rating >= min) name = n;
  return name;
}

// Tier boundaries: [{at, name}]
export function tierMarks(g) {
  if (g.numeric) return g.bands.map(([min, name]) => ({ at: min / 1000, name: `${min / 1000}k` }));
  const out = [];
  g.steps.forEach((s, i) => { if (i === 0 || g.steps[i - 1].tier !== s.tier) out.push({ at: i, name: s.tier }); });
  return out;
}

// Parse a text rank like "Gold II", "gold 3", "Grandmaster I" for a game.
export function parseRankText(g, text) {
  if (!text) return null;
  const m = String(text).trim().match(/^(.*?)(?:\s+(VI|IV|V|I{1,3}|\d))?$/i);
  if (!m) return null;
  const tier = m[1];
  let div = m[2] ? (/^\d$/.test(m[2]) ? Number(m[2]) : roman.indexOf(m[2].toUpperCase()) + 1) : null;
  return scoreFor(g, tier, div);
}

// Tier segments from the bottom of the ladder up to the goal, for the progress bar:
// [{ from, to, color, name }] in score units.
export function segmentsTo(g, goal) {
  const marks = g.numeric
    ? g.bands.map(([min, name, color]) => ({ at: min / 1000, name, color }))
    : tierMarks(g).map((m) => ({ ...m, color: g.steps[m.at].color }));
  return marks
    .map((m, i) => ({ from: m.at, to: Math.min(goal, marks[i + 1]?.at ?? Infinity), color: m.color, name: m.name }))
    .filter((s) => s.to > s.from);
}

// Can the whole group queue ranked together? Returns { ok, text } or null when the
// rules aren't known. scores holds one entry per player, null when unranked.
// Rules checked December 2026; each game changes these now and then.
export function partyCheck(g, scores) {
  const size = scores.length;
  if (size < 2) return null;
  // Deadlock ranked: two players at most, whatever the ranks.
  if (g.id === "dl" && size > 2) return { ok: false, text: "Ranked is duo at most" };
  if (scores.some((s) => s == null)) return null;
  const lo = Math.min(...scores), hi = Math.max(...scores);
  const at = (tier) => g.steps.findIndex((s) => s.tier === tier);
  const tierNo = (s) => tierMarks(g).filter((m) => m.at <= s).length;
  const span = Math.floor(hi) - Math.floor(lo);
  const together = { ok: true, text: size === 3 ? "All three can queue" : "Can queue together" };
  const apart = { ok: false, text: "Too far apart to queue" };
  switch (g.id) {
    case "val": {
      if (size > 2 && hi >= at("Immortal")) return { ok: false, text: "Immortal can't queue as three" };
      const cap = lo < at("Silver") ? at("Gold") : lo < at("Gold") ? at("Platinum") : lo < at("Platinum") ? at("Diamond") : null;
      return (cap == null ? span <= 3 : hi < cap) ? together : apart;
    }
    case "mr":
      if (size > 2 && hi >= at("Eternity")) return { ok: false, text: "Eternity is duo at most" };
      return hi < at("Platinum") || span <= 3 ? together : apart;
    case "apex": return tierNo(hi) - tierNo(lo) <= 2 ? together : apart;
    case "ow":
      if (span > 5) return { ok: true, text: "Wide group, slower queue" };
      return hi < at("Master") ? together : null;
    default: return null;
  }
}
