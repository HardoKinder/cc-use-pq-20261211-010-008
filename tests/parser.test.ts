import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";
import { Delimited, record, type RowEvent } from "../src/delimited.js";
import { intake, original } from "../src/intake.js";
import { baseline, begin, pack, project, sample } from "./fixtures.js";

function rows(...parts: Uint8Array[]) {
  const result: RowEvent[] = [];
  const input = new Delimited("Trial", event => result.push(event));
  parts.forEach(part => input.push(part));
  input.end();
  return result;
}

test("doubled quotes and embedded line endings are data at every chunk boundary", () => {
  const first = record(["华南;测场", '片段 "复核"\r\n田间', "全"]);
  const tail = Buffer.from("E;finish\n");
  const wire = Buffer.concat([first, tail]);
  const expected = [
    { span: { channel: "Trial", start: 0, end: first.length }, cells: ["华南;测场", '片段 "复核"\r\n田间', "全"] },
    { span: { channel: "Trial", start: first.length, end: wire.length }, cells: ["E", "finish"] },
  ];
  for (let index = 0; index <= wire.length; index++) {
    assert.deepEqual(rows(wire.subarray(0, index), Buffer.alloc(0), wire.subarray(index)), expected);
  }
  assert.deepEqual(rows(...Array.from(wire, byte => Uint8Array.of(byte))), expected);
});

test("closing a packet with a partial note or CRLF produces one tail record", () => {
  const first = record(["F", "完整"]);
  const second = record(["F", '换行\n及 "引号"']);
  for (const len of [1, 3, 5, second.length - 1]) {
    const partial = second.subarray(0, len);
    const got = rows(first, partial);
    assert.equal(got.length, 2);
    assert.deepEqual(got[0], rows(first)[0]);
    assert.deepEqual(got[1], { span: { channel: "Trial", start: first.length, end: first.length + len }, error: "tail" });
  }
});

test("syntax damage recovers at the next unquoted boundary", () => {
  const valid = Buffer.from("next;verified\n");
  for (const invalid of ['a;"ok"xx\n', 'a;bad"quote\n', "a\rx\n"]) {
    const fault = Buffer.from(invalid);
    const result = rows(fault.subarray(0, 2), Buffer.concat([fault.subarray(2), valid]));
    assert.equal(result.length, 2);
    assert.deepEqual(result[0], { span: { channel: "Trial", start: 0, end: fault.length }, error: "quote" });
    assert.deepEqual(result[1], {
      span: { channel: "Trial", start: fault.length, end: fault.length + valid.length }, cells: ["next", "verified"],
    });
  }
});

test("invalid UTF-8 and oversized records stay bounded and recovery preserves next position", () => {
  const broken = Buffer.from([0xc3, 0x10, 10]);
  const excessive = Buffer.from("a".repeat(12 * 1024 + 1) + "\n");
  const columns = Buffer.from("b;".repeat(24) + "b\n");
  const next = record(["receiver"]);
  const result = rows(broken, excessive.subarray(0, 2), excessive.subarray(2), columns, next);
  const end = broken.length + excessive.length;
  assert.equal(result.length, 4);
  assert.deepEqual(result[0], { span: { channel: "Trial", start: 0, end: broken.length }, error: "utf8" });
  assert.deepEqual(result[1], { span: { channel: "Trial", start: broken.length, end }, error: "oversize" });
  assert.deepEqual(result[2], { span: { channel: "Trial", start: end, end: end + columns.length }, error: "oversize" });
  assert.deepEqual(result[3], {
    span: { channel: "Trial", start: end + columns.length, end: end + columns.length + next.length },
    cells: ["receiver"],
  });
});

test("assembly parser ignores empty lines but keeps empty fields and absolute positions", () => {
  const bytes = Buffer.from("\r\n\n;\r\n;;\n");
  assert.deepEqual(rows(bytes), [
    { span: { channel: "Trial", start: 3, end: 6 }, cells: ["", ""] },
    { span: { channel: "Trial", start: 6, end: 9 }, cells: ["", "", ""] },
  ]);
  const called: RowEvent[] = [];
  const reader = new Delimited("End", item => called.push(item));
  reader.end();
  reader.end();
  assert.equal(called.length, 0);
  assert.throws(() => reader.push(bytes), /already closed/);
});

test("different reception chunks return physically identical trial observations", async () => {
  const [base, inspector] = baseline();
  const broken = record(["S", "Run", "17", "4", "Dropped", "12"]);
  const packet = pack(base.channel, base.office, base.bytes, broken, sample().subarray(0, 5));
  const work = await project([inspector, packet]);
  try {
    const first = await intake(work.inventory, 1);
    for (const width of [2, 3, 11, 114, 65536]) {
      assert.deepEqual(await intake(work.inventory, width), first);
    }
    assert.equal(first.events.length, 6);
    assert.equal(first.defects.length, 2);
    assert.deepEqual(first.defects.map(row => row.fault), ["unknown or incomplete trial row", "tail"]);
    assert.equal(first.defects[0].span.start, base.bytes.length);
    const stamp = first.sources.find(row => row.channel === "Main")!;
    const origin = first.events.find(row => row.type === "start")?.origin;
    assert.ok(origin);
    assert.ok(Buffer.from(await original(work.inventory, stamp, origin), "base64").equals(begin()));
    await assert.rejects(original(work.inventory, stamp, { ...origin, start: 3, end: 2 }), /invalid original range/);
  } finally {
    await work.clean();
  }
});

test("physical archive aliases cannot provide a second witness channel", async () => {
  const work = await project(baseline());
  try {
    await writeFile(work.inventory, JSON.stringify({
      channels: [{ channel: "First", office: "Crew", file: "Main.txt" },
        { channel: "Second", office: "Check", file: "Main.txt" }],
    }));
    await assert.rejects(intake(work.inventory, 4), /registered twice/);
    await assert.rejects(intake(work.inventory, 0), /read width/);
    await assert.rejects(intake(work.inventory, 65537), /read width/);
  } finally {
    await work.clean();
  }
});
