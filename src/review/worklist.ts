import type { Contract } from "../contract.js";
import type { Origin } from "../intake.js";
import { sorted } from "../values.js";
import { distinctSources } from "../trial/ledger.js";
import type { TrialReport } from "./outcome.js";

interface Pending {
  order: string;
  plot: string;
  waitingFor: string | null;
  candidates: string[];
  reasons: string[];
  evidence: Origin[];
}

export function pendingOrders(report: TrialReport, handbook: Contract) {
  const result: Pending[] = [];
  const rows = new Map<string, TrialReport["passes"]>();
  for (const pass of report.passes) {
    if (pass.order) {
      const list = rows.get(pass.order) ?? [];
      list.push(pass);
      rows.set(pass.order, list);
    }
  }
  for (const [order, permit] of handbook.orders) {
    const options = rows.get(order) ?? [];
    if (options.some(row => row.ready)) {
      continue;
    }
    const reasons = Array.from(new Set(options.flatMap(row => row.holds.map(hold => hold.code)))).sort(sorted);
    result.push({
      order, plot: permit.plot, waitingFor: reasons.includes("predecessor-pending") ? permit.after ?? null : null,
      candidates: options.map(row => row.pass), reasons: reasons.length ? reasons : ["no-matching-pass"],
      evidence: distinctSources(options.flatMap(row => row.holds.flatMap(hold => hold.source))),
    });
  }
  result.sort((a, b) => sorted(a.plot, b.plot) || sorted(a.order, b.order));
  return { pending: result, unattached: report.passes.filter(row => row.order === null).map(row => row.pass) };
}

export function supplyIssues(report: TrialReport) {
  const issues = new Map<string, { problem: number; affects: Set<string> }>();
  for (const row of report.archives) {
    issues.set(row.channel, { problem: 0, affects: new Set() });
  }
  for (const item of report.defects) {
    const channel = issues.get(item.span.channel);
    if (channel) {
      channel.problem++;
    }
  }
  for (const pass of report.passes) {
    for (const hold of pass.holds) {
      for (const ref of hold.source) {
        issues.get(ref.channel)?.affects.add(pass.pass);
      }
    }
  }
  return Array.from(issues.entries()).sort(([a], [b]) => sorted(a, b)).map(([channel, data]) => ({
    channel, parseDefects: data.problem, pendingPasses: Array.from(data.affects).sort(sorted),
  }));
}

export function forWitnessOffice(report: TrialReport, handbook: Contract, office: string) {
  const wanted = new Set(Array.from(handbook.orders.values()).filter(order => order.witness === office)
    .map(order => order.order));
  return report.passes.filter(pass => pass.order !== null && wanted.has(pass.order))
    .flatMap(pass => pass.witness.filter(item => item.status !== "confirmed").map(item => ({
      order: pass.order, case: pass.pass, sample: item.sample,
      observed: item.measured, status: item.status, evidence: item.sources,
    })));
}

export function workCounts(report: TrialReport, handbook: Contract) {
  const counts = new Map<string, { total: number; filed: number; pending: number }>();
  const filed = new Set(report.passes.filter(pass => pass.ready).map(pass => pass.order));
  for (const order of handbook.orders.values()) {
    const group = counts.get(order.witness) ?? { total: 0, filed: 0, pending: 0 };
    group.total++;
    if (filed.has(order.order)) {
      group.filed++;
    } else {
      group.pending++;
    }
    counts.set(order.witness, group);
  }
  return Array.from(counts).sort(([a], [b]) => sorted(a, b)).map(([witness, dis]) => ({ witness, ...dis }));
}
