import assert from "node:assert/strict";
import { contract } from "../src/contract.js";
import { intake } from "../src/intake.js";
import { reviewTrials } from "../src/review/outcome.js";
import { issueReport, recheck } from "../src/export/certificate.js";
import { recoverRow } from "../src/export/originals.js";
import { baseline, pack, project, rawHandbook, sample } from "./fixtures.js";

const [main, reviewer] = baseline();
const archive = await project([reviewer, pack("Main", "Crew", main.bytes, sample().subarray(0, 5))]);
try {
  const slow = await intake(archive.inventory, 1);
  const quick = await intake(archive.inventory, 65536);
  assert.deepEqual(slow, quick);
  assert.equal(slow.defects[0].fault, "tail");
  assert.equal(reviewTrials(slow, contract(rawHandbook), 14).held, 1);
  const report = issueReport(slow, rawHandbook, 20);
  assert.equal(report.qualified[0].covered, 100);
  assert.equal(report.qualified[0].loss, 30);
  assert.deepEqual(recheck(quick, rawHandbook, report), { confirmed: true, count: 1 });
  const original = await recoverRow(archive.inventory, report, "Run", 4);
  assert.equal(original.record.at(-1), '湿地;样本 "一"\n保留');
  console.log(JSON.stringify({ verified: true, faults: slow.defects, ownRecord: original, report }));
} finally {
  await archive.clean();
}
