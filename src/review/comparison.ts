import type { Contract } from "../contract.js";
import { sorted } from "../values.js";
import type { TrialReport, TrialSummary } from "./outcome.js";

export type Segment = { from: number; to: number; pass: string; lost: number; cut: number };
export interface Comparison {
  comparable: boolean;
  reason: "pass-held" | "different-operation" | "different-group" | "different-segments" | null;
  left: string;
  right: string;
  measurements: {
    from: number; to: number; one: number; two: number; lossDifference: number; cutDifference: number;
  }[];
}

function segments(row: TrialSummary): Segment[] {
  return row.samples.map(({ sample }) => ({
    from: sample.from, to: sample.to, pass: row.pass, lost: sample.lost, cut: sample.cut,
  }));
}

export function comparePasses(
  report: TrialReport, handbook: Contract, left: string, right: string,
): Comparison {
  const start = report.passes.find(row => row.pass === left);
  const next = report.passes.find(row => row.pass === right);
  if (!start?.ready || !next?.ready || start === next) {
    return { comparable: false, reason: "pass-held", left, right, measurements: [] };
  }
  const a = handbook.orders.get(start.order!)!;
  const b = handbook.orders.get(next.order!)!;
  if (a.operation !== b.operation) {
    return { comparable: false, reason: "different-operation", left, right, measurements: [] };
  }
  if (handbook.plots.get(a.plot)!.group !== handbook.plots.get(b.plot)!.group) {
    return { comparable: false, reason: "different-group", left, right, measurements: [] };
  }
  const prior = segments(start);
  const latest = segments(next);
  if (prior.length !== latest.length || prior.some((value, i) => value.from !== latest[i].from || value.to !== latest[i].to)) {
    return { comparable: false, reason: "different-segments", left, right, measurements: [] };
  }
  return {
    comparable: true, reason: null, left, right,
    measurements: prior.map((entry, i) => {
      const other = latest[i];
      return { from: entry.from, to: entry.to, one: entry.lost, two: other.lost,
        lossDifference: other.lost - entry.lost, cutDifference: other.cut - entry.cut };
    }),
  };
}

export function compareCutoffs(before: TrialReport, after: TrialReport) {
  if (before.study !== after.study || before.cutoff > after.cutoff) {
    throw new RangeError("reports are not two moments of the same study");
  }
  const prior = new Map(before.passes.map(row => [row.pass, row]));
  const current = new Map(after.passes.map(row => [row.pass, row]));
  const changes = [];
  for (const tag of Array.from(new Set([...prior.keys(), ...current.keys()])).sort(sorted)) {
    const a = prior.get(tag);
    const b = current.get(tag);
    const previous = a ? [...new Set(a.holds.map(item => item.code))].sort(sorted) : null;
    const next = b ? [...new Set(b.holds.map(item => item.code))].sort(sorted) : null;
    if (JSON.stringify(previous) === JSON.stringify(next) && a?.covered === b?.covered && a?.loss === b?.loss) {
      continue;
    }
    changes.push({
      pass: tag, previous, next,
      lossBefore: a?.loss ?? null, lossAfter: b?.loss ?? null,
      coveredBefore: a?.covered ?? null, coveredAfter: b?.covered ?? null,
    });
  }
  return { study: before.study, from: before.cutoff, to: after.cutoff, changes };
}
