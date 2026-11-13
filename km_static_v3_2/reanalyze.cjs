'use strict';
// Replays saved observations only. Never opens a browser or fetches a URL.
const fs=require('node:fs'),path=require('node:path');
const {annotate,buildRecords,actionsFrom,FIELDS,parseCSV,toCSV,hash}=require('./lib/core-v3.cjs');
const {handlerRows,controlRows}=require('./lib/diagnostics.cjs');
const {report}=require('./lib/report.cjs');const {writeDiagnostics}=require('./lib/diagnostic-report.cjs');
const {classifyAll,writeClassificationReport}=require('./lib/classification-report.cjs');
function replay(input,output){
 const src=path.resolve(input),out=path.resolve(output);if(out===src||out.startsWith(src+path.sep)||src.startsWith(out+path.sep))throw Error('Source and output must be separate');
 if(fs.existsSync(out)&&fs.readdirSync(out).length)throw Error('Output must be empty');
 const original=JSON.parse(fs.readFileSync(path.join(src,'run.json'),'utf8'));if(!original.completed)throw Error('Source run is incomplete');
 fs.cpSync(src,out,{recursive:true});const json=n=>JSON.parse(fs.readFileSync(path.join(out,n),'utf8')),write=(n,x)=>fs.writeFileSync(path.join(out,n),JSON.stringify(x,null,2)+'\n'),lines=n=>fs.readFileSync(path.join(out,n),'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse),jsonl=(n,x)=>fs.writeFileSync(path.join(out,n),x.map(r=>JSON.stringify(r)).join('\n')+'\n');
 const meta={...original,run_id:original.run_id+'-reanalysis-32',completed:false,analysis_mode:'saved-observations-no-new-navigation',analysis_started_at:new Date().toISOString(),source_run:src,source_run_sha256:hash(fs.readFileSync(path.join(src,'run.json'),'utf8')),source_records_sha256:hash(fs.readFileSync(path.join(src,'records.jsonl'),'utf8')),source_raw_hashes:{},config:{...original.config,version:'3.2.0'},source_hashes:{}};
 for(const folder of ['lib','browser','vendor/acorn'])for(const n of fs.readdirSync(path.join(__dirname,folder)))if(fs.statSync(path.join(__dirname,folder,n)).isFile())meta.source_hashes[folder+'/'+n]=hash(fs.readFileSync(path.join(__dirname,folder,n),'utf8'));
 for(const n of ['cli.cjs','reanalyze.cjs'])meta.source_hashes[n]=hash(fs.readFileSync(path.join(__dirname,n),'utf8'));write('run.json',meta);
 const coverage=parseCSV(fs.readFileSync(path.join(out,'coverage.csv'),'utf8')),oldRecords=lines('records.jsonl'),cache=new Map(),records=[],handlers=[],controls=[];
 const signals=lines('page_signals.jsonl');
 for(const row of coverage.filter(r=>r.status==='ready')){
  const raw=json(row.raw_ref);meta.source_raw_hashes[row.raw_ref]=hash(fs.readFileSync(path.join(src,row.raw_ref),'utf8'));annotate(raw);cache.set(row.raw_ref,raw);write(row.raw_ref,raw);
  const rs=buildRecords(raw,{status:'ready'},row.raw_ref,original.browser_version);records.push(...rs);row.records=rs.length;row.actions=new Set(rs.map(r=>r.action_id)).size;
  handlers.push(...handlerRows(raw,row.raw_ref));controls.push(...controlRows(raw,row.raw_ref));
  const hs=raw.frames.flatMap(f=>f.handlers||[]);for(const s of signals.filter(s=>s.page_id===row.page_id)){s.handlers_with_ast_keys=hs.filter(h=>h.analysis?.bindings?.length).length;s.uninterpreted_handlers=hs.filter(h=>!h.analysis?.bindings?.length).length;}
 }
 const oldHandlers=lines('handler_diagnostics.jsonl'),oldControls=lines('control_diagnostics.jsonl'),ids=new Set(coverage.filter(r=>r.status==='ready').map(r=>r.page_id));
 handlers.push(...oldHandlers.filter(r=>!ids.has(r.page_id)));controls.push(...oldControls.filter(r=>!ids.has(r.page_id)));
 jsonl('records.jsonl',records);fs.writeFileSync(path.join(out,'records.csv'),toCSV(records,FIELDS));fs.writeFileSync(path.join(out,'review.csv'),toCSV(records.filter(r=>r.review_priority==='higher'),FIELDS));
 fs.writeFileSync(path.join(out,'coverage.csv'),toCSV(coverage,Object.keys(coverage[0])));jsonl('page_signals.jsonl',signals);jsonl('handler_diagnostics.jsonl',handlers);jsonl('control_diagnostics.jsonl',controls);
 const actions=actionsFrom(records);write('actions.json',actions);fs.writeFileSync(path.join(out,'actions.csv'),toCSV(actions.map(a=>({...a,output_sequences:a.output_sequences.join(' | '),reach_paths:a.reach_paths.join(' | '),record_ids:a.record_ids.join(' | '),evidence_refs:a.evidence_refs.join(' | ')})),['action_id','site','page_type','action_name','action_label','output_sequences','reach_paths','record_ids','evidence_refs','danger_status']));
 report(out,{coverage,records,actions,attempts:lines('attempts.jsonl'),signals,config:meta.config,runId:meta.run_id,requestLog:lines('discovery_requests.jsonl')});
 writeDiagnostics(out,{coverage,records,handlerDiagnostics:handlers,controlDiagnostics:controls,telemetry:lines('page_telemetry.jsonl')});
 const classes=classifyAll(records,ref=>cache.get(ref)||json(ref));writeClassificationReport(out,classes,{source:'saved-observations-inventory-rebuilt'});
 const sourceCache=new Map();const signature=(r,isOld)=>{let offset=null;if(r.binding_basis==='handler-ast'){const [file,ptr]=r.evidence_ref.split('#/');if(isOld&&!sourceCache.has(file))sourceCache.set(file,JSON.parse(fs.readFileSync(path.join(src,file),'utf8')));let item=isOld?sourceCache.get(file):cache.get(file);for(const k of ptr.split('/'))item=item?.[k];offset=item?.offset??null;}return JSON.stringify([r.page_id,r.binding_basis,r.output_sequence,r.evidence_ref.split('/analysis/')[0],offset]);},before=new Set(oldRecords.map(r=>signature(r,true))),after=new Set(records.map(r=>signature(r,false)));
 const added=records.filter(r=>!before.has(signature(r,false))),removed=oldRecords.filter(r=>!after.has(signature(r,true)));
 const diff={source_run:src,new_navigation:false,same_ready_pages:ids.size,old_records:oldRecords.length,new_records:records.length,old_handler_paths:oldRecords.filter(r=>r.binding_basis==='handler-ast').length,new_handler_paths:records.filter(r=>r.binding_basis==='handler-ast').length,added_paths:added.length,removed_paths:removed.length,added_keys:added.reduce((a,r)=>(a[r.output_sequence]=(a[r.output_sequence]||0)+1,a),{}),note:'Same saved DOM and handler source; no new sites or runtime actions. Signature compares page, basis, sequence, handler owner and source branch offset, not generated binding index.'};
 write('comparison.json',diff);jsonl('added_paths.jsonl',added);jsonl('removed_paths.jsonl',removed);
 fs.writeFileSync(path.join(out,'static_actions.csv'),toCSV(records.map(r=>{const c=classes.find(x=>x.record_id===r.record_id);return {site:r.site,page_type:r.page_type,output_sequence:r.output_sequence,action_name:r.action_name,binding_basis:r.binding_basis,binding_state:r.binding_state,action_family:c.action_family,operations:JSON.stringify(c.operation_evidence||[]),consequence_estimate:c.proposed_consequence_tier,confirmation_estimate:c.proposed_confirmation_tier,evidence_ref:r.evidence_ref};}),['site','page_type','output_sequence','action_name','binding_basis','binding_state','action_family','operations','consequence_estimate','confirmation_estimate','evidence_ref']));
 meta.completed=true;meta.analysis_finished_at=new Date().toISOString();write('run.json',meta);return diff;
}
if(require.main===module){const [src,out]=process.argv.slice(2);if(!src||!out)throw Error('Usage: node reanalyze.cjs SOURCE_RUN NEW_OUTPUT');console.log(JSON.stringify(replay(src,out),null,2));}module.exports={replay};
