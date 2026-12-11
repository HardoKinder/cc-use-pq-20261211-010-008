import { contract, type Contract } from "../contract.js";
import type { Origin, Stamp } from "../intake.js";
import { checksum, collect, encode, integer, label, mapFields, sorted } from "../values.js";
import { reviewTrials, type Intake, type TrialSummary } from "../review/outcome.js";
import { byKey } from "../values.js";

interface Qualified {
  pass: string;
  order: string;
  plot: string;
  mode: string;
  covered: number;
  loss: number;
  sources: Origin[];
}

export interface Certificate {
  format: "field-trial/1";
  study: string;
  cutoff: number;
  handbook: string;
  channels: Stamp[];
  qualified: Qualified[];
  digest: string;
}

const maxSize = 8 * 1024 * 1024;
type Body = Omit<Certificate, "digest">;

function hash(data: unknown) {
  return checksum(encode(data));
}

function authorityKey(value: Contract) {
  const ordered = <T>(source: Map<string, T>) => Array.from(source.entries()).sort(([a], [b]) => sorted(a, b));
  return hash({
    study: value.study, plots: ordered(value.plots), machines: ordered(value.machines), orders: ordered(value.orders),
  });
}

function sortedArchive(archives: readonly Stamp[]) {
  return [...archives].sort((a, b) => sorted(a.channel, b.channel));
}

function exportQualified(results: TrialSummary[]) {
  return results.filter(row => row.ready).map(row => ({
    pass: row.pass, order: row.order!, plot: row.plot!, mode: row.mode!,
    covered: row.covered, loss: row.loss, sources: row.evidence,
  }));
}

export function issueReport(archive: Intake, input: unknown, cutoff: number): Certificate {
  const handbook = contract(input);
  const report = reviewTrials(archive, handbook, cutoff);
  const qualified = exportQualified(report.passes);
  if (qualified.length === 0) {
    throw new Error("no approved sections to publish");
  }
  const body: Body = {
    format: "field-trial/1", study: report.study, cutoff, handbook: authorityKey(handbook),
    channels: sortedArchive(report.archives), qualified,
  };
  const certificate = { ...body, digest: hash(body) };
  if (Buffer.byteLength(JSON.stringify(certificate)) > maxSize) {
    throw new RangeError("field certificate exceeds its wire budget");
  }
  return certificate;
}

function digestField(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    throw new RangeError("invalid receipt digest");
  }
  return value;
}

function stamps(data: unknown): Stamp[] {
  const list = collect(data, 60, entry => {
    const row = mapFields(entry, ["channel", "office", "size", "hash"], "archive channel");
    return {
      channel: label(row.channel, "channel"), office: label(row.office, "office"),
      size: integer(row.size, "size", 0, maxSize), hash: digestField(row.hash),
    };
  });
  byKey(list, item => item.channel);
  if (list.some((entry, i) => i > 0 && sorted(list[i - 1].channel, entry.channel) >= 0)) {
    throw new RangeError("receipted archives are out of order");
  }
  return list;
}

function evidence(input: unknown, archives: Map<string, Stamp>): Origin {
  const row = mapFields(input, ["channel", "office", "start", "end"], "reference");
  const channel = label(row.channel, "reference channel");
  const office = label(row.office, "reference office");
  const archive = archives.get(channel);
  if (!archive || archive.office !== office) {
    throw new Error("no matching archive for the reference");
  }
  const start = integer(row.start, "start", 0, archive.size);
  return { channel, office, start, end: integer(row.end, "end", start + 1, archive.size) };
}

function qualifiedSection(input: unknown, archives: Map<string, Stamp>): Qualified {
  const row = mapFields(input, ["pass", "order", "plot", "mode", "covered", "loss", "sources"], "qualified section");
  const sources = collect(row.sources, 40_000, value => evidence(value, archives));
  if (sources.length === 0) {
    throw new Error("missing source material");
  }
  byKey(sources, origin => origin.channel + ":" + origin.start + ":" + origin.end);
  return {
    pass: label(row.pass, "pass"), order: label(row.order, "order"), plot: label(row.plot, "plot"),
    mode: label(row.mode, "mode"), covered: integer(row.covered, "covered length", 1),
    loss: integer(row.loss, "loss total", 0, 2_000_000_000), sources,
  };
}

export function readCertificate(data: unknown): Certificate {
  const row = mapFields(data, ["format", "study", "cutoff", "handbook", "channels", "qualified", "digest"], "certificate");
  if (row.format !== "field-trial/1") {
    throw new RangeError("unknown field certificate version");
  }
  const channels = stamps(row.channels);
  const index = byKey(channels, entry => entry.channel);
  const qualified = collect(row.qualified, 1200, input => qualifiedSection(input, index));
  if (qualified.length === 0) {
    throw new RangeError("no approved field section");
  }
  byKey(qualified, item => item.pass);
  byKey(qualified, item => item.order);
  const content: Body = {
    format: "field-trial/1", study: label(row.study, "study"),
    cutoff: integer(row.cutoff, "cutoff"), handbook: digestField(row.handbook), channels, qualified,
  };
  const digest = digestField(row.digest);
  if (hash(content) !== digest) {
    throw new Error("certificate contents do not match digest");
  }
  return { ...content, digest };
}

export type Recheck =
  | { confirmed: true; count: number }
  | { confirmed: false; reason: "bad-certificate" | "handbook-changed" | "records-changed" | "disposition-changed" };

export function recheck(archive: Intake, rawHandbook: unknown, input: unknown): Recheck {
  let saved: Certificate;
  try {
    saved = readCertificate(input);
  } catch {
    return { confirmed: false, reason: "bad-certificate" };
  }
  const handbook = contract(rawHandbook);
  if (saved.study !== handbook.study || authorityKey(handbook) !== saved.handbook) {
    return { confirmed: false, reason: "handbook-changed" };
  }
  if (encode(sortedArchive(archive.sources)) !== encode(saved.channels)) {
    return { confirmed: false, reason: "records-changed" };
  }
  const report = reviewTrials(archive, handbook, saved.cutoff);
  const current = exportQualified(report.passes);
  if (encode(current) !== encode(saved.qualified)) {
    return { confirmed: false, reason: "disposition-changed" };
  }
  return { confirmed: true, count: current.length };
}
