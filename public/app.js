import { GAMES, game, goalOptions, goalScore, maxScore, labelFor, tierMarks } from "./ladders.js";

{
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const initials = (n) => (String(n).trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2) || "?").toUpperCase();
  const cls = (i) => `c${(i % 3) + 1}`;

  let state = null;
  let sample = false;

  // ---------- data ----------
  async function api(path, opts = {}) {
    const res = await fetch(path, opts);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
  }

  const hasAccounts = (s) => s.config.players.some((p) => GAMES.some((g) => g.account.some((f) => !f.options && p.accounts?.[g.id]?.[f.key])));

  // Believable demo data so the page reads well before usernames are added.
  function sampleState(config) {
    const seed = { p1: [33, 17, 14, 13.1, 15, 9], p2: [29, 19.4, 16.2, 15.8, 19, 14], p3: [25, 15, 12, 11.2, 13, 18] };
    const latest = {}, history = {};
    const today = new Date();
    config.players.forEach((p, i) => {
      const vals = seed[`p${i + 1}`] || seed.p1;
      latest[p.id] = {}; history[p.id] = {};
      GAMES.forEach((g, gi) => {
        const end = vals[gi];
        const h = [];
        for (let d = 20; d >= 0; d--) {
          const t = new Date(today); t.setDate(t.getDate() - d * 2);
          const wobble = Math.sin(d * 1.3 + i + gi) * 0.6;
          h.push([t.toLocaleDateString("en-CA"), Math.max(0, end - d * 0.18 + wobble * (d ? 1 : 0))]);
        }
        history[p.id][g.id] = h;
        latest[p.id][g.id] = { score: end, label: labelFor(g, end), peak: end + 0.5, at: today.toISOString() };
      });
    });
    return { config, latest, history, refreshedAt: today.toISOString() };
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

  function progress(s, p) {
    const gs = enabledGames(s);
    let sum = 0, hit = 0, counted = 0;
    for (const g of gs) {
      const e = entry(s, p, g);
      if (e?.score == null) continue;
      counted++;
      const f = Math.min(1, e.score / Math.max(0.01, goalOf(s, g)));
      sum += f; if (f >= 1) hit++;
    }
    return { pct: gs.length ? sum / gs.length : 0, hit, total: gs.length, counted };
  }

  function weekDelta(s, p, g) {
    const h = s.history?.[p.id]?.[g.id];
    if (!h || h.length < 2) return null;
    const last = h[h.length - 1];
    const cutoff = new Date(last[0]); cutoff.setDate(cutoff.getDate() - 7);
    const ref = [...h].reverse().find(([d]) => new Date(d) <= cutoff) || h[0];
    return last[1] - ref[1];
  }

  function toGo(g, score, goal) {
    const gap = goal - score;
    if (gap <= 0) return null;
    if (g.numeric) return `${Math.round(gap * 1000).toLocaleString("en-US")} rating to go`;
    const steps = Math.ceil(gap - 1e-6);
    return `${steps} division${steps === 1 ? "" : "s"} to go`;
  }

  function fmtDelta(g, d) {
    if (d == null || Math.abs(d) < 0.05) return "steady this week";
    const sign = d > 0 ? "+" : "−";
    if (g.numeric) return `${sign}${Math.round(Math.abs(d) * 1000).toLocaleString("en-US")} this week`;
    const n = Math.round(Math.abs(d) * 10) / 10;
    return `${sign}${n} div this week`;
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

  // ---------- render ----------
  function render() {
    const s = view();
    if (!s) return;
    $("title").textContent = s.config.title || "Ranked challenge";
    document.title = s.config.title || "Ranked challenge";
    $("stamp").textContent = sample ? "Sample data" : `Updated ${ago(s.refreshedAt)}`;
    const n = $("notice");
    n.hidden = !sample;
    n.textContent = sample ? "Sample data. Add your usernames in Settings and press Refresh ranks to see real standings." : "";

    // standings + headline
    const rows = s.config.players.map((p, i) => ({ p, i, ...progress(s, p) }));
    const ranked = [...rows].sort((a, b) => b.pct - a.pct);
    const lead = ranked[0];
    const totalHit = rows.reduce((a, r) => a + r.hit, 0);
    const totalGoals = rows.reduce((a, r) => a + r.total, 0);
    $("headline").textContent = lead && lead.counted
      ? `${lead.p.name} leads, ${Math.round(lead.pct * 100)}% of the way to every goal. ${totalHit} of ${totalGoals} goals hit.`
      : "No ranks yet. Add usernames in Settings, then refresh.";
    $("standings").innerHTML = ranked.map((r) => `
      <li>
        <span class="chip ${cls(r.i)}" aria-hidden="true">${esc(initials(r.p.name))}</span>
        <span class="who">${esc(r.p.name)}</span>
        <span class="pct">${Math.round(r.pct * 100)}%</span>
        <span class="meta">${r.hit} of ${r.total} goals hit</span>
        <span class="meter" aria-hidden="true"><i class="${cls(r.i)}-bg" style="width:${(r.pct * 100).toFixed(1)}%"></i></span>
      </li>`).join("");

    renderLadder(s);
    renderGames(s);
  }

  function renderLadder(s) {
    const el = $("ladder");
    const width = el.clientWidth || 800;
    el.innerHTML = enabledGames(s).map((g) => {
      const goal = goalOf(s, g);
      const scores = s.config.players.map((p) => entry(s, p, g)?.score).filter((v) => v != null);
      const top = Math.min(maxScore(g), Math.max(goal * 1.3, goal + 3, ...scores.map((v) => v + 1.5)));
      const pos = (v) => `${(Math.max(0, Math.min(top, v)) / top) * 100}%`;
      const trackW = width < 640 ? width : width - 210;
      const marks = tierMarks(g).filter((m) => m.at <= top);
      // keep labels from colliding: show a label only if there's 64px since the last one
      let lastX = -999;
      const ticks = marks.map((m) => {
        const x = (m.at / top) * trackW;
        const show = x - lastX > 64 && trackW - x > 40 && Math.abs(m.at - goal) > 0.01;
        if (show) lastX = x;
        return `<i class="tick" style="left:${pos(m.at)}"></i>${show ? `<span class="tlab" style="left:${pos(m.at)}">${esc(m.name)}</span>` : ""}`;
      }).join("");
      // stack pins that sit within 36px of each other
      const placed = [];
      const pins = s.config.players.map((p, i) => {
        const e = entry(s, p, g);
        if (e?.score == null) return "";
        const x = (e.score / top) * trackW;
        let lane = 0;
        while (placed.some((q) => q.lane === lane && Math.abs(q.x - x) < 36)) lane++;
        placed.push({ x, lane });
        const y = 37 - lane * 36;
        return `<button class="chip pin ${cls(i)} ${e.error ? "err" : ""}" style="left:${pos(e.score)};top:${Math.max(-26, y)}px" data-p="${esc(p.id)}" data-g="${g.id}" aria-label="${esc(p.name)}: ${esc(e.label)}">${esc(initials(p.name))}</button>`;
      }).join("");
      const best = Math.max(0, ...scores);
      return `
        <div class="lrow">
          <div><div class="lname">${esc(g.name)}</div><div class="lgoal">Goal <b>${esc(goalText(s, g))}</b></div></div>
          <div class="track">
            <div class="rail"></div>
            <div class="done" style="width:${pos(Math.min(best, goal))}"></div>
            ${ticks}
            <div class="goal" style="left:${pos(goal)}"><span>${esc(goalText(s, g))}</span></div>
            ${pins || ""}
          </div>
        </div>`;
    }).join("");
  }

  function goalText(s, g) {
    const v = s.config.goals?.[g.id] ?? g.defaultGoal;
    return g.numeric ? Number(v).toLocaleString("en-US") : v;
  }

  function spark(s, p, g, i) {
    const h = s.history?.[p.id]?.[g.id] || [];
    if (h.length < 2) return `<svg class="spark" aria-hidden="true"></svg>`;
    const goal = goalOf(s, g);
    const vals = h.map((r) => r[1]);
    const lo = Math.min(...vals, goal) - 0.5, hi = Math.max(...vals, goal) + 0.5;
    const W = 92, H = 36;
    const x = (k) => 2 + (k / (h.length - 1)) * (W - 4);
    const y = (v) => H - 3 - ((v - lo) / (hi - lo)) * (H - 6);
    const d = vals.map((v, k) => `${k ? "L" : "M"}${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    const gy = y(goal).toFixed(1);
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">
      <line x1="0" x2="${W}" y1="${gy}" y2="${gy}" stroke="var(--goal)" stroke-width="1" stroke-dasharray="3 3"/>
      <path d="${d}" stroke="var(--p${(i % 3) + 1})"/>
      <circle cx="${x(h.length - 1)}" cy="${y(vals[vals.length - 1])}" r="3" fill="var(--p${(i % 3) + 1})"/>
    </svg>`;
  }

  function renderGames(s) {
    $("games").innerHTML = enabledGames(s).map((g) => {
      const goal = goalOf(s, g);
      const players = s.config.players.map((p, i) => {
        const e = entry(s, p, g);
        const has = e?.score != null;
        let line;
        if (e?.error && !has) line = `<span class="bad">${esc(e.error)}</span>`;
        else if (!has) line = "No rank yet";
        else {
          const left = toGo(g, e.score, goal);
          line = left ? `${esc(left)} · <span class="delta">${esc(fmtDelta(g, weekDelta(s, p, g)))}</span>` : `<span class="hit">Goal hit ✓</span> · ${esc(fmtDelta(g, weekDelta(s, p, g)))}`;
          if (e.error) line += ` · <span class="bad">last refresh failed</span>`;
        }
        return `
          <div class="prow" data-p="${esc(p.id)}" data-g="${g.id}">
            <span class="chip ${cls(i)}" aria-hidden="true">${esc(initials(p.name))}</span>
            <div>
              <div class="rank ${has ? "" : "none"}">${esc(p.name)} · ${has ? esc(e.label) : "Unranked"}</div>
              <div class="togo">${line}</div>
            </div>
            ${spark(s, p, g, i)}
          </div>`;
      }).join("");
      return `<article class="game"><div class="ghead"><h3>${esc(g.name)}</h3><p>Goal <b>${esc(goalText(s, g))}</b></p></div>${players}</article>`;
    }).join("");
  }

  // ---------- tooltip ----------
  const tip = $("tip");
  function showTip(target, x, y) {
    const s = view();
    const p = s.config.players.find((q) => q.id === target.dataset.p);
    const g = game(target.dataset.g);
    const e = p && g && entry(s, p, g);
    if (!e) return hideTip();
    const bits = [`<b>${esc(p.name)} · ${esc(e.label ?? "Unranked")}</b>`];
    if (e.detail) bits.push(esc(e.detail));
    if (e.peak != null) bits.push(`Peak while tracking: ${esc(labelFor(g, e.peak))}`);
    if (e.at) bits.push(`Checked ${esc(ago(e.at))}`);
    if (e.error) bits.push(`<span class="e">${esc(e.error)}</span>`);
    tip.innerHTML = bits.join("<br>");
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 14))}px`;
    tip.style.top = `${Math.max(8, y - r.height - 12)}px`;
  }
  function hideTip() { tip.hidden = true; }
  document.addEventListener("pointermove", (ev) => {
    const t = ev.target.closest?.(".pin");
    if (t) showTip(t, ev.clientX, ev.clientY); else hideTip();
  });
  document.addEventListener("focusin", (ev) => {
    const t = ev.target.closest?.(".pin");
    if (t) { const r = t.getBoundingClientRect(); showTip(t, r.right, r.top); } else hideTip();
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
      $("stamp").textContent = `Refresh failed: ${e.message}`;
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
      `<button type="button" class="tab" role="tab" id="tab-${i}" aria-selected="${i === tab}" data-tab="${i}"><span class="dot ${cls(i)}-bg"></span>${esc(p.name)}</button>`).join("");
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
  const ro = new ResizeObserver(() => state && renderLadder(view()));
  ro.observe($("ladder"));
  setInterval(() => state && !sample && ($("stamp").textContent = `Updated ${ago(state.refreshedAt)}`), 60000);

  api("/api/state").then((s) => { state = s; render(); }).catch((e) => {
    $("headline").textContent = "Couldn't load the dashboard.";
    $("notice").hidden = false;
    $("notice").textContent = e.message;
  });
}
