import { contract } from "../contract.js";
import type { Intake } from "../review/outcome.js";
import { reviewTrials } from "../review/outcome.js";
import { sorted } from "../values.js";

export function compareVariants(first: Intake, second: Intake, handbook: unknown, cutoff: number) {
  const selected = contract(handbook);
  const a = reviewTrials(first, selected, cutoff);
  const b = reviewTrials(second, selected, cutoff);
  const byPass = new Map(a.passes.map(row => [row.pass, row]));
  const after = new Map(b.passes.map(row => [row.pass, row]));
  const outcomes = [];
  for (const pass of Array.from(new Set([...byPass.keys(), ...after.keys()])).sort(sorted)) {
    const left = byPass.get(pass), right = after.get(pass);
    const leftHold = left?.holds.map(row => row.code).sort(sorted) ?? [];
    const rightHold = right?.holds.map(row => row.code).sort(sorted) ?? [];
    if (left && right && left.ready === right.ready && left.covered === right.covered
        && left.loss === right.loss && JSON.stringify(leftHold) === JSON.stringify(rightHold)) {
      continue;
    }
    outcomes.push({ pass, oldReady: left?.ready ?? null, newReady: right?.ready ?? null,
      oldHold: leftHold, newHold: rightHold, oldLoss: left?.loss ?? null, newLoss: right?.loss ?? null });
  }
  const oldSources = new Map(first.sources.map(row => [row.channel, row]));
  const sources = second.sources.filter(row => {
    const prior = oldSources.get(row.channel);
    return !prior || prior.size !== row.size || prior.hash !== row.hash || prior.office !== row.office;
  }).map(row => row.channel).sort(sorted);
  const channels = new Set(second.sources.map(source => source.channel));
  return {
    cutoff, outcomes, changedFiles: sources,
    absentFiles: first.sources.map(row => row.channel).filter(channel => !channels.has(channel)).sort(sorted),
    priorDefects: first.defects.length, currentDefects: second.defects.length,
  };
}
