import {controlChannel} from './transport.mjs';
import {logData,compactRecord} from './logging.mjs';
import {hex,sha256,sleep,frame,matches,unpackFirmware} from './core.mjs';
import {DfuSe} from './dfuse.mjs';
import {controlFilters,isControl,inspectFirmware,testFeature} from './experiment.mjs';
import {installRunner} from './runner.mjs?v=9';
import {waitForPairedDfu} from './paired-dfu.mjs';
const $ = id => document.getElementById(id);
const sessionId = crypto.randomUUID();
let runId, db, devices=[], dfu=null, firmware=null, fileMeta=null, busy=false, buildManifest=null, catalog=[];
let events=[], persist=Promise.resolve(), seq=0, phase='setup';
const actions=new Map();
let diskPersist=Promise.resolve();
let diskFailure=null,cellExclusive=false,plannedReload=false;
const started=performance.now();
const errorData = error => ({name:error?.name || 'Error',message:error?.message || String(error),stack:error?.stack || null});
try {runId=localStorage.getItem('e2.currentRun') || crypto.randomUUID(); localStorage.setItem('e2.currentRun',runId);} catch {runId=crypto.randomUUID();}
function readViewCutoffs(){try{return new Map(JSON.parse(localStorage.getItem(`e2.logView.${runId}`)||'[]'));}catch{return new Map();}}
let viewCutoffs=readViewCutoffs(),visibleSessionCount=0;
const inLogView=record=>record.seq>(viewCutoffs.get(record.sessionId)||0);
function appendLogLine(record){
  const line=document.createElement('div');
  line.textContent=`${record.time} +${record.elapsedMs}ms [${record.phase}] ${record.event} ${JSON.stringify(record.data)}`;
  $('log').append(line);
  if($('log').children.length>600)$('log').firstChild.remove();
  visibleSessionCount++;
  if($('follow').checked)$('log').scrollTop=$('log').scrollHeight;
  $('logCount').textContent=`현재 세션 표시 대상 ${visibleSessionCount}건 · 화면은 최근 600건`;
}
function log(event,data={},level='info') {
  data=logData(event,data,level);if(data===null)return;
  data=structuredClone(data); // Freeze evidence before queued persistence or later cell mutations.
  const record={schema:1,runId,sessionId,seq:++seq,time:new Date().toISOString(),
    elapsedMs:Math.round((performance.now()-started)*1000)/1000,phase,condition:$('condition').value,event,level,data};
  events.push(record);
  diskPersist=diskPersist.then(async()=>{
    const response=await fetch('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(record)});
    if(!response.ok)throw Error(`HTTP ${response.status}`);
    if(!diskFailure)$('diskStatus').textContent='자동 저장 중 · E2/local-results/'+runId;
  }).catch(e=>{diskFailure=e;$('diskStatus').textContent=`디스크 저장 실패: ${e.message} · JSON 로그 저장 버튼을 사용하세요.`;});
  console[level === 'error' ? 'error' : 'log'](event,record);
  // View resets never remove original records from memory or IndexedDB.
  if(inLogView(record))appendLogLine(record);
  if(db) persist=persist.then(()=>new Promise((resolve,reject)=>{
    const tx=db.transaction('events','readwrite');
    tx.objectStore('events').put(record,`${runId}:${sessionId}:${record.seq}`);
    tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error);
  })).catch(e=>{ $('storageStatus').textContent=`저장소 오류: ${e.message}. 현재 세션 로그를 바로 내려받으세요.`; });
  return record;
}
function hidInfo(d) {
  const report=r=>({reportId:r.reportId,items:Array.from(r.items || [],i=>{
    const o={}; for(const k of ['isAbsolute','isArray','isBufferedBytes','isConstant','isLinear','isRange','isVolatile','hasNull','hasPreferredState','wrap','reportSize','reportCount','unitExponent','unitSystem','unitFactorLengthExponent','unitFactorMassExponent','unitFactorTimeExponent','unitFactorTemperatureExponent','unitFactorCurrentExponent','unitFactorLuminousIntensityExponent','logicalMinimum','logicalMaximum','physicalMinimum','physicalMaximum','usageMinimum','usageMaximum']) if(i[k]!==undefined)o[k]=i[k];
    o.usages=Array.from(i.usages||[]);return o;
  })});
  const col=c=>({usagePage:c.usagePage,usage:c.usage,type:c.type,inputReports:Array.from(c.inputReports||[],report),outputReports:Array.from(c.outputReports||[],report),featureReports:Array.from(c.featureReports||[],report),children:Array.from(c.children||[],col)});
  return {vendorId:d.vendorId,productId:d.productId,productName:d.productName,opened:d.opened,
    serialNumber:'WebHID API에서 확인 불가',collections:Array.from(d.collections,col)};
}
const isLab=isControl;
const selectedCase=()=>catalog.find(v=>v.id===$('variant').value)||null;
function showCase(reason){const v=selectedCase();$('variantInfo').textContent=v?
  `${v.title} · 비교 기준 ${v.referenceCase||'S00'} · VID ${v.expected.vid.toString(16)} / PID ${v.expected.pid.toString(16)} · Serial ${JSON.stringify(v.expected.serial)} · 제품명 ${JSON.stringify(v.expected.productName)} · Usage ${v.expected.usagePage.toString(16)}:${v.expected.usage.toString(16)} · ${v.file} · ${v.buildStatus==='success'?'빌드 검증 완료':'빌드 대기/미완료'}`:'변형을 선택하지 않았습니다.';
  log('experiment.case.selected',{reason,variant:v});}
