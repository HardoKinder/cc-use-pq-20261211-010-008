import type { Contract } from "../contract.js";
import type { TrialReport } from "../review/outcome.js";
import { label, sorted } from "../values.js";

type Coverage = { from: number; to: number; sources: string[] };

export function coverage(report: TrialReport, handbook: Contract, plotName: string) {
  const plot = handbook.plots.get(label(plotName, "plot"));
  if (!plot) {
    throw new Error("unknown plot");
  }
  const rows: Coverage[] = [];
  for (const pass of report.passes) {
    if (!pass.ready || pass.plot !== plotName) {
      continue;
    }
    for (const reading of pass.samples) {
      rows.push({ from: reading.sample.from, to: reading.sample.to, sources: [pass.pass] });
    }
  }
  rows.sort((a, b) => a.from - b.from || a.to - b.to);
  const union: Coverage[] = [];
  for (const row of rows) {
    const prev = union.at(-1);
    if (prev && prev.to >= row.from) {
      prev.to = Math.max(prev.to, row.to);
      prev.sources = Array.from(new Set([...prev.sources, ...row.sources])).sort(sorted);
    } else {
      union.push(row);
    }
  }
  const gaps: { from: number; to: number }[] = [];
  let cursor = 0;
  for (const region of union) {
    if (cursor < region.from) {
      gaps.push({ from: cursor, to: region.from });
    }
    cursor = region.to;
  }
  if (cursor < plot.length) {
    gaps.push({ from: cursor, to: plot.length });
  }
  return {
    plot: plotName, length: plot.length, accepted: union,
    gaps, held: report.passes.filter(row => row.plot === plotName && !row.ready).map(row => row.pass),
  };
}

export function dispositionStats(report: TrialReport) {
  const counts = new Map<string, { accepted: number; onHold: number; span: number; measuredLoss: number }>();
  for (const row of report.passes) {
    const key = row.mode ?? "unassigned";
    const result = counts.get(key) ?? { accepted: 0, onHold: 0, span: 0, measuredLoss: 0 };
    if (row.ready) {
      result.accepted++;
      result.span += row.covered;
      result.measuredLoss += row.loss;
    } else {
      result.onHold++;
    }
    counts.set(key, result);
  }
  return Array.from(counts.entries()).sort(([a], [b]) => sorted(a, b)).map(([mode, data]) => ({ mode, ...data }));
}
