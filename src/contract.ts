import { byKey, collect, integer, label, mapFields, sorted } from "./values.js";
type Interval = { from:number; to:number };

export interface Plot {
  plot:string;
  group:string;
  length:number;
  sectors: Array<Interval & { id:string; lossLimit:number; cutLimit:number }>;
}

export interface Machine {
  machine:string;
  office:string;
  modes:string[];
  operations:string[];
}

export interface Order extends Interval {
  order:string;
  plot:string;
  operation:string;
  mode:string;
  machine:string;
  witness:string;
  after?:string;
  difference:number;
}

function words(data:unknown) {
  const list=collect(data,80,v=>label(v,"capability"));
  if(!list.length || new Set(list).size!==list.length) throw new Error("invalid capabilities");
  return list.sort(sorted);
}

export function contract(data:unknown) {
  const cfg=mapFields(data,["format","study","plots","machines","orders"],"trial handbook");
  if(cfg.format!=="trial-handbook/1") throw new Error("invalid handbook schema");
  const plots=byKey(collect(cfg.plots,200,raw=>{
    const row=mapFields(raw,["plot","group","length","sectors"],"plot");
    const length=integer(row.length,"plot length",1);
    const sectors=collect(row.sectors,300,raw=>{
      const s=mapFields(raw,["id","from","to","lossLimit","cutLimit"],"sector");
      const from=integer(s.from,"sector start",0,length-1);
      return {id:label(s.id,"sector"),from,to:integer(s.to,"sector end",from+1,length),
        lossLimit:integer(s.lossLimit,"loss limit",0,1000000),cutLimit:integer(s.cutLimit,"cut limit",0,5000)};
    }).sort((a,b)=>a.from-b.from);
    byKey(sectors,s=>s.id);
    if(!sectors.length || sectors.some((s,i)=>i>0 && s.from<sectors[i-1].to)) throw new Error("invalid plot sectors");
    return {plot:label(row.plot,"plot"),group:label(row.group,"comparison group"),length,sectors} satisfies Plot;
  }),p=>p.plot);
  const machines=byKey(collect(cfg.machines,450,raw=>{
    const row=mapFields(raw,["machine","office","modes","operations"],"machine");
    return {machine:label(row.machine,"machine"),office:label(row.office,"office"),
      modes:words(row.modes),operations:words(row.operations)} satisfies Machine;
  }),m=>m.machine);
  const orders=byKey(collect(cfg.orders,1200,raw=>{
    const row=mapFields(raw,["order","plot","operation","mode","machine","witness","after","from","to","difference"],"trial order");
    const from=integer(row.from,"order starts");
    return {order:label(row.order,"order"),plot:label(row.plot,"plot"),operation:label(row.operation,"operation"),
      mode:label(row.mode,"mode"),machine:label(row.machine,"machine"),witness:label(row.witness,"witness office"),
      ...(row.after===undefined?{}:{after:label(row.after,"prior operation")}),
      from,to:integer(row.to,"order ends",from+1),difference:integer(row.difference,"comparison tolerance",0,1000000)} satisfies Order;
  }),o=>o.order);
  for(const order of orders.values()){
    const machine=machines.get(order.machine);
    const prior=order.after?orders.get(order.after):undefined;
    if(!plots.has(order.plot) || order.to > plots.get(order.plot)!.length || !machine?.modes.includes(order.mode) || !machine.operations.includes(order.operation) ||
        machine.office===order.witness || order.after && (!prior || prior.plot!==order.plot || prior.to>order.from)){
      throw new Error("order has an invalid plot, machine, witness, or predecessor");
    }
  }
  return {study:label(cfg.study,"study"),plots,machines,orders};
}

export type Contract=ReturnType<typeof contract>;