const current=()=>devices[Number($('device').value)];
function state() {
  document.querySelectorAll('button').forEach(b=>{if(!['export','exportText'].includes(b.id))b.disabled=busy;});
  $('firmware').disabled=busy; $('device').disabled=busy; $('confirmBoard').disabled=busy;
  $('variant').disabled=busy;
  $('flash').disabled=busy||!dfu||!firmware||!$('confirmBoard').checked;
  for(const id of ['ping','boot'])$(id).disabled=busy||!current();
  if(cellExclusive){
    for(const id of ['variant','firmware','device','confirmBoard','newRun','probe','enumerate','grant','forgetHid','ping','boot','connectDfu','flash','note'])$(id).disabled=true;
  }
}
function action(id,fn){actions.set(id,fn);$(id).addEventListener('click',async()=>{
  if(busy||cellExclusive)return;
  busy=true;state();log('ui.action.begin',{action:id});
  try {await fn();log('ui.action.end',{action:id});}
  catch(error){log('ui.action.error',{action:id,...errorData(error)},'error');
    if(['flash','connectDfu'].includes(id))$('flashStatus').textContent=`실패: ${error.message}`;
    else if(['probe','ping'].includes(id))$('measurement').textContent=`실패: ${error.message}`;
    else if(id==='forgetHid')$('forgetStatus').textContent=`승인 삭제 실패: ${error.message}`;
  }finally{busy=false;state();}
});}
async function enumerate(reason) {
  log('hid.getDevices.begin',{reason});
  const list=await navigator.hid.getDevices();
  log('hid.getDevices.result',{reason,count:list.length,devices:list.map(hidInfo)});
  const old=current(); devices=list.filter(isLab);
  $('device').replaceChildren(...devices.map((d,i)=>new Option(`${d.productName} · ${d.vendorId.toString(16)}:${d.productId.toString(16)} · #${i}`,i)));
  if(devices.includes(old))$('device').value=String(devices.indexOf(old));
  return list;
}
async function exchange(d,opcode,payload=[]) {
  if(!d)throw Error('제어할 실험용 Raw HID 장치가 없습니다.');
  if(!d.opened){log('hid.open.begin',hidInfo(d));await d.open();log('hid.open.success',hidInfo(d));}
  const nonce=crypto.getRandomValues(new Uint8Array(4));
  const channel=controlChannel(d,controlFilters);
  const tx=frame(opcode,nonce,payload).slice(0,channel.length), t=performance.now();
  return new Promise((resolve,reject)=>{
    const finish=(error,value)=>{clearTimeout(timer);d.removeEventListener('inputreport',receive);error?reject(error):resolve(value);};
    const receive=e=>{const rx=new Uint8Array(e.data.buffer,e.data.byteOffset,e.data.byteLength);
      if(e.reportId!==channel.inputId || rx.length!==channel.length || !matches(rx,opcode,nonce))return;
      if(rx[6])finish(Error(`펌웨어 응답 상태: ${rx[6]}`));
      else if(opcode===1&&!rx.slice(12).every((b,i)=>b===tx[12+i]))finish(Error('PING payload가 송신 데이터와 일치하지 않습니다.'));
      else {if([1,2,4].includes(opcode))log('hid.exchange.verified',{opcode,nonce:hex(nonce),status:rx[6],nonceMatched:true,payloadMatched:opcode===1?true:null,rttMs:Math.round((performance.now()-t)*100)/100});finish(null,rx);}
    };
    const timer=setTimeout(()=>finish(Error(`HID 응답 3000ms 초과: opcode=${opcode}`)),3000);
    d.addEventListener('inputreport',receive);
    d.sendReport(channel.outputId,tx).catch(error=>finish(error));
  });
}
async function measure(reason) {
  phase='pre-reauthorization';
  const list=await enumerate(reason);
  const results=[];
  for(const d of list.filter(isLab)){
    const r={vendorId:d.vendorId,productId:d.productId,productName:d.productName,E:true,O:false,I:false,openedBefore:d.opened};
    try{log('measurement.open.begin',{...hidInfo(d),willCallOpen:!d.opened});if(!d.opened)await d.open();r.O=true;log('measurement.open.success',hidInfo(d));
      const info=await exchange(d,2);r.firmwareId=new TextDecoder().decode(info.slice(12)).replace(/\0+$/,'');
      await exchange(d,1,crypto.getRandomValues(new Uint8Array(20)));r.I=true;
      const match=r.firmwareId.match(/^E2_(S\d{2}(?:_[A-Z0-9]+)?):v2$/);
      r.actualCase=match?.[1]||null;r.expectedCase=selectedCase()?.id||null;
      r.caseMatches=r.expectedCase?r.actualCase===r.expectedCase:null;
      if(match){
        let snapshot;
        try{snapshot=await inspectFirmware(exchange,d,log);r.firmwareUsb=snapshot;
          const row=catalog.find(v=>v.id===r.actualCase);
          if(row){r.identityDifferences=Object.keys(row.expected).filter(k=>snapshot.identity[k]!==row.expected[k]);r.identityMatches=r.identityDifferences.length===0;
            const flags={add_collection:1,add_interface:2,add_feature:4}[row.descriptorMode]||0;
            const shared=row.interfaceLayout==='shared_keyboard';
            r.referenceCase=row.referenceCase||'S00';
            r.capabilitiesMatch=snapshot.capabilities.caseIndex===parseInt(row.id.slice(1),10)&&snapshot.capabilities.featureFlags===flags&&
              snapshot.capabilities.rawInterface===(row.descriptorMode==='interface_order'?2:1)&&snapshot.capabilities.sharedInterface===(shared?0:row.descriptorMode==='interface_order'?1:2)&&
              snapshot.interfaces.length===(shared?2:3)+(row.descriptorMode==='add_interface'?1:0);
          }
        }catch(error){r.descriptorError=errorData(error);log('measurement.descriptor.error',r.descriptorError,'error');}
        if(snapshot){try{r.feature=await testFeature(exchange,d,list,snapshot.capabilities,log);r.D=r.feature.passed;
            if(catalog.find(v=>v.id===r.actualCase)?.featureTest&&!r.feature.required)throw Error('변형에 필요한 Feature 기능을 펌웨어가 선언하지 않았습니다.');}
          catch(error){r.D=false;r.featureError=errorData(error);log('measurement.feature.error',r.featureError,'error');}}
      }else log('firmware.legacy',{id:r.firmwareId,note:'이전 실증 펌웨어: v2 descriptor/추가 Feature 검사는 수행하지 않습니다.'});
    }catch(error){r.error=errorData(error);log('measurement.device.error',r,'error');}
    results.push(r);
  }
  log('measurement.result',{reason,grantPromptCalled:false,enumeratedCount:list.length,labCount:results.length,results,
    expectedCase:selectedCase()?.id||null,note:'장치 미노출만으로 승인 기록 삭제를 단정하지 않습니다. S16/S17의 변경된 Usage도 제어 대상으로 검사합니다. D는 추가 Feature 접근 검사입니다.'});
  $('measurement').textContent=results.length ? results.map(r=>`${r.productName||'(제품명 없음)'}: E=1 O=${+r.O} I=${+r.I} D=${r.D===true?'1':r.D===false?'0':'해당 없음'} ${r.firmwareId||''}${r.caseMatches===false?' · 선택한 변형과 다름':''}`).join(' / ') : 'E=0: 실험용 Raw HID 장치가 노출되지 않았습니다. 승인 기록 삭제 여부는 미판정입니다.';
  return results;
}
action('enumerate',()=>{phase='pre-reauthorization';return enumerate('manual-enumeration');});
action('probe',()=>measure('manual-measurement'));
const isExperimentPermissionDevice=d=>catalog.some(v=>v.expected.vid===d.vendorId&&v.expected.pid===d.productId)&&
  (isLab(d)||d.collections.some(c=>c.usagePage===0xff62&&c.usage===1));
