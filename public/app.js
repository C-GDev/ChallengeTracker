import { GAMES, game, goalOptions, goalScore, labelFor, partyCheck, segmentsTo, tierMarks } from "./ladders.js";

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const demo = new URLSearchParams(location.search).has("demo");

let state = null;
let trendGame = null;
let range = 30;
let recentPlayer = 0;

// ---------- data ----------
async function api(path, { body, pass, method = body ? "POST" : "GET" } = {}) {
  const headers = {};
  if (body) headers["content-type"] = "application/json";
  if (pass) headers["x-passcode"] = encodeURIComponent(pass); // headers can't carry every character
  let res;
  try { res = await fetch(path, { method, headers, body: body && JSON.stringify(body) }); }
  catch { throw new Error("No connection"); }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || `Server error ${res.status}`), { status: res.status });
  return out;
}

// The passcode is remembered on this device, so typing in a CS2 rating stays quick.
const passcode = {
  get() { try { return localStorage.getItem("rc-pass") || ""; } catch { return ""; } },
  set(v) { try { v ? localStorage.setItem("rc-pass", v) : localStorage.removeItem("rc-pass"); } catch { /* storage off */ } },
};

// ---------- reading the state ----------
const games = () => GAMES.filter((g) => state.config.enabled?.[g.id] !== false);
const players = () => state.config.players;
const goalOf = (g) => goalScore(g, state.config.goals?.[g.id] ?? g.defaultGoal);
const entry = (p, g) => state.latest?.[p.id]?.[g.id];
const past = (p, g) => state.history?.[p.id]?.[g.id] || [];
const hasRank = (e) => e?.score != null;
const anyLinked = () => players().some((p) => Object.values(p.linked || {}).some(Boolean));
const anyRank = () => players().some((p) => games().some((g) => hasRank(entry(p, g))));

// A goal counts once it has been reached, even if the rank drops or a season resets later.
const reached = (p, g) => (entry(p, g)?.peak ?? -1) >= goalOf(g);
// The day it happened, unless the very first saved rank was already there.
function reachedOn(p, g) {
  const i = past(p, g).findIndex(([, v]) => v >= goalOf(g));
  return i > 0 ? past(p, g)[i][0] : null;
}

function goalText(g) {
  const v = state.config.goals?.[g.id] ?? g.defaultGoal;
  return g.numeric ? Number(v).toLocaleString("en-US") : v;
}

// Snapshots are stored by UTC day, so all date maths here is UTC too.
const dayAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const dayText = (d) => new Date(`${d}T12:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function valueOn(p, g, day) {
  let v = null;
  for (const [d, x] of past(p, g)) { if (d <= day) v = x; else break; }
  return v;
}

function toGo(g, score) {
  const gap = goalOf(g) - score;
  if (gap <= 0) return null;
  if (g.numeric) return `${Math.round(gap * 1000).toLocaleString("en-US")} to go`;
  const n = Math.ceil(gap - 1e-6);
  return `${n} division${n === 1 ? "" : "s"} to go`;
}

function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

// Is b a different rank from a? Points inside a division don't count.
const stepOf = (g, v) => (g.numeric ? Math.round(v * 1000) : Math.floor(v));

// ---------- shared pieces ----------
function tierBar(g, score) {
  const goal = goalOf(g);
  return `<div class="tiers" aria-hidden="true">${segmentsTo(g, goal).map((s) => {
    const w = score == null ? 0 : Math.max(0, Math.min(1, (score - s.from) / (s.to - s.from))) * 100;
    return `<span style="flex:${s.to - s.from}">${w ? `<i style="width:${w.toFixed(1)}%;background:${s.color}"></i>` : ""}</span>`;
  }).join("")}</div>`;
}

// The rank itself plus the line under it, used on the board and on game pages.
function standing(p, g) {
  const e = entry(p, g);
  const err = e?.error ? `<span class="no">${esc(e.error)}</span>` : "";
  if (hasRank(e)) {
    const on = reached(p, g) ? reachedOn(p, g) : null;
    const line = reached(p, g)
      ? `<span class="hit">✓ Goal reached${on ? ` ${dayText(on)}` : ""}</span>`
      : esc(toGo(g, e.score));
    return { label: esc(e.label), line, detail: e.detail ? esc(e.detail) : "", err: err && `${err}. Last checked ${ago(e.at)}` };
  }
  if (e?.unranked) {
    const was = e.last ? `, was ${esc(e.last).replaceAll(" ", "&nbsp;")}` : "";
    return { none: true, label: "Unranked", line: reached(p, g) ? `<span class="hit">✓ Goal reached</span>` : `${esc(e.note)}${was}`, detail: "", err: "" };
  }
  if (err) return { none: true, label: "No rank yet", line: err, detail: "", err: "" };
  if (g.numeric) return { none: true, label: "No rating yet", line: demo || location.hash === `#${g.id}` ? "" : `<a href="#${g.id}">Type in a rating</a>`, detail: "", err: "" };
  if (!p.linked?.[g.id]) return { none: true, label: "No account", line: demo ? "" : `<button class="textbtn" data-setup="${esc(p.id)}">Add username</button>`, detail: "", err: "" };
  return { none: true, label: "No rank yet", line: "Shows after the next refresh", detail: "", err: "" };
}

