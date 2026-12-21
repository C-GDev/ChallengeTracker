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

// CS2 and Deadlock share one Steam account, so Settings asks for it once.
const STEAM = { key: "steamId", label: "Steam profile", placeholder: "Profile link or 17-digit Steam ID" };

export const GAMES = [
  {
    id: "ow", name: "Overwatch", defaultGoal: "Grandmaster",
    account: [{ key: "battletag", label: "BattleTag", placeholder: "Name#12345" }],
    // Emerald was added between Platinum and Diamond in August 2026.
    steps: build([
      ["Bronze", 5, "desc"], ["Silver", 5, "desc"], ["Gold", 5, "desc"],
      ["Platinum", 5, "desc"], ["Emerald", 5, "desc"], ["Diamond", 5, "desc"],
      ["Master", 5, "desc"], ["Grandmaster", 5, "desc"], ["Champion", 5, "desc"],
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
      ["Iron", 3, "asc"], ["Bronze", 3, "asc"], ["Silver", 3, "asc"],
      ["Gold", 3, "asc"], ["Platinum", 3, "asc"], ["Diamond", 3, "asc"],
      ["Ascendant", 3, "asc"], ["Immortal", 3, "asc"], ["Radiant", 1, "asc"],
    ], String),
  },
  {
    id: "mr", name: "Marvel Rivals", defaultGoal: "Celestial",
    account: [{ key: "username", label: "Username", placeholder: "Exact in-game name" }],
    steps: build([
      ["Bronze", 3, "desc"], ["Silver", 3, "desc"], ["Gold", 3, "desc"],
      ["Platinum", 3, "desc"], ["Diamond", 3, "desc"], ["Grandmaster", 3, "desc"],
      ["Celestial", 3, "desc"], ["Eternity", 1, "desc"], ["One Above All", 1, "desc"],
    ], (d) => roman[d - 1]),
  },
  {
    id: "cs", name: "Counter-Strike 2", defaultGoal: 16000, numeric: true,
    account: [STEAM],
    // Premier rating with the in-game colour bands: [from, name]
    bands: [
      [0, "Grey"], [5000, "Light blue"], [10000, "Blue"], [15000, "Purple"],
      [20000, "Pink"], [25000, "Red"], [30000, "Gold"],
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
      ["Rookie", 4, "desc"], ["Bronze", 4, "desc"], ["Silver", 4, "desc"],
      ["Gold", 4, "desc"], ["Platinum", 4, "desc"], ["Diamond", 4, "desc"],
      ["Master", 1, "desc"], ["Apex Predator", 1, "desc"],
    ], (d) => roman[d - 1]),
    aliases: { iron: "rookie" },
  },
  {
    id: "dl", name: "Deadlock", defaultGoal: "Sentinel",
    account: [STEAM],
    steps: build([
      ["Initiate", 6, "asc"], ["Seeker", 6, "asc"], ["Acolyte", 6, "asc"],
      ["Sentinel", 6, "asc"], ["Mystic", 6, "asc"], ["Ritualist", 6, "asc"],
      ["Emissary", 6, "asc"], ["Oracle", 6, "asc"], ["Phantom", 6, "asc"],
      ["Ascendant", 6, "asc"], ["Eternus", 6, "asc"],
    ], String),
  },
];

// Games with rank icons in public/ranks/<game>/. "div" has one per division, "tier" one per tier.
const ICONS = { ow: "tier", val: "div", mr: "tier", apex: "div", dl: "div" };
export function iconFor(g, score) {
  if (score == null || !ICONS[g.id]) return null;
  const s = g.steps[Math.max(0, Math.min(g.steps.length - 1, Math.floor(score)))];
  const tier = s.tier.toLowerCase().replaceAll(" ", "-");
  return `ranks/${g.id}/${tier}${ICONS[g.id] === "div" && s.div != null ? `-${s.div}` : ""}.webp`;
}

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

// Can the whole group queue ranked together? Returns { ok, text } or null when the
// rules aren't known. scores holds one entry per player, null when unranked.
// Rules checked December 2026; each game changes these now and then.
export function partyCheck(g, scores) {
  const size = scores.length;
  if (size < 2) return null;
  // Deadlock ranked: two players at most, whatever the ranks.
  if (g.id === "dl" && size > 2) return { ok: false, text: "Duo only" };
  if (scores.some((s) => s == null)) return null;
  const lo = Math.min(...scores), hi = Math.max(...scores);
  const at = (tier) => g.steps.findIndex((s) => s.tier === tier);
  const tierNo = (s) => tierMarks(g).filter((m) => m.at <= s).length;
  const span = Math.floor(hi) - Math.floor(lo);
  const together = { ok: true, text: "Yes" };
  const apart = { ok: false, text: "Too far apart" };
  switch (g.id) {
    case "val": {
      if (size > 2 && hi >= at("Immortal")) return { ok: false, text: "Duo only at Immortal" };
      const cap = lo < at("Silver") ? at("Gold") : lo < at("Gold") ? at("Platinum") : lo < at("Platinum") ? at("Diamond") : null;
      return (cap == null ? span <= 3 : hi < cap) ? together : apart;
    }
    case "mr":
      if (size > 2 && hi >= at("Eternity")) return { ok: false, text: "Duo only at Eternity" };
      return hi < at("Platinum") || span <= 3 ? together : apart;
    case "apex": return tierNo(hi) - tierNo(lo) <= 2 ? together : apart;
    case "ow":
      if (span > 5) return { ok: true, text: "Yes, slower" };
      return hi < at("Master") ? together : null;
    default: return null;
  }
}
