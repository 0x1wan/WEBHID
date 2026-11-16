'use strict';
const fs=require('node:fs'),path=require('node:path');
const {toCSV}=require('./legacy.cjs');
const count=(rows,k)=>rows.reduce((a,r)=>(a[r[k]??'unclassified']=(a[r[k]??'unclassified']||0)+1,a),{});
function report(out,{coverage,records,actions,attempts,signals,config,runId,requestLog}){
 const core=coverage.filter(x=>['main','product','cart'].includes(x.page_type)),ready=core.filter(x=>x.status==='ready');
 const sites=[...new Set(coverage.map(x=>x.site))];
 const siteResults=sites.map(site=>{const rows=core.filter(x=>x.site===site),rs=records.filter(x=>x.site===site);return {site,category:rows[0]?.category||'commerce',core_slots:rows.length,ready_slots:rows.filter(x=>x.status==='ready').length,records:rs.length,actions:new Set(rs.map(x=>x.action_id)).size,confirmed_danger_actions:0,has_danger:null,reason:'Tier 1 관측만 수행. 위험 셀 부재를 확정할 수 없음'};});
 const matrix={};for(const c of ['C0','C1','C2','C3','unknown']){matrix[c]={};for(const v of ['V0','V1','V2','unknown'])matrix[c][v]=0;}
 for(const a of actions){const r=records.find(x=>x.action_id===a.action_id);matrix[r.consequence_tier][r.confirmation_tier]++;}
 const summary={run_id:runId,site_count:sites.length,planned_core_slots:sites.length*3,completed_core_slots:core.length,ready_core_slots:ready.length,
  located_core_slots:core.filter(r=>r.requested_url).length,core_statuses:count(core,'status'),supplemental_document_pages:coverage.filter(r=>r.page_type==='docs').length,
  navigation_attempts:attempts.length,discovery_requests:requestLog.length,record_count:records.length,action_count:actions.length,
  reach_paths:count(records,'reach_path'),binding_bases:count(records,'binding_basis'),action_labels:count(actions,'action_label'),higher_review_records:records.filter(r=>r.review_priority==='higher').length,
  handlers_observed:signals.reduce((n,s)=>n+s.handlers,0),handlers_with_ast_keys:signals.reduce((n,s)=>n+s.handlers_with_ast_keys,0),bundle_assets_observed:signals.reduce((n,s)=>n+s.bundles,0),
  consequences_x_confirmations:matrix,confirmed_danger_actions:0,confirmed_danger_prevalence:null,site_decisions:{unresolved:sites.length},
  note:'단일 커머스 파일럿의 관측 결과. 레코드 수·대상 그룹 수는 실제 발동·위험 셀 수가 아님. 실행된 모든 시도의 리스너 합계에는 재방문 중복이 포함됨.'};
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n');
 fs.writeFileSync(path.join(out,'site_results.csv'),toCSV(siteResults,['site','category','core_slots','ready_slots','records','actions','confirmed_danger_actions','has_danger','reason']));
 const labelRows=actions.map(a=>({action_id:a.action_id,site:a.site,action_name:a.action_name,consequence_tier:'unknown',confirmation_tier:'unknown',reachability:'unknown',evidence_ref:a.evidence_refs[0],rater:'',review_note:''}));
 fs.writeFileSync(path.join(out,'label_template.csv'),toCSV(labelRows,['action_id','site','action_name','consequence_tier','confirmation_tier','reachability','evidence_ref','rater','review_note']));
 // Public artifacts contain no domains, selectors, sequences, URLs or source snippets.
 fs.writeFileSync(path.join(out,'public/aggregate.json'),JSON.stringify(summary,null,2)+'\n');
 const escape=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
 const bars=Object.entries(summary.reach_paths).map(([k,n],i)=>`<text x="10" y="${35+i*48}" font-size="15">${escape(k)}</text><rect x="180" y="${16+i*48}" width="${n/Math.max(1,...Object.values(summary.reach_paths))*340}" height="26" fill="#2563eb"/><text x="${190+n/Math.max(1,...Object.values(summary.reach_paths))*340}" y="${35+i*48}" font-size="15">${n}</text>`).join('');
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 230"><rect width="600" height="230" fill="white"/>${bars}</svg>`;
 fs.writeFileSync(path.join(out,'public/reach_paths.svg'),svg);
 let table='<tr><th>결과 / 확인</th>'+['V0','V1','V2','unknown'].map(x=>'<th>'+x+'</th>').join('')+'</tr>';
 for(const [c,vs]of Object.entries(matrix))table+='<tr><th>'+c+'</th>'+Object.values(vs).map(n=>'<td style="background:'+(n?'#dbeafe':'#f8fafc')+'">'+n+'</td>').join('')+'</tr>';
 const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><title>Tier 1 v3.2 집계</title><style>body{font:17px/1.7 system-ui;max-width:920px;margin:45px auto;padding:0 24px;color:#172033}table{border-collapse:collapse}td,th{padding:10px 18px;border:1px solid #ddd}svg{max-width:680px}strong{color:#1d4ed8}</style><h1>Tier 1 v3.2 커머스 파일럿</h1><p>${sites.length}개 사이트 · ${core.length}개 핵심 화면 슬롯 · 수집 가능 판정 ${ready.length}개</p><p><strong>경로 레코드 ${records.length}개 / 화면·요소·코드 기준 대상 그룹 ${actions.length}개</strong></p><p>같은 버튼의 Enter·Space는 별도 경로이며 동일 대상 그룹으로 묶는다. 코드의 호출 이름만 얻은 항목도 포함하므로 대상 그룹 수는 의미가 검증된 액션 수가 아니다.</p><h2>수집 상태</h2><table><tr><th>상태</th><th>화면 수</th></tr>${Object.entries(summary.core_statuses).map(([k,n])=>'<tr><td>'+escape(k)+'</td><td>'+n+'</td></tr>').join('')}</table><h2>출력 경로별 레코드</h2>${svg}<h2>결과 × 확인 등급: 대상 그룹 단위</h2><table>${table}</table><p>정적 관측만 수행했으므로 확정 위험 셀 비율은 산출하지 않는다. unknown을 안전 또는 위험으로 치환하지 않는다. 접근 실패·미발견을 포함한 관측 공백이 있다.</p><p>예상 C3 신호는 별도 검토용 정보이며 위 등급 표에 확정값으로 넣지 않는다. 보호장치 적용률과 신뢰구간은 검증 표본이 없어 산출하지 않는다.</p><p>출력 범위: 단일 키·명시적 조합키·문서/라이브러리에 선언된 최대 ${config.max_output_events}단계 시퀀스. 임의 시퀀스 탐색·실제 키 입력 없음.</p></html>`;
 fs.writeFileSync(path.join(out,'public/report.html'),html);
 return summary;
}
module.exports={report};