const dot = (i) => `<span class="dot" style="background:var(--p${i + 1})" aria-hidden="true"></span>`;

function table(headers, rows, { cls = "", caption = "", text = [] } = {}) {
  const c = (k) => (text.includes(k) ? ' class="tx"' : "");
  return `<table class="tbl ${cls}">${caption ? `<caption class="sr">${esc(caption)}</caption>` : ""}
    <thead><tr>${headers.map((h, k) => `<th scope="col"${c(k)}>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((v, k) => `<td${c(k)}>${v?.html ?? esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

// ---------- page ----------
function render() {
  $("title").textContent = state.config.title;
  $("stamp").textContent = demo ? "Sample data" : state.refreshedAt ? `Updated ${ago(state.refreshedAt)}` : "Not refreshed yet";
  $("refresh").hidden = demo || !anyLinked();
  $("open-settings").hidden = demo;
  renderNotice();
  route();
}

function renderNotice() {
  const n = $("notice");
  if (demo) {
    n.innerHTML = `<p>These ranks and stats are made up, to show how the page looks once it's filled in.</p><a class="btn" style="display:inline-grid;place-items:center;text-decoration:none;color:inherit" href="./">Back to the real page</a>`;
  } else if (!anyLinked() && !anyRank()) {
    n.innerHTML = `<p><b>Add everyone's usernames to start.</b> You'll choose a shared passcode the first time you save. Ranks then update by themselves every 3 hours.</p>
      <div class="notice-actions"><button class="btn primary" data-setup="${esc(players()[0].id)}">Add usernames</button><a href="?demo">See an example</a></div>`;
  } else { n.hidden = true; return; }
  n.hidden = false;
}

let shown = null;
function route() {
  if (!state) return;
  const g = games().find((x) => `#${x.id}` === location.hash) || null;
  const key = g?.id || "overview";
  $("games").innerHTML = [{ id: "", name: "Overview" }, ...games()].map((x) =>
    `<a href="#${x.id}"${x.id === (g?.id || "") ? ' aria-current="page"' : ""}>${esc(x.name)}</a>`).join("");
  $("overview").hidden = !!g;
  $("game-view").hidden = !g;
  document.title = g ? `${g.name} · ${state.config.title}` : state.config.title;
  if (g) renderGame(g); else renderOverview();
  renderTrend(g);
  if (shown !== null && shown !== key) {
    scrollTo(0, 0);
    if (g) $("g-title").focus({ preventScroll: true });
  }
  if (shown !== key) {
    const nav = $("games"), cur = nav.querySelector("[aria-current]");
    nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - 16;
  }
  shown = key;
}

// ---------- overview ----------
function renderOverview() {
  const live = anyRank();
  $("facts").hidden = $("lower").hidden = !live;
  if (live) { renderFacts(); renderMoves(); }
  renderBoard();
}

