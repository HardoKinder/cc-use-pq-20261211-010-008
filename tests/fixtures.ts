import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { record } from "../src/delimited.js";

export const rawHandbook = {
  format: "trial-handbook/1",
  study: "Harvest",
  plots: [
    { plot: "Rice", group: "Clay", length: 200,
      sectors: [
        { id: "First", from: 0, to: 100, lossLimit: 30, cutLimit: 80 },
        { id: "Second", from: 100, to: 200, lossLimit: 25, cutLimit: 75 },
      ] },
    { plot: "South", group: "Clay", length: 200,
      sectors: [
        { id: "First", from: 0, to: 100, lossLimit: 30, cutLimit: 80 },
        { id: "Second", from: 100, to: 200, lossLimit: 25, cutLimit: 75 },
      ] },
  ],
  machines: [
    { machine: "Left", office: "Crew", modes: ["step", "joint"], operations: ["harvest"] },
    { machine: "Right", office: "CrewTwo", modes: ["step", "joint"], operations: ["harvest"] },
  ],
  orders: [
    { order: "One", plot: "Rice", operation: "harvest", mode: "step", machine: "Left",
      witness: "Check", from: 0, to: 100, difference: 2 },
    { order: "Two", plot: "Rice", operation: "harvest", mode: "step", machine: "Left",
      witness: "Check", from: 100, to: 200, after: "One", difference: 2 },
    { order: "Three", plot: "South", operation: "harvest", mode: "joint", machine: "Right",
      witness: "Check", from: 0, to: 100, difference: 3 },
  ],
};

export function begin(pass = "Run", received = 10, order = "One", machine = "Left", plot = "Rice", mode = "step") {
  return record(["B", pass, String(received), order, machine, plot, "harvest", mode]);
}

export function sample(pass = "Run", received = 12, sequence = 1, name = "S1", start = 0, end = 50,
  lost = 12, cut = 60, notes = '湿地;样本 "一"\n保留') {
  return record(["S", pass, String(received), String(sequence), name, String(start), String(end),
    String(lost), String(cut), notes]);
}

export function close(pass = "Run", received = 14, count = 2, disposition = "complete") {
  return record(["E", pass, String(received), String(count), disposition]);
}

export function witness(pass = "Run", received = 18, identity = "W1", sampleId = "S1", amount = 13, verdict = "confirmed") {
  return record(["W", pass, String(received), identity, sampleId, String(amount), verdict]);
}

export type Packet = { channel: string; office: string; bytes: Buffer };

export function pack(channel: string, office: string, ...data: Buffer[]): Packet {
  return { channel, office, bytes: Buffer.concat(data) };
}

export function baseline() {
  return [
    pack("Main", "Crew", begin(), sample(), sample("Run", 13, 2, "S2", 50, 100, 18), close()),
    pack("Inspect", "Check", witness(), witness("Run", 19, "W2", "S2", 17)),
  ];
}

export async function project(inputs: Packet[]) {
  const root = await mkdtemp(join(tmpdir(), "trial-data-"));
  const inventory = join(root, "channels.json");
  const handbook = join(root, "study.json");
  await Promise.all(inputs.map(({ channel, bytes }) => writeFile(join(root, channel + ".txt"), bytes)));
  await writeFile(inventory, JSON.stringify({
    channels: inputs.map(({ channel, office }) => ({ channel, office, file: channel + ".txt" })),
  }));
  await writeFile(handbook, JSON.stringify(rawHandbook));
  return { root, inventory, handbook, clean: () => rm(root, { recursive: true, force: true }) };
}
