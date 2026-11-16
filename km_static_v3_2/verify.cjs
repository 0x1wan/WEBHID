'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {parseCSV,hash}=require('./lib/legacy.cjs');
const root=path.resolve(process.argv[2]||'');if(!process.argv[2])throw new Error('Usage: node verify.cjs OUTPUT_RUN');
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
const meta=read('run.json'),summary=read('summary.json'),coverage=parseCSV(fs.readFileSync(path.join(root,'coverage.csv'),'utf8'));
assert(meta.completed,'Run is incomplete');
const records=fs.readFileSync(path.join(root,'records.jsonl'),'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const core=coverage.filter(r=>['main','product','cart'].includes(r.page_type));
assert.equal(new Set(core.map(r=>r.site+'|'+r.page_type)).size,core.length,'Duplicate core slot');assert.equal(core.length,summary.site_count*3);
assert.equal(new Set(records.map(r=>r.record_id)).size,records.length,'Duplicate record id');
const ready=new Set(coverage.filter(r=>r.status==='ready').map(r=>r.raw_ref)),cache=new Map();
for(const r of records){
 const [file,pointer]=r.evidence_ref.split('#');assert(ready.has(file),'Record from non-ready page');
 if(!cache.has(file))cache.set(file,read(file));let item=cache.get(file);
 for(const key of pointer.slice(1).split('/'))item=item[key.replaceAll('~1','/').replaceAll('~0','~')];assert.notEqual(item,undefined,'Broken evidence pointer');
 assert.equal(r.reachability,'unknown');assert.equal(r.consequence_tier,'unknown');assert.equal(r.confirmation_tier,'unknown');assert.equal(r.danger_status,'unresolved');assert.equal(r.is_danger_cell,null);assert.equal(r.tier2_verified,false);assert.equal(r.physical_trigger_key,null);
 for(const field of ['binding_state','target_state','effect_state','confirmation_state','next_step'])assert(r[field]&&r[field]!=='unknown','Missing diagnostic dimension: '+field);
 assert(Array.isArray(r.evidence_gaps)&&r.evidence_gaps.length>0);
}
assert.equal(records.length,summary.record_count);assert.equal(new Set(records.map(r=>r.action_id)).size,summary.action_count);
const classes=fs.readFileSync(path.join(root,'classifications.jsonl'),'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse),classification=read('classification_summary.json'),groups=read('classification_groups.json');
assert.equal(classes.length,records.length);assert.equal(classification.record_count,records.length);assert.equal(groups.length,summary.action_count);assert.equal(classification.confirmed_danger_cells,null);
const ids=new Set(records.map(r=>r.record_id));assert.equal(new Set(classes.map(r=>r.record_id)).size,records.length);
for(const row of classes){assert(ids.has(row.record_id));assert(Array.isArray(row.evidence));if(row.proposed_consequence_tier!=='unknown')assert(row.evidence.length>0,'Proposed grade lacks evidence');for(const ev of row.evidence){if(!ev.evidence_ref)continue;const [file,pointer]=ev.evidence_ref.split('#');let value=read(file);if(pointer)for(const key of pointer.replace(/^\//,'').split('/'))value=value[key.replaceAll('~1','/').replaceAll('~0','~')];assert.notEqual(value,undefined,'Broken classification evidence');}}
assert.equal(Object.values(classification.record_states).reduce((a,n)=>a+n,0),records.length);
const diagnostics=read('diagnostics_summary.json');assert.equal(diagnostics.record_count,records.length);
assert.equal(Object.values(diagnostics.binding_states).reduce((a,n)=>a+n,0),records.length);
const publicText=fs.readdirSync(path.join(root,'public')).map(name=>fs.readFileSync(path.join(root,'public',name),'utf8')).join('\n');
for(const domain of new Set(coverage.map(r=>r.site)))assert(!publicText.includes(domain),'Public output contains a corpus domain');
assert(!publicText.includes('evidence_ref'));assert(!publicText.includes('output_sequence'));assert(!publicText.includes('action_name'));
assert.equal(summary.confirmed_danger_prevalence,null);
const previous=meta.resumed_from?read('previous_run.json'):null;
const sourceDiff=[];for(const [name,sha]of Object.entries(meta.source_hashes))if(hash(fs.readFileSync(path.join(__dirname,name),'utf8'))!==sha)sourceDiff.push(name);
assert.equal(sourceDiff.length,0,'Delivered analysis code differs from current run: '+sourceDiff.join(', '));
if(fs.existsSync(path.join(root,'learning_manifest.json'))){const learning=read('learning_manifest.json');assert.equal(learning.analyzer_sha256,hash(fs.readFileSync(path.join(__dirname,'analyze-run.cjs'),'utf8')));const findings=read('v3_findings.json');assert.equal(Object.values(findings.callback_availability).reduce((n,x)=>n+x.records,0),records.length);}
console.log(JSON.stringify({passed:true,core_slots:core.length,records:records.length,action_groups:summary.action_count,all_evidence_resolves:true,ready_only:true,unverified_states_preserved:true,public_mapping_check:true,source_hashes_match:true,resumed:!!previous},null,2));
