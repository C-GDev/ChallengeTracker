// Rank ladders for every game, shared by the page and the worker.
// Each ladder turns a rank into a "step" number so progress can be compared
// across games: score = step index (+ fraction inside the step).

const roman = ["I", "II", "III", "IV", "V", "VI"];

// tiers: [name, divisions, order] where order "desc" means the highest number is the lowest
// division (Overwatch 5 -> 1, Rivals III -> I, Apex IV -> I), "asc" means 1 is lowest.
function build(tiers, fmt) {
  const steps = [];
  for (const [name, divs, order] of tiers) {
    for (let i = 0; i < divs; i++) {
      const d = divs === 1 ? null : order === "desc" ? divs - i : i + 1;
      steps.push({ tier: name, div: d, label: d == null ? name : `${name} ${fmt(d)}` });
    }
  }
  return steps;
}

export const GAMES = [
  {
    id: "ow", name: "Overwatch", short: "OW", defaultGoal: "Grandmaster",
    account: [{ key: "battletag", label: "BattleTag", placeholder: "Name#12345" }],
    steps: build([
      ["Bronze", 5, "desc"], ["Silver", 5, "desc"], ["Gold", 5, "desc"], ["Platinum", 5, "desc"],
      ["Diamond", 5, "desc"], ["Master", 5, "desc"], ["Grandmaster", 5, "desc"], ["Champion", 5, "desc"],
    ], String),
  },
  {
    id: "val", name: "Valorant", short: "VAL", defaultGoal: "Ascendant",
    account: [
      { key: "riotId", label: "Riot ID", placeholder: "Name#TAG" },
      { key: "region", label: "Region", options: ["na", "eu", "ap", "kr", "latam", "br"] },
    ],
    steps: build([
      ["Iron", 3, "asc"], ["Bronze", 3, "asc"], ["Silver", 3, "asc"], ["Gold", 3, "asc"], ["Platinum", 3, "asc"],
      ["Diamond", 3, "asc"], ["Ascendant", 3, "asc"], ["Immortal", 3, "asc"], ["Radiant", 1],
    ], String),
  },
  {
    id: "mr", name: "Marvel Rivals", short: "MR", defaultGoal: "Celestial",
    account: [{ key: "username", label: "Username", placeholder: "Exact in-game name" }],
    steps: build([
      ["Bronze", 3, "desc"], ["Silver", 3, "desc"], ["Gold", 3, "desc"], ["Platinum", 3, "desc"],
      ["Diamond", 3, "desc"], ["Grandmaster", 3, "desc"], ["Celestial", 3, "desc"], ["Eternity", 1], ["One Above All", 1],
    ], (d) => roman[d - 1]),
  },
  {
    id: "cs", name: "Counter-Strike 2", short: "CS2", defaultGoal: 16000, numeric: true,
    account: [{ key: "steamId", label: "Steam ID (64-bit)", placeholder: "7656119…" }],
    // Premier rating, shown in 1,000-point steps with the in-game colour bands.
    bands: [[0, "Grey"], [5000, "Light blue"], [10000, "Blue"], [15000, "Purple"], [20000, "Pink"], [25000, "Red"], [30000, "Gold"]],
    max: 35000,
  },
  {
    id: "apex", name: "Apex Legends", short: "APEX", defaultGoal: "Platinum",
    account: [
      { key: "username", label: "EA name", placeholder: "Origin / EA ID" },
      { key: "platform", label: "Platform", options: ["PC", "PS4", "X1", "SWITCH"] },
    ],
    steps: build([
      ["Rookie", 4, "desc"], ["Bronze", 4, "desc"], ["Silver", 4, "desc"], ["Gold", 4, "desc"],
      ["Platinum", 4, "desc"], ["Diamond", 4, "desc"], ["Master", 1], ["Apex Predator", 1],
    ], (d) => roman[d - 1]),
  },
  {
    id: "dl", name: "Deadlock", short: "DL", defaultGoal: "Sentinel",
    account: [{ key: "steamId", label: "Steam ID (64-bit)", placeholder: "7656119…" }],
    steps: build([
      ["Initiate", 6, "asc"], ["Seeker", 6, "asc"], ["Acolyte", 6, "asc"], ["Sentinel", 6, "asc"],
      ["Mystic", 6, "asc"], ["Ritualist", 6, "asc"], ["Emissary", 6, "asc"], ["Oracle", 6, "asc"],
      ["Phantom", 6, "asc"], ["Ascendant", 6, "asc"], ["Eternus", 6, "asc"],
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

export function maxScore(g) {
  return g.numeric ? g.max / 1000 : g.steps.length;
}

// Score for a tier name + division (+ optional 0..1 fraction inside it).
export function scoreFor(g, tier, div, frac = 0) {
  const t = String(tier).toLowerCase().replace(/\s+/g, " ").trim();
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

// Tier boundaries for drawing ticks on a track: [{at, name}]
export function tierMarks(g) {
  if (g.numeric) return g.bands.map(([min, name]) => ({ at: min / 1000, name: `${min / 1000}k`, full: name }));
  const out = [];
  g.steps.forEach((s, i) => { if (i === 0 || g.steps[i - 1].tier !== s.tier) out.push({ at: i, name: s.tier, full: s.tier }); });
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
