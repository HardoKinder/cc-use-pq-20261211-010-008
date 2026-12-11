import { Delimited, type RowEvent } from "../delimited.js";
import { original } from "../intake.js";
import { integer, label, sorted } from "../values.js";
import { readCertificate } from "./certificate.js";

export async function recoverRow(index: string, receipt: unknown, pass: string, ordinal: number) {
  label(pass, "pass");
  const claim = readCertificate(receipt);
  const section = claim.qualified.find(value => value.pass === pass);
  if (!section) {
    throw new Error("recorded pass not present in certificate");
  }
  const source = section.sources[integer(ordinal, "ordinal", 1, section.sources.length) - 1];
  const channel = claim.channels.find(row => row.channel === source.channel)!;
  const bytes = Buffer.from(await original(index, channel, source), "base64");
  const rows: RowEvent[] = [];
  const machine = new Delimited(source.channel, row => rows.push(row));
  machine.push(bytes);
  machine.end();
  const found = rows[0];
  if (rows.length !== 1 || !("cells" in found) || found.cells[1] !== pass || found.span.end !== bytes.length) {
    throw new Error("archived row does not belong to this pass");
  }
  return {
    source, file: { channel: channel.channel, digest: channel.hash },
    record: found.cells,
  };
}

export function certificateIndex(receipt: unknown, channel?: string) {
  const claim = readCertificate(receipt);
  if (channel !== undefined) {
    label(channel, "channel");
  }
  const rows: { pass: string; plot: string; ordinal: number; start: number; end: number; channel: string }[] = [];
  for (const section of claim.qualified) {
    for (const [index, span] of section.sources.entries()) {
      if (channel === undefined || span.channel === channel) {
        rows.push({
          pass: section.pass, plot: section.plot, ordinal: index + 1,
          start: span.start, end: span.end, channel: span.channel,
        });
      }
    }
  }
  rows.sort((a, b) => sorted(a.channel, b.channel) || a.start - b.start || sorted(a.pass, b.pass));
  return { study: claim.study, cutoff: claim.cutoff, checksum: claim.digest, rows };
}