function renderFacts() {
  const gs = games(), ps = players();
  const hits = gs.flatMap((g) => ps.filter((p) => reached(p, g))).length;
  const done = gs.filter((g) => ps.every((p) => reached(p, g))).length;
  const week = dayAgo(7);
  let up = 0, down = 0, seen = false, next = null;
  for (const g of gs) for (const p of ps) {
    const e = entry(p, g);
    if (!hasRank(e)) continue;
    const before = valueOn(p, g, week);
    if (before != null) {
      seen = true;
      const d = stepOf(g, e.score) - stepOf(g, before);
      if (d > 0) up++; else if (d < 0) down++;
    }
    const gap = goalOf(g) - e.score;
    if (!reached(p, g) && (!next || gap < next.gap)) next = { gap, p, g, left: toGo(g, e.score) };
  }
  const fact = (dt, dd) => `<div><dt>${dt}</dt><dd>${dd}</dd></div>`;
  $("facts").innerHTML = [
    fact("goals reached", `${hits} <small>of ${gs.length * ps.length}</small>`),
    fact("games finished by all of you", `${done} <small>of ${gs.length}</small>`),
    fact("ranks moved in the last 7 days", seen ? `${up} up, ${down} down` : "–"),
    next ? fact(`closest goal: ${esc(next.p.name)}, ${esc(next.left)}`, esc(next.g.name)) : hits === gs.length * ps.length ? fact("every goal is done", "All reached") : "",
  ].join("");
}

function renderBoard() {
  const ps = players(), gs = games();
  if (!gs.length) { $("board").innerHTML = `<p class="muted">No games are part of the challenge. Turn some on in Settings.</p>`; return; }
  $("board").innerHTML = `<div class="row hd" role="row"><div role="columnheader">Game</div>${ps.map((p) => `<div role="columnheader">${esc(p.name)}</div>`).join("")}<div role="columnheader" class="team">Together</div></div>`
    + gs.map((g) => {
      const at = ps.filter((p) => reached(p, g)).length;
      const party = partyCheck(g, ps.map((p) => entry(p, g)?.score ?? null));
      return `<div class="row" role="row">
        <div class="g" role="rowheader"><div class="gname"><a href="#${g.id}">${esc(g.name)}</a></div><div class="sub">Goal: ${esc(goalText(g))}</div></div>
        ${ps.map((p) => {
          const s = standing(p, g);
          return `<div class="cell" role="cell"><span class="who">${esc(p.name)}</span><span class="rank${s.none ? " none" : ""}">${s.label}</span>${tierBar(g, entry(p, g)?.score)}<div class="sub">${[s.line, s.err].filter(Boolean).join(" · ")}</div></div>`;
        }).join("")}
        <div class="team sub" role="cell"><div>${at === ps.length ? `<span class="hit">✓ All reached</span>` : `${at} of ${ps.length} reached`}</div>${party ? `<div${party.ok ? "" : ' class="cant"'}>${esc(party.text)}</div>` : ""}</div>
      </div>`;
    }).join("");
}

// Every day-to-day change of division (or CS2 rating), newest first.
function renderMoves() {
  const moves = [];
  for (const g of games()) for (const p of players()) {
    const h = past(p, g);
    for (let i = 1; i < h.length; i++) {
      const d = stepOf(g, h[i][1]) - stepOf(g, h[i - 1][1]);
      if (d) moves.push({ day: h[i][0], p, g, up: d > 0, from: h[i - 1][1], to: h[i][1] });
    }
  }
  moves.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  $("moves").innerHTML = moves.length
    ? moves.slice(0, 7).map((m) => `<li><time datetime="${m.day}">${dayText(m.day)}</time><div><b>${esc(m.p.name)}</b> went ${m.up ? "up" : "down"} to ${esc(labelFor(m.g, m.to))}<div class="sub">${esc(m.g.name)}, from ${esc(labelFor(m.g, m.from))}</div></div></li>`).join("")
    : `<li class="sub" style="display:block">Nothing yet. Changes show here once ranks have been saved on two different days.</li>`;
}

