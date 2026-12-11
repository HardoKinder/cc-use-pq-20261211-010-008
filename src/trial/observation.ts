import type { Origin } from "../intake.js";
import { latest, sampleGroups, type Case, type Sample } from "./ledger.js";
import type { Permit } from "./authority.js";

type Valid = Extract<Permit, { valid: true }>;

export interface SampleReading {
  sample: Sample;
  collection: Origin[];
  sector: string;
}

export type Finding = {
  code: "close-missing" | "close-conflict" | "close-partial" | "close-office" | "sample-count"
    | "sequence-gap" | "sample-conflict" | "sample-too-late" | "sample-identity" | "sample-office"
    | "sample-outside" | "overlap" | "loss-limit" | "cut-limit" | "sample-before-start";
  slot?: number;
  sample?: string;
  source: Origin[];
};

export function observations(trial: Case, permit: Valid) {
  const official = permit.machine.office;
  const close = latest(trial.closes.filter(row => row.received >= permit.start.received));
  const notes: Finding[] = [];
  if (close.status !== "accepted") {
    notes.push({ code: close.status === "absent" ? "close-missing" : "close-conflict", source: close.originals });
  } else {
    if (close.originals.some(source => source.office !== official)) {
      notes.push({ code: "close-office", source: close.originals });
    }
    if (close.row.disposition !== "complete") {
      notes.push({ code: "close-partial", source: close.originals });
    }
  }
  const sampleTime = close.status === "accepted" ? close.row.received : 1_000_000_000;
  const groups = sampleGroups(trial.samples);
  const valid: SampleReading[] = [];
  const found = new Set<string>();
  if (close.status === "accepted" && groups.size !== close.row.count) {
    notes.push({ code: "sample-count", source: close.originals });
  }
  const slots = Array.from(groups.keys()).sort((a, b) => a - b);
  for (const [index, slot] of slots.entries()) {
    const rows = groups.get(slot)!;
    if (slot !== index + 1) {
      notes.push({ code: "sequence-gap", slot, source: rows.map(row => row.origin) });
    }
    const selected = latest(rows);
    const evidence = selected.originals;
    if (selected.status !== "accepted") {
      notes.push({ code: "sample-conflict", slot, source: evidence });
      continue;
    }
    const sample = selected.row;
    const add = (code: Finding["code"]) => notes.push({ code, slot, sample: sample.id, source: evidence });
    if (sample.received > sampleTime) {
      add("sample-too-late");
      continue;
    }
    if (sample.received < permit.start.received) {
      add("sample-before-start");
      continue;
    }
    if (found.has(sample.id)) {
      add("sample-identity");
      continue;
    }
    found.add(sample.id);
    if (evidence.some(source => source.office !== official)) {
      add("sample-office");
      continue;
    }
    const position = permit.plot.sectors.find(sector => sector.from <= sample.from && sample.to <= sector.to);
    if (!position || sample.from < permit.order.from || sample.to > permit.order.to) {
      add("sample-outside");
      continue;
    }
    if (sample.lost > position.lossLimit) {
      add("loss-limit");
    }
    if (sample.cut > position.cutLimit) {
      add("cut-limit");
    }
    valid.push({ sample, collection: evidence, sector: position.id });
  }
  valid.sort((a, b) => a.sample.from - b.sample.from || a.sample.to - b.sample.to || a.sample.sequence - b.sample.sequence);
  let frontier: SampleReading | undefined;
  for (const item of valid) {
    if (frontier && frontier.sample.to > item.sample.from) {
      notes.push({
        code: "overlap", slot: item.sample.sequence, sample: item.sample.id,
        source: [...frontier.collection, ...item.collection],
      });
    }
    if (!frontier || item.sample.to > frontier.sample.to) {
      frontier = item;
    }
  }
  return { notes, valid, closing: close.originals };
}
