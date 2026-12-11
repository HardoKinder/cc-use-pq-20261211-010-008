import type { Contract, Plot } from "../contract.js";
import type { Origin } from "../intake.js";
import { integer, label, sorted } from "../values.js";
import type { TrialReport } from "../review/outcome.js";
import { distinctSources } from "./ledger.js";

type Arrived = {
  pass: string;
  sample: string;
  start: number;
  end: number;
  loss: number;
  cut: number;
  originals: Origin[];
};

interface SectorEvidence {
  sector: string;
  from: number;
  to: number;
  rows: Arrived[];
  measured: number;
  overlap: number;
  missing: number;
}

function readSectors(plot: Plot, report: TrialReport): SectorEvidence[] {
  const book = new Map<string, SectorEvidence>(plot.sectors.map(sector => [sector.id, {
    sector: sector.id, from: sector.from, to: sector.to,
    rows: [], measured: 0, overlap: 0, missing: sector.to - sector.from,
  } satisfies SectorEvidence]));
  for (const pass of report.passes) {
    if (pass.plot !== plot.plot || !pass.ready) {
      continue;
    }
    for (const reading of pass.samples) {
      const row = book.get(reading.sector);
      if (row) {
        const sample = reading.sample;
        row.rows.push({ pass: pass.pass, sample: sample.id,
          start: sample.from, end: sample.to, loss: sample.lost, cut: sample.cut,
          originals: reading.collection,
        });
      }
    }
  }
  return Array.from(book.values());
}

function render(row: SectorEvidence): SectorEvidence {
  const samples = row.rows.sort((a, b) => a.start - b.start || a.end - b.end || sorted(a.pass, b.pass));
  let cursor = row.from;
  for (const sample of samples) {
    const covered = Math.max(0, sample.end - Math.max(cursor, sample.start));
    row.measured += covered;
    row.overlap += sample.end - sample.start - covered;
    cursor = Math.max(cursor, sample.end);
  }
  row.missing -= row.measured;
  return row;
}

export function sectorBook(handbook: Contract, report: TrialReport, plotName: string) {
  const plot = handbook.plots.get(label(plotName, "plot"));
  if (!plot) {
    throw new RangeError("unknown plot");
  }
  const sectors = readSectors(plot, report).map(render);
  return {
    plot: plotName, cutoff: report.cutoff, sectors,
    notFiled: report.passes.filter(row => row.plot === plotName && !row.ready).map(row => row.pass),
  };
}

export function selectMeasurementRanges(
  handbook: Contract, report: TrialReport, plotName: string, sectorName: string, start: number, end: number,
) {
  const data = sectorBook(handbook, report, plotName);
  const found = data.sectors.find(sector => sector.sector === label(sectorName, "sector"));
  if (!found) {
    return { available: false as const, reason: "unknown-sector" };
  }
  integer(start, "first position", found.from, found.to - 1);
  integer(end, "last position", start + 1, found.to);
  const contained = found.rows.filter(sample => start <= sample.start && sample.end <= end);
  const partial = found.rows.filter(sample =>
    sample.start < end && start < sample.end && !(start <= sample.start && sample.end <= end));
  const reviewed = new Set(contained.map(raw => raw.pass));
  return {
    available: true as const,
    complete: partial.length === 0 && contained.length > 0
      && contained[0].start === start && contained.at(-1)!.end === end
      && contained.every((value, i) => i === 0 || contained[i - 1].end === value.start),
    contained: contained.map(row => ({ pass: row.pass, sample: row.sample, loss: row.loss })),
    crossed: partial.map(row => ({ pass: row.pass, sample: row.sample })),
    consideredPasses: Array.from(reviewed).sort(sorted),
    evidence: distinctSources(contained.flatMap(row => row.originals)),
  };
}