// ---------- game pages ----------
function renderGame(g) {
  const ps = players();
  const st = ps.map((p) => state.stats?.[p.id]?.[g.id] || null);
  const party = partyCheck(g, ps.map((p) => entry(p, g)?.score ?? null));
  $("g-title").textContent = g.name;
  $("g-goal").innerHTML = `Goal: ${esc(goalText(g))}${party ? ` · ${esc(party.text)}` : ""}`;

  $("g-ranks").innerHTML = ps.map((p, i) => {
    const s = standing(p, g), e = entry(p, g);
    const peak = hasRank(e) && stepOf(g, e.peak) > stepOf(g, e.score) ? `Best so far: ${esc(labelFor(g, e.peak))}` : "";
    const last = (st[i]?.recent?.rows || []).slice(0, 10);
    const wins = last.filter((r) => r.win).length;
    return `<div><div class="name">${esc(p.name)}</div><div class="rank${s.none ? " none" : ""}">${s.label}</div>${tierBar(g, e?.score)}
      <div class="sub">${[s.line, s.detail, peak].filter(Boolean).join(" · ")}</div>${s.err ? `<div class="sub">${s.err}</div>` : ""}
      ${last.length ? `<div class="form"><ol aria-label="Last ${last.length} games, newest first: ${wins} won">${last.map((r) => `<li class="${resCls(r)}">${resText(r)}</li>`).join("")}</ol></div>` : ""}</div>`;
  }).join("");

  $("g-manual").hidden = !g.numeric || demo;
  if (g.numeric && !demo) {
    const cur = $("m-player").value;
    $("m-player").innerHTML = ps.map((p) => `<option value="${esc(p.id)}"${p.id === cur ? " selected" : ""}>${esc(p.name)}</option>`).join("");
    $("m-pass-wrap").hidden = !!passcode.get();
  }

  const labels = [...new Set(st.flatMap((x) => (x?.kpis || []).map((k) => k.label)))];
  const when = st.map((x) => x?.at).filter(Boolean).sort().pop();
  $("g-stats-sub").textContent = labels.length ? (demo ? "" : `Pulled ${ago(when)}.`)
    : g.id === "cs" ? "Lifetime stats need the Steam key (see Trackers in Settings) and each player's Steam game details set to public."
    : "Nothing yet. Stats show here after a refresh.";
  $("g-stats").innerHTML = labels.length ? `<table class="tbl compare"><thead><tr><th scope="col">Stat</th>${ps.map((p) => `<th scope="col">${esc(p.name)}</th>`).join("")}</tr></thead>
    <tbody>${labels.map((l) => `<tr><th scope="row">${esc(l)}</th>${st.map((x) => `<td>${esc(x?.kpis?.find((k) => k.label === l)?.value ?? "–")}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "";

  const titles = [...new Set(st.flatMap((x) => (x?.lists || []).filter((l) => l.rows?.length).map((l) => l.title)))];
  $("g-lists").innerHTML = titles.map((t) => `<section><h2>${esc(t)}</h2><div class="lists">${ps.map((p, i) => {
    const l = st[i]?.lists?.find((x) => x.title === t);
    return `<div><h3>${esc(p.name)}</h3>${l?.rows?.length ? `<div class="scroll">${table(l.headers, l.rows, { cls: "plain" })}</div>` : `<p class="muted">No data</p>`}</div>`;
  }).join("")}</div></section>`).join("");

  const any = st.find((x) => x?.recent?.rows?.length)?.recent;
  $("g-recent-wrap").hidden = !any;
  if (any) {
    if (!st[recentPlayer]?.recent?.rows?.length) recentPlayer = st.findIndex((x) => x?.recent?.rows?.length);
    const mine = st[recentPlayer].recent;
    $("g-recent-h").textContent = any.title;
    $("g-recent-tabs").innerHTML = ps.map((p, i) => `<button type="button" data-rp="${i}" aria-pressed="${i === recentPlayer}"${st[i]?.recent?.rows?.length ? "" : " disabled"}>${esc(p.name)}</button>`).join("");
    const text = mine.headers.map((h, k) => (["Date", "Map", "Agent", "Hero"].includes(h) ? k + 1 : -1));
    $("g-recent").innerHTML = table(["Result", ...mine.headers], mine.rows.map((r) => [{ html: `<span class="res ${resCls(r)}">${resText(r)}</span>` }, ...r.cells]), { cls: "plain", text });
  }
}
const resCls = (r) => (r.win == null ? "" : r.win ? "w" : "l");
const resText = (r) => (r.win == null ? "D" : r.win ? "W" : "L");

$("g-recent-tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-rp]");
  if (!b) return;
  recentPlayer = Number(b.dataset.rp);
  route();
  $("g-recent-tabs").querySelector(`[data-rp="${recentPlayer}"]`).focus();
});

$("manual-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pass = passcode.get() || $("m-pass").value;
  $("m-save").disabled = true; $("m-err").textContent = "";
  try {
    state = await api("/api/manual", { pass, body: { player: $("m-player").value, game: "cs", rating: Number($("m-rating").value) } });
    passcode.set(pass);
    $("m-rating").value = "";
    render();
  } catch (err) {
    if (err.status === 401) { passcode.set(""); $("m-pass-wrap").hidden = false; $("m-pass").value = ""; $("m-pass").focus(); }
    $("m-err").textContent = err.status === 401 ? "That passcode isn't right. Type it again." : err.message;
  } finally { $("m-save").disabled = false; }
});

// ---------- trend chart ----------
let chart = null;
function renderTrend(g) {
  const box = $("trend");
  const show = g ? players().some((p) => past(p, g).length) : anyRank();
  box.hidden = !show;
  if (!show) return;
  $(g ? "trend-game-page" : "trend-home").appendChild(box);
  if (g) trendGame = g.id;
  else if (!games().some((x) => x.id === trendGame)) trendGame = games().find((x) => players().some((p) => past(p, x).length))?.id || games()[0].id;
  $("trend-pick").hidden = !!g;
  $("trend-pick").innerHTML = games().map((x) => `<option value="${x.id}"${x.id === trendGame ? " selected" : ""}>${esc(x.name)}</option>`).join("");
  drawChart();
}

function drawChart() {
  const svg = $("chart"), g = game(trendGame);
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W || !g) return;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const since = range ? dayAgo(range) : "";
  const series = players().map((p, i) => ({ p, i, pts: past(p, g).filter(([d]) => d >= since) }));
  const days = [...new Set(series.flatMap((s) => s.pts.map(([d]) => d)))].sort();
  const wide = W >= 560;
  $("legend").hidden = wide;
  $("legend").innerHTML = series.map((s) => `<span>${dot(s.i)}${esc(s.p.name)}</span>`).join("");
  $("chart-data").hidden = !days.length;
  chart = null;
  if (!days.length) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">No ranks saved in this period</text>`;
    $("chart-sum").textContent = "No ranks saved in this period";
    return;
  }

  const goal = goalOf(g);
  const vals = series.flatMap((s) => s.pts.map(([, v]) => v));
  let lo = Math.min(...vals, goal), hi = Math.max(...vals, goal);
  const pad = Math.max(0.6, (hi - lo) * 0.12);
  lo = Math.max(0, lo - pad); hi += pad;
  const name = (p) => (p.name.length > 14 ? `${p.name.slice(0, 13)}…` : p.name);
  const L = g.numeric ? 44 : 96, T = 14, B = 28;
  const R = wide ? 20 + Math.max(...players().map((p) => name(p).length)) * 7.6 : 12;
  const t0 = Date.parse(days[0]), t1 = Date.parse(days[days.length - 1]);
  const x = (d) => (t1 === t0 ? W - R : L + ((Date.parse(d) - t0) / (t1 - t0)) * (W - L - R));
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const gy = y(goal);

  let last = Infinity;
  const grid = tierMarks(g).filter((m) => m.at >= lo && m.at <= hi && m.at !== goal).map((m) => {
    const yy = y(m.at);
    if (last - yy < 20 || Math.abs(yy - gy) < 18) return "";
    last = yy;
    return `<line class="gl" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 10}" y="${yy + 4}" text-anchor="end">${esc(m.name)}</text>`;
  }).join("");
  const ticks = days.length < 3 ? [...new Set([days[0], days[days.length - 1]])] : [days[0], days[days.length >> 1], days[days.length - 1]];
  const xl = ticks.map((d, k) => `<text x="${x(d)}" y="${H - 6}" text-anchor="${ticks.length === 1 ? "end" : k === 0 ? "start" : k === ticks.length - 1 ? "end" : "middle"}">${dayText(d)}</text>`).join("");

  // names at the line ends, nudged apart when lines finish close together
  const ends = series.filter((s) => s.pts.length).map((s) => { const [d, v] = s.pts[s.pts.length - 1]; return { ...s, x: x(d), y: y(v), ly: y(v) }; }).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) ends[k].ly = Math.max(ends[k].ly, ends[k - 1].ly + 17);
  const over = ends.length ? ends[ends.length - 1].ly - (H - B) : 0;
  if (over > 0) for (let k = ends.length - 1, lim = H - B; k >= 0; k--, lim -= 17) ends[k].ly = Math.min(ends[k].ly, lim);
  const lines = ends.map((s) => `<path class="ln" stroke="var(--p${s.i + 1})" d="${s.pts.map(([d, v], k) => `${k ? "L" : "M"}${x(d).toFixed(1)} ${y(v).toFixed(1)}`).join("")}"/>
    <circle cx="${s.x}" cy="${s.y}" r="4" fill="var(--p${s.i + 1})"/>
    ${wide ? `<text class="nm" x="${W - R + 12}" y="${s.ly + 4}" style="fill:var(--p${s.i + 1})">${esc(name(s.p))}</text>` : ""}`).join("");

  svg.innerHTML = `${grid}<line class="goal" x1="${L}" x2="${W - R}" y1="${gy}" y2="${gy}"/>
    <text class="goal-l" x="${L - 10}" y="${gy - 3}" text-anchor="end">Goal</text><text x="${L - 10}" y="${gy + 11}" text-anchor="end">${esc(g.numeric ? `${goal}k` : goalText(g))}</text>
    ${lines}${xl}<line class="xh" id="xh" y1="${T}" y2="${H - B}" visibility="hidden"/>`;
  chart = { g, days, x, W, series };

  $("chart-sum").textContent = `${g.name}, goal ${goalText(g)}. ${series.map((s) => (s.pts.length ? `${s.p.name}: from ${labelFor(g, s.pts[0][1])} to ${labelFor(g, s.pts[s.pts.length - 1][1])}` : `${s.p.name}: no data`)).join(". ")}.`;
  $("chart-table").innerHTML = table(["Day", ...players().map((p) => p.name)], days.slice().reverse().map((d) => [dayText(d), ...players().map((p) => { const v = valueOn(p, g, d); return v == null ? "–" : labelFor(g, v); })]), { cls: "plain" });
}

