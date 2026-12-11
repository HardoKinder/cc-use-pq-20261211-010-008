import { pathToFileURL } from "node:url";
import { writeFile } from "node:fs/promises";
import { contract } from "./contract.js";
import { read } from "./files.js";
import { intake } from "./intake.js";
import { digit, label } from "./values.js";
import { issueReport, recheck } from "./export/certificate.js";
import { certificateIndex, recoverRow } from "./export/originals.js";
import { coverage, dispositionStats } from "./export/coverage.js";
import { compareCutoffs, comparePasses } from "./review/comparison.js";
import { reviewTrials } from "./review/outcome.js";
import { forWitnessOffice, pendingOrders, supplyIssues } from "./review/worklist.js";
import { sectorBook } from "./trial/sector-book.js";
import { compareVariants } from "./export/variants.js";
import { comparePlan } from "./trial/authority.js";

function need(args: string[], index: number, description: string) {
  const value = args[index];
  if (!value) {
    throw new Error("missing " + description);
  }
  return value;
}

const help = [
  "review|stats|pending|issues|issue INVENTORY HANDBOOK CUTOFF CHUNK",
  "save INVENTORY HANDBOOK CUTOFF CHUNK OUTPUT",
  "coverage|plan|sectors INVENTORY HANDBOOK CUTOFF CHUNK PLOT",
  "compare INVENTORY HANDBOOK CUTOFF CHUNK LEFT RIGHT",
  "variants INVENTORY HANDBOOK CUTOFF CHUNK OTHER_INVENTORY",
  "witness INVENTORY HANDBOOK CUTOFF CHUNK OFFICE",
  "history INVENTORY HANDBOOK CUTOFF CHUNK LATER",
  "verify INVENTORY HANDBOOK CERTIFICATE CHUNK",
  "evidence INVENTORY CERTIFICATE PASS ORDINAL",
  "index CERTIFICATE [CHANNEL]",
].join("\n");

export async function execute(input: string[]): Promise<unknown> {
  const [mode, ...args] = input;
  if (mode === "index") {
    return certificateIndex(await read(need(args, 0, "certificate")), args[1]);
  }
  if (mode === "evidence") {
    const receipt = await read(need(args, 1, "certificate"));
    return recoverRow(need(args, 0, "inventory"), receipt, need(args, 2, "pass"), digit(need(args, 3, "ordinal"), "ordinal", 1));
  }
  if (!["review", "stats", "issue", "save", "coverage", "plan", "compare", "history", "verify", "pending", "issues", "sectors", "variants", "witness"].includes(mode)) {
    throw new Error(help);
  }
  const inventory = need(args, 0, "inventory");
  const raw = await read(need(args, 1, "handbook"));
  const width = digit(need(args, 3, "chunk"), "chunk", 1, 65536);
  const archive = await intake(inventory, width);
  if (mode === "verify") {
    return recheck(archive, raw, await read(need(args, 2, "certificate")));
  }
  const cutoff = digit(need(args, 2, "cutoff"), "cutoff");
  if (mode === "issue" || mode === "save") {
    const value = issueReport(archive, raw, cutoff);
    if (mode === "save") {
      await writeFile(need(args, 4, "certificate output"), JSON.stringify(value) + "\n", { flag: "wx" });
    }
    return value;
  }
  const handbook = contract(raw);
  const result = reviewTrials(archive, handbook, cutoff);
  switch (mode) {
    case "variants":
      return compareVariants(archive, await intake(need(args, 4, "other inventory"), width), raw, cutoff);
    case "witness":
      return forWitnessOffice(result, handbook, label(need(args, 4, "witness office"), "office"));
    case "pending":
      return pendingOrders(result, handbook);
    case "issues":
      return supplyIssues(result);
    case "sectors":
      return sectorBook(handbook, result, need(args, 4, "plot"));
    case "coverage":
      return coverage(result, handbook, need(args, 4, "plot"));
    case "plan":
      return comparePlan(handbook, label(need(args, 4, "plot"), "plot"));
    case "compare":
      return comparePasses(result, handbook, label(need(args, 4, "first pass"), "pass"),
        label(need(args, 5, "second pass"), "pass"));
    case "history":
      return compareCutoffs(result, reviewTrials(archive, handbook, digit(need(args, 4, "later time"), "later time")));
    case "stats":
      return dispositionStats(result);
    default:
      return result;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    process.stdout.write(JSON.stringify(await execute(process.argv.slice(2)), null, 2) + "\n");
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  }
}
