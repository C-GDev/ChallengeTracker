import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { GAMES, game, goalScore, iconFor, labelFor, parseRankText, partyCheck, scoreFor } from "../public/ladders.js";

const at = (id, tier, div) => scoreFor(game(id), tier, div);

test("every default goal exists on its ladder", () => {
  for (const g of GAMES) {
    const goal = goalScore(g, g.defaultGoal);
    assert.ok(goal > 0 && (g.numeric || goal < g.steps.length), g.name);
  }
});

test("Overwatch has Emerald between Platinum and Diamond, and knows Champion's API name", () => {
  assert.equal(at("ow", "emerald", 5), at("ow", "platinum", 1) + 1);
  assert.equal(at("ow", "diamond", 5), at("ow", "emerald", 1) + 1);
  assert.equal(labelFor(game("ow"), at("ow", "ultimate", 3)), "Champion 3");
});

test("rank text parsing", () => {
  const mr = game("mr");
  assert.equal(labelFor(mr, parseRankText(mr, "Diamond II")), "Diamond II");
  assert.equal(labelFor(mr, parseRankText(mr, "Grandmaster 1")), "Grandmaster I");
  assert.equal(labelFor(mr, parseRankText(mr, "One Above All")), "One Above All");
  assert.equal(parseRankText(mr, "Invalid level"), null);
});

test("who can queue together", () => {
  const ok = (id, ...ranks) => partyCheck(game(id), ranks.map((r) => r && at(id, ...r)))?.ok;
  assert.equal(ok("dl", null, null, null), false); // duo at most, whatever the ranks
  assert.equal(ok("val", ["Bronze", 1], ["Silver", 3], ["Silver", 1]), true);
  assert.equal(ok("val", ["Bronze", 1], ["Gold", 1], ["Silver", 1]), false);
  assert.equal(ok("val", ["Platinum", 2], ["Diamond", 2], ["Diamond", 1]), true);
  assert.equal(ok("val", ["Platinum", 2], ["Diamond", 3], ["Diamond", 1]), false);
  assert.equal(ok("val", ["Ascendant", 3], ["Immortal", 1], ["Ascendant", 3]), false);
  assert.equal(ok("mr", ["Bronze", 3], ["Gold", 1], ["Silver", 1]), true);
  assert.equal(ok("mr", ["Gold", 2], ["Platinum", 1], ["Gold", 1]), false);
  assert.equal(ok("apex", ["Bronze", 4], ["Gold", 1], ["Silver", 1]), true);
  assert.equal(ok("apex", ["Bronze", 4], ["Platinum", 4], ["Silver", 1]), false);
  assert.equal(ok("val", ["Gold", 1], null, ["Gold", 1]), undefined);
});

test("every rank with an icon has its file", () => {
  for (const g of GAMES.filter((x) => iconFor(x, 0))) g.steps.forEach((s, i) => {
    assert.ok(existsSync(new URL(`../public/${iconFor(g, i)}`, import.meta.url)), `${g.id} ${s.label}`);
  });
});
