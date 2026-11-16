import test from 'node:test';
import assert from 'node:assert/strict';
import {waitForPairedDfu} from '../web/paired-dfu.mjs';
const dfu=serialNumber=>({vendorId:0x0483,productId:0xdf11,serialNumber});
test('paired DFU appearing after 7 seconds is reused without a chooser',async()=>{
  let time=0,calls=0;const logs=[];
  const device=await waitForPairedDfu({getDevices:async()=>{calls++;return time>=7250?[dfu('board')]:[];},
    now:()=>time,sleep:async ms=>{time+=ms;},serialNumber:'board',log:(event,data)=>logs.push({event,data})});
  assert.equal(device.serialNumber,'board');assert.equal(time,7250);assert.ok(calls>1);
  assert.equal(logs[0].event,'dfu.permission.reused');assert.equal(logs[0].data.grantPromptCalled,false);
});
test('no prior grant times out and leaves the explicit chooser to the caller',async()=>{
  let time=0;const device=await waitForPairedDfu({getDevices:async()=>[],now:()=>time,sleep:async ms=>{time+=ms;}});
  assert.equal(device,null);assert.equal(time,10000);
});
test('multiple paired boards are not auto selected',async()=>{
  await assert.rejects(waitForPairedDfu({getDevices:async()=>[dfu('a'),dfu('b')],sleep:async()=>{}}),/여러 개/);
});
test('pinning the ROM serial selects only the known board',async()=>{
  const device=await waitForPairedDfu({getDevices:async()=>[dfu('a'),dfu('b')],serialNumber:'b',sleep:async()=>{}});
  assert.equal(device.serialNumber,'b');
  await assert.rejects(waitForPairedDfu({getDevices:async()=>[dfu('a')],serialNumber:'b',sleep:async()=>{}}),/다릅니다/);
});
