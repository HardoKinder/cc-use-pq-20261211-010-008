import { realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { byKey, checksum, collect, digit, integer, label, mapFields, sorted } from "./values.js";
import { load, read, whole, within } from "./files.js";
import { Delimited, type RowEvent, type SourceRange } from "./delimited.js";

export type Origin = SourceRange & { office: string };
type Time = { pass: string; received: number; origin: Origin };
export type TrialEvent = Time & (
  { type: "start"; order: string; machine: string; plot: string; operation: string; mode: string } |
  { type: "sample"; sequence: number; id: string; from: number; to: number; lost: number; cut: number; note: string } |
  { type: "close"; count: number; disposition: "complete" | "partial" } |
  { type: "witness"; id: string; sample: string; measured: number; verdict: "confirmed" | "rejected" }
);
export type Stamp = { channel: string; office: string; size: number; hash: string };

function row(input: Extract<RowEvent, { cells: unknown }>, office: string): TrialEvent {
  const [kind, pass, time, ...fields] = input.cells;
  const base = { origin: { ...input.span, office }, pass: label(pass, "pass"), received: digit(time, "received") };
  if (kind === "B" && fields.length === 5) {
    const [order, machine, plot, operation, mode] = fields;
    return { ...base, type: "start", order: label(order, "order"), machine: label(machine, "machine"),
      plot: label(plot, "plot"), operation: label(operation, "operation"), mode: label(mode, "mode") };
  }
  if (kind === "S" && fields.length === 7) {
    const [sequence, name, from, to, lost, cut, note] = fields;
    const begin = digit(from, "sample start");
    if (Buffer.byteLength(note) > 2000 || note.includes("\0")) throw new Error("invalid note");
    return { ...base, type: "sample", sequence: digit(sequence, "sequence", 1, 2000), id: label(name, "sample"),
      from: begin, to: digit(to, "sample end",begin+1), lost: digit(lost,"lost grams",0,1000000),
      cut: digit(cut,"cut height",0,5000), note };
  }
  if (kind === "E" && fields.length === 2 && (fields[1] === "complete" || fields[1] === "partial")) {
    return { ...base, type: "close", count: digit(fields[0],"sample count",1,2000), disposition:fields[1] };
  }
  if (kind === "W" && fields.length === 4 && (fields[3] === "confirmed" || fields[3] === "rejected")) {
    return { ...base, type: "witness", id: label(fields[0],"witness"), sample: label(fields[1],"sample"),
      measured: digit(fields[2],"observed grams",0,1000000), verdict:fields[3] };
  }
  throw new Error("unknown or incomplete trial row");
}

async function inventory(path: string) {
  const raw = mapFields(await read(path), ["channels"], "trial inventory");
  const channels = collect(raw.channels, 60, desc => {
    const data = mapFields(desc, ["channel","office","file"], "channel");
    if (typeof data.file !== "string" || data.file.length > 300 || data.file.includes("\0")) throw new Error("invalid file");
    return { channel:label(data.channel,"channel"), office:label(data.office,"office"), file:data.file };
  }).sort((a,b)=>sorted(a.channel,b.channel));
  byKey(channels,x=>x.channel);
  return { channels, base:await realpath(dirname(path)) };
}

const maxInput = 8 * 1024 * 1024;
export async function intake(path: string, width: number) {
  integer(width,"read width",1,65536);
  const { channels,base }=await inventory(path);
  const events: TrialEvent[]=[];
  const defects: Array<{ span: SourceRange; fault: string }>=[];
  const sources: Stamp[]=[];
  const used=new Set<string>();
  for (const item of channels) {
    const file=await within(base,item.file);
    if (used.has(file)) throw new Error("source file registered twice");
    used.add(file);
    const parser=new Delimited(item.channel, input=>{
      if ("error" in input) defects.push({span:input.span,fault:input.error});
      else {
        try { events.push(row(input,item.office)); }
        catch(e){defects.push({span:input.span,fault:e instanceof Error?e.message:"invalid trial row"});}
      }
      if(events.length+defects.length>40000) throw new Error("too many rows in one trial review");
    });
    const data=await load(file,maxInput,x=>parser.push(x),width);
    parser.end();
    sources.push({channel:item.channel,office:item.office,size:data.bytes,hash:data.hash});
  }
  return { events,defects,sources };
}

export async function original(path:string,stamp:Stamp,origin:Origin) {
  if (stamp.channel!==origin.channel || stamp.office!==origin.office ||
      !Number.isSafeInteger(origin.start) || !Number.isSafeInteger(origin.end) ||
      origin.start<0 || origin.end<=origin.start || origin.end>stamp.size) throw new Error("invalid original range");
  const { channels,base }=await inventory(path);
  const source=channels.find(row=>row.channel===stamp.channel && row.office===stamp.office);
  if(!source) throw new Error("missing archived source");
  const data=await whole(await within(base,source.file),maxInput);
  if(data.length!==stamp.size || checksum(data)!==stamp.hash) throw new Error("archived source differs");
  return data.subarray(origin.start,origin.end).toString("base64");
}
