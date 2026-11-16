export const MINIMAL_CASES=['S00','S01','S02','S03','S04','S05','S08','S15'];
export function assertCellOrder(results,complete=false){
  const ids=results.map(r=>r.target);
  if(ids.length>MINIMAL_CASES.length||ids.some((id,i)=>id!==MINIMAL_CASES[i])||complete&&ids.length!==MINIMAL_CASES.length)
    throw Error('조건 완료 목록에 중복·누락·순서 오류가 있습니다. 완료로 처리하지 않습니다.');
}
export function compareReference(target,results){
  const expected={E:!['S01','S02','S03','S04','S05'].includes(target),D:target==='S15'?true:null};
  const observed=results.length===0?{E:false,O:null,I:null,D:null}:results.length===1?
    {E:!!results[0].E,O:!!results[0].O,I:!!results[0].I,D:results[0].D??null}:null;
  const matches=!!observed&&observed.E===expected.E&&(!expected.E||observed.O&&observed.I&&(expected.D===null||observed.D===expected.D));
  return {source:'E2/results/RESULTS.md',referenceEnvironment:'original Windows Chrome',target,expected,observed,matches,
    note:'선택한 8조건의 승인 전 E/O/I 및 S15 D만 비교. OS/브라우저 버전 차이와 독립 반복을 대신하지 않음.'};
}
export function assertBaseline(results,id='S00'){
  if(results.length!==1)throw Error('실험 장치를 정확히 한 대만 연결하세요.');
  const r=results[0];
  if(!r.E||!r.O||!r.I||r.actualCase!==id||r.identityMatches!==true||r.capabilitiesMatch!==true||r.descriptorError||r.featureError||r.D===false)
    throw Error(`${id} 기준 검증 실패. 상세 로그를 확인하세요.`);
  return r;
}
export function installRunner(api){
  const $=id=>document.getElementById(id);
  let step='start',pending=null,afterFlash=null,running=false,target='S00',pre=null,cell=null,navigating=false;
  const cellKey='e2.cell.active';
  const remember=()=>{if(cell)sessionStorage.setItem(cellKey,JSON.stringify(cell));};
  const set=(next,message)=>{step=next;$('runnerStatus').textContent=message;render();};
  const labels={start:'선택 조건 시작',grantInitial:'현재 키보드 HID 승인 · 자동 준비',grantBase:'기준 HID 승인',dfu:'DFU 승인 후 자동 진행',grantTarget:'대상 HID 승인 · 진단',done:'다음 조건 준비'};
  const endLabels={error:'실험 중단',finished:'셀 전체 완료',stopped:'중단됨',reloading:'새로고침 관측 중'};
  function render(){
    const confirmed=api.boardConfirmed()&&$('runnerFresh').checked;
    $('runnerNext').textContent=labels[step]||endLabels[step]||'진행 중…';
    $('runnerNext').disabled=running||navigating||!labels[step]||(!cell&&!confirmed);
    $('runnerNext').hidden=!['grantInitial','grantBase','grantTarget','dfu'].includes(step);
    $('cellStart').hidden=!!cell||['finished','error','stopped'].includes(step);
    $('runnerCase').disabled=!!cell||running||!['start','done'].includes(step);
    $('runnerBoard').disabled=running||!!cell;
    $('runnerFresh').disabled=running||!!cell;
    $('cellStart').disabled=running||!!cell||!confirmed||!['start','done'].includes(step);
    $('cellStop').disabled=running||navigating||!cell;
    $('initialDfu').disabled=running||step!=='grantInitial';
    $('setupOptions').open=!cell&&['start','done'].includes(step);
    $('cellProgress').textContent=cell?`${Math.min(cell.index+1,8)}/8 · ${target} · 완료 ${cell.results.length}조건`:
      step==='finished'?'8/8 · 셀 완료':['error','stopped'].includes(step)?'셀 중단':'셀 실행 대기';
    for(const id of ['nsRepeat','nsReload'])$(id).disabled=!!cell||running||step!=='done'||!['S04','S05'].includes(target);
    api.exclusive?.(!!cell);
  }
  const verify=async(id,reason)=>assertBaseline(await api.measure(reason),id);
  async function requestGrant(action,waitStep){
    try{
      const result=await api.actions.get(action)();
      if(result!==false)return true;
    }catch(e){
      if(e.name!=='NotFoundError'||!e.message.includes('requestDevice'))throw e;
    }
    api.log('runner.permission.not_selected',{step:waitStep,target,action,cellId:cell?.id||null});
    set(waitStep,waitStep==='dfu'
      ?'DFU 장치를 선택하지 않았습니다. 같은 버튼으로 STM32 BOOTLOADER(0483:DF11) 승인을 다시 시도하세요. 웹 DFU 진입 기록과 장치 인식 상태를 확인할 수 있도록 셀은 그대로 대기합니다.'
      :'HID 장치를 선택하지 않았습니다. 같은 승인 버튼을 다시 눌러 실험 키보드를 선택하세요. 셀은 그대로 대기합니다.');
    return false;
  }
  async function readyBase(){
    await api.actions.get('forgetHid')();
    if((await api.enumerate('runner-reset-check')).some(d=>api.catalog.some(v=>v.expected.vid===d.vendorId&&v.expected.pid===d.productId)))
      throw Error('기준 승인 초기화 실패');
    set('grantBase','기준 펌웨어 준비 완료. HID 승인 버튼을 누르고 실험 장치를 선택하세요.');
  }
  async function flash(id,next){
    set('working',`${id}: 펌웨어 검증과 웹 DFU 전환을 진행합니다.`);
    await api.loadPackaged(id);pending=id;afterFlash=next;
    // The operator confirms this exact board once for the guided session.
    document.getElementById('confirmBoard').checked=true;
    const list=await api.enumerate('runner-before-boot');
    if(list.filter(api.isControl).length>1)throw Error('실험용 제어 Raw HID가 여러 개 조회됩니다. 실험 키보드를 한 대만 연결하세요.');
    if(!api.current())throw Error('DFU 진입 전 승인된 실험 HID가 없습니다. 초기 HID 승인부터 다시 확인하세요.');
    await api.actions.get('boot')();
    api.log('runner.web_boot.sent',{target:id,from:'authorized-runtime-hid'});
    await api.sleep(1500);
    set('working',`${id}: 승인된 DFU 장치 재인식을 기다립니다. 기존 권한이 있으면 승인창 없이 이어집니다.`);
    if(await api.connectSavedDfu())return finishFlash();
    set('dfu',`${id}: HID를 통해 웹 DFU 진입 명령을 전송했습니다. DFU 장치 승인 후 쓰기·읽기 검증·측정이 자동 실행됩니다.`);
  }
  async function finishFlash(){
    const observation=await api.actions.get('flash')();
    api.log('runner.flash.complete',{caseId:pending});
    const next=afterFlash;pending=null;afterFlash=null;await next(observation);
  }
  async function targetMeasured(observation){
    pre=Array.isArray(observation)?observation:await api.measure('runner-target-pre-reauthorization');
    api.log('runner.observation',{target,results:pre,physicalRuntimeConfirmed:false,
      note:'E=0은 권한 미적용/런타임 인식 실패를 구분하지 못함. 재승인 후 실행ID 진단 필요.'});
    if(pre.length){assertBaseline(pre,target);await complete();}
    else set('grantTarget','재승인 전 E=0 저장 완료. 대상 HID 승인 후 실행ID·통신을 진단해야 조건이 완료됩니다.');
  }
  async function complete(){
    if(cell&&cell.results.some(r=>r.target===target))throw Error(`${target} 완료가 중복 호출됐습니다.`);
    const comparison=compareReference(target,pre);
    api.log('runner.condition.complete',{target,preReauthorization:pre,diagnosticVerified:true,comparison});
    if(cell){
      cell.results.push({target,preReauthorization:pre,diagnosticVerified:true,comparison});remember();
      assertCellOrder(cell.results);
      if(target==='S05')return serialChecks();
      return advanceCell();
    }
    await api.flush();
    set('done',`${target} 완료 · 자동 로그 저장. 다음 조건을 선택하세요. 재연결 실험은 이 회차 범위에서 제외됩니다.`);
  }
  async function beginCondition(){
    pre=null;
    api.select('S00');
    api.log('runner.condition.begin',{target,baseline:'S00',cellId:cell?.id||null,freshProfileAttested:true,origin:location.origin});
    const list=await api.enumerate('runner-initial');
    if(list.filter(api.isControl).length>1)throw Error('실험용 제어 Raw HID가 여러 개 조회됩니다. 실험 키보드를 한 대만 연결하세요.');
    if(api.current()){
      return prepareRuntime();
    }
    api.log('runner.initial_hid.required',{target,cellId:cell?.id||null});
    set('grantInitial','먼저 현재 E2 키보드의 HID 권한을 승인하세요. 실행ID·통신을 확인하고, 필요하면 웹 명령으로 DFU에 진입해 S00을 자동 준비합니다.');
  }
  async function prepareRuntime(freshGrant=false){
    const results=await api.measure('runner-current');
    const id=results[0]?.actualCase;
    if(!api.catalog.some(v=>v.id===id))throw Error('현재 펌웨어 실행ID를 확인할 수 없습니다. 쓰기 전에 실험 E2 펌웨어인지 확인하세요.');
    assertBaseline(results,id);
    api.log('runner.initial_runtime.verified',{actualCase:id,firmwareId:results[0].firmwareId,target});
    // A first grant in this fresh profile already is the clean S00 baseline.
    if(id==='S00')return freshGrant?transitionFromBaseline(results):readyBase();
    await flash('S00',readyBase);
  }
  async function transitionFromBaseline(results){
    if(results)assertBaseline(results);else await verify('S00','runner-baseline-verified');
    api.log('runner.baseline.verified',{target});
    const used=JSON.parse(localStorage.getItem('e2.runner.used')||'[]');
    if(used.includes(target)&&['S01','S02','S03'].includes(target))throw Error('이 프로필에서 이미 전환한 식별자입니다. 새 전용 프로필로 재실행하세요.');
    localStorage.setItem('e2.runner.used',JSON.stringify([...new Set([...used,target])]));
    await flash(target,targetMeasured);
  }
  async function advanceCell(){
    await api.flush();cell.index++;remember();
    if(cell.index===MINIMAL_CASES.length){
      assertCellOrder(cell.results,true);
      cell.referenceComparison={status:cell.results.every(r=>r.comparison.matches)?'match':'mismatch',
        matched:cell.results.filter(r=>r.comparison.matches).length,total:MINIMAL_CASES.length};
      api.log('cell.complete',{...cell,completedAt:new Date().toISOString(),status:'complete',
        note:'단일 OS/브라우저 회차. 물리 재연결 실험은 협력자 담당으로 제외. 브라우저/OS 전환·NS-C·독립 반복은 포함하지 않음.'});
      const comparison=cell.referenceComparison;
      await api.flush();sessionStorage.removeItem(cellKey);cell=null;
      set('finished',`셀 전체 완료 · 기존 결과 ${comparison.matched}/${comparison.total} 일치 · 요약 JSON/CSV 저장 완료. 마지막 펌웨어는 S15입니다.`);return;
    }
    target=MINIMAL_CASES[cell.index];$('runnerCase').value=target;
    await beginCondition();
  }
  async function serialChecks(){
    api.select(target);
    if(target==='S05'){
      for(let n=0;n<3;n++)await verify(target,`ns-connected-${n+1}`);
      cell.connectedVerified=true;
      api.log('ns.connected.complete',{target,count:3,cellId:cell.id});
      await verify(target,'ns-before-reload');
      cell.stage='reload';remember();
      sessionStorage.setItem('e2.ns.reload',JSON.stringify({target,runId:api.run(),cellId:cell.id}));
      await plannedNavigation({target,cellId:cell.id});return;
    }
    await advanceCell();
  }
  async function plannedNavigation(data){
    api.log('ns.reload.begin',data);await api.flush();
    navigating=true;set('reloading','S05 페이지 새로고침을 자동 관측합니다. 로그는 저장됐으며 새 화면에서 같은 셀을 이어갑니다.');
    await api.sleep(1500);
    api.reload();
  }
  function execute(fn){return async()=>{
    if(running||navigating)return;running=true;api.lock(true);render();
    try{await fn();}
    catch(e){api.log('runner.error',{step,target,name:e.name,message:e.message},'error');
      if(cell){api.log('cell.interrupted',{...cell,target,step,error:e.message},'error');cell=null;sessionStorage.removeItem(cellKey);}
      set('error',`중단: ${e.message} · JSON 로그를 보관하고 새 전용 프로필로 재시작하세요. 자동 재쓰기는 하지 않습니다.`);}
    finally{running=false;api.lock(navigating);render();}
  };}
  $('runnerCase').replaceChildren(...MINIMAL_CASES.map(id=>new Option(`${id} · ${api.catalog.find(v=>v.id===id)?.title||id}`,id)));
  for(const id of ['runnerBoard','runnerFresh'])$(id).addEventListener('change',render);
  $('cellStart').addEventListener('click',execute(async()=>{
    if(!api.boardConfirmed()||!$('runnerFresh').checked){set('start','보드 모델과 새 전용 프로필 확인란을 모두 체크한 뒤 시작하세요. 아직 펌웨어를 변경하지 않았습니다.');return;}
    // S00-only setup retries cannot carry a changed-tuple target grant.
    if(JSON.parse(localStorage.getItem('e2.runner.used')||'[]').some(id=>id!=='S00'))throw Error('셀 전체 실행은 새 전용 프로필에서 시작하세요.');
    await api.flush();
    cell={id:crypto.randomUUID(),runId:api.run(),startedAt:new Date().toISOString(),index:0,stage:'conditions',results:[],plan:MINIMAL_CASES,
      scope:{reconnection:'excluded',reconnectionReason:'handled-by-collaborator',connectedAndReload:true}};
    remember();api.log('cell.begin',cell);target=MINIMAL_CASES[0];$('runnerCase').value=target;
    await beginCondition();
  }));
  $('cellStop').addEventListener('click',execute(async()=>{
    api.log('cell.interrupted',{...cell,target,step,reason:'operator-stop'});cell=null;sessionStorage.removeItem(cellKey);
    set('stopped','셀을 중단했습니다. 완료 결과로 처리하지 않습니다. 새 프로필로 다시 시작하세요.');await api.flush();
  }));
  $('initialDfu').addEventListener('click',execute(async()=>{
    if(step!=='grantInitial')return;
    if(!await requestGrant('connectDfu','grantInitial'))return;
    await api.loadPackaged('S00');$('confirmBoard').checked=true;
    pending='S00';afterFlash=readyBase;
    api.log('runner.initial_dfu.recovery',{reason:'operator-confirmed-already-in-dfu',cellId:cell?.id||null});
    await finishFlash();
  }));
  $('runnerNext').addEventListener('click',execute(async()=>{
    if(!cell&&(!api.boardConfirmed()||!$('runnerFresh').checked)){set('start','보드 모델과 새 전용 프로필 확인란을 모두 체크한 뒤 시작하세요. 아직 펌웨어를 변경하지 않았습니다.');return;}
    if(step==='start'||step==='done'){
      target=$('runnerCase').value;await beginCondition();
    }else if(step==='grantInitial'){
      if(!await requestGrant('grant','grantInitial'))return;
      await prepareRuntime(true);
    }else if(step==='grantBase'){
      // requestDevice is the first awaited browser operation, retaining user activation.
      if(!await requestGrant('grant','grantBase'))return;
      await transitionFromBaseline();
    }else if(step==='dfu'){
      if(!await requestGrant('connectDfu','dfu'))return;
      await finishFlash();
    }else if(step==='grantTarget'){
      if(!await requestGrant('grant','grantTarget'))return;
      await verify(target,'runner-post-grant-diagnostic');await complete();
    }
  }));
  $('nsRepeat').addEventListener('click',execute(async()=>{
    api.select(target);for(let n=0;n<3;n++)await verify(target,`ns-connected-${n+1}`);
    api.log('ns.connected.complete',{target,count:3});await api.flush();
  }));
  $('nsReload').addEventListener('click',execute(async()=>{
    await verify(target,'ns-before-reload');
    sessionStorage.setItem('e2.ns.reload',JSON.stringify({target,runId:api.run()}));
    await plannedNavigation({target});
  }));
  const storedCell=sessionStorage.getItem(cellKey);
  const reload=sessionStorage.getItem('e2.ns.reload');
  let recovery=Promise.resolve();
  if(reload){sessionStorage.removeItem('e2.ns.reload');
    recovery=execute(async()=>{const saved=JSON.parse(reload);if(saved.runId!==api.run())throw Error('새로고침 실험 회차 불일치');
      if(saved.cellId){cell=JSON.parse(storedCell||'null');if(!cell||cell.id!==saved.cellId||cell.stage!=='reload'||cell.runId!==api.run())throw Error('셀 새로고침 체크포인트 불일치');}
      target=saved.target;api.select(target);await verify(target,'ns-after-reload-without-grant');
      api.log('ns.reload.complete',{target,cellId:cell?.id||null});
      if(cell){cell.reloadVerified=true;cell.stage='conditions';remember();return advanceCell();}
      set('done',`${target} 새로고침 후 무승인 통신 확인 완료`);}) ();
  }else if(storedCell){
    api.log('cell.interrupted',{checkpoint:JSON.parse(storedCell),reason:'unplanned-reload'},'error');
    sessionStorage.removeItem(cellKey);set('error','예정하지 않은 새로고침으로 중단됐습니다. 자동 쓰기는 재개하지 않습니다. 새 전용 프로필에서 시작하세요.');
  }
  render();
  return {ready:recovery};
}