const tip = $("tip");
function hover(ev) {
  if (!chart) return;
  const { g, days, x, W } = chart;
  const r = $("chart").getBoundingClientRect();
  const px = ((ev.clientX - r.left) / r.width) * W;
  const d = days.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a));
  const xh = $("xh");
  xh.setAttribute("x1", x(d)); xh.setAttribute("x2", x(d)); xh.setAttribute("visibility", "visible");
  tip.innerHTML = `<b>${dayText(d)}</b>${players().map((p) => { const v = valueOn(p, g, d); return `<div>${esc(p.name)}: ${v == null ? "–" : esc(labelFor(g, v))}</div>`; }).join("")}`;
  tip.hidden = false;
  const t = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, ev.clientX + 14))}px`;
  tip.style.top = `${Math.max(8, ev.clientY - t.height - 12)}px`;
}
function unhover() { tip.hidden = true; $("xh")?.setAttribute("visibility", "hidden"); }
$("chart").addEventListener("pointermove", hover);
$("chart").addEventListener("pointerdown", hover);
$("chart").addEventListener("pointerleave", unhover);
addEventListener("scroll", unhover, { passive: true });

$("trend-pick").addEventListener("change", (e) => { trendGame = e.target.value; drawChart(); });
$("ranges").addEventListener("click", (e) => {
  const b = e.target.closest("[data-range]");
  if (!b) return;
  range = Number(b.dataset.range);
  for (const x of $("ranges").children) x.setAttribute("aria-pressed", String(x === b));
  drawChart();
});
new ResizeObserver(() => state && !$("trend").hidden && drawChart()).observe($("chart"));

// ---------- refresh ----------
async function refresh(pass) {
  const b = $("refresh");
  b.disabled = true; $("stamp").textContent = "Checking trackers…";
  try {
    const s = await api("/api/refresh", { method: "POST", pass });
    state = s;
    render();
    if (s.note) $("stamp").textContent = s.note;
  } catch (e) {
    $("stamp").textContent = `Refresh failed: ${e.message}`;
  } finally { b.disabled = false; }
}
$("refresh").addEventListener("click", () => refresh());

// ---------- settings ----------
const dlg = $("settings");
let draft = null, original = null, tab = 0, clear = new Set(), usedPass = "", focusPlayer = null;

async function openSettings(playerId = null) {
  focusPlayer = playerId;
  if (draft) { showSettings(); return; } // closed without saving: carry on where it was
  const saved = passcode.get();
  if (state.passcodeSet && !saved) { showUnlock(); return; }
  try { await loadSettings(saved); }
  catch (e) {
    if (e.status === 401) { passcode.set(""); showUnlock(); }
    else $("stamp").textContent = `Couldn't open Settings: ${e.message}`;
  }
}

