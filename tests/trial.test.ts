import assert from "node:assert/strict";
import test from "node:test";
import { contract } from "../src/contract.js";
import { intake } from "../src/intake.js";
import { reviewTrials } from "../src/review/outcome.js";
import { compareCutoffs, comparePasses } from "../src/review/comparison.js";
import { forWitnessOffice, pendingOrders, supplyIssues, workCounts } from "../src/review/worklist.js";
import { coverage, dispositionStats } from "../src/export/coverage.js";
import { sectorBook, selectMeasurementRanges } from "../src/trial/sector-book.js";
import { baseline, begin, close, pack, project, rawHandbook, sample, witness, type Packet } from "./fixtures.js";

const handbook = contract(rawHandbook);

async function load(sources: Packet[]) {
  const data = await project(sources);
  try {
    return await intake(data.inventory, 9);
  } finally {
    await data.clean();
  }
}

function next(received = 22) {
  return [
    pack("Next", "Crew", begin("Later", 20, "Two"), sample("Later", 21, 1, "L1", 100, 150),
      sample("Later", 21, 2, "L2", 150, 200, 15), close("Later", received)),
    pack("NextChecks", "Check", witness("Later", 24, "V1", "L1", 11), witness("Later", 24, "V2", "L2", 15)),
  ];
}

test("launch requires actual machine authority and independently verified measurements", async () => {
  const archive = await load(baseline());
  const before = reviewTrials(archive, handbook, 16);
  assert.equal(before.later, 2);
  assert.equal(before.held, 1);
  assert.deepEqual(before.passes[0].witness.map(row => row.status), ["no-witness", "no-witness"]);
  const complete = reviewTrials(archive, handbook, 20);
  assert.equal(complete.later, 0);
  assert.equal(complete.held, 0);
  const pass = complete.passes[0];
  assert.equal(pass.ready, true);
  assert.equal(pass.order, "One");
  assert.equal(pass.covered, 100);
  assert.equal(pass.loss, 30);
  assert.deepEqual(pass.evidence.map(source => source.office), ["Check", "Check", "Crew", "Crew", "Crew", "Crew"]);
  assert.deepEqual(pass.witness.map(row => row.measured), [13, 17]);
  assert.deepEqual(compareCutoffs(before, complete).changes[0].next, []);
  assert.deepEqual(forWitnessOffice(before, handbook, "Check").map(row => row.sample), ["S1", "S2"]);
  assert.deepEqual(forWitnessOffice(before, handbook, "Crew"), []);
});

test("a same-team signature cannot count for an independent witness", async () => {
  const [main, checker] = baseline();
  const archive = await load([main, { ...checker, office: "Crew" }]);
  const report = reviewTrials(archive, handbook, 30);
  assert.equal(report.passes[0].covered, 100);
  assert.equal(report.passes[0].ready, false);
  assert.deepEqual(report.passes[0].holds.map(row => row.code), ["no-witness", "no-witness"]);
  const pending = pendingOrders(report, handbook);
  assert.equal(pending.pending.length, 3);
  assert.deepEqual(pending.pending[0].candidates, ["Run"]);
  assert.deepEqual(pending.pending[0].reasons, ["no-witness"]);
  assert.deepEqual(workCounts(report, handbook), [{ witness: "Check", total: 3, filed: 0, pending: 3 }]);
});

test("late amendments need fresh independent verification and a fresh closing record", async () => {
  const changed = pack("Revision", "Crew", sample("Run", 21, 1, "S1", 0, 50, 13));
  const update = pack("Finalize", "Crew", close("Run", 22));
  const archive = await load([...baseline(), changed, update]);
  const afterSample = reviewTrials(archive, handbook, 21);
  assert.equal(afterSample.passes[0].ready, false);
  assert.ok(afterSample.passes[0].holds.some(row => row.code === "sample-too-late"));
  const reopened = reviewTrials(archive, handbook, 22);
  assert.equal(reopened.passes[0].ready, false);
  assert.deepEqual(reopened.passes[0].witness.map(row => row.status), ["stale-reading", "confirmed"]);
  assert.ok(!reopened.passes[0].holds.some(row => row.code === "sample-too-late"));
  assert.equal(reopened.passes[0].completed, 22);
});

test("competing readings or identically named witnesses cannot sign a pass", async () => {
  const alt = pack("Alternative", "Crew", sample("Run", 12, 1, "S1", 0, 50, 11));
  const mismatched = pack("Again", "Check", witness("Run", 21, "W1", "S2", 17));
  const first = await load([...baseline(), alt]);
  const second = await load([...baseline(), mismatched]);
  assert.ok(reviewTrials(first, handbook, 20).passes[0].holds.some(row => row.code === "sample-conflict"));
  const duplicate = reviewTrials(second, handbook, 22).passes[0];
  assert.equal(duplicate.ready, false);
  assert.deepEqual(duplicate.witness.map(row => row.status), ["conflict", "conflict"]);
  assert.equal(duplicate.holds.length, 2);
});

