import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyze, echo, identify, WINDOW } from "../extension/analysis.js";
import {nativeShapeRows} from "../../evaluation/native-shape-fixture.mjs";
import { frameStatus, sourceStatus } from "../extension/status.js";

const rules = JSON.parse(await readFile(new URL("../extension/via-rules.json", import.meta.url)));
const now = 200000;
const device = {instance: 1, vendorId: 1, productId: 2, collectionHash: "a".repeat(64), productName: "Fixture"};
const base = {origin: "https://fixture.invalid", documentId: "doc", device, channels: [{usagePage: 65376, usage: 97}],
  wallTime: now-100, monotonicMs: 0, focused: false, visibility: "hidden", reportId: 0, outcome: "success"};
const write = {...base, id: 1, method: "sendReport", direction: "output", byteLength: 32, prefix: [17,0,0]};
const profile = {...device, protocol: "VIA", usagePage: 65376, usage: 97, reportId: 0, evidence: "fixture",
  facts: {confirmedViaChannel: true, confirmedProtocolVersion: 13, standardViaHandler: true, deviceKind: "keyboard"}};

test("L1 requires unique profile, exact pattern length, version and channel", () => {
  assert.equal(identify(write, rules, [profile]).meaning, "dynamic keymap get layer count");
  for (const profiles of [[], [profile, profile], [{...profile, collectionHash: null}],
    [{...profile, facts: {...profile.facts, confirmedProtocolVersion: 12}}]]) {
    assert.equal(identify(write, rules, profiles), null);
  }
  for (const diff of [{byteLength: 31}, {reportId: 4}, {channels: []}, {outcome: "error"}]) {
    assert.equal(identify({...write, ...diff}, rules, [profile]), null);
  }
});

test("an estimate needs a VIA device candidate and an unambiguous pattern and never raises a grade", () => {
  const via = new Set(["1:2"]);
  const candidateRules = rules.map(rule => ({...rule, risk: "high"}));
  function score(row, ps = [], ids = via, rs = candidateRules) {
    return analyze([row], [], rs, ps, now, ids)[0];
  }
  const site = score(write);
  assert.equal(site.estimates.get(write.id).meaning, "dynamic keymap get layer count");
  assert.equal(site.commands.size, 0);
  assert.equal(site.write, 1);
  assert.equal(site.paths.length, 0);
  for (const result of [score(write, [], new Set()), score({...write, byteLength: 31}),
    score({...write, channels: []}), score({...write, prefix: [255]}),
    score(write, [{...profile, facts: {...profile.facts, confirmedProtocolVersion: 12}}]),
    score(write, [], via, [...candidateRules, ...candidateRules])]) {
    assert.equal(result.estimates.size, 0);
  }
  assert.equal(score(write, [profile]).estimates.size, 0);
});

test("a controlled reference raises read only for changed samples with a significant alignment", () => {
  const start = now - 88000, end = now - 1000;
  const marks = Array.from({length: 48}, (_,i) => start + 260 + i*1700 + (i*i*719 % 941));
  const trial = {start, end, marks, id: 200};
  const input = marks.map((m,i) => ({...base, method: "inputreport", outcome: "event", direction: "input",
    changed: true, wallTime: m + 9, id: i+1}));
  const score = echo(trial, input);
  assert.equal(score.hits, 48);
  assert.ok(score.p < 0.001);
  const [site] = analyze(input, [trial], [], [], now);
  assert.equal(site.read, 3);
  assert.equal(site.graph.edges.length, 2);
  assert.equal(site.graph.meters.timingBits, score.timingBits);
  assert.equal(site.graph.meters.surplusBits, null);
  assert.equal(site.write, 1);
  assert.ok(site.observations[0].ids.includes(trial.id));
  for (const rows of [input.map(r => ({...r, changed: false})), input.map(r => ({...r, wallTime: r.wallTime+500})),
    input.map(r => ({...r, channels: [{usagePage: 1, usage: 2}]}))]) {
    assert.equal(analyze(rows, [trial], [], [], now)[0].read, 1);
  }
  assert.equal(analyze(input, [{...trial, marks: marks.slice(0,12)}], [], [], now)[0].read, 1);
  assert.deepEqual(analyze(input, [trial], [], [], now+WINDOW), []);
});