function showUnlock() {
  $("settings-form").hidden = true; $("unlock-form").hidden = false;
  $("u-err").textContent = ""; $("u-pass").value = "";
  if (!dlg.open) dlg.showModal();
  $("u-pass").focus();
}

async function loadSettings(pass) {
  const { config, sources } = await api("/api/config", { pass });
  usedPass = pass;
  original = config; draft = structuredClone(config); clear = new Set();
  $("sources").innerHTML = sources.map((s) => `<li><span>${esc(s.games)} <span class="muted">from ${esc(s.name)}</span></span>${s.ready ? `<span class="hit">${s.key ? "Key added" : "No key needed"}</span>` : `<span${s.optional ? ' class="muted"' : ""}>${s.optional ? "Optional" : "Needs"} <code>${esc(s.key)}</code></span>`}</li>`).join("");
  showSettings();
}

function showSettings() {
  $("unlock-form").hidden = true; $("settings-form").hidden = false;
  $("new-pass-wrap").hidden = state.passcodeSet;
  $("settings-err").textContent = "";
  $("f-title").value = draft.title;
  tab = Math.max(0, draft.players.findIndex((p) => p.id === focusPlayer));
  drawPlayer(); drawGoals();
  if (!dlg.open) dlg.showModal();
}

function drawPlayer() {
  $("player-tabs").innerHTML = draft.players.map((p, i) => `<button type="button" data-tab="${i}" aria-pressed="${i === tab}">${esc(p.name)}</button>`).join("");
  const p = draft.players[tab];
  let steamDone = false; // CS2 and Deadlock share one field
  const input = (g, f) => {
    const v = p.accounts?.[g.id]?.[f.key] || "";
    const at = `data-g="${g.id}" data-k="${f.key}"`;
    return f.options
      ? `<label class="field">${esc(f.label)}<select ${at}>${f.options.map((o) => `<option${o === (v || f.options[0]) ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`
      : `<label class="field">${f.key === "steamId" ? "Steam profile (CS2, Deadlock)" : esc(`${g.name} ${f.label}`)}<input ${at} value="${esc(v)}" placeholder="${esc(f.placeholder)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`;
  };
  $("player-panel").innerHTML = `<label class="field">Name<input id="pl-name" maxlength="32" value="${esc(p.name)}"></label>`
    + GAMES.map((g) => {
      if (g.account[0].key === "steamId") { if (steamDone) return ""; steamDone = true; }
      const fields = g.account.map((f) => input(g, f)).join("");
      return g.account.length > 1 ? `<div class="pair">${fields}</div>` : fields;
    }).join("") + `<div id="clear-box" class="check" hidden></div>`;
  drawClear();
}

// Changing a username keeps the history (people rename), unless it's really another account.
const changedGames = () => {
  const p = draft.players[tab], o = original.players.find((x) => x.id === p.id);
  return GAMES.filter((g) => { const k = g.account[0].key, was = o?.accounts?.[g.id]?.[k]; return was && was !== p.accounts?.[g.id]?.[k] && past(p, g).length; });
};
function drawClear() {
  const box = $("clear-box"), p = draft.players[tab], gs = changedGames();
  box.hidden = !gs.length;
  box.innerHTML = gs.length ? `<label class="check"><input type="checkbox" id="clear-old"${gs.every((g) => clear.has(`${p.id}.${g.id}`)) ? " checked" : ""}> This is a different account, so delete the old rank history (${esc(gs.map((g) => g.name).join(", "))})</label>` : "";
}

function drawGoals() {
  $("goal-list").innerHTML = GAMES.map((g) => {
    const v = draft.goals?.[g.id] ?? g.defaultGoal, opts = goalOptions(g);
    return `<div><label class="check"><input type="checkbox" data-on="${g.id}"${draft.enabled?.[g.id] !== false ? " checked" : ""}>${esc(g.name)}</label>
      ${opts ? `<select data-goal="${g.id}" aria-label="${esc(g.name)} goal">${opts.map((o) => `<option${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`
        : `<input data-goal="${g.id}" aria-label="${esc(g.name)} goal" type="number" min="1000" max="${g.max}" step="500" value="${esc(v)}">`}</div>`;
  }).join("");
}

dlg.addEventListener("input", (ev) => {
  const t = ev.target;
  if (!draft) return;
  const p = draft.players[tab];
  if (t.id === "f-title") draft.title = t.value;
  else if (t.id === "pl-name") { p.name = t.value; $("player-tabs").children[tab].textContent = t.value || `Player ${tab + 1}`; }
  else if (t.id === "clear-old") for (const g of changedGames()) clear[t.checked ? "add" : "delete"](`${p.id}.${g.id}`);
  else if (t.dataset.g) {
    for (const g of t.dataset.k === "steamId" ? ["cs", "dl"] : [t.dataset.g]) ((p.accounts ||= {})[g] ||= {})[t.dataset.k] = t.value.trim();
    drawClear();
  } else if (t.dataset.goal) draft.goals[t.dataset.goal] = game(t.dataset.goal).numeric ? Number(t.value) : t.value;
  else if (t.dataset.on) (draft.enabled ||= {})[t.dataset.on] = t.checked;
});
$("player-tabs").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-tab]");
  if (!b) return;
  tab = Number(b.dataset.tab);
  drawPlayer();
  $("player-tabs").children[tab].focus();
});

$("unlock-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const pass = $("u-pass").value;
  $("u-err").textContent = "";
  try { await loadSettings(pass); passcode.set(pass); }
  catch (e) { $("u-err").textContent = e.status === 401 ? "That passcode isn't right." : e.message; }
});

$("settings-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const first = !state.passcodeSet, pass = first ? $("f-newpass").value : usedPass;
  $("settings-err").textContent = "";
  if (first && pass.trim().length < 6) { $("settings-err").textContent = "Choose a passcode with at least 6 characters."; $("f-newpass").focus(); return; }
  $("save").disabled = true;
  try {
    state = await api("/api/config", { pass: first ? "" : pass, body: { config: draft, clear: [...clear], newPasscode: first ? pass : undefined } });
    passcode.set(pass);
    draft = null;
    dlg.close();
    render();
    if (anyLinked()) refresh(pass);
  } catch (e) {
    if (e.status === 401) { state.passcodeSet = true; passcode.set(""); draft = null; showUnlock(); $("u-err").textContent = "The passcode has changed. Enter the new one."; }
    else $("settings-err").textContent = e.message;
  } finally { $("save").disabled = false; }
});
dlg.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) dlg.close(); });
$("open-settings").addEventListener("click", () => state && openSettings());
document.addEventListener("click", (e) => { const b = e.target.closest("[data-setup]"); if (b) openSettings(b.dataset.setup); });

// ---------- start ----------
addEventListener("hashchange", route);

async function load() {
  try {
    state = demo ? (await import("./demo.js")).demoState() : await api("/api/state");
    render();
  } catch (e) {
    if (state) return; // a background update failed: keep showing what we have
    $("stamp").textContent = "";
    $("board").innerHTML = "";
    $("notice").hidden = false;
    $("notice").innerHTML = `<p><b>Couldn't load the ranks.</b> ${esc(e.message)}.</p><button class="btn" id="retry">Try again</button>`;
    $("retry").addEventListener("click", load);
  }
}
load();
// Pick up changes made by the others when coming back to the tab.
document.addEventListener("visibilitychange", () => { if (!document.hidden && !demo && !dlg.open && state && !$("m-rating").value) load(); });
setInterval(() => { if (!demo && state?.refreshedAt && !$("refresh").disabled) $("stamp").textContent = `Updated ${ago(state.refreshedAt)}`; }, 60000);