test("plans, geographic coverage and independent evidence all remain necessary", async () => {
  const [main] = baseline();
  const wrongMachine = pack("Wrong", "Crew", begin("Fail", 13, "One", "Right"));
  const a = pack("Broken", "Crew", main.bytes, sample().subarray(0, 10));
  const archive = await load([a, wrongMachine, baseline()[1], ...next()]);
  const reviewed = reviewTrials(archive, handbook, 29);
  assert.equal(reviewed.passes.find(row => row.pass === "Fail")?.holds[0].code, "unexpected-machine");
  assert.equal(reviewed.passes.find(row => row.pass === "Later")?.ready, true);
  assert.deepEqual(coverage(reviewed, handbook, "Rice"), {
    plot: "Rice", length: 200, accepted: [{ from: 0, to: 200, sources: ["Later", "Run"] }],
    gaps: [], held: [],
  });
  assert.deepEqual(dispositionStats(reviewed), [
    { mode: "step", accepted: 2, onHold: 0, span: 200, measuredLoss: 57 },
    { mode: "unassigned", accepted: 0, onHold: 1, span: 0, measuredLoss: 0 },
  ]);
  const channelHealth = supplyIssues(reviewed);
  assert.equal(channelHealth.find(row => row.channel === "Broken")?.parseDefects, 1);
  assert.deepEqual(channelHealth.find(row => row.channel === "Wrong")?.pendingPasses, ["Fail"]);
});

test("a later stage stays held if its expected predecessor is absent", async () => {
  const report = reviewTrials(await load(next()), handbook, 30);
  assert.equal(report.passes[0].ready, false);
  assert.deepEqual(report.passes[0].holds.map(row => row.code), ["predecessor-pending"]);
  const pending = pendingOrders(report, handbook);
  assert.equal(pending.pending.find(row => row.order === "Two")?.waitingFor, "One");
  assert.deepEqual(pending.pending.find(row => row.order === "One")?.reasons, ["no-matching-pass"]);
  assert.equal(coverage(report, handbook, "Rice").accepted.length, 0);
  assert.deepEqual(coverage(report, handbook, "Rice").gaps, [{ from: 0, to: 200 }]);
});

test("trial comparisons compare only matching evidenced ranges and compatible soils", async () => {
  const south = [
    pack("SouthFile", "CrewTwo", begin("SouthRun", 10, "Three", "Right", "South", "joint"),
      sample("SouthRun", 12, 1, "S1", 0, 50, 15), sample("SouthRun", 13, 2, "S2", 50, 100, 14), close("SouthRun")),
    pack("SouthChecks", "Check", witness("SouthRun", 18, "F1", "S1", 15), witness("SouthRun", 19, "F2", "S2", 13)),
  ];
  const data = await load([...baseline(), ...south, ...next()]);
  const report = reviewTrials(data, handbook, 30);
  const compared = comparePasses(report, handbook, "Run", "SouthRun");
  assert.equal(compared.comparable, true);
  assert.deepEqual(compared.measurements.map(row => [row.from, row.to, row.lossDifference]), [[0, 50, 3], [50, 100, -4]]);
  assert.equal(comparePasses(report, handbook, "Run", "Later").reason, "different-segments");
  assert.equal(comparePasses(report, handbook, "Run", "Missing").reason, "pass-held");
  const sectors = sectorBook(handbook, report, "Rice");
  assert.deepEqual(sectors.sectors.map(row => [row.sector, row.measured, row.overlap, row.missing]),
    [["First", 100, 0, 0], ["Second", 100, 0, 0]]);
  const chosen = selectMeasurementRanges(handbook, report, "Rice", "First", 0, 50);
  assert.ok(chosen.available);
  assert.equal(chosen.complete, true);
  assert.deepEqual(chosen.contained, [{ pass: "Run", sample: "S1", loss: 12 }]);
  const partial = selectMeasurementRanges(handbook, report, "Rice", "First", 10, 90);
  assert.ok(partial.available);
  assert.equal(partial.complete, false);
  assert.equal(partial.crossed.length, 2);
  assert.deepEqual(selectMeasurementRanges(handbook, report, "Rice", "Unknown", 0, 50),
    { available: false, reason: "unknown-sector" });
});

test("out of sector observations, limit crossings and broken sequence have separate reasons", async () => {
  const [unused, inspectors] = baseline();
  assert.equal(unused.office, "Crew");
  const issues = pack("Trial", "Crew", begin(), sample("Run", 12, 1, "S1", 0, 60, 31, 90),
    sample("Run", 13, 3, "S2", 60, 110), close());
  const reported = reviewTrials(await load([issues, inspectors]), handbook, 30);
  const [trial] = reported.passes;
  assert.deepEqual(trial.holds.map(row => row.code),
    ["loss-limit", "cut-limit", "sequence-gap", "sample-outside", "difference", "coverage-gap"]);
  assert.equal(trial.covered, 60);
  assert.equal(trial.ready, false);
});

test("two complete passes competing for the same authorization stay held", async () => {
  const collision = [
    pack("Compete", "Crew", begin("Rival"), sample("Rival"), sample("Rival", 13, 2, "S2", 50, 100, 18), close("Rival")),
    pack("Diff", "Check", witness("Rival"), witness("Rival", 19, "W2", "S2", 17)),
  ];
  const report = reviewTrials(await load([...baseline(), ...collision, ...next()]), handbook, 30);
  assert.deepEqual(report.passes.map(row => [row.pass, row.holds[0].code]),
    [["Later", "predecessor-pending"], ["Rival", "competing-passes"], ["Run", "competing-passes"]]);
});
