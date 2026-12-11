import type { Origin } from "../intake.js";
import { latest, type Case, type Witness } from "../trial/ledger.js";
import type { Permit } from "../trial/authority.js";
import type { SampleReading } from "../trial/observation.js";

export type WitnessState = "confirmed" | "no-witness" | "conflict" | "rejected" | "difference" | "stale-reading";
export interface Finding {
  sample: string;
  status: WitnessState;
  measured: number | null;
  sources: Origin[];
}

function collectWitnesses(rows: Witness[], required: string) {
  const reports = new Map<string, Witness[]>();
  for (const row of rows) {
    if (row.origin.office !== required) {
      continue;
    }
    const group = reports.get(row.sample) ?? [];
    group.push(row);
    reports.set(row.sample, group);
  }
  return reports;
}

export function independentlyReview(trial: Case, permit: Extract<Permit, { valid: true }>, samples: SampleReading[]) {
  const known = collectWitnesses(trial.witnesses, permit.order.witness);
  const findings: Finding[] = [];
  const ids = new Map<string, string>();
  const reused = new Set<string>();
  for (const row of samples) {
    const sample = row.sample;
    const statement = latest(known.get(sample.id) ?? []);
    if (statement.status === "accepted") {
      const claimed = ids.get(statement.row.id);
      if (claimed && claimed !== sample.id) {
        reused.add(claimed);
        reused.add(sample.id);
      }
      ids.set(statement.row.id, sample.id);
    }
    const candidate: Finding = { sample: sample.id, status: "no-witness", measured: null, sources: statement.originals };
    if (statement.status === "conflict") {
      candidate.status = "conflict";
    } else if (statement.status === "accepted") {
      const { measured, received, verdict } = statement.row;
      candidate.measured = measured;
      candidate.status = received < sample.received ? "stale-reading"
        : verdict === "rejected" ? "rejected"
        : Math.abs(measured - sample.lost) > permit.order.difference ? "difference"
        : "confirmed";
    }
    findings.push(candidate);
  }
  for (const row of findings) {
    if (reused.has(row.sample)) {
      row.status = "conflict";
    }
  }
  return findings;
}
