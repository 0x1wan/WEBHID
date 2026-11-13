'use strict';
const fs=require('node:fs'),path=require('node:path');
const {toCSV}=require('./legacy.cjs');
const count=(xs,key)=>xs.reduce((a,x)=>(a[x[key]]=(a[x[key]]||0)+1,a),{});
function writeDiagnostics(out,{coverage,records,handlerDiagnostics,controlDiagnostics,telemetry}){
 const selected=new Set(coverage.filter(r=>r.status==='ready').map(r=>r.page_id)),hs=handlerDiagnostics.filter(h=>selected.has(h.page_id)&&h.active&&['keydown','keyup','keypress'].includes(h.event_type));
 const uniqueActions=new Map();for(const r of records)if(!uniqueActions.has(r.action_id))uniqueActions.set(r.action_id,r);
 const groups=[...uniqueActions.values()];
 const reasonMap=new Map();for(const r of records)for(const reason of new Set(r.evidence_gaps||[])){
  if(!reasonMap.has(reason))reasonMap.set(reason,{reason,record_ids:new Set(),action_ids:new Set(),sites:new Set()});const x=reasonMap.get(reason);x.record_ids.add(r.record_id);x.action_ids.add(r.action_id);x.sites.add(r.site);
 }
 const gaps=[...reasonMap.values()].map(x=>({reason:x.reason,records:x.record_ids.size,action_groups:x.action_ids.size,sites:x.sites.size})).sort((a,b)=>b.action_groups-a.action_groups);
 const priorities=Object.entries(count(groups,'next_step')).map(([work_item,n])=>({work_item,action_groups:n})).sort((a,b)=>b.action_groups-a.action_groups);
 const states=['candidate','confirmed','excluded','unresolved'];
 const summary={purpose:'v3 implementation diagnostics, not a final risk prevalence estimate',record_count:records.length,action_group_count:groups.length,
 risk_states:Object.fromEntries(states.map(s=>[s,{records:records.filter(r=>r.danger_status===s).length,action_groups:groups.filter(r=>r.danger_status===s).length}])),
 binding_states:count(records,'binding_state'),target_states:count(records,'target_state'),effect_states:count(records,'effect_state'),confirmation_states:count(records,'confirmation_state'),
 active_key_handlers_on_selected_pages:hs.length,handler_primary_reasons:count(hs,'primary_reason'),control_default_path_states:count(controlDiagnostics.filter(c=>selected.has(c.page_id)),'default_path_state'),
 evidence_gaps:gaps,v3_priorities:priorities,note:'진단 상태는 관측 근거를 요약하며 위험 등급을 대신하지 않는다. 한 항목에 여러 근거 공백이 있어 이유별 합계는 중복된다. 핸들러 원인은 선택된 정상 화면의 활성 키 리스너 기준이다.'};
 fs.writeFileSync(path.join(out,'diagnostics_summary.json'),JSON.stringify(summary,null,2)+'\n');
 fs.writeFileSync(path.join(out,'evidence_gaps.csv'),toCSV(gaps,['reason','records','action_groups','sites']));
 fs.writeFileSync(path.join(out,'v3_priorities.csv'),toCSV(priorities,['work_item','action_groups']));
 fs.writeFileSync(path.join(out,'candidate_diagnostics.csv'),toCSV(records.map(r=>({...r,evidence_gaps:JSON.stringify(r.evidence_gaps),static_effect_signals:JSON.stringify(r.static_effect_signals)})),['record_id','action_id','site','page_type','action_name','binding_state','target_state','effect_state','confirmation_state','evidence_gaps','static_effect_signals','next_step','evidence_ref']));
 const controls=telemetry.filter(t=>t.is_control),pairs=controls.map(t=>{const primary=telemetry.find(p=>p.site===t.site&&p.page_type==='main'&&p.mode==='headless'&&!p.is_control);return {site:t.site,uninstrumented_status:t.status,instrumented_status:primary?.status||'not_comparable',uninstrumented_page_id:t.page_id,instrumented_page_id:primary?.page_id||'',causal_claim:false};});
 fs.writeFileSync(path.join(out,'instrumentation_comparison.json'),JSON.stringify({pairs,note:'새 익명 세션에서 추가 탐색한 소규모 관찰 비교. 시간·서버 반응·실행 순서가 통제되지 않아 계측이 차단을 유발했다는 인과 판정은 하지 않는다.'},null,2)+'\n');
 const publicSummary={...summary};delete publicSummary.control_default_path_states;
 fs.writeFileSync(path.join(out,'public/diagnostics_summary.json'),JSON.stringify(publicSummary,null,2)+'\n');
 const descriptions={activation_handler_not_linked:'활성화될 때 처리하는 코드 연결 필요',called_function_body_not_resolved:'호출된 함수의 실제 구현 연결 필요',backend_effect_contract_unobserved:'전송 대상의 처리 의미 확인 필요',event_target_scope_unresolved:'전역 리스너의 적용 대상 확인 필요',additional_branch_conditions_unresolved:'키 외의 실행 조건 해석 필요',result_and_reversibility_unobserved:'결과·복원 가능성 근거 미확보',confirmation_flow_not_observed:'추가 확인 흐름 미관측',focus_and_activation_not_observed:'실제 포커스·활성화 경로 미관측',key_execution_not_observed:'실제 키 실행 미관측',label_does_not_determine_effect:'이름만으로 효과를 확정할 수 없음'};
 const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><title>v2.2 진단 결과</title><style>body{font:17px/1.7 system-ui;max-width:1100px;margin:36px auto;padding:0 24px}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:8px 14px}pre{white-space:pre-wrap;background:#f4f7fa;padding:16px}</style><h1>v2.2: v3 구현을 위한 근거 진단</h1><p>경로 ${records.length}개 · 대상 그룹 ${groups.length}개</p><p>확정 위험 등급과 아래 관측 진단은 별도다. 모르는 등급에 임의 값을 넣지 않고, 어떤 연결이 끊겼는지 기록했다.</p>${['binding_states','target_states','effect_states','handler_primary_reasons'].map(k=>'<h2>'+k+'</h2><pre>'+JSON.stringify(summary[k],null,2)+'</pre>').join('')}<h2>근거 공백</h2><table><tr><th>이유</th><th>경로</th><th>대상 그룹</th></tr>${gaps.map(g=>'<tr><td>'+(descriptions[g.reason]||g.reason)+'</td><td>'+g.records+'</td><td>'+g.action_groups+'</td></tr>').join('')}</table><p>이유별 중복 집계다. 대상 그룹은 사이트 내 의미 중복 검토 전이다.</p><h2>v3 작업량의 출발점</h2><pre>${JSON.stringify(priorities,null,2)}</pre></html>`;
 fs.writeFileSync(path.join(out,'public/diagnostics.html'),html);return summary;
}
module.exports={writeDiagnostics};
