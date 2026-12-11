import assert from "node:assert/strict";
import test from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execute } from "../src/cli.js";
import { contract } from "../src/contract.js";
import { intake } from "../src/intake.js";
import { issueReport, readCertificate, recheck } from "../src/export/certificate.js";
import { certificateIndex, recoverRow } from "../src/export/originals.js";
import { compareVariants } from "../src/export/variants.js";
import { comparePlan } from "../src/trial/authority.js";
import { baseline, begin, close, pack, project, rawHandbook, sample, witness } from "./fixtures.js";

test("certificate replays across sizes and audits the physical row including quoted description", async () => {
  const work = await project(baseline());
  try {
    const small = await intake(work.inventory, 1);
    const large = await intake(work.inventory, 65536);
    const released = issueReport(small, rawHandbook, 20);
    assert.equal(released.study, "Harvest");
    assert.equal(released.qualified.length, 1);
    assert.equal(released.qualified[0].pass, "Run");
    assert.equal(released.qualified[0].order, "One");
    assert.equal(released.qualified[0].mode, "step");
    assert.equal(released.qualified[0].covered, 100);
    assert.equal(released.qualified[0].loss, 30);
    assert.match(released.handbook, /^[0-9a-f]{64}$/);
    const restored = readCertificate(JSON.parse(JSON.stringify(released)));
    assert.deepEqual(restored, released);
    assert.deepEqual(recheck(large, rawHandbook, restored), { confirmed: true, count: 1 });
    const index = certificateIndex(restored, "Main");
    assert.equal(index.rows.length, 4);
    assert.deepEqual(index.rows.map(row => row.ordinal), [3, 4, 5, 6]);
    const resumed = await recoverRow(work.inventory, restored, "Run", 4);
    assert.equal(resumed.record[0], "S");
    assert.equal(resumed.record.at(-1), '湿地;样本 "一"\n保留');
    assert.equal(resumed.source.start, index.rows[1].start);
    assert.equal(resumed.source.end, index.rows[1].end);
    assert.equal(resumed.file.channel, "Main");
    await assert.rejects(recoverRow(work.inventory, restored, "Run", 7), /ordinal/);
    await assert.rejects(recoverRow(work.inventory, restored, "Untested", 3), /not present/);
  } finally {
    await work.clean();
  }
});

test("invalid certificates, changed handbooks and changed bytes have separate decisions", async () => {
  const work = await project(baseline());
  try {
    const first = await intake(work.inventory, 3);
    const released = issueReport(first, rawHandbook, 20);
    assert.deepEqual(recheck(first, rawHandbook, { ...released, cutoff: 21 }),
      { confirmed: false, reason: "bad-certificate" });
    assert.deepEqual(recheck(first, { ...rawHandbook, study: "Other" }, released),
      { confirmed: false, reason: "handbook-changed" });
    const wrongRange = { ...released, qualified: [{ ...released.qualified[0],
      sources: [{ channel: "Main", office: "Forgery", start: 0, end: 8 }],
    }] };
    assert.throws(() => readCertificate(wrongRange), /matching archive/);
    await writeFile(join(work.root, "Main.txt"), Buffer.concat([baseline()[0].bytes, Buffer.from("bad;\r\n")]));
    const after = await intake(work.inventory, 9);
    assert.deepEqual(recheck(after, rawHandbook, released), { confirmed: false, reason: "records-changed" });
    await assert.rejects(recoverRow(work.inventory, released, "Run", 4), /archived source differs/);
    const missing = { ...first, events: first.events.filter(row => row.type !== "witness") };
    assert.deepEqual(recheck(missing, rawHandbook, released), { confirmed: false, reason: "disposition-changed" });
    assert.throws(() => issueReport(first, rawHandbook, 17), /no approved sections/);
  } finally {
    await work.clean();
  }
});

