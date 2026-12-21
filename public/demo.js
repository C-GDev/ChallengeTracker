// Made-up numbers for previewing the page at ?demo. Never shown otherwise.
import { GAMES, labelFor, scoreFor, game } from "./ladders.js";

const RANKS = {
  ow: [["Grandmaster", 4], ["Master", 1], ["Diamond", 2]],
  val: [["Diamond", 3, .62], ["Ascendant", 2, .3], ["Diamond", 1, .15]],
  mr: [["Diamond", 1], ["Grandmaster", 2], ["Diamond", 3]],
  apex: [["Gold", 1], ["Platinum", 3], ["Gold", 3]],
  dl: [["Seeker", 4, .4], ["Acolyte", 3, .8], ["Sentinel", 1, .1]],
};
const CS = [13.1, 15.8, 11.2];
const DETAIL = { ow: ["Damage role", "Support role", "Tank role"], val: ["62 RR", "30 RR", "15 RR"], dl: ["400 / 1,000 points", "800 / 1,000 points", "100 / 1,000 points"], cs: ["Typed in", "Typed in", "Typed in"] };

const kpis = {
  ow: ["Games played|64|51|72", "Win rate|56.3%|52.9%|48.6%", "KDA|3.12|4.05|2.44", "Eliminations / 10 min|19.8|11.2|17.5", "Deaths / 10 min|6.4|5.1|7.9", "Damage / 10 min|9,870|3,410|8,120", "Healing / 10 min|310|9,640|0", "Time played|14.2 h|11.0 h|16.8 h"],
  val: ["Peak rank|Ascendant 1|Ascendant 3|Diamond 2", "Win rate (last 10)|60%|50%|40%", "K/D (last 10)|1.18|1.04|0.96", "ACS (last 10)|231|204|188", "ADR (last 10)|152|138|126", "Headshot % (last 10)|27.4%|22.1%|19.8%"],
  mr: ["Ranked matches|88|102|61", "Win rate|54.5%|57.8%|49.2%", "KDA|4.21|5.02|3.38", "Kills / match|18.4|12.9|16.1", "MVP / SVP|14 / 9|11 / 12|5 / 8"],
  cs: ["K/D (lifetime)|1.08|1.21|0.94", "Headshot % (lifetime)|46.2%|51.8%|39.5%", "Accuracy (lifetime)|17.9%|19.2%|16.4%", "Time played|812.0 h|1,460.5 h|390.2 h"],
  apex: ["Ranked points|7,410|9,980|6,120", "Account level|312|540|188", "Selected legend|Wraith|Bloodhound|Lifeline"],
  dl: ["Win rate (last 20 ranked)|45%|55%|60%", "KDA (last 20 ranked)|2.84|3.40|3.92", "Souls / min (last 20)|982|1,040|1,115", "Ranked matches|41|58|77"],
};
const list = {
  ow: ["Top heroes", ["Hero", "Time", "Win rate", "KDA"], [["Tracer", "5.1 h", "58%", "3.40"], ["Sojourn", "3.8 h", "54%", "2.91"], ["Ashe", "1.9 h", "50%", "2.70"]]],
  val: ["Agents (last 10)", ["Agent", "Games", "Win rate", "K/D"], [["Jett", "6", "67%", "1.24"], ["Omen", "3", "33%", "1.02"], ["Sova", "1", "100%", "1.31"]]],
  mr: ["Top heroes (ranked)", ["Hero", "Matches", "Win rate", "KDA"], [["Luna Snow", "31", "61%", "6.10"], ["Hela", "24", "54%", "3.80"], ["Magneto", "18", "50%", "4.02"]]],
  dl: ["Top heroes (ranked)", ["Hero", "Matches", "Win rate", "KDA", "Souls / min"], [["Haze", "17", "59%", "3.60", "1,140"], ["Seven", "12", "50%", "2.90", "1,065"]]],
};
const recent = {
  val: ["Last competitive games", ["Date", "Map", "Agent", "Score", "K / D / A", "ACS", "RR"], (d, w) => [d, "Ascent", "Jett", w ? "13–9" : "8–13", "21 / 15 / 4", "242", w ? "+19" : "-16"]],
  dl: ["Last ranked matches", ["Date", "Hero", "Length", "K / D / A", "Souls", "Points"], (d, w) => [d, "Haze", "34 min", "9 / 5 / 11", "38,200", w ? "+350" : "-350"]],
};

export function demoState() {
  const players = ["Player 1", "Player 2", "Player 3"].map((name, i) => ({ id: `p${i + 1}`, name, linked: Object.fromEntries(GAMES.map((g) => [g.id, true])) }));
  const latest = {}, history = {}, stats = {};
  const now = new Date();
  const dayAgo = (n) => new Date(now - n * 864e5).toISOString().slice(0, 10);
  players.forEach((p, i) => {
    latest[p.id] = {}; history[p.id] = {}; stats[p.id] = {};
    GAMES.forEach((g, gi) => {
      const end = g.numeric ? CS[i] : scoreFor(game(g.id), ...RANKS[g.id][i]);
      const h = [];
      for (let d = 40; d >= 0; d--) h.push([dayAgo(d), Math.max(0, Math.round((end - d * 0.1 + (d ? Math.sin(d * 0.7 + i * 2 + gi) * 0.45 : 0)) * 100) / 100)]);
      history[p.id][g.id] = h;
      latest[p.id][g.id] = { score: end, label: labelFor(g, end), detail: DETAIL[g.id]?.[i] || null, peak: Math.max(...h.map((x) => x[1])), at: now.toISOString() };
      const r = recent[g.id], l = list[g.id];
      stats[p.id][g.id] = {
        at: now.toISOString(),
        kpis: kpis[g.id].map((k) => k.split("|")).map((k) => ({ label: k[0], value: k[i + 1] })),
        lists: l ? [{ title: l[0], headers: l[1], rows: l[2] }] : [],
        recent: r && { title: r[0], headers: r[1], rows: Array.from({ length: 10 }, (_, k) => { const win = (k * 7 + i * 3) % 5 > 1; const d = new Date(now - Math.floor(k / 2) * 864e5).toLocaleDateString("en-US", { month: "short", day: "numeric" }); return { win, cells: r[2](d, win) }; }) },
      };
    });
  });
  // one of each unusual state
  latest.p3.mr = { unranked: true, note: "Not ranked this season", last: "Diamond III", at: now.toISOString() };
  latest.p1.apex = { ...latest.p1.apex, error: "Tracker is down, try again later", errorAt: now.toISOString() };
  return {
    config: { title: "Ranked challenge", players, goals: Object.fromEntries(GAMES.map((g) => [g.id, g.defaultGoal])), enabled: {} },
    latest, history, stats, refreshedAt: now.toISOString(), passcodeSet: true,
  };
}
