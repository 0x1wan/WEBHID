'use strict';
const fs=require('node:fs'),path=require('node:path');const {hash}=require('./lib/legacy.cjs');const {classifyAll,writeClassificationReport}=require('./lib/classification-report.cjs');
const [input,output]=process.argv.slice(2);if(!input||!output)throw new Error('Usage: node classify-existing.cjs INPUT_RUN NEW_OUTPUT');const src=path.resolve(input),out=path.resolve(output);
if(fs.existsSync(out)&&fs.readdirSync(out).length)throw new Error('Output must be empty');fs.mkdirSync(out,{recursive:true});const cache=new Map();
const records=fs.readFileSync(path.join(src,'records.jsonl'),'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const read=name=>{if(!cache.has(name))cache.set(name,JSON.parse(fs.readFileSync(path.join(src,name),'utf8')));return cache.get(name);};
const rows=classifyAll(records,read);const summary=writeClassificationReport(out,rows,{source:'saved-observations'});
fs.writeFileSync(path.join(out,'classification_run.json'),JSON.stringify({source_run:src,source_run_sha256:hash(fs.readFileSync(path.join(src,'run.json'),'utf8')),source_records_sha256:hash(fs.readFileSync(path.join(src,'records.jsonl'),'utf8')),rule_sources:Object.fromEntries(['classifier.cjs','semantic-evidence.cjs','classification-report.cjs'].map(n=>[n,hash(fs.readFileSync(path.join(__dirname,'lib',n),'utf8'))])),peer_commit:'5c6a6a09f0211872fe6e2e2730f7d8c1e34ad8a5',risk_records_modified:false},null,2)+'\n');console.log(JSON.stringify(summary,null,2));
