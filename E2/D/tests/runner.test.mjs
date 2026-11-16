import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import {installRunner,assertBaseline,MINIMAL_CASES,compareReference,assertCellOrder} from '../web/runner.mjs';

const good=id=>({E:true,O:true,I:true,actualCase:id,identityMatches:true,capabilitiesMatch:true,D:id==='S15'?true:null});
test('baseline validation rejects stale firmware and partial communications',()=>{
  assert.throws(()=>assertBaseline([]));
  assert.throws(()=>assertBaseline([good('S01')]));
  assert.throws(()=>assertBaseline([{...good('S00'),I:false}]));
  assert.throws(()=>assertBaseline([{...good('S00'),D:false}]));
  assert.equal(assertBaseline([good('S00')]).actualCase,'S00');
});
test('all 24 shipped binary hashes remain intact; minimal set contains 8',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../web/variants.json',import.meta.url)));
  assert.equal(MINIMAL_CASES.length,8);
  for(const row of manifest.variants){
    const base=MINIMAL_CASES.includes(row.id)?'bins':'archive/bins';
    const bytes=await readFile(new URL(`../${base}/${row.file}`,import.meta.url));
    const hash=Buffer.from(await webcrypto.subtle.digest('SHA-256',bytes)).toString('hex');
    assert.equal(hash,row.build.sha256,row.id);
  }
});
function harness({badBaseline=false,savedDfu=true,unknownFirmware=false,failFlush=false,cancelDfuOnce=false,cancelHidOnce=false,freshHid=false,reuseMeasurement=false,extraHid=false,secondControl=false,priorUsed=[]}={}){
  const elements=new Map();
  globalThis.document={getElementById:id=>{
    if(!elements.has(id))elements.set(id,{value:'S01',checked:true,handlers:{},addEventListener(type,fn){this.handlers[type]=fn;},replaceChildren(){}});
    return elements.get(id);
  }};
  globalThis.Option=class{};
  const storage=new Map([['e2.runner.used',JSON.stringify(priorUsed)]]);
  globalThis.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)};
  const session=new Map();
  globalThis.sessionStorage={getItem:k=>session.get(k)||null,setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)};
  globalThis.location={origin:'http://localhost:8765'};
  const calls=[];let selected='S00',runtime=unknownFirmware?'S12':'S00',diagnostic=false,reloading=false,visible=!freshHid;
  const actions=new Map([
    ['forgetHid',async()=>{calls.push('forget');}],
    ['grant',async()=>{calls.push('grant');if(cancelHidOnce){cancelHidOnce=false;return false;}diagnostic=true;visible=true;}],
    ['boot',async()=>{calls.push('boot');}],
    ['connectDfu',async()=>{calls.push('dfu-grant');if(cancelDfuOnce){cancelDfuOnce=false;const error=new Error("Failed to execute 'requestDevice' on 'USB': No device selected.");error.name='NotFoundError';throw error;}}],
    ['flash',async()=>{calls.push('flash:'+selected);runtime=selected;diagnostic=false;if(reuseMeasurement)return ['S01','S02','S03','S04','S05'].includes(runtime)?[]:[good(runtime)];}],
  ]);
  const api={actions,catalog:[...MINIMAL_CASES,'S12'].map(id=>({id,expected:{vid:1,pid:1}})),
    log:(event,data)=>calls.push({event,data}),lock:()=>{},boardConfirmed:()=>true,
    select:id=>{selected=id;},loadPackaged:async id=>{selected=id;},
    isControl:d=>d.control!==false,
    current:()=>visible?{}:null,enumerate:async reason=>reason==='runner-reset-check'||!visible?[]:extraHid?[{control:true},{control:secondControl}]:[{}],
    measure:async reason=>{calls.push('measure:'+reason);if(reason==='runner-baseline-verified'&&badBaseline)return [];
      if(reason==='ns-after-physical-reconnect'){diagnostic=false;return [];}
      return ['S01','S02','S03','S04','S05'].includes(runtime)&&!diagnostic?[]:[good(runtime)];},
    connectSavedDfu:async()=>savedDfu,sleep:async()=>{},flush:async()=>{if(failFlush)throw Error('disk offline');},run:()=> 'test',reload:()=>{reloading=true;}};
  installRunner(api);
  return {calls,session,click:()=>document.getElementById('runnerNext').handlers.click(),
    start:()=>document.getElementById('cellStart').handlers.click(),stop:()=>document.getElementById('cellStop').handlers.click(),
    reloading:()=>reloading,
    reload:async()=>{if(!reloading)return;reloading=false;document.getElementById('runnerBoard').checked=false;document.getElementById('runnerFresh').checked=false;await installRunner(api).ready;},
    status:()=>document.getElementById('runnerStatus').textContent};
}
test('E=0 evidence precedes target grant; diagnostic gates completion',async()=>{
  const h=harness();await h.click();await h.click();
  assert.equal(h.calls.filter(x=>x==='grant').length,1);
  assert.ok(h.calls.includes('measure:runner-target-pre-reauthorization'));
  assert.ok(!h.calls.some(x=>x.event==='runner.condition.complete'));
  await h.click();
  assert.equal(h.calls.filter(x=>x==='grant').length,2);
  assert.ok(h.calls.some(x=>x.event==='runner.condition.complete'));
});
test('invalid baseline stops before target flash',async()=>{
  const h=harness({badBaseline:true});await h.click();await h.click();
  assert.ok(!h.calls.includes('flash:S01'));assert.match(h.status(),/중단/);
});
test('missing DFU authorization waits for a separate user gesture',async()=>{
  const h=harness({savedDfu:false});await h.click();await h.click();
  assert.ok(!h.calls.includes('flash:S01'));assert.ok(!h.calls.includes('dfu-grant'));
  await h.click();assert.ok(h.calls.includes('dfu-grant'));assert.ok(h.calls.includes('flash:S01'));
});
test('cancelled DFU chooser retains the cell and retries without writing',async()=>{
  const h=harness({savedDfu:false,cancelDfuOnce:true});await h.start();await h.click();await h.click();
  assert.match(h.status(),/셀은 그대로 대기/);
  assert.ok(h.session.has('e2.cell.active'));
  assert.ok(!h.calls.some(x=>x.event==='cell.interrupted'));
  assert.ok(!h.calls.includes('flash:S00'));
  await h.click();assert.ok(h.calls.includes('flash:S00'));
});
test('cancelled HID chooser retains the baseline grant step',async()=>{
  const h=harness({cancelHidOnce:true});await h.start();await h.click();
  assert.match(h.status(),/HID 장치를 선택하지/);
  assert.ok(!h.calls.includes('flash:S00'));
  await h.click();assert.ok(h.calls.includes('flash:S00'));
});
test('one cell completes 8 cases without any physical reconnection',async()=>{
  const h=harness({unknownFirmware:true,freshHid:true,reuseMeasurement:true});await h.start();
  for(let n=0;n<40&&!h.calls.some(x=>x.event==='cell.complete');n++){
    await h.click();
    if(h.reloading()){
      const count=h.calls.filter(x=>x.event==='runner.condition.complete').length;
      await h.click();await h.click();
      assert.equal(h.calls.filter(x=>x.event==='runner.condition.complete').length,count);
      assert.equal(document.getElementById('runnerNext').disabled,true);
    }
    await h.reload();
  }
  const complete=h.calls.find(x=>x.event==='cell.complete');
  assert.ok(complete,h.status());
  assert.deepEqual(complete.data.results.map(x=>x.target),MINIMAL_CASES);
  assert.equal(complete.data.scope.reconnection,'excluded');
  assert.equal(complete.data.connectedVerified,true);
  assert.equal(complete.data.reloadVerified,true);
  assert.deepEqual(complete.data.referenceComparison,{status:'match',matched:8,total:8});
  assert.ok(h.calls.includes('flash:S00'));
  assert.equal(h.calls.filter(x=>x.event==='runner.condition.complete').length,8);
  assert.equal(h.session.has('e2.cell.active'),false);
  assert.ok(h.calls.includes('measure:ns-after-reload-without-grant'));
  assert.ok(!h.calls.some(x=>typeof x==='string'&&x.includes('physical-reconnect')));
  assert.ok(!h.calls.some(x=>x.event?.includes('reconnect')));
});
test('missing prerequisite checkboxes do not poison the profile or start a write',async()=>{
  const h=harness();document.getElementById('runnerFresh').checked=false;
  await h.start();assert.match(h.status(),/모두 체크/);
  assert.ok(!h.calls.some(x=>x.event==='cell.begin'||x.event==='cell.interrupted'));
  document.getElementById('runnerFresh').checked=true;await h.start();
  assert.ok(h.calls.some(x=>x.event==='cell.begin'));
});
test('cell cannot finish after baseline failure or disk failure',async()=>{
  const h=harness({badBaseline:true});await h.start();await h.click();
  assert.ok(h.calls.some(x=>x.event==='cell.interrupted'));
  assert.ok(!h.calls.some(x=>x.event==='cell.complete'));
  const disk=harness({failFlush:true});await disk.start();
  assert.ok(!disk.calls.some(x=>typeof x==='string'&&x.startsWith('flash:')));
  assert.match(disk.status(),/disk offline/);
});
test('stop leaves a partial cell and prevents the next transition',async()=>{
  const h=harness();await h.start();await h.stop();await h.click();
  assert.ok(h.calls.some(x=>x.event==='cell.interrupted'));
  assert.ok(!h.calls.some(x=>x.event==='cell.complete'));
  assert.ok(!h.calls.some(x=>typeof x==='string'&&x.startsWith('flash:')));
});
test('fresh profile requests HID before any web boot or DFU chooser',async()=>{
  const h=harness({freshHid:true,unknownFirmware:true,savedDfu:false});await h.start();
  assert.match(h.status(),/현재 E2 키보드/);
  assert.ok(!h.calls.includes('boot'));assert.ok(!h.calls.includes('dfu-grant'));
  await h.click();
  assert.ok(h.calls.indexOf('grant')<h.calls.indexOf('measure:runner-current'));
  assert.ok(h.calls.indexOf('measure:runner-current')<h.calls.indexOf('boot'));
  assert.ok(!h.calls.includes('dfu-grant'));
  await h.click();assert.ok(h.calls.indexOf('boot')<h.calls.indexOf('dfu-grant'));
});
test('post-flash observation is reused and original-cell differences are explicit',async()=>{
  const h=harness({reuseMeasurement:true});await h.click();await h.click();
  assert.ok(!h.calls.includes('measure:runner-target-pre-reauthorization'));
  assert.equal(compareReference('S01',[]).matches,true);
  assert.equal(compareReference('S01',[good('S01')]).matches,false);
  assert.equal(compareReference('S15',[good('S15')]).matches,true);
  assert.equal(compareReference('S15',[{...good('S15'),D:false}]).matches,false);
});
test('initial S00 approval becomes the clean baseline without a second grant',async()=>{
  const h=harness({freshHid:true});await h.start();await h.click();
  assert.equal(h.calls.filter(x=>x==='grant').length,1);
  assert.ok(!h.calls.slice(0,h.calls.indexOf('flash:S00')).includes('forget'));
  assert.ok(h.calls.includes('flash:S00'));
  assert.ok(h.calls.some(x=>x.event==='runner.baseline.verified'));
});
test('one Raw HID plus a non-control HID does not block web BOOT',async()=>{
  const h=harness({freshHid:true,extraHid:true});await h.start();await h.click();
  assert.ok(h.calls.includes('boot'));
  assert.ok(h.calls.includes('flash:S00'));
  assert.ok(!h.calls.some(x=>x.event==='cell.interrupted'));
});
test('two actual control interfaces stop before BOOT and flash',async()=>{
  const h=harness({extraHid:true,secondControl:true});await h.start();
  assert.match(h.status(),/Raw HID가 여러 개/);
  assert.ok(!h.calls.includes('boot'));assert.ok(!h.calls.includes('flash:S00'));
});
test('S00-only setup can retry while a previously attempted changed tuple needs a new profile',async()=>{
  const baseline=harness({priorUsed:['S00']});await baseline.start();
  assert.ok(baseline.calls.some(x=>x.event==='cell.begin'));
  const changed=harness({priorUsed:['S00','S01']});await changed.start();
  assert.ok(!changed.calls.some(x=>x.event==='cell.begin'));
  assert.match(changed.status(),/새 전용 프로필/);
});
test('S05 duplicate or missing condition cannot produce a completed summary',()=>{
  const rows=MINIMAL_CASES.map(target=>({target}));assert.doesNotThrow(()=>assertCellOrder(rows,true));
  assert.throws(()=>assertCellOrder([...rows.slice(0,6),rows[5],...rows.slice(6)],true));
  assert.throws(()=>assertCellOrder(rows.slice(0,7),true));
});