action('forgetHid',async()=>{
  phase='permission-reset';
  $('forgetStatus').textContent='연결된 실험 장치의 HID 승인을 확인하는 중…';
  const before=await enumerate('before-explicit-forget');
  const targets=before.filter(isExperimentPermissionDevice);
  log('hid.forget.plan',{origin:location.origin,count:targets.length,devices:targets.map(hidInfo),
    scope:'현재 origin에서 조회되는 연결된 실험용 HID 장치. 미연결 장치의 저장된 승인 전체는 조회/삭제할 수 없습니다.',
    usbForgetCalled:false,originalLogsPreserved:true});
  if(targets.some(d=>typeof d.forget!=='function'))throw Error('이 브라우저는 HID 승인 삭제 API를 지원하지 않습니다. 브라우저의 HID 기기 설정에서 삭제하세요.');
  let calls=0;const failures=[];
  for(const d of targets){
    // One call can revoke sibling HID interfaces on the same physical device.
    const visible=await navigator.hid.getDevices();
    if(!visible.includes(d)){log('hid.forget.skipped',{device:hidInfo(d),reason:'earlier-forget-removed-interface'});continue;}
    log('hid.forget.begin',{device:hidInfo(d)});
    try{await d.forget();calls++;log('hid.forget.success',{device:hidInfo(d)});}
    catch(error){const failure={device:hidInfo(d),...errorData(error)};failures.push(failure);log('hid.forget.error',failure,'error');}
  }
  const after=await enumerate('after-explicit-forget');
  const remaining=after.filter(isExperimentPermissionDevice);
  log('hid.forget.result',{targetCount:targets.length,successfulCalls:calls,failures,remainingCount:remaining.length,
    remaining:remaining.map(hidInfo),grantPromptCalled:false,usbForgetCalled:false,
    note:'재조회 미노출은 연결된 대상에 대한 관측입니다. 미연결 장치의 저장 승인까지 모두 삭제됐다는 뜻은 아닙니다.'});
  $('forgetStatus').textContent=remaining.length?`삭제 후 실험 장치 ${remaining.length}개가 여전히 조회됩니다. 상세 로그를 확인하세요.`:
    targets.length?`HID 승인 삭제 후 실험 장치 0개 조회 · 삭제 호출 ${calls}회`:'조회 가능한 실험 장치 없음 · 미연결 장치의 저장 승인은 브라우저 설정에서 확인하세요.';
  $('measurement').textContent='HID 승인 정리 후 상태입니다. 다음 권한·통신 측정으로 새 결과를 기록하세요.';
});
action('grant',async()=>{phase='reauthorization';const filters=[...controlFilters,{usagePage:0xff62,usage:1}];log('hid.requestDevice.begin',{filters});
  const selected=await navigator.hid.requestDevice({filters});
  log('hid.requestDevice.result',{count:selected.length,devices:selected.map(hidInfo),cancelled:selected.length===0});await enumerate('after-explicit-grant');
  return selected.length>0;
});
action('ping',async()=>{phase='control';const rx=await exchange(current(),2);log('firmware.info',{id:new TextDecoder().decode(rx.slice(12)).replace(/\0+$/,'')});await exchange(current(),1,crypto.getRandomValues(new Uint8Array(20)));});
action('boot',async()=>{phase='boot-transition';await exchange(current(),3,new TextEncoder().encode('BOOT'));log('hid.boot.acknowledged',{expectedDisconnectAfterMs:500});});
action('connectDfu',async()=>{phase='dfu-authorization';
  // requestDevice runs directly from the explicit button activation.
  const d=await navigator.usb.requestDevice({filters:[{vendorId:0x0483,productId:0xdf11}]});
  log('usb.requestDevice.result',{vendorId:d.vendorId,productId:d.productId,productName:d.productName,serialNumber:d.serialNumber,
    note:'이 Serial은 DFU 부트로더의 값이며 실행 중 HID의 Serial로 해석하지 않습니다.'});
  if(dfu)await dfu.device.close().catch(()=>{});
  dfu=null;const candidate=new DfuSe(d,log);try{await candidate.open();dfu=candidate;}catch(e){await d.close().catch(()=>{});throw e;}
  if(d.serialNumber)localStorage.setItem('e2.dfu.serial',d.serialNumber);
  $('flashStatus').textContent=`DFU 준비 완료 · ${dfu.transferSize}바이트 전송`;
});

