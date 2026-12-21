import { GAMES, game, goalOptions, goalScore, labelFor, tierMarks } from "./ladders.js";

{
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pc = (i) => `var(--p${(i % 3) + 1})`;
  const dot = (i) => `<span class="dot d${(i % 3) + 1}" aria-hidden="true"></span>`;

  let state = null;
  let sample = false;
  let trendGame = null;
  let range = 30;

  // ---------- data ----------
  async function api(path, opts = {}) {
    const res = await fetch(path, opts);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
  }

  const hasAccounts = (s) => s.config.players.some((p) => GAMES.some((g) => g.account.some((f) => !f.options && p.accounts?.[g.id]?.[f.key])));

  // Clearly marked demo data, shown only until real usernames are saved.
  function sampleState(config) {
    const seed = [[33, 17, 14, 13.1, 15, 9], [29, 19.4, 16.2, 15.8, 19, 14], [25, 15, 12, 11.2, 13, 18]];
    const latest = {}, history = {};
    const today = new Date();
    config.players.forEach((p, i) => {
      const vals = seed[i % 3];
      latest[p.id] = {}; history[p.id] = {};
      GAMES.forEach((g, gi) => {
        const end = vals[gi];
        const h = [];
        for (let d = 40; d >= 0; d--) {
          const t = new Date(today); t.setDate(t.getDate() - d);
          const v = Math.max(0, end - d * 0.09 + (d ? Math.sin(d * 0.7 + i * 2 + gi) * 0.5 : 0));
          h.push([t.toLocaleDateString("en-CA"), Math.round(v * 10) / 10]);
        }
        history[p.id][g.id] = h;
        latest[p.id][g.id] = { score: end, label: labelFor(g, end), peak: end + 0.5, at: today.toISOString() };
      });
    });
    return { config, latest, history, refreshedAt: today.toISOString(), passcodeRequired: state?.passcodeRequired };
  }

  function view() {
    if (!state) return null;
    sample = !hasAccounts(state);
    if (!sample) return state;
    const named = { ...state.config, players: state.config.players.map((p, i) => ({ ...p, name: /^Player \d$/.test(p.name) ? ["Carson", "Teammate 2", "Teammate 3"][i] || p.name : p.name })) };
    return sampleState(named);
  }

  // ---------- maths ----------
  const enabledGames = (s) => GAMES.filter((g) => s.config.enabled?.[g.id] !== false);
  const goalOf = (s, g) => goalScore(g, s.config.goals?.[g.id] ?? g.defaultGoal);
  const entry = (s, p, g) => s.latest?.[p.id]?.[g.id];
  const frac = (score, goal) => Math.max(0, Math.min(1, score / Math.max(0.01, goal)));

  // value a player had on (or just before) a date, from daily snapshots
  function valueOn(s, p, g, day) {
    const h = s.history?.[p.id]?.[g.id] || [];
    let v = null;
    for (const [d, x] of h) { if (d <= day) v = x; else break; }
    return v;
  }

  function progress(s, p, day) {
    const gs = enabledGames(s);
    let sum = 0, hit = 0, counted = 0;
    for (const g of gs) {
      const v = day ? valueOn(s, p, g, day) : entry(s, p, g)?.score;
      if (v == null) continue;
      counted++;
      const f = frac(v, goalOf(s, g));
      sum += f; if (f >= 1) hit++;
    }
    return { pct: gs.length ? sum / gs.length : 0, hit, total: gs.length, counted };
  }

  function daysAgo(n) { const t = new Date(); t.setDate(t.getDate() - n); return t.toLocaleDateString("en-CA"); }

  function toGo(g, score, goal) {
    const gap = goal - score;
    if (gap <= 0) return null;
    if (g.numeric) return `${Math.round(gap * 1000).toLocaleString("en-US")} to go`;
    const steps = Math.ceil(gap - 1e-6);
    return `${steps} division${steps === 1 ? "" : "s"} to go`;
  }

  function ago(iso) {
    if (!iso) return "never";
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    return `${Math.round(h / 24)} d ago`;
  }

  const goalText = (s, g) => {
    const v = s.config.goals?.[g.id] ?? g.defaultGoal;
    return g.numeric ? Number(v).toLocaleString("en-US") : v;
  };

  // ---------- render ----------
  function render() {
    const s = view();
    if (!s) return;
    $("title").textContent = s.config.title || "Ranked challenge";
    document.title = s.config.title || "Ranked challenge";
    $("stamp").textContent = sample ? "Showing sample data" : `Updated ${ago(s.refreshedAt)}`;
    const n = $("notice");
    n.hidden = !sample;
    n.innerHTML = sample ? "<b>Sample data.</b> Open Settings, add everyone's usernames, then press Refresh ranks." : "";
    renderCards(s);
    renderGrid(s);
    route();
  }

  // Team summary: you queue together, so a game is done when all of you reach the goal.
  function teamStats(s, day) {
    const games = enabledGames(s);
    let done = 0, hits = 0, slots = 0, sum = 0, any = false;
    for (const g of games) {
      const goal = goalOf(s, g);
      let all = true;
      for (const p of s.config.players) {
        slots++;
        const v = day ? valueOn(s, p, g, day) : entry(s, p, g)?.score;
        if (v == null) { all = false; continue; }
        any = true;
        const f = frac(v, goal);
        sum += f;
        if (f >= 1) hits++; else all = false;
      }
      if (all) done++;
    }
    return { games: games.length, done, hits, slots, pct: slots ? sum / slots : 0, any };
  }

  function renderCards(s) {
    const now = teamStats(s), then = teamStats(s, daysAgo(7));
    const d = then.any ? Math.round((now.pct - then.pct) * 100) : null;
    const delta = d == null ? "No data from last week yet"
      : d === 0 ? "No change vs last week"
      : `<span class="${d > 0 ? "up" : "down"}">${d > 0 ? "▲" : "▼"} ${Math.abs(d)} pts</span> vs last week`;
    // next goal: the unfinished player-game closest to its goal
    let next = null;
    for (const g of enabledGames(s)) for (const p of s.config.players) {
      const e = entry(s, p, g);
      if (e?.score == null) continue;
      const gap = goalOf(s, g) - e.score;
      if (gap > 0 && (!next || gap / goalOf(s, g) < next.rel)) next = { g, p, rel: gap / goalOf(s, g), left: toGo(g, e.score, goalOf(s, g)) };
    }
    const tile = (v, l, extra = "", cls = "") => `<article class="card"><div class="kpi"><div class="v ${cls}">${v}</div><div class="l">${l}</div></div>${extra}</article>`;
    $("standings").innerHTML = [
      tile(`${now.done}<small> / ${now.games}</small>`, "Games where all of you hit the goal"),
      tile(`${now.hits}<small> / ${now.slots}</small>`, "Individual goals hit"),
      tile(now.any ? `${Math.round(now.pct * 100)}%` : "–", "Team progress toward all goals", `<div class="delta">${delta}</div>`),
      tile(next ? esc(next.g.name) : "–", next ? `Closest next goal: ${esc(next.p.name)}, ${esc(next.left)}` : "Closest next goal", "", "txt"),
    ].join("");
  }

  function renderGrid(s) {
    const players = s.config.players;
    $("grid-head").innerHTML = `<tr><th scope="col" class="c-game">Game</th>${players.map((p, i) => `<th scope="col">${dot(i)}${esc(p.name)}</th>`).join("")}<th scope="col" class="c-team">Team</th></tr>`;
    const games = enabledGames(s);
    if (!games.length) {
      $("grid-body").innerHTML = `<tr><td colspan="${players.length + 2}" class="empty">No games are part of the challenge. Turn some on in Settings.</td></tr>`;
      return;
    }
    $("grid-body").innerHTML = games.map((g) => {
      const goal = goalOf(s, g);
      const cells = players.map((p, i) => {
        const e = entry(s, p, g);
        const has = e?.score != null;
        let sub;
        const named = g.account.some((f) => !f.options && p.accounts?.[g.id]?.[f.key]);
        if (!has) sub = e?.error ? `<span class="err">${esc(e.error)}</span>` : named ? "No rank yet, press Refresh" : "No username yet";
        else {
          const left = toGo(g, e.score, goal);
          sub = left ? esc(left) : `<span class="hit">✓ Goal hit</span>`;
          if (e.detail) sub += ` · ${esc(e.detail)}`;
          if (e.error) sub += ` · <span class="err">last check failed</span>`;
        }
        const w = has ? frac(e.score, goal) * 100 : 0;
        return `<td class="cell" data-l="${esc(p.name)}">
          <div class="rank ${has ? "" : "none"}">${has ? esc(e.label) : "Unranked"}</div>
          <div class="bar" role="progressbar" aria-label="${esc(p.name)} ${esc(g.name)} progress" aria-valuenow="${Math.round(w)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${w.toFixed(1)}%;background:${pc(i)}"></i></div>
          <div class="sub">${sub}</div>
        </td>`;
      }).join("");
      const at = players.filter((p) => (entry(s, p, g)?.score ?? -1) >= goal).length;
      const team = at === players.length ? `<span class="hit">✓ All at goal</span>` : `${at} of ${players.length} at goal`;
      return `<tr><th scope="row"><div class="gname"><a href="#${g.id}">${esc(g.name)}</a></div><div class="ggoal">Goal: ${esc(goalText(s, g))}</div></th>${cells}<td class="team" data-l="Team"><div class="sub">${team}</div></td></tr>`;
    }).join("");
  }

  function renderTrendControls(s) {
    const games = enabledGames(s);
    if (!games.some((g) => g.id === trendGame)) trendGame = games[0]?.id || null;
    $("trend-game").innerHTML = games.map((g) => `<option value="${g.id}" ${g.id === trendGame ? "selected" : ""}>${esc(g.name)}</option>`).join("");
    $("legend").innerHTML = s.config.players.map((p, i) => `<span>${dot(i)}${esc(p.name)}</span>`).join("");
  }

  // ---------- trend chart ----------
  let chartData = null;
  function renderChart(s) {
    const svg = $("chart");
    const g = game(trendGame);
    const W = svg.clientWidth || 800, H = 280;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    if (!g) { svg.innerHTML = ""; return; }
    const since = range ? daysAgo(range) : "0000";
    const series = s.config.players.map((p, i) => ({ p, i, pts: (s.history?.[p.id]?.[g.id] || []).filter(([d]) => d >= since) }));
    const days = [...new Set(series.flatMap((x) => x.pts.map(([d]) => d)))].sort();
    const goal = goalOf(s, g);
    if (days.length < 2) {
      chartData = null;
      svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">Trends appear after a couple of daily snapshots.</text>`;
      $("chart-sum").textContent = "";
      return;
    }
    const vals = series.flatMap((x) => x.pts.map(([, v]) => v));
    let lo = Math.min(...vals, goal), hi = Math.max(...vals, goal);
    const pad = Math.max(0.5, (hi - lo) * 0.12);
    lo = Math.max(0, lo - pad); hi = hi + pad;
    const L = 92, R = 12, T = 12, B = 26;
    const t0 = Date.parse(days[0]), t1 = Date.parse(days[days.length - 1]);
    const x = (d) => L + ((Date.parse(d) - t0) / Math.max(1, t1 - t0)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);

    // y gridlines at tier boundaries, skipping ones that would crowd
    let lastY = 1e9;
    const grid = tierMarks(g).filter((m) => m.at >= lo && m.at <= hi).map((m) => {
      const yy = y(m.at);
      if (lastY - yy < 18) return "";
      lastY = yy;
      return `<line class="gl" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${yy + 4}" text-anchor="end">${esc(g.numeric ? m.name : m.name)}</text>`;
    }).join("");
    // x labels: first, middle, last
    const xl = [days[0], days[Math.floor(days.length / 2)], days[days.length - 1]].map((d, k) =>
      `<text x="${x(d)}" y="${H - 6}" text-anchor="${["start", "middle", "end"][k]}">${new Date(d + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}</text>`).join("");
    const gy = y(goal);
    const lines = series.map((sr) => sr.pts.length ? `<path class="ln" stroke="${pc(sr.i)}" d="${sr.pts.map(([d, v], k) => `${k ? "L" : "M"}${x(d).toFixed(1)} ${y(v).toFixed(1)}`).join("")}"/>
      <circle cx="${x(sr.pts[sr.pts.length - 1][0])}" cy="${y(sr.pts[sr.pts.length - 1][1])}" r="3.5" fill="${pc(sr.i)}"/>` : "").join("");
    svg.innerHTML = `${grid}
      <line class="goal" x1="${L}" x2="${W - R}" y1="${gy}" y2="${gy}"/>
      <text class="goal-l" x="${W - R}" y="${gy - 6}" text-anchor="end">Goal: ${esc(goalText(s, g))}</text>
      ${lines}${xl}<line class="xh" id="xh" y1="${T}" y2="${H - B}" visibility="hidden"/>`;
    chartData = { s, g, series, days, x, L, R, W };

    // text summary for screen readers and quick reading
    $("chart-sum").textContent = series.map((sr) => {
      if (!sr.pts.length) return `${sr.p.name}: no data`;
      const a = sr.pts[0][1], b = sr.pts[sr.pts.length - 1][1];
      return `${sr.p.name}: ${labelFor(g, a)} → ${labelFor(g, b)}`;
    }).join(" · ");
  }

  // crosshair + tooltip on the chart
  const tip = $("tip");
  $("chart").addEventListener("pointermove", (ev) => {
    if (!chartData) return;
    const { s, g, series, days, x, W } = chartData;
    const svg = $("chart");
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    let best = days[0];
    for (const d of days) if (Math.abs(x(d) - px) < Math.abs(x(best) - px)) best = d;
    const xh = $("xh");
    xh.setAttribute("x1", x(best)); xh.setAttribute("x2", x(best)); xh.setAttribute("visibility", "visible");
    const rows = series.map((sr) => {
      const v = valueOn(s, sr.p, g, best);
      return `<div class="row">${dot(sr.i)}${esc(sr.p.name)}: <b>${v == null ? "–" : esc(labelFor(g, v))}</b></div>`;
    }).join("");
    tip.innerHTML = `<b>${new Date(best + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</b>${rows}`;
    tip.hidden = false;
    const tr = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(innerWidth - tr.width - 8, ev.clientX + 14)}px`;
    tip.style.top = `${Math.max(8, ev.clientY - tr.height - 10)}px`;
  });
  $("chart").addEventListener("pointerleave", () => { tip.hidden = true; $("xh")?.setAttribute("visibility", "hidden"); });

  $("trend-game").addEventListener("change", (e) => { trendGame = e.target.value; renderChart(view()); });
  document.querySelector(".seg").addEventListener("click", (e) => {
    const b = e.target.closest("[data-range]");
    if (!b) return;
    range = Number(b.dataset.range);
    document.querySelectorAll(".seg button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    renderChart(view());
  });

  // ---------- game pages (#ow, #val, ...) ----------
  let recentPlayer = 0;

  function route() {
    const s = view();
    if (!s) return;
    const g = game(location.hash.slice(1));
    const showGame = !!g && enabledGames(s).some((x) => x.id === g.id);
    $("overview").hidden = showGame;
    $("game-view").hidden = !showGame;
    const panel = $("trend-panel");
    if (showGame) {
      $("g-trend-slot").appendChild(panel);
      trendGame = g.id;
      $("trend-game").hidden = true;
      renderGame(s, g);
      renderChart(s);
      document.title = `${g.name} · ${s.config.title || "Ranked challenge"}`;
    } else {
      $("overview").appendChild(panel);
      $("trend-game").hidden = false;
      renderTrendControls(s);
      renderChart(s);
    }
  }

  function renderGame(s, g) {
    const goal = goalOf(s, g);
    const players = s.config.players;
    $("g-title").textContent = g.name;
    $("g-goal").textContent = `Goal: ${goalText(s, g)}`;

    $("g-ranks").innerHTML = players.map((p, i) => {
      const e = entry(s, p, g);
      const has = e?.score != null;
      const left = has ? toGo(g, e.score, goal) : null;
      const bits = [];
      if (has) bits.push(left ? esc(left) : `<span class="hit">✓ Goal hit</span>`);
      if (e?.detail) bits.push(esc(e.detail));
      if (has && e.peak != null && e.peak > e.score) bits.push(`peak ${esc(labelFor(g, e.peak))}`);
      if (e?.error) bits.push(`<span class="err">${esc(e.error)}</span>`);
      if (e?.at) bits.push(`checked ${esc(ago(e.at))}`);
      const w = has ? frac(e.score, goal) * 100 : 0;
      return `<article class="card rank-card">
        <div class="who">${dot(i)}${esc(p.name)}</div>
        <div class="big ${has ? "" : "none"}">${has ? esc(e.label) : "Unranked"}</div>
        <div class="bar"><i style="width:${w.toFixed(1)}%;background:${pc(i)}"></i></div>
        <div class="sub">${bits.join(" · ") || "No rank yet"}</div>
      </article>`;
    }).join("");

    // CS2 manual rating
    $("g-manual").hidden = !g.numeric || sample;
    if (g.numeric) {
      $("m-player").innerHTML = players.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
      $("m-pass-wrap").hidden = !s.passcodeRequired;
      try { if (!$("m-pass").value) $("m-pass").value = sessionStorage.getItem("rc-pass") || ""; } catch { /* storage off */ }
    }

    // key stats: rows = stat, columns = players
    const st = players.map((p) => s.stats?.[p.id]?.[g.id] || null);
    const labels = [...new Set(st.flatMap((x) => (x?.kpis || []).map((k) => k.label)))];
    const when = st.map((x) => x?.at).filter(Boolean).sort().pop();
    $("g-stats-sub").textContent = labels.length ? `From the trackers, last pulled ${ago(when)}.` : "";
    $("g-stats").innerHTML = labels.length
      ? `<thead><tr><th scope="col" class="c-game">Stat</th>${players.map((p, i) => `<th scope="col">${dot(i)}${esc(p.name)}</th>`).join("")}</tr></thead>
         <tbody>${labels.map((l) => `<tr><th scope="row">${esc(l)}</th>${st.map((x) => `<td>${esc(x?.kpis?.find((k) => k.label === l)?.value ?? "–")}</td>`).join("")}</tr>`).join("")}</tbody>`
      : `<tbody><tr><td class="note" style="text-align:left">${sample ? "Stats show up here once usernames are added and ranks are refreshed." : g.id === "cs" ? "Lifetime stats need a STEAM_KEY secret in Cloudflare, then press Refresh ranks." : "No stats yet. Press Refresh ranks to pull them."}</td></tr></tbody>`;

    // lists (heroes, agents, roles): one block per list, a mini table per player
    const titles = [...new Set(st.flatMap((x) => (x?.lists || []).map((l) => l.title)))];
    $("g-lists").innerHTML = titles.map((t) => `
      <section class="panel"><div class="panel-head"><div><h2>${esc(t.replace(/^.+ trackers$/, "Legend trackers"))}</h2></div></div>
        <div class="lists">${players.map((p, i) => {
          const l = st[i]?.lists?.find((x) => x.title === t);
          const body = l?.rows?.length
            ? `<table class="mini"><thead><tr>${l.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
               <tbody>${l.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
            : `<p class="note">No data</p>`;
          return `<div><div class="mini-title">${dot(i)}${esc(p.name)}${l && t !== l.title ? "" : ""}</div>${body}</div>`;
        }).join("")}</div>
      </section>`).join("");

    // recent matches, one player at a time
    const anyRecent = st.some((x) => x?.recent?.rows?.length);
    $("g-recent-wrap").hidden = !anyRecent;
    if (anyRecent) {
      if (recentPlayer >= players.length) recentPlayer = 0;
      const rc = st.find((x) => x?.recent)?.recent;
      $("g-recent-h").textContent = rc.title;
      $("g-recent-tabs").innerHTML = players.map((p, i) => `<button type="button" data-rp="${i}" aria-pressed="${i === recentPlayer}">${esc(p.name)}</button>`).join("");
      const mine = st[recentPlayer]?.recent;
      const wins = (mine?.rows || []).filter((r) => r.win).length;
      $("g-recent").innerHTML = mine?.rows?.length
        ? `<thead><tr><th scope="col">Result</th>${mine.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
           <tbody>${mine.rows.map((r) => `<tr><td><span class="res ${r.win ? "w" : "l"}">${r.win ? "W" : "L"}</span></td>${r.cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody>
           <caption class="sr">${wins} wins in ${mine.rows.length} games</caption>`
        : `<tbody><tr><td class="note">No recent matches for ${esc(players[recentPlayer].name)}.</td></tr></tbody>`;
    }
  }

  $("g-recent-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-rp]");
    if (!b) return;
    recentPlayer = Number(b.dataset.rp);
    renderGame(view(), game(location.hash.slice(1)));
  });
  addEventListener("hashchange", () => { route(); scrollTo(0, 0); });
  $("back").addEventListener("click", (e) => { e.preventDefault(); history.pushState(null, "", location.pathname); route(); });

  $("manual-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("m-save");
    btn.disabled = true; $("m-err").textContent = "";
    const pass = $("m-pass").value;
    try {
      state = await api("/api/manual", {
        method: "POST",
        headers: { "content-type": "application/json", "x-passcode": pass },
        body: JSON.stringify({ player: $("m-player").value, game: "cs", rating: Number($("m-rating").value) }),
      });
      try { sessionStorage.setItem("rc-pass", pass); } catch { /* storage off */ }
      $("m-rating").value = "";
      render();
    } catch (err) {
      $("m-err").textContent = err.message === "Wrong passcode" ? "That passcode didn't match." : err.message;
    } finally { btn.disabled = false; }
  });

  // ---------- refresh ----------
  $("refresh").addEventListener("click", async () => {
    const b = $("refresh");
    b.disabled = true; b.textContent = "Refreshing…";
    try {
      state = await api("/api/refresh", { method: "POST" });
      render();
      if (state.note) $("stamp").textContent = state.note;
    } catch (e) {
      $("stamp").textContent = `Refresh failed: ${e.message}. Try again in a minute.`;
    } finally {
      b.disabled = false; b.textContent = "Refresh ranks";
    }
  });

  // ---------- settings ----------
  const dlg = $("settings");
  let draft = null, tab = 0;

  function openSettings() {
    draft = structuredClone(state.config);
    tab = 0;
    $("f-title").value = draft.title || "";
    $("pass-wrap").hidden = !state.passcodeRequired;
    try { $("f-pass").value = sessionStorage.getItem("rc-pass") || ""; } catch { /* storage off */ }
    $("settings-err").textContent = "";
    drawPlayers();
    drawGoals();
    dlg.showModal();
  }

  function drawPlayers() {
    $("player-tabs").innerHTML = draft.players.map((p, i) =>
      `<button type="button" class="tab" role="tab" id="tab-${i}" aria-selected="${i === tab}" data-tab="${i}"><span class="dot d${(i % 3) + 1}"></span>${esc(p.name)}</button>`).join("");
    const p = draft.players[tab];
    $("player-panel").innerHTML = `
      <label class="field">Name <input id="pl-name" maxlength="32" value="${esc(p.name)}"></label>
      <div class="acc-grid" style="margin-top:14px">
        ${GAMES.map((g) => `
          <div class="acc-game"><strong>${esc(g.name)}</strong>
            ${g.account.map((f) => {
              const v = p.accounts?.[g.id]?.[f.key] || "";
              const id = `acc-${g.id}-${f.key}`;
              return f.options
                ? `<label class="field">${esc(f.label)}<select id="${id}" data-g="${g.id}" data-k="${f.key}">${f.options.map((o) => `<option ${o === (v || f.options[0]) ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`
                : `<label class="field">${esc(f.label)}<input id="${id}" data-g="${g.id}" data-k="${f.key}" placeholder="${esc(f.placeholder || "")}" value="${esc(v)}" autocomplete="off" spellcheck="false"></label>`;
            }).join("")}
          </div>`).join("")}
      </div>`;
  }

  function drawGoals() {
    $("goal-grid").innerHTML = GAMES.map((g) => {
      const v = draft.goals?.[g.id] ?? g.defaultGoal;
      const opts = goalOptions(g);
      const input = opts
        ? `<select id="goal-${g.id}" data-goal="${g.id}">${opts.map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`
        : `<input id="goal-${g.id}" data-goal="${g.id}" type="number" min="1000" max="${g.max}" step="500" value="${esc(v)}">`;
      return `<div class="acc-game"><label class="field"><strong>${esc(g.name)}</strong>${input}</label>
        <label class="on"><input type="checkbox" id="on-${g.id}" data-on="${g.id}" ${draft.enabled?.[g.id] !== false ? "checked" : ""}> Part of the challenge</label></div>`;
    }).join("");
  }

  dlg.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.id === "f-title") draft.title = t.value;
    else if (t.id === "pl-name") { draft.players[tab].name = t.value; const b = $(`tab-${tab}`); if (b) b.lastChild.textContent = t.value; }
    else if (t.dataset.g && t.dataset.k) {
      const a = (draft.players[tab].accounts ||= {});
      (a[t.dataset.g] ||= {})[t.dataset.k] = t.value.trim();
    } else if (t.dataset.goal) draft.goals[t.dataset.goal] = game(t.dataset.goal).numeric ? Number(t.value) : t.value;
    else if (t.dataset.on) (draft.enabled ||= {})[t.dataset.on] = t.checked;
  });
  $("player-tabs").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-tab]");
    if (!b) return;
    tab = Number(b.dataset.tab);
    drawPlayers();
    $(`tab-${tab}`)?.focus();
  });
  $("player-tabs").addEventListener("keydown", (ev) => {
    if (!["ArrowLeft", "ArrowRight"].includes(ev.key)) return;
    tab = (tab + (ev.key === "ArrowRight" ? 1 : draft.players.length - 1)) % draft.players.length;
    drawPlayers(); $(`tab-${tab}`)?.focus();
  });

  // select elements fire "change", not always "input": handle both the same way
  dlg.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.tagName !== "SELECT" && t.type !== "checkbox") return;
    if (t.dataset.g && t.dataset.k) ((draft.players[tab].accounts ||= {})[t.dataset.g] ||= {})[t.dataset.k] = t.value;
    else if (t.dataset.goal) draft.goals[t.dataset.goal] = t.value;
    else if (t.dataset.on) (draft.enabled ||= {})[t.dataset.on] = t.checked;
  });

  $("settings-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const pass = $("f-pass").value;
    $("save").disabled = true; $("settings-err").textContent = "";
    try {
      state = await api("/api/config", { method: "POST", headers: { "content-type": "application/json", "x-passcode": pass }, body: JSON.stringify(draft) });
      try { sessionStorage.setItem("rc-pass", pass); } catch { /* storage off */ }
      dlg.close();
      render();
    } catch (e) {
      $("settings-err").textContent = e.message === "Wrong passcode" ? "That passcode didn't match. Ask whoever set up the dashboard." : `Couldn't save: ${e.message}`;
    } finally { $("save").disabled = false; }
  });
  $("open-settings").addEventListener("click", () => state && openSettings());
  $("close-settings").addEventListener("click", () => dlg.close());

  // ---------- boot ----------
  const ro = new ResizeObserver(() => state && renderChart(view()));
  ro.observe($("chart"));
  setInterval(() => state && !sample && ($("stamp").textContent = `Updated ${ago(state.refreshedAt)}`), 60000);

  function load() {
    api("/api/state").then((s) => { state = s; render(); }).catch((e) => {
      $("stamp").textContent = "Couldn't load";
      const n = $("notice");
      n.hidden = false;
      n.innerHTML = `Couldn't load the dashboard (${esc(e.message)}). <button class="btn" id="retry">Try again</button>`;
      $("retry").addEventListener("click", () => { n.hidden = true; load(); });
    });
  }
  load();
}
