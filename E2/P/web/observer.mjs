import {frame,matches,sleep} from './core.mjs';
const mode=new URL(location.href).searchParams.get('mode');
const response=await fetch('./variants.json',{cache:'no-store'});
if(!response.ok)throw Error('실험 catalog를 불러오지 못했습니다.');
const {variants}=await response.json();
const baseline=variants.find(row=>row.id==='S00');
const lab=d=>variants.some(row=>d.vendorId===row.expected.vid&&d.productId===row.expected.pid&&
  d.collections.some(c=>c.usagePage===row.expected.usagePage&&c.usage===row.expected.usage));
const info=d=>({vendorId:d.vendorId,productId:d.productId,productName:d.productName,
  collections:d.collections.map(c=>({usagePage:c.usagePage,usage:c.usage}))});
const status=text=>{document.getElementById('observerStatus').textContent=text;};
async function verify(expected){
  let device;
  try{
    const list=(await navigator.hid.getDevices()).filter(lab);
    if(list.length!==1)throw Error(`제어 HID 개수 ${list.length}`);
    device=list[0];
    if(device.vendorId!==expected.expected.vid||device.productId!==expected.expected.pid)throw Error('예상 VID/PID 불일치');
    if(device.opened)throw Error('다른 작업이 제어 HID를 열고 있습니다.');
    await device.open();
    const nonce=crypto.getRandomValues(new Uint8Array(4));
    const response=await new Promise((resolve,reject)=>{
      const receive=e=>{
        const data=new Uint8Array(e.data.buffer,e.data.byteOffset,e.data.byteLength);
        if(e.reportId!==0||!matches(data,2,nonce))return;
        finish(data[6]?Error(`펌웨어 응답 ${data[6]}`):null,data);
      };
      const finish=(error,value)=>{clearTimeout(timer);device.removeEventListener('inputreport',receive);error?reject(error):resolve(value);};
      const timer=setTimeout(()=>finish(Error('INFO 응답 시간 초과')),5000);
      device.addEventListener('inputreport',receive);
      device.sendReport(0,frame(2,nonce)).catch(error=>finish(error));
    });
    const firmwareId=new TextDecoder().decode(response.slice(12)).replace(/\0+$/,'');
    if(firmwareId!==expected.expectedFirmwareId)throw Error(`실행ID 불일치: ${firmwareId}`);
    return {status:'ok',firmwareId,nonceMatched:true};
  }catch(error){return {status:'error',error:{name:error.name,message:error.message}};}
  finally{if(device?.opened)await device.close();}
}
async function observe(expected,{samples=3,intervalMs=750}={}){
  try{
    if(!isSecureContext||!navigator.hid)return {status:'unsupported',E:null};
    if(mode!=='run'&&mode!=='seed')throw Error('알 수 없는 관측 모드');
    const observations=[];
    for(let index=0;index<samples;index++){
      const devices=(await navigator.hid.getDevices()).filter(lab);
      if(devices.length>1)throw Error('실험 제어 HID가 여러 개입니다.');
      if(devices.some(d=>d.vendorId!==expected.expected.vid||d.productId!==expected.expected.pid))throw Error('예상 밖의 이전/다른 장치가 조회됩니다.');
      observations.push({time:new Date().toISOString(),E:devices.length===1,devices:devices.map(info)});
      if(index+1<samples)await sleep(intervalMs);
    }
    if(observations.some(r=>r.E!==observations[0].E))throw Error('관측창에서 E가 변했습니다.');
    const result={status:'ok',E:observations[0].E,samples:observations,grantPromptCalled:false};
    status(JSON.stringify({case:expected.id,...result},null,2));return result;
  }catch(error){return {status:'error',E:null,error:{name:error.name,message:error.message}};}
}
let seedReady=false;
const supported=isSecureContext&&!!navigator.hid;
document.getElementById('mode').textContent=mode==='seed'?'최초 1회 S00 승인 준비':'무인 관측 모드 · 승인 창을 열지 않습니다.';
const button=document.getElementById('seedGrant');
button.hidden=mode!=='seed'||!supported;
button.addEventListener('click',async()=>{
  if(mode!=='seed')return;
  try{
    const e=baseline.expected;
    const selected=await navigator.hid.requestDevice({filters:[{vendorId:e.vid,productId:e.pid,usagePage:e.usagePage,usage:e.usage}]});
    if(!selected.length){status('선택하지 않았습니다. 다시 승인할 수 있습니다.');return;}
    const check=await verify(baseline);
    if(check.status!=='ok')throw Error(check.error.message);
    seedReady=true;button.disabled=true;status('S00 승인·실행ID 확인 완료. 실행기가 브라우저를 닫고 기준 프로필을 보관합니다.');
  }catch(error){status('승인 준비 오류: '+error.message);}
});
window.e2Observer={apiVersion:'e2-permission-observer-v1',supported,observe,verify,get seedReady(){return seedReady;},
  environment:async()=>({userAgent:navigator.userAgent,platform:navigator.platform,origin:location.origin,
    secureContext:isSecureContext,hid:!!navigator.hid,usb:!!navigator.usb,
    timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
    highEntropy:navigator.userAgentData?.getHighEntropyValues?await navigator.userAgentData.getHighEntropyValues(['fullVersionList','platformVersion','architecture','bitness']):null})};
status(supported?'실행기 연결 준비 완료':'이 브라우저에서 WebHID를 사용할 수 없습니다. E=0으로 판정하지 않습니다.');
