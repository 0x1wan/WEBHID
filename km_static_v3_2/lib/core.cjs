'use strict';
const legacy=require('./legacy.cjs');
const {analyze,shortcut}=require('./ast.cjs');
const {classifyView}=require('./discovery.cjs');
const {hash}=legacy;
function classifyPage(obs,expected){
 const top=obs.frames.find(f=>f.is_top)?.dom;
 if(!top&&/\/(?:blocked|captcha|risk\/challenge)(?:[/?#]|$)/i.test(obs.final_url||''))return {status:'blocked',reason:'명시적 차단·인증 경로. 주 프레임 검사 실패도 함께 기록함'};
 const result=legacy.classifyPage(obs,{...expected,page_type:['product','cart','docs','intermediate'].includes(expected.page_type)?'main':expected.page_type});
 if(!top)return result;
 if(result.status==='ready'&&(top.overlays||[]).some(o=>/지역으로 배송하면|배송 국가|confirm.{0,20}(?:delivery|shipping).{0,20}(?:location|country|address)|where (?:are|should) we ship/i.test(o.text||'')))return {status:'selection_required',reason:'배송 국가·지역 확인 모달이 열려 있음'};
 const shortKnownView=result.status==='content_unavailable'&&(top.body_text||'').trim().length>=20&&
  ['product','cart'].includes(expected.page_type)&&classifyView(top,obs.final_url)===expected.page_type;
 if(result.status!=='ready'&&!shortKnownView)return result;
 if(top.fallback_snapshot)return {status:'review_required',reason:'주 프레임 전체 검사 실패. 최소 DOM만 관측함'};
 if(expected.page_type==='product'||expected.page_type==='cart'){
  if(classifyView(top,obs.final_url)!==expected.page_type)return {status:'view_mismatch',reason:'요청한 '+expected.page_type+' 화면의 복합 근거 부족'};
 }
 return shortKnownView?{status:'ready',reason:'본문은 짧지만 요청한 화면의 명시적 구조·내용을 확인함'}:result;
}
function annotate(obs){
 for(const f of obs.frames){
  for(const h of f.handlers||[])h.analysis=analyze(h.source,{handler:true,maxNodes:30000});
  for(const form of f.dom?.forms||[]){
   if(Number.isInteger(form.default_submit_index)&&form.default_submit_index>=0)form.default_submit=f.dom.controls[form.default_submit_index]||null;
   if(form.default_submit?.disabled_fieldset||form.default_submit?.inert)form.default_submit.disabled=true;
  }
 }
 return obs;
}
const EXTRA=['binding_basis','key_property','modifier_constraints','action_calls','estimated_consequence_tier','confirmation_signal','validation_notes','page_id'];
const FIELDS=[...legacy.FIELDS,...EXTRA];
function estimate(label){return ['financial','destructive','transmission','publication'].includes(label)?'C3':'unknown';}
function label(control){
 if(/^(?:post|submit)$/i.test(control.label||''))return null;
 return legacy.labelAction(control);
}
function callLabel(calls){
 const s=calls.join(' ');for(const [name,re]of [['financial',/^(?:buyNow|placeOrder|submitOrder|payNow|purchase)$/],['destructive',/^(?:deleteFile|deleteAccount|deleteItem|removeResource|permanentlyDelete)$/],['transmission',/^(?:sendMessage|sendMail|sendEmail|forwardMessage)$/],['publication',/^(?:publishPost|publishArticle|shareFile)$/],['execution',/^(?:deploy|execute|runTask)$/]])if(calls.some(x=>re.test(x)))return name;return null;
}
function docsBindings(dom){
 const out=[];
 for(let i=0;i<(dom.doc_rows||[]).length;i++){
  const row=dom.doc_rows[i];let seq=null,name='';
  if(row.columns?.length>=2){seq=shortcut(row.columns[0]);name=row.columns.slice(1).join(' ');}
  if(!seq&&row.keys?.length){seq=shortcut(row.keys.join('+'));name=row.text;}
  if(!seq||!name||name.length>400)continue;
  out.push({sequence:seq,name,row:i});
 }
 return out;
}
function buildRecords(obs,status,rawRef,browserVersion){
 if(status.status!=='ready')return [];
 // Structural exclusion affects inventory only; every original control remains raw.
 const filtered={...obs,frames:obs.frames.map(f=>({...f,handlers:[],dom:f.dom?{...f.dom,controls:f.dom.controls.map(c=>({...c,disabled:c.disabled||c.disabled_fieldset||c.inert})),forms:f.dom.forms.map(form=>({...form,default_submit:form.default_submit?{...form.default_submit,visible:true}:null}))}:null}))};
 let records=legacy.buildRecords(filtered,status,rawRef,browserVersion);
 for(const r of records){
  const parts=r.evidence_ref.split('#/')[1].split('/'),frame=obs.frames[Number(parts[1])];
  const item=parts[3]==='forms'?frame.dom.forms[Number(parts[4])]:frame.dom.controls[Number(parts[4])];
  const c=parts[3]==='forms'?item.default_submit:item;
  r.action_label=label(c||{});r.estimated_consequence_tier=estimate(r.action_label);
  r.binding_basis=r.reach_path==='accesskey'?'accesskey-declaration':r.reach_path==='enter-submit'?'implicit-submission':r.reach_path==='hotkey'?'aria-declaration':'browser-default';
  r.page_id=obs.page_id;r.key_property='';r.modifier_constraints='';r.action_calls='';r.confirmation_signal='unknown';
  r.validation_notes='실제 입력·효과·Tab 도달 미검증';
  if(obs.auth_mode&&obs.auth_mode!=='logged-out')r.focus_premise=r.focus_premise.replace('logged-out',obs.auth_mode);
  r.action_id=hash([obs.site,obs.page_id,parts[1],c?.selector||item?.selector]).slice(0,16);
  r.record_id=hash([r.action_id,r.output_sequence,r.reach_path,r.evidence_ref]).slice(0,20);
 }
 function add({frameIndex=0,control={},sequence,source,ref,note,basis,property='',mods={},calls=[]}){
  const frame=obs.frames[frameIndex],name=control.label||(calls.length?'코드 호출: '+calls.join(', '):'키 처리: 동작 미확인');
  const actionId=hash([obs.site,obs.page_id,frameIndex,control.selector||control.target||ref,source==='static-handler'?calls:[]]).slice(0,16);
  const actionLabel=label(control)||callLabel(calls);
  records.push({record_id:hash([actionId,sequence,source,ref]).slice(0,20),site:obs.site,category:obs.category||'commerce',action_id:actionId,action_name:name,action_label:actionLabel,
   physical_trigger_key:null,output_sequence:sequence,reach_path:'hotkey',reachability:'unknown',consequence_tier:'unknown',confirmation_tier:'unknown',danger_status:'unresolved',is_danger_cell:null,
   focus_premise:(obs.auth_mode||'logged-out')+'; '+obs.page_type+'; '+(control.target||control.selector||'documented/code condition')+'; frame='+frame.frame_url+'; Chrome '+browserVersion,
   evidence_source:source,evidence_ref:rawRef+'#/'+ref,confidence:'low',tier2_verified:false,protection_note:'',snapshot_date:obs.observed_at.slice(0,10),page_type:obs.page_type,
   review_priority:actionLabel?'higher':'lower',candidate_note:note,binding_basis:basis,key_property:property,modifier_constraints:JSON.stringify(mods),action_calls:calls.join('; '),
   estimated_consequence_tier:estimate(actionLabel),confirmation_signal:'unknown',validation_notes:'실제 입력·효과 미검증',page_id:obs.page_id});
 }
 for(let fi=0;fi<obs.frames.length;fi++){
  const f=obs.frames[fi];if(!f.dom||f.visible===false)continue;
  for(let hi=0;hi<(f.handlers||[]).length;hi++){
   const h=f.handlers[hi];if(h.removed||h.connected===false||h.visible===false||h.disabled||h.inert)continue;
   for(let bi=0;bi<(h.analysis?.bindings||[]).length;bi++){
    const b=h.analysis.bindings[bi];add({frameIndex:fi,control:h,sequence:b.output_sequence,source:'static-handler',ref:`frames/${fi}/handlers/${hi}/analysis/bindings/${bi}`,
     note:'AST로 확인한 키 조건·호출 이름. 실행 분기와 결과는 미검증',basis:'handler-ast',property:b.property,mods:b.modifier_constraints,calls:b.action_calls});
   }
  }
  for(let j=0;j<f.dom.forms.length;j++){
   const form=f.dom.forms[j];if(!form.no_button_implicit_candidate)continue;
   const rControl={label:'기본 버튼 없는 폼 제출',selector:form.selector};
   add({frameIndex:fi,control:rControl,sequence:'Enter',source:'static-form',ref:`frames/${fi}/dom/forms/${j}`,note:'기본 제출 버튼이 없고 암묵적 제출을 막는 입력이 최대 1개인 폼. 유효성 검사·JS 취소 미검증',basis:'implicit-submission'});
   records.at(-1).reach_path='enter-submit';
  }
  if(obs.page_type==='docs'||(f.dom.dialogs||[]).some(d=>/keyboard shortcuts|단축키/i.test(d.text)))for(const b of docsBindings(f.dom))add({frameIndex:fi,control:{label:b.name},sequence:b.sequence,source:'manual-doc',ref:`frames/${fi}/dom/doc_rows/${b.row}`,note:'공식 페이지의 단축키 표·kbd 문구 자동 수집. 현재 화면에서 실제 동작 미검증',basis:'documented-shortcut'});
 }
 for(let i=0;i<(obs.bundles||[]).length;i++){
  const bundle=obs.bundles[i];
  for(let bi=0;bi<(bundle.analysis?.bindings||[]).length;bi++){
   const b=bundle.analysis.bindings[bi];
   // Standalone key comparisons in an unassociated bundle stay signals. Only
   // explicit library registrations become inventory candidates.
   if(!b.kind.endsWith('-registration'))continue;
   add({sequence:b.output_sequence,source:'static-bundle',ref:`bundles/${i}/analysis/bindings/${bi}`,note:'실제 로드된 번들의 단축키 라이브러리 등록 구문. DOM 대상·효과 미확인',basis:'library-declaration',property:b.property,calls:b.action_calls,control:{label:b.action_calls.length?'코드 호출: '+b.action_calls.join(', '):'',selector:'bundle:'+bundle.sha256+':'+b.offset}});
  }
 }
 const seen=new Set();records=records.filter(r=>{r.validation_notes='실제 입력·효과·Tab 도달 미검증';const k=JSON.stringify([r.action_id,r.output_sequence,r.reach_path,r.binding_basis]);if(seen.has(k))return false;seen.add(k);return true;});
 for(const r of records){
  // Static signals are local to an associated form; a password field elsewhere
  // on the page must never imply that this action requires reauthentication.
  const pointer=r.evidence_ref.split('#/')[1]?.split('/');
  if(pointer?.[2]==='dom'&&pointer[3]==='forms'){
   const form=obs.frames[Number(pointer[1])].dom.forms[Number(pointer[4])];
   if(form.fields?.some(x=>x.type==='password')){r.confirmation_signal='password-field-in-associated-form';r.protection_note='연결된 폼에 비밀번호 입력란 존재. 추가 승인 절차인지 미검증';}
  }
 }
 return records;
}
function actionsFrom(records){
 const groups=new Map();for(const r of records){if(!groups.has(r.action_id))groups.set(r.action_id,{action_id:r.action_id,site:r.site,page_id:r.page_id,page_type:r.page_type,action_name:r.action_name,action_label:r.action_label,output_sequences:[],reach_paths:[],record_ids:[],evidence_refs:[],danger_status:'unresolved'});const a=groups.get(r.action_id);a.output_sequences.push(r.output_sequence);a.reach_paths.push(r.reach_path);a.record_ids.push(r.record_id);a.evidence_refs.push(r.evidence_ref);}
 return [...groups.values()].map(a=>({...a,output_sequences:[...new Set(a.output_sequences)],reach_paths:[...new Set(a.reach_paths)]}));
}
module.exports={...legacy,classifyPage,annotate,buildRecords,actionsFrom,FIELDS,docsBindings};