test("L2 transition candidate needs a successful write and matching document", () => {
  const off = {...base, id: 2, wallTime: now-80, method: "disconnect", outcome: "event"};
  const on = {...off, id: 3, wallTime: now-60, method: "connect", device: {...device, instance: 2, productId: 3}};
  assert.equal(analyze([write,off,on], [], [], [], now)[0].write, 3);
  assert.equal(analyze([write,off,{...on,documentId:"other"}],[],[],[],now)[0].write,2);
  for (const rows of [[{...write,outcome:"error"},off,on],
    [{...write,wallTime:now-5000},off,on]]) {
    assert.equal(analyze(rows, [], [], [], now)[0].write, 1);
  }
});

test("cross-VID transitions identify only exact loader IDs and exclude ambiguous departures", () => {
  const off = {...base, id:2, method:"disconnect", wallTime:now-80};
  const on = {...base, id:3, method:"connect", wallTime:now-60,
    device:{...device, vendorId:0x0483, productId:0xdf11, instance:2}};
  const score = rows => analyze(rows, [], [], [], now)[0];
  assert.match(score([write,off,on]).observations.at(-1).text, /DFU 플러그인 ID/);
  const unrelated = {...on, device:{...on.device, productId:0xffff}};
  assert.doesNotMatch(score([write,off,unrelated]).observations[0].text, /KB/);
  const otherOff = {...off, id:4, device:{...device,instance:4}};
  assert.equal(score([write,off,otherOff,on]).write, 2);
});

test("permission lists compare only single replacements with shared identity evidence", () => {
  const first = {...base, id:1, method:"getDevices", device:undefined, devices:[device]};
  const newer = {...device, instance:2, collectionHash:"b".repeat(64)};
  const second = {...first, id:2, devices:[newer]};
  const score = last => analyze([first,last], [], [], [], now)[0];
  assert.equal(score(second).write, 2);
  assert.equal(score(second).writes, 0);
  for (const update of [{devices:[device,newer]}, {devices:[]}, {documentId:"next"},
    {devices:[newer,{...newer,instance:3}]}, {devices:[{...newer,vendorId:5,productName:"other"}]}]) {
    assert.equal(score({...second,...update}).write, 1);
  }
});

test("legacy same-page comparisons are excluded", () => {
  const rows = Array.from({length:8}, (_,i) => ({...base, id:i+1, direction:"input",
    method:"inputreport", focused:true, visibility:"visible", holdComparison:{trial:i+1,held:3,released:0}}));
  const score = data => analyze(data, [], [], [], now)[0];
  assert.equal(score(rows).read, 1);
  assert.equal(score(rows).paths.length, 0);
  for (const control of [rows.slice(1), rows.map(r => ({...r,focused:false})),
    rows.map(r => ({...r,holdComparison:{...r.holdComparison,released:3}})),
    rows.map(r => ({...r,holdComparison:{...r.holdComparison,trial:1}})),
    rows.map((r,i) => ({...r,reportId:i%2}))]) assert.equal(score(control).read, 1);
});

test("unusual write shape requires a same-channel history and remains suspicion", () => {
  const baseline = Array.from({length: 32}, (_,i) => ({...write, id: i, changed: false,
    wallTime: now - (34-i)*1000}));
  const burst = {...write, id: 40, changed: true, byteLength: 1024, wallTime: now-1500};
  const second = {...burst, id:41, byteLength:2048, wallTime:now-1000};
  const result = analyze([...baseline,burst,second], [], [], [], now)[0];
  assert.equal(result.write, 2);
  assert.equal(result.graph.meters.shapeScore, 3072);
  assert.equal(result.graph.edges.length, 1);
  assert.equal(result.graph.edges[0].paths.length, 2);
  assert.equal(analyze([...baseline,{...burst,reportId: 2}], [], [], [], now)[0].write, 1);
});

test("ordinary tabs require different sites and tabs, and an aligned signal", () => {
  const start = now-88000, end = now-1000;
  const marks = Array.from({length:48}, (_,i) => start+260+i*1700+i*i*719%941);
  const ref = {kind:"tabTiming", id:"source", tabId:7, origin:"https://a.invalid", start,end,marks};
  const rows = marks.map((m,i) => ({...base,tabId:8,id:i+1,direction:"input",changed:true,method:"inputreport",wallTime:m+9}));
  const score = (data,r) => analyze(data,[r],[],[],now)[0].read;
  assert.equal(score(rows,ref),3);
  assert.equal(score(rows.map(r => ({...r,wallTime:r.wallTime-13})),ref),3);
  assert.equal(score(rows.map(r => ({...r,predictionStats:{predicted:10,novel:0}})),ref),1);
  assert.equal(score(rows,{...ref,tabId:8}),1);
  assert.equal(score(rows,{...ref,origin:base.origin}),1);
  assert.equal(score(rows.map(r => ({...r,wallTime:r.wallTime+500})),ref),1);
});