async function connectSavedDfu(){
  const device=await waitForPairedDfu({getDevices:()=>navigator.usb.getDevices(),sleep,log,serialNumber:localStorage.getItem('e2.dfu.serial')});
  if(!device)return false;
  if(dfu)await dfu.device.close().catch(()=>{});
  dfu=null;const candidate=new DfuSe(device,log);
  try{await candidate.open();dfu=candidate;if(device.serialNumber)localStorage.setItem('e2.dfu.serial',device.serialNumber);return true;}catch(e){await candidate.device.close().catch(()=>{});throw e;}
}
async function loadPackaged(id){
  const row=catalog.find(v=>v.id===id);if(!row)throw Error(`알 수 없는 조건: ${id}`);
  const response=await fetch('/bins/'+encodeURIComponent(row.file),{cache:'no-store'});
  if(!response.ok)throw Error(`펌웨어 로드 실패: ${response.status}`);
  const bytes=new Uint8Array(await response.arrayBuffer());const hash=await sha256(bytes);
  if(hash!==row.build.sha256)throw Error('배포 펌웨어 SHA-256 불일치');
  const unpacked=unpackFirmware(bytes);
  firmware=unpacked.payload;fileMeta={name:row.file,size:bytes.length,sha256:hash,payloadSha256:await sha256(firmware),caseId:id,caseVerifiedByHash:true};
  $('variant').value=id;showCase('runner-sha256');$('fileInfo').textContent=`${row.file} · SHA-256 검증 완료`;
  log('firmware.selected',fileMeta);state();
}
action('flash',async()=>{phase='flash';const selectedFirmware=firmware;const selectedMeta=fileMeta;
  const plan=dfu.plan(selectedFirmware);log('flash.begin',{file:selectedMeta,plan});
  await dfu.flash(selectedFirmware,(step,done,total)=>{$('progress').value=done/total;$('flashStatus').textContent=`${step}: ${done.toLocaleString()} / ${total.toLocaleString()}바이트`;});
  log('flash.download_and_readback.complete',{file:selectedMeta});
  await dfu.device.close().catch(e=>log('dfu.close.after_leave',errorData(e)));dfu=null;
  $('flashStatus').textContent='쓰기·읽기 검증 완료. 실행 펌웨어 재연결 확인 중…';
  phase='post-flash-observation';
  let seen=false;
  for(let attempt=1;attempt<=10;attempt++){
    await sleep(1000);const list=await enumerate(`post-flash-${attempt}`);
    if(list.some(isLab)){seen=true;break;}
  }
  log('flash.runtime_observation',{hidAuthorizedDeviceSeen:seen,grantPromptCalled:false,
    note:'미노출은 새 식별자의 권한 미적용일 수 있습니다. 실행 실패로 단정하지 않습니다.'});
  $('flashStatus').textContent=seen?'쓰기·읽기 검증 완료 · 승인된 HID 재노출 관측':'쓰기·읽기 검증 완료 · 10초 내 승인된 HID 미노출 (원인 미판정)';
  return measure('post-flash-without-requestDevice');
});
$('firmware').addEventListener('change',async()=>{
  firmware=null;fileMeta=null;state();const file=$('firmware').files[0];if(!file)return;
  busy=true;state();$('fileInfo').textContent='파일 확인 중…';
  try{if(!/\.bin$/i.test(file.name)||file.size<256||file.size>1024*1024)throw Error('256바이트~1MiB 범위의 .bin 파일을 선택하세요.');
    const bytes=new Uint8Array(await file.arrayBuffer());const hash=await sha256(bytes);
    const unpacked=unpackFirmware(bytes);
    if(unpacked.suffix&&((unpacked.suffix.vendorId!==0xffff&&unpacked.suffix.vendorId!==0x0483)||
      (unpacked.suffix.productId!==0xffff&&unpacked.suffix.productId!==0xdf11)))throw Error('DFU suffix가 STM32 ROM 부트로더와 일치하지 않습니다.');
    fileMeta={name:file.name,size:file.size,lastModified:file.lastModified,sha256:hash,
      payloadSize:unpacked.payload.length,payloadSha256:await sha256(unpacked.payload),dfuSuffix:unpacked.suffix};
    const known=catalog.find(v=>v.buildStatus==='success'&&v.build?.sha256===hash);
    if(known){$('variant').value=known.id;fileMeta.caseId=known.id;fileMeta.caseVerifiedByHash=true;showCase('firmware-sha256');}
    else {fileMeta.caseId=selectedCase()?.id||null;fileMeta.caseVerifiedByHash=false;log('firmware.catalog_hash_unknown',{fileName:file.name,sha256:hash,note:'선택한 케이스는 실험자가 지정한 값이며, 실행 후 펌웨어 ID로 확인합니다.'});}
    firmware=unpacked.payload;log('firmware.selected',{...fileMeta,packagedBaselineHashMatch:buildManifest?.firmware?.sha256?hash===buildManifest.firmware.sha256:null});$('fileInfo').textContent=`${file.name} · 파일 ${file.size}바이트 / 쓰기 ${firmware.length}바이트 · SHA-256 ${hash}`;
    $('confirmBoard').checked=false;
  }catch(e){log('firmware.error',errorData(e),'error');$('fileInfo').textContent=`선택 실패: ${e.message}`;}finally{busy=false;state();}
});
$('confirmBoard').addEventListener('change',state);$('device').addEventListener('change',()=>{log('hid.control.selection',{index:$('device').value});state();});
$('variant').addEventListener('change',()=>{showCase('operator');$('confirmBoard').checked=false;state();});
action('note',()=>{log('operator.note',{text:$('condition').value});});
async function savedEvents() {
  await persist;if(!db)return events.map(compactRecord).filter(Boolean);
  const all=await new Promise((resolve,reject)=>{const req=db.transaction('events').objectStore('events').getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  const merged=new Map();for(const r of [...all.filter(r=>r.runId===runId),...events])merged.set(`${r.sessionId}:${r.seq}`,r);
  return [...merged.values()].map(compactRecord).filter(Boolean).sort((a,b)=>a.time.localeCompare(b.time)||a.seq-b.seq);
}
function download(text,name,type){const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
$('clearLogs').addEventListener('click',async()=>{
  if(busy)return;
  busy=true;state();
  try{
    log('log.view.reset',{scope:'screen-and-clipboard-only',originalRecordsPreserved:true});
    const records=await savedEvents();
    for(const record of records)viewCutoffs.set(record.sessionId,Math.max(viewCutoffs.get(record.sessionId)||0,record.seq));
    let remembered=true;
    try{localStorage.setItem(`e2.logView.${runId}`,JSON.stringify([...viewCutoffs]));}catch{remembered=false;}
    $('log').replaceChildren();visibleSessionCount=0;
    $('logCount').textContent='현재 세션 표시 대상 0건 · 원본 로그 보존';
    for(const record of events)if(inLogView(record))appendLogLine(record);
    $('copyStatus').textContent=remembered?'표시·복사 범위 초기화 완료 · 원본 보존':'표시·복사 범위 초기화 완료 · 새로고침 시 범위 유지 불가';
  }catch(error){$('copyStatus').textContent='초기화 실패 · 원본 로그 보존';log('log.view.reset.error',errorData(error),'error');}
  finally{busy=false;state();}
});
action('copyLogs',async()=>{
  $('copyStatus').textContent='전체 로그를 모으는 중…';
  try{
    const records=(await savedEvents()).filter(inLogView);
    const content=records.map(r=>JSON.stringify(r)).join('\n');
    if(!navigator.clipboard?.writeText)throw Error('클립보드를 사용할 수 없습니다.');
    await navigator.clipboard.writeText(content);
    $('copyStatus').textContent=`전체 ${records.length.toLocaleString()}건 복사 완료`;
    log('log.copy.complete',{records:records.length,characters:content.length,format:'jsonl',scope:'current-run-view-since-reset'});
  }catch(error){
    $('copyStatus').textContent='복사 실패 · 브라우저 클립보드 권한을 확인하거나 텍스트 로그 저장을 이용하세요.';
    throw error;
  }
});
for(const [id,format] of [['export','json'],['exportText','txt']])$(id).addEventListener('click',async()=>{
  try{log('log.export',{format});const records=await savedEvents();const content=format==='json'?JSON.stringify({schema:'webhid-e2-log-v1',runId,exportedAt:new Date().toISOString(),records},null,2):records.map(r=>JSON.stringify(r)).join('\n');download(content,`E2_${runId}.${format}`,format==='json'?'application/json':'text/plain');}
  catch(e){log('log.export.error',errorData(e),'error');download(JSON.stringify({runId,records:events.map(compactRecord).filter(Boolean),exportError:errorData(e)},null,2),`E2_${runId}_memory.json`,'application/json');}
});
action('newRun',async()=>{await persist;log('run.end');await persist;runId=crypto.randomUUID();events=[];seq=0;phase='setup';viewCutoffs=readViewCutoffs();visibleSessionCount=0;$('copyStatus').textContent='';
  try{localStorage.setItem('e2.currentRun',runId);}catch{}$('log').replaceChildren();$('measurement').textContent='새 실험 · 아직 측정하지 않았습니다.';
  $('runInfo').textContent=`실험 ${runId} · 세션 ${sessionId}`;log('run.begin',{note:'새 실험 ID만 생성합니다. 브라우저의 장치 권한은 유지됩니다.'});
});
window.addEventListener('error',e=>log('window.error',errorData(e.error||e.message),'error'));
window.addEventListener('unhandledrejection',e=>log('window.unhandledrejection',errorData(e.reason),'error'));
window.addEventListener('beforeunload',e=>{if(busy&&!plannedReload){e.preventDefault();e.returnValue='';}});
if(navigator.hid)for(const type of ['connect','disconnect'])navigator.hid.addEventListener(type,e=>log(`hid.${type}`,hidInfo(e.device)));
if(navigator.usb)for(const type of ['connect','disconnect'])navigator.usb.addEventListener(type,e=>log(`usb.${type}`,{vendorId:e.device.vendorId,productId:e.device.productId,productName:e.device.productName,serialNumber:e.device.serialNumber}));
try{
  db=await new Promise((resolve,reject)=>{const req=indexedDB.open('webhid-e2-lab',1);req.onupgradeneeded=()=>req.result.createObjectStore('events');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  $('storageStatus').textContent='IndexedDB에 실험 핵심 로그를 저장합니다. 반복 전송·화면 이벤트는 기록하지 않습니다. 같은 origin의 새로고침 후에도 JSON 내보내기에 이전 세션을 포함합니다. 화면에는 현재 세션의 최근 로그만 표시합니다.';
}catch(e){$('storageStatus').textContent=`저장소 사용 불가: ${e.message}. 페이지를 닫기 전에 로그를 저장하세요.`;}
$('runInfo').textContent=`실험 ${runId} · 세션 ${sessionId}`;
const supported=isSecureContext&&!!navigator.hid&&!!navigator.usb;
$('capability').textContent=supported?'WebHID · WebUSB 사용 가능':'Chrome/Edge의 localhost에서 실행하세요';
log('session.begin',{url:location.href,origin:location.origin,secureContext:isSecureContext,userAgent:navigator.userAgent,
  toolVersion:'e2-cell-v9-paired-dfu-navigation',
  userAgentData:navigator.userAgentData?.toJSON(),language:navigator.language,platform:navigator.platform,
  timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,hid:!!navigator.hid,usb:!!navigator.usb,
  legacyReference:{board:'keychron/c2_pro_v2/ansi/non_light',firmwareId:'E2_BASE:v1',vid:0x3434,pid:0x052c,serial:'E2-LAB-0001'},
  note:'legacyReference는 이전 실증용 설계값입니다. S00~S21 예상값은 선택한 실험과 variant manifest에 기록합니다. 브라우저 전체 버전과 OS 빌드도 실험 메모에 기록하세요.'});
if(navigator.userAgentData?.getHighEntropyValues)navigator.userAgentData.getHighEntropyValues(['fullVersionList','platformVersion','architecture','bitness']).then(value=>log('environment.highEntropyUA',value)).catch(e=>log('environment.ua.unavailable',errorData(e)));
try{const response=await fetch('/api/environment');if(!response.ok)throw Error(`HTTP ${response.status}`);log('environment.host',await response.json());}catch(e){log('environment.host.unavailable',errorData(e));}
try{const response=await fetch('./build.json',{cache:'no-store'});if(!response.ok)throw Error(`HTTP ${response.status}`);buildManifest=await response.json();log('package.build_manifest',buildManifest);}
catch(e){log('package.build_manifest.unavailable',errorData(e));}
try{const response=await fetch('./variants.json',{cache:'no-store'});if(!response.ok)throw Error(`HTTP ${response.status}`);const manifest=await response.json();catalog=manifest.variants;
  $('variant').replaceChildren(new Option('선택하지 않음',''),...catalog.map(v=>new Option(`${v.id} · ${v.title}`,v.id)));
  log('package.variant_manifest',manifest);showCase('initial-load');
}catch(e){log('package.variant_manifest.unavailable',errorData(e));}
state();
installRunner({actions,log,measure,enumerate,loadPackaged,connectSavedDfu,sleep,isControl:isLab,
  current,selectedCase,select:id=>{$('variant').value=id;showCase('runner');},
  catalog,flush:async()=>{await persist;await diskPersist;if(diskFailure)throw Error(`디스크 저장 미완료: ${diskFailure.message}`);},run:()=>runId,
  reload:()=>{plannedReload=true;location.reload();},exclusive:value=>{cellExclusive=value;if(value)for(const id of ['variant','firmware','device','confirmBoard','newRun','probe','enumerate','grant','forgetHid','ping','boot','connectDfu','flash','note'])$(id).disabled=true;},
  lock:value=>{busy=value;state();},boardConfirmed:()=>$('runnerBoard').checked});