test("actual new field reading invalidates a certificate even with a familiar note and sample name", async () => {
  const first = await project(baseline());
  const second = await project([
    pack("Main", "Crew", begin(), sample("Run", 12, 1, "S1", 0, 50, 21), sample("Run", 13, 2, "S2", 50, 100, 18),
      close(), Buffer.from("X;bad\n")),
    baseline()[1],
  ]);
  try {
    const a = await intake(first.inventory, 1);
    const b = await intake(second.inventory, 246);
    const compared = compareVariants(a, b, rawHandbook, 20);
    assert.deepEqual(compared.changedFiles, ["Main"]);
    assert.deepEqual(compared.absentFiles, []);
    assert.equal(compared.priorDefects, 0);
    assert.equal(compared.currentDefects, 1);
    assert.deepEqual(compared.outcomes, [{
      pass: "Run", oldReady: true, newReady: false, oldHold: [], newHold: ["difference"], oldLoss: 30, newLoss: 39,
    }]);
    assert.deepEqual(compareVariants(a, a, rawHandbook, 20).outcomes, []);
    assert.deepEqual(compareVariants(b, a, rawHandbook, 20).outcomes[0].newHold, []);
  } finally {
    await Promise.all([first.clean(), second.clean()]);
  }
});

test("public CLI saves valid output and supports historical and physical reads", async () => {
  const work = await project(baseline());
  try {
    const args = [work.inventory, work.handbook, "20", "1"];
    const output = join(work.root, "report.json");
    const issued = readCertificate(await execute(["save", ...args, output]));
    assert.deepEqual(readCertificate(JSON.parse(await readFile(output, "utf8"))), issued);
    assert.deepEqual(await execute(["verify", work.inventory, work.handbook, output, "5"]), { confirmed: true, count: 1 });
    await assert.rejects(execute(["save", ...args, output]), { code: "EEXIST" });
    await assert.rejects(execute(["save", work.inventory, work.handbook, "1", "23", output]), /no approved sections/);
    await assert.rejects(execute(["review", work.inventory, work.handbook, "20", "0"]), /chunk/);
    const row = await execute(["evidence", work.inventory, output, "Run", "1"]);
    assert.equal((row as { record: string[] }).record[0], "W");
    const history = await execute(["history", work.inventory, work.handbook, "12", "1", "20"]);
    assert.equal((history as { changes: unknown[] }).changes.length, 1);
  } finally {
    await work.clean();
  }
});

test("handbook comparison never treats different plots or out-of-bounds ranges as the same order", () => {
  const more = {
    ...rawHandbook, orders: [...rawHandbook.orders,
      { order: "Extra", plot: "Rice", operation: "harvest", mode: "joint", machine: "Right", witness: "Check",
        from: 90, to: 110, difference: 5 },
    ],
  };
  const handbook = contract(more);
  assert.deepEqual(comparePlan(handbook, "Rice").map(row => [row.from, row.to, row.first, row.second]),
    [[90, 100, "One", "Extra"], [100, 110, "Extra", "Two"]]);
  assert.deepEqual(comparePlan(handbook, "South"), []);
  const bad = { ...more, orders: more.orders.map(row => row.order === "Two" ? { ...row, to: 201 } : row) };
  assert.throws(() => contract(bad), /invalid plot/);
  const wrong = { ...more, orders: more.orders.map(row => row.order === "Two" ? { ...row, witness: "Crew" } : row) };
  assert.throws(() => contract(wrong), /invalid plot/);
});

test("different declared channels with reversed lists give the same certificate", async () => {
  const normal = baseline();
  const a = await project(normal);
  const b = await project([...normal].reverse());
  try {
    const first = issueReport(await intake(a.inventory, 1), rawHandbook, 20);
    const second = issueReport(await intake(b.inventory, 600), rawHandbook, 20);
    assert.equal(first.digest, second.digest);
    assert.deepEqual(first.qualified, second.qualified);
    const edited = { ...second, channels: [...second.channels].reverse() };
    assert.throws(() => readCertificate(edited), /out of order/);
  } finally {
    await Promise.all([a.clean(), b.clean()]);
  }
});
