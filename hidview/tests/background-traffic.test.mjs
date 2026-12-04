import test from "node:test";
import assert from "node:assert/strict";
import {analyze, WINDOW} from "../extension/analysis.js";

const now = 200000;
function reports(offsets, bytes = 32) {
  return offsets.map((offset,i) => ({
    id:i+1, origin:"https://fixture.invalid", documentId:"doc", method:"inputreport",
    direction:"input", outcome:"event", wallTime:now-5000+offset, monotonicMs:offset,
    focused:false, visibility:"hidden", changed:i>0, reportId:0, byteLength:bytes,
    device:{instance:1,vendorId:1,productId:2}, channels:[{usagePage:0xff60,usage:97}]
  }));
}
function signals(rows) {
  const [site] = analyze(rows,[],[],[],now);
  assert.equal(site.write,1);
  for (const o of site.observations) assert.equal(o.level,1);
  return site.observations.map(o => o.flow.signal);
}
test("input volume uses a trailing second across clock boundaries without a reference", () => {
  assert.deepEqual(signals(reports([990,1010],2048)), ["입력 처리량"]);
  assert.deepEqual(signals(reports([990,1990],2048)), []);
  assert.deepEqual(signals(reports([100],8192).map(r => ({...r,changed:undefined}))), ["입력 처리량"]);
});
test("low-volume cadence is separately attributed and never counted as timing bits", () => {
  const rows = reports(Array.from({length:9},(_,i)=>i*400));
  assert.deepEqual(signals(rows),["주기적 입력"]);
  const [site] = analyze(rows,[],[],[],now);
  assert.equal(site.graph.meters.timingBits,null);
  assert.ok(site.graph.edges.every(e => e.kind === "주기적 입력" && e.unit === "건"));
  assert.equal(site.read,1);
  assert.deepEqual(analyze(rows,[],[],[],now+WINDOW),[]);
});
test("foreground, fixed keepalive, unresolved, polled and split channel controls", () => {
  const rows = reports(Array.from({length:70},(_,i)=>i*5));
  assert.deepEqual(signals(rows),["입력 처리량","주기적 입력"]);
  for (const diff of [{focused:true,visibility:"visible"},{changed:false},{channels:[]},
    {channels:[{usagePage:1,usage:6}]},{method:"receiveFeatureReport",direction:"feature-in"}]) {
    assert.deepEqual(signals(rows.map(r=>({...r,...diff}))),[]);
  }
  const nine = rows.slice(0,9);
  assert.deepEqual(signals(nine.map((r,i)=>({...r,collectionIndex:i%2}))),[]);
  assert.deepEqual(signals(nine.map((r,i)=>({...r,focused:i===4,visibility:"visible"}))),[]);
  assert.deepEqual(signals(reports([0,0,0,0,0,0,0,0,0])),[]);
});