test("missing facts keep an estimate, a conflict excludes it, a verified high-risk command needs only one call", () => {
  const rs = rules.map(rule => ({...rule,risk:"high"}));
  const score = facts => analyze([write],[],rs,[{...profile,facts}],now)[0];
  assert.equal(score({}).estimates.size,1);
  assert.equal(score({confirmedProtocolVersion:12}).estimates.size,0);
  assert.equal(score(profile.facts).write,3);
});

test("iframe orange is above suspicion and below a saved red incident", () => {
  const child = {...write, frameId:2,wallTime:Date.now()};
  assert.equal(frameStatus([child],[],[child],[],analyze,[],[]).level,2.5);
  assert.equal(frameStatus([child],[child],[child],[],analyze,[],[]).level,3);
});

test("reference-free background gate compares prior complete bins from same channel", () => {
  const input = {...base, direction: "input", method: "inputreport", outcome: "event", changed: true};
  const samples = [];
  for (let i = 0; i <= 21; i++) {
    const foreground = i < 21;
    for (const [j, delta] of [10, 100, 220, 700].entries()) {
      samples.push({...input, id: samples.length+1, focused: foreground,
        visibility: foreground ? "visible" : "hidden", wallTime: 150000+i*2000+delta,
        symbolStats: {samples: j+1, alphabet: foreground ? j+1 : Math.min(2,j+1), entropy: foreground ? Math.log2(j+1) : 1}});
    }
  }
  assert.equal(analyze(samples, [], [], [], now)[0].read, 1);
  assert.equal(analyze(samples.slice(-4), [], [], [], now)[0].read, 1);
});

test("S3 needs all three gates, a significant shape and complete channel evidence", () => {
  let id=0;
  const rows=nativeShapeRows(now,r=>({...base,id:++id,method:"inputreport",direction:"input",changed:true,...r}));
  const score=data=>analyze(data,[],[],[],now)[0].read;
  assert.equal(score(rows),2);
  for (const diff of [{alphabet:6},{top1:.5},{top1:.081}]) {
    assert.equal(score(rows.map(r=>r.backgroundSymbols ?
      {...r,backgroundSymbols:{...r.backgroundSymbols,...diff}} : r)),1);
  }
  assert.equal(score(rows.filter(r=>!r.focused)),1);
  assert.equal(score(rows.map(r=>({...r,backgroundSymbols:undefined}))),1);
});

test("write-detach does not need a new permission; reconnect uses its own window", () => {
  const w={...write,wallTime:now-59000};
  const off={...base,id:2,method:"disconnect",wallTime:w.wallTime+500};
  const on={...base,id:3,method:"connect",device:{...device,instance:3,productId:9}};
  const grade=rows=>analyze(rows,[],[],[],now)[0].write;
  assert.equal(grade([w]),1);
  assert.equal(grade([w,off]),2);
  assert.equal(grade([w,off,on]),3);
  assert.equal(grade([{...w,channels:[]},off]),1);
  assert.equal(grade([w,{...off,device:{...device,instance:2}}]),1);
  assert.equal(grade([w,{...off,wallTime:w.wallTime+3100}]),1);
  assert.equal(grade([{...w,wallTime:w.wallTime-3000},{...off,wallTime:off.wallTime-3000},on]),2);
});

test("source warning belongs only to the exact active document with elevated S2", () => {
  const local = {level:0}, doc = new Set(["src"]);
  const row = {level:2,flow:{signal:"입력량 상관",sourceTab:8,sourceDocument:"src"}};
  const score = (obs,tab,docs)=>sourceStatus(local,[{origin:"https://sink.test",observations:[obs]}],tab,docs);
  assert.match(score(row,8,doc).text,/sink.test/);
  assert.equal(score(row,7,doc),local);
  assert.equal(score(row,8,new Set(["new"])),local);
  assert.equal(score({...row,level:1},8,doc),local);
});
