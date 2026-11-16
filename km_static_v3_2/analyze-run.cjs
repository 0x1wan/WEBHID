'use strict';
// Post-collection evidence audit. Does not navigate or change risk grades.
const fs=require('node:fs'),path=require('node:path');
const {parseCSV,toCSV,hash}=require('./lib/legacy.cjs');
const count=xs=>xs.reduce((a,x)=>(a[x]=(a[x]||0)+1,a),{});
function analyzeRun(root){
 const read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
 const lines=name=>fs.readFileSync(path.join(root,name),'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
 const coverage=parseCSV(fs.readFileSync(path.join(root,'coverage.csv'),'utf8')),records=lines('records.jsonl'),handlers=lines('handler_diagnostics.jsonl');
 const selected=new Set(coverage.filter(r=>r.status==='ready').map(r=>r.page_id));const cache=new Map();
 const raw=file=>{if(!cache.has(file))cache.set(file,read(file));return cache.get(file);};
 const callbackRows=records.map(r=>{
  const obs=raw(r.evidence_ref.split('#')[0]),fi=Number(r.evidence_ref.split('#/frames/')[1]?.split('/')[0]||0),hs=obs.frames[fi]?.handlers||[];
  const associated=(r.associated_handler_refs||[]).map(ref=>hs.find(h=>h.seq===ref.seq&&h.type===ref.type&&h.target===ref.target)).filter(Boolean);
  const state=associated.some(h=>h.explanation?.parse_ok)?'parsed_function_body':associated.some(h=>h.explanation?.reason==='native_or_bound_function')?'bound_or_native_reference':associated.length?'source_unparseable':'not_linked';
  return {record_id:r.record_id,action_id:r.action_id,site:r.site,page_type:r.page_type,callback_state:state,callback_count:associated.length,framework_callbacks:associated.filter(h=>h.listener_kind==='react-dom-prop').length,evidence_ref:r.evidence_ref};
 });
 const availability=Object.fromEntries(['parsed_function_body','bound_or_native_reference','source_unparseable','not_linked'].map(state=>[state,{records:callbackRows.filter(r=>r.callback_state===state).length,action_groups:new Set(callbackRows.filter(r=>r.callback_state===state).map(r=>r.action_id)).size}]));
 const patterns=new Map(),kinds=[];
 const examples={};for(const h of handlers.filter(h=>selected.has(h.page_id)&&h.active&&['keydown','keyup','keypress'].includes(h.event_type))){
  const [rawFile,rawPointer]=h.evidence_ref.split('#/');let sourceItem=raw(rawFile);for(const p of rawPointer.split('/'))sourceItem=sourceItem[p];
  kinds.push(sourceItem.listener_kind||'unknown');
  const pk=h.primary_reason+'|'+hash((sourceItem.source||'').replace(/\s+/g,' ').trim());
  if(!patterns.has(pk))patterns.set(pk,{primary_reason:h.primary_reason,source_sha256:pk.split('|')[1],registrations:0,sites:new Set(),example_ref:h.evidence_ref});
  patterns.get(pk).registrations++;patterns.get(pk).sites.add(h.site);
  const xs=examples[h.primary_reason]||(examples[h.primary_reason]=[]);if(xs.length>=3)continue;
  const [file,pointer]=h.evidence_ref.split('#/');let item=raw(file);for(const p of pointer.split('/'))item=item[p];
  if(xs.some(x=>x.source_excerpt===item.source?.slice(0,1600)))continue;
  xs.push({...h,source_excerpt:item.source?.slice(0,1600)||''});
 }
 const sites=parseCSV(fs.readFileSync(path.join(root,'corpus_sites.csv'),'utf8'));
 const loadingAudit=[];
 for(const row of coverage){if(!row.raw_ref)continue;const obs=raw(row.raw_ref),dom=obs.frames.find(f=>f.is_top)?.dom;if(!dom)continue;
  const priceCandidates=[...new Set((dom.body_text||'').match(/\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b/g)||[])].slice(0,12),site=sites.find(s=>s.site===row.site);
  if(row.status==='partial_content'&&priceCandidates.length)loadingAudit.push({site:row.site,page_id:row.page_id,page_type:row.page_type,observed_status:row.status,audit_flag:'possible_localized_price_false_negative',details:'가격 접두 기호 없이 쉼표 숫자 표기 존재. 숫자는 가격 확정값이 아니며 스크린샷·구조화 가격으로 재검토 필요',numeric_candidates:priceCandidates.join(' | '),evidence_ref:row.raw_ref,snapshot_ref:row.snapshot_ref});
  if(row.page_type==='main'&&site?.shopping_url&&new URL(obs.final_url).pathname!==new URL(site.shopping_url).pathname)loadingAudit.push({site:row.site,page_id:row.page_id,page_type:row.page_type,observed_status:row.status,audit_flag:'entry_variant_changed',details:'설정한 shopping_url 경로와 최종 main 경로가 다름. 글로벌·지역 포털의 범위 구분 필요',numeric_candidates:'',evidence_ref:row.raw_ref,snapshot_ref:row.snapshot_ref});
 }
 const comparisons=[];
 for(const row of coverage.filter(r=>r.status==='ready')){
  const obs=raw(row.raw_ref),hs=obs.frames.find(f=>f.is_top)?.handlers||[];
  for(const target of obs.cdp_crosscheck||[]){if(target.error)continue;const same=hs.filter(h=>!h.removed&&h.connected!==false&&h.listener_kind!=='react-dom-prop'&&(h.target===target.target||target.target==='body'&&h.tag==='body'||target.target.startsWith('#')&&h.selector?.endsWith(target.target)));
   comparisons.push({page_id:row.page_id,site:row.site,target:target.target,wrapped_or_property_listeners:same.length,cdp_listeners:target.listeners?.length||0,cdp_key_listeners:target.listeners?.filter(l=>['keydown','keyup','keypress'].includes(l.type)).length||0,note:'대상 범위·once 소비·프로퍼티 리스너 차이가 있어 완전성 정확도로 해석하지 않음'});
  }
 }
 for(const c of comparisons)c.note='대상 범위·once 소비·프로퍼티 리스너 차이가 있어 완전성 정확도로 해석하지 않음';
 const tele=lines('page_telemetry.jsonl');
 const patternRows=[...patterns.values()].map(p=>({...p,sites:p.sites.size}));
 const patternReasons=[...new Set(patternRows.map(p=>p.primary_reason))].map(reason=>({reason,registrations:patternRows.filter(p=>p.primary_reason===reason).reduce((n,p)=>n+p.registrations,0),exact_source_patterns:patternRows.filter(p=>p.primary_reason===reason).length}));
 const findings={callback_availability:availability,framework_callback_records:callbackRows.filter(r=>r.framework_callbacks>0).length,selected_key_handler_kinds:count(kinds),handler_pattern_reasons:patternReasons,
  loading_audit:loadingAudit.map(({site,evidence_ref,snapshot_ref,...rest})=>rest),selected_key_handler_sources:Object.fromEntries(Object.entries(examples).map(([reason,xs])=>[reason,xs.length])),
  all_attempt_http_error_statuses:count(tele.flatMap(t=>t.network_errors||[]).map(n=>String(n.status))),
  cdp_comparison_targets:comparisons.length,notes:['원본 기록·등급을 변경하지 않은 사후 진단이다.','콜백 상태별 대상 그룹 수는 다른 경로가 서로 다른 상태일 수 있어 중복된다.','소스 패턴 수는 공백 정규화 후 문자열 종류 수이며 클로저 값·실제 동작의 동일성을 뜻하지 않는다. native/bound의 동일 문자열도 서로 다른 원본 함수를 가릴 수 있다.','네트워크 오류 집계에는 하위 리소스·재방문이 포함된다.']};
 const write=(name,data)=>fs.writeFileSync(path.join(root,name),JSON.stringify(data,null,2)+'\n');
 write('v3_findings.json',findings);write('handler_reason_examples.json',examples);
 fs.writeFileSync(path.join(root,'callback_availability.csv'),toCSV(callbackRows,['record_id','action_id','site','page_type','callback_state','callback_count','framework_callbacks','evidence_ref']));
 fs.writeFileSync(path.join(root,'loading_audit.csv'),toCSV(loadingAudit,['site','page_id','page_type','observed_status','audit_flag','details','numeric_candidates','evidence_ref','snapshot_ref']));
 fs.writeFileSync(path.join(root,'cdp_comparison.csv'),toCSV(comparisons,['page_id','site','target','wrapped_or_property_listeners','cdp_listeners','cdp_key_listeners','note']));
 fs.writeFileSync(path.join(root,'handler_source_patterns.csv'),toCSV(patternRows,['primary_reason','source_sha256','registrations','sites','example_ref']));
 write('learning_manifest.json',{collector_run_id:read('run.json').run_id,created_at:new Date().toISOString(),analyzer_sha256:hash(fs.readFileSync(__filename,'utf8')),risk_grades_modified:false});
 return findings;
}
if(require.main===module){if(!process.argv[2])throw new Error('Usage: node analyze-run.cjs OUTPUT_RUN');console.log(JSON.stringify(analyzeRun(path.resolve(process.argv[2])),null,2));}
module.exports={analyzeRun};
