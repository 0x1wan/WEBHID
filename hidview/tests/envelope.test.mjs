import test from "node:test";
import assert from "node:assert/strict";
import {analyze} from "../extension/analysis.js";

const now=200000, start=now-20000;
const counts=[7,4,10,2,9,3,7,11,4,8];
const model={vendorId:1,productId:2,instance:1,collectionHash:"a".repeat(64)};
const base={method:"inputreport",direction:"input",outcome:"event",device:model,
  channels:[{usagePage:0xff60,usage:97}],reportId:0,focused:false,visibility:"hidden",
  origin:"https://device.invalid",documentId:"device",tabId:2,changed:true};
function replay(x,volumes,{jitter=false,predictable=false,available=true,profiles=[]}={}) {
  const rows=volumes.map((byteLength,i)=>({...base,id:i+1,byteLength,
    wallTime:start+i*2000+(jitter ? [21,1340,810][i%3] : 250),
    predictionStats:{predicted:Number(predictable),novel:Number(!predictable)}})).filter(r=>r.byteLength);
  const ref={kind:"activityBins",id:"input",tabId:1,origin:"https://source.invalid",
    bins:x.map((n,i)=>[start+i*2000,n])};
  return analyze(rows,available?[ref]:[],[],profiles,now)[0];
}
test("bursty observed activity matches emission volume",()=>{
  const burst=[12,0,0,9,0,0,18,0,0,4];
  assert.equal(replay(burst,burst.map(x=>x*8)).read,2);
});
test("irregular background batch arrivals retain a two-second volume signal",()=>{
  assert.equal(replay(counts,counts.map(x=>9*x+1),{jitter:true}).read,2);
});
test("continuous nonzero typing remains distinguishable by quantity",()=>{
  const site=replay(counts,counts.map(x=>16*x));
  assert.equal(site.read,2);
  assert.ok(site.observations.some(o=>o.text.includes("r=1.00")));
});
test("counter-like field does not suppress when the full report remains novel",()=>{
  assert.equal(replay(counts,counts.map(x=>4*x+2),{jitter:true}).read,2);
});
test("predictable counter is information-only even with a correlated traffic pattern",()=>{
  assert.equal(replay(counts,counts.map(x=>32*x),{predictable:true}).read,1);
});
test("uncorrelated and constant sensor volume stay information-only",()=>{
  assert.equal(replay(counts,counts.map(x=>100-x)).read,1);
  assert.equal(replay(counts,counts.map(()=>32)).read,1);
});
test("no browser activity reference cannot promote native-app traffic",()=>{
  assert.equal(replay(counts,counts.map(x=>8*x),{available:false}).read,1);
});
test("minimum coverage, count and exact telemetry-profile scope",()=>{
  assert.equal(replay([1,2,3,4,5,6],[10,20,30,40,50,60]).read,1);
  assert.equal(replay([9,8,7,6,5],[9,8,7,6,5]).read,1);
  const profile={...model,direction:"input",usagePage:0xff60,usage:97,reportId:0,
    evidence:{path:"fixture"},facts:{inputRole:"telemetry"}};
  assert.equal(replay(counts,counts,{profiles:[profile]}).read,1);
  assert.equal(replay(counts,counts,{profiles:[{...profile,reportId:1}]}).read,2);
});
