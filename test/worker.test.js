import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function setup(extra = {}) {
  const kv = new Map();
  const env = { ...extra, DB: { get: async (k, t) => { const v = kv.get(k) ?? null; return v && t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => void kv.set(k, v) } };
  const call = async (method, path, { body, pass } = {}) => {
    const res = await worker.fetch(new Request(`https://x${path}`, { method, body: body && JSON.stringify(body), headers: pass ? { "x-passcode": encodeURIComponent(pass) } : {} }), env);
    return { status: res.status, body: await res.json() };
  };
  return { kv, env, call };
}
const cfg = (accounts = {}) => ({ title: "T", players: [{ id: "p1", name: "Ann", accounts }], goals: {}, enabled: {} });
const overwatch = (division, tier) => async (url) => new Response(JSON.stringify(String(url).includes("/stats/") ? {} : { competitive: { pc: { damage: division && { division, tier } } } }));

test("first save sets the passcode, later edits need it", async () => {
  const { call } = setup();
  assert.equal((await call("POST", "/api/manual", { body: { player: "p1", game: "cs", rating: 9000 } })).status, 403);
  assert.equal((await call("POST", "/api/config", { body: { config: cfg(), newPasscode: "abc" } })).status, 400);
  assert.equal((await call("POST", "/api/config", { body: { config: cfg(), newPasscode: "hünter22" } })).status, 200);
  assert.equal((await call("POST", "/api/config", { body: { config: cfg(), newPasscode: "takeover" } })).status, 401);
  assert.equal((await call("GET", "/api/config")).status, 401);
  assert.equal((await call("GET", "/api/config", { pass: "hünter22" })).status, 200);
});

test("the EDIT_PASSCODE secret wins over the one chosen in the page", async () => {
  const { call } = setup({ EDIT_PASSCODE: "fromcloudflare" });
  assert.equal((await call("GET", "/api/config", { pass: "x" })).status, 401);
  assert.equal((await call("GET", "/api/config", { pass: "fromcloudflare" })).status, 200);
});

test("public state never shows account names or the passcode hash", async () => {
  const { call } = setup();
  const saved = await call("POST", "/api/config", { body: { config: cfg({ ow: { battletag: "Secret#1234" } }), newPasscode: "hunter22" } });
  const pub = await call("GET", "/api/state");
  for (const r of [saved, pub]) assert.doesNotMatch(JSON.stringify(r.body), /Secret|hash|salt/);
  assert.equal(pub.body.config.players[0].linked.ow, true);
  assert.equal(pub.body.config.players[0].linked.val, false);
});

test("settings saved during a refresh survive it", async () => {
  const { call } = setup();
  await call("POST", "/api/config", { body: { config: cfg({ ow: { battletag: "A#1" } }), newPasscode: "hunter22" } });
  let release; const gate = new Promise((r) => { release = r; });
  globalThis.fetch = async (u) => { await gate; return overwatch("gold", 2)(u); };
  const refreshing = call("POST", "/api/refresh");
  await call("POST", "/api/config", { pass: "hunter22", body: { config: { ...cfg({ ow: { battletag: "A#1" } }), title: "New name" } } });
  await call("POST", "/api/manual", { pass: "hunter22", body: { player: "p1", game: "cs", rating: 9000 } });
  release(); await refreshing;
  const s = (await call("GET", "/api/state")).body;
  assert.equal(s.config.title, "New name");
  assert.equal(s.latest.p1.cs.label, "9,000");
  assert.equal(s.latest.p1.ow.label, "Gold 2");
});

test("a reached goal survives a season reset, and an outage keeps the rank", async () => {
  const { call } = setup();
  await call("POST", "/api/config", { body: { config: cfg({ ow: { battletag: "A#1" } }), newPasscode: "hunter22" } });
  const go = async (f) => { globalThis.fetch = f; return (await call("POST", "/api/refresh", { pass: "hunter22" })).body.latest.p1.ow; };
  const peak = (await go(overwatch("grandmaster", 5))).peak;
  const down = await go(async () => new Response("x", { status: 502 }));
  assert.equal(down.label, "Grandmaster 5"); assert.match(down.error, /down/);
  const reset = await go(overwatch(null));
  assert.equal(reset.unranked, true); assert.equal(reset.last, "Grandmaster 5"); assert.equal(reset.peak, peak); assert.equal(reset.score, undefined);
});

test("refresh without the passcode is limited to once a minute", async () => {
  const { call } = setup();
  await call("POST", "/api/config", { body: { config: cfg({ ow: { battletag: "A#1" } }), newPasscode: "hunter22" } });
  let n = 0; globalThis.fetch = async (u) => { n++; return overwatch("gold", 2)(u); };
  await call("POST", "/api/refresh"); const first = n;
  assert.match((await call("POST", "/api/refresh?player=p1")).body.note, /last minute/);
  assert.equal(n, first);
});

test("data saved by the first version still loads", async () => {
  const { call, kv } = setup();
  kv.set("state", JSON.stringify({ config: { title: "Old", players: [{ id: "p1", name: "Ann", accounts: {} }], goals: {}, enabled: {} }, latest: { p1: { cs: { score: 9, label: "9,000" } } }, history: {} }));
  const s = (await call("GET", "/api/state")).body;
  assert.equal(s.config.title, "Old"); assert.equal(s.latest.p1.cs.label, "9,000");
});

test("bad input gets a clear message", async () => {
  const { call } = setup();
  const r = await call("POST", "/api/config", { body: { config: cfg({ val: { riotId: "NoTag" } }), newPasscode: "hunter22" } });
  assert.equal(r.status, 400); assert.match(r.body.error, /Ann's Riot ID/);
});
