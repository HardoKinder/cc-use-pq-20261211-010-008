import type { Contract, Machine, Order, Plot } from "../contract.js";
import type { Origin } from "../intake.js";
import { latest, type Begin, type Case } from "./ledger.js";

type NoAuthority =
  | "no-start" | "start-conflict" | "unknown-order" | "unexpected-machine"
  | "unexpected-plot" | "unexpected-operation" | "unexpected-mode" | "start-office";

export type Permit =
  | { valid: false; reason: NoAuthority; source: Origin[] }
  | { valid: true; order: Order; plot: Plot; machine: Machine; start: Begin; source: Origin[] };

export function admit(trial: Case, handbook: Contract): Permit {
  const opening = latest(trial.starts);
  const denied = (reason: NoAuthority): Permit => ({ valid: false, reason, source: opening.originals });
  if (opening.status === "absent") {
    return denied("no-start");
  }
  if (opening.status === "conflict") {
    return denied("start-conflict");
  }
  const start = opening.row;
  const order = handbook.orders.get(start.order);
  if (!order) {
    return denied("unknown-order");
  }
  const machine = handbook.machines.get(order.machine)!;
  const plot = handbook.plots.get(order.plot)!;
  if (start.machine !== order.machine) {
    return denied("unexpected-machine");
  }
  if (start.plot !== order.plot) {
    return denied("unexpected-plot");
  }
  if (start.operation !== order.operation) {
    return denied("unexpected-operation");
  }
  if (start.mode !== order.mode) {
    return denied("unexpected-mode");
  }
  if (opening.originals.some(source => source.office !== machine.office)) {
    return denied("start-office");
  }
  return { valid: true, order, plot, machine, start, source: opening.originals };
}

export interface PlotOverlap {
  from: number;
  to: number;
  first: string;
  second: string;
  relation: "same-operation" | "different-operation";
}

export function comparePlan(handbook: Contract, plot: string): PlotOverlap[] {
  const rows = Array.from(handbook.orders.values()).filter(order => order.plot === plot)
    .sort((a, b) => a.from - b.from || a.to - b.to || (a.order < b.order ? -1 : 1));
  const intersections: PlotOverlap[] = [];
  for (const [index, a] of rows.entries()) {
    for (let bIndex = index + 1; bIndex < rows.length; bIndex++) {
      const b = rows[bIndex];
      if (b.from >= a.to) {
        break;
      }
      if (intersections.length >= 20_000) {
        throw new RangeError("plot has too many intersecting orders");
      }
      intersections.push({
        from: b.from,
        to: Math.min(a.to, b.to), first: a.order, second: b.order,
        relation: a.operation === b.operation ? "same-operation" : "different-operation",
      });
    }
  }
  return intersections;
}
