import type { Origin, TrialEvent } from "../intake.js";
import { encode, integer, sorted } from "../values.js";

export type Begin = Extract<TrialEvent, { type: "start" }>;
export type Sample = Extract<TrialEvent, { type: "sample" }>;
export type Close = Extract<TrialEvent, { type: "close" }>;
export type Witness = Extract<TrialEvent, { type: "witness" }>;

export interface Case {
  pass: string;
  starts: Begin[];
  samples: Sample[];
  closes: Close[];
  witnesses: Witness[];
}

function stableOrder(a: TrialEvent, b: TrialEvent) {
  return a.received - b.received || sorted(a.origin.channel, b.origin.channel) || a.origin.start - b.origin.start;
}

export function history(events: TrialEvent[], cutoff: number) {
  integer(cutoff, "sample receipt cutoff");
  if (events.length > 40_000) {
    throw new RangeError("too many trial observations");
  }
  const passes = new Map<string, Case>();
  let later = 0;
  for (const row of [...events].sort(stableOrder)) {
    if (row.received > cutoff) {
      later++;
      continue;
    }
    let entry = passes.get(row.pass);
    if (!entry) {
      entry = { pass: row.pass, starts: [], samples: [], closes: [], witnesses: [] };
      passes.set(row.pass, entry);
    }
    switch (row.type) {
      case "start":
        entry.starts.push(row);
        break;
      case "sample":
        entry.samples.push(row);
        break;
      case "close":
        entry.closes.push(row);
        break;
      case "witness":
        entry.witnesses.push(row);
        break;
    }
  }
  return { passes, later };
}

type Latest<T extends TrialEvent> =
  | { status: "absent"; originals: Origin[] }
  | { status: "conflict"; originals: Origin[] }
  | { status: "accepted"; row: T; originals: Origin[] };

function meaningful(row: TrialEvent): string {
  const { received, origin, ...data } = row;
  return encode(data);
}

export function latest<T extends TrialEvent>(entries: T[]): Latest<T> {
  const final = entries.at(-1);
  if (!final) {
    return { status: "absent", originals: [] };
  }
  const effective: T[] = [];
  for (let i = entries.length - 1; i >= 0 && entries[i].received === final.received; i--) {
    effective.push(entries[i]);
  }
  effective.reverse();
  const originals = effective.map(row => row.origin);
  if (effective.some(row => meaningful(row) !== meaningful(final))) {
    return { status: "conflict", originals };
  }
  return { status: "accepted", row: effective[0], originals };
}

export function sampleGroups(rows: Sample[]) {
  const choices = new Map<number, Sample[]>();
  for (const sample of rows) {
    const group = choices.get(sample.sequence) ?? [];
    group.push(sample);
    choices.set(sample.sequence, group);
  }
  return choices;
}

export function sourceRange(row: Origin) {
  return [row.channel, row.start, row.end].join("/");
}

export function distinctSources(origins: Origin[]) {
  const result = new Map<string, Origin>();
  for (const row of origins) {
    const key = sourceRange(row);
    const first = result.get(key);
    if (first && first.office !== row.office) {
      throw new Error("conflicting offices for the same recorded span");
    }
    result.set(key, row);
  }
  return Array.from(result.values()).sort((a, b) => sorted(a.channel, b.channel) || a.start - b.start || a.end - b.end);
}
