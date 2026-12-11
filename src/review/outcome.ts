import type { Contract, Order } from "../contract.js";
import type { Origin, Stamp, intake } from "../intake.js";
import { sorted } from "../values.js";
import { admit } from "../trial/authority.js";
import { distinctSources, history, type Case } from "../trial/ledger.js";
import { observations, type SampleReading } from "../trial/observation.js";
import { independentlyReview, type Finding } from "./witness.js";

export type Intake = Awaited<ReturnType<typeof intake>>;

export interface TrialSummary {
  pass: string;
  order: string | null;
  plot: string | null;
  mode: string | null;
  ready: boolean;
  holds: { code: string; sample?: string; slot?: number; source: Origin[] }[];
  samples: SampleReading[];
  witness: Finding[];
  covered: number;
  loss: number;
  completed: number | null;
  evidence: Origin[];
}

function evaluateCase(trial: Case, handbook: Contract): TrialSummary {
  const permit = admit(trial, handbook);
  const base: TrialSummary = {
    pass: trial.pass, order: null, plot: null, mode: null, ready: false, holds: [],
    samples: [], witness: [], covered: 0, loss: 0, completed: null, evidence: permit.source,
  };
  if (!permit.valid) {
    base.holds.push({ code: permit.reason, source: permit.source });
    return base;
  }
  base.order = permit.order.order;
  base.plot = permit.plot.plot;
  base.mode = permit.order.mode;
  const measured = observations(trial, permit);
  const witness = independentlyReview(trial, permit, measured.valid);
  base.holds = measured.notes;
  base.samples = measured.valid;
  base.witness = witness;
  base.covered = measured.valid.reduce((total, row) => total + row.sample.to - row.sample.from, 0);
  base.loss = measured.valid.reduce((total, row) => total + row.sample.lost, 0);
  base.evidence = distinctSources([
    ...base.evidence, ...measured.closing,
    ...measured.valid.flatMap(row => row.collection),
    ...witness.flatMap(note => note.sources),
  ]);
  for (const note of witness) {
    if (note.status !== "confirmed") {
      base.holds.push({ code: note.status, sample: note.sample, source: note.sources });
    }
  }
  let expected = permit.order.from;
  for (const row of measured.valid) {
    if (row.sample.from > expected) {
      base.holds.push({ code: "coverage-gap", slot: row.sample.sequence, source: row.collection });
    }
    expected = Math.max(expected, row.sample.to);
  }
  if (expected < permit.order.to) {
    base.holds.push({ code: "coverage-gap", source: measured.closing });
  }
  const closes = trial.closes.filter(row => row.received >= permit.start.received);
  base.completed = closes.at(-1)?.received ?? null;
  base.ready = base.holds.length === 0;
  return base;
}

export interface TrialReport {
  study: string;
  cutoff: number;
  held: number;
  passes: TrialSummary[];
  archives: Stamp[];
  defects: Intake["defects"];
  later: number;
}

function restrictSequence(rows: TrialSummary[], orders: Map<string, Order>) {
  const byOrder = new Map<string, TrialSummary[]>();
  for (const row of rows) {
    if (row.order && row.ready) {
      const group = byOrder.get(row.order) ?? [];
      group.push(row);
      byOrder.set(row.order, group);
    }
  }
  for (const group of byOrder.values()) {
    if (group.length > 1) {
      for (const row of group) {
        row.ready = false;
        row.holds.push({ code: "competing-passes", source: row.evidence });
      }
    }
  }
  const remember = new Map<string, TrialSummary>();
  const ordered = Array.from(orders.values()).sort((a, b) => a.from - b.from || sorted(a.order, b.order));
  for (const order of ordered) {
    const row = byOrder.get(order.order)?.[0];
    if (!row?.ready) {
      continue;
    }
    const prior = order.after ? remember.get(order.after) : undefined;
    if (order.after && (!prior || (prior.completed ?? Infinity) > (row.completed ?? -1))) {
      row.ready = false;
      row.holds.push({ code: "predecessor-pending", source: prior?.evidence ?? [] });
      continue;
    }
    remember.set(order.order, row);
  }
}

export function reviewTrials(input: Intake, handbook: Contract, cutoff: number): TrialReport {
  const { passes, later } = history(input.events, cutoff);
  const results = Array.from(passes.values()).map(value => evaluateCase(value, handbook));
  results.sort((a, b) => sorted(a.pass, b.pass));
  restrictSequence(results, handbook.orders);
  return {
    study: handbook.study,
    cutoff,
    held: results.filter(row => !row.ready).length,
    passes: results,
    archives: [...input.sources].sort((a, b) => sorted(a.channel, b.channel)),
    defects: input.defects,
    later,
  };
}
