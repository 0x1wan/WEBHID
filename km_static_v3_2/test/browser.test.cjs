'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const {parseCSV,toCSV}=require('../lib/legacy.cjs');
let playwright;try{playwright=require(process.env.WEBHID_NODE_MODULES?path.join(process.env.WEBHID_NODE_MODULES,'playwright'):'playwright');}catch{}
test('CLI discovers views, replaces a login product, scans real scripts and docs without effects',{skip:!playwright,timeout:90000},async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'webhid-v2-test-'));let mutations=0,server,requestCount=0;
 const text='<p>Public shopping page showing products, product details, shopping cart and support information for customers.</p>';
 server=http.createServer((req,res)=>{
  requestCount++;
  if(req.method!=='GET'||/commit/.test(req.url)){mutations++;res.writeHead(400);res.end('Unexpected action');return;}
  res.setHeader('Content-Type','text/html;charset=utf-8');
  const main='<h1>Fixture shop</h1><a href="/product/a">A product</a><a href="/product/b">B product</a><a href="/cart">Cart</a><a href="/keyboard-shortcuts">Keyboard shortcuts</a>';
  if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end('window.Mousetrap={bind:function(){}};Mousetrap.bind("ctrl+enter",function(){sendMessage()});window.effects=0;document.addEventListener("keydown",function(e){const KEY="Escape";if(e.key===KEY)closeDialog()});document.querySelector("#buy")?.addEventListener("click",function(e){if(e.key==="Delete")window.effects++;fetch("/commit")});');return;}
  if(req.url==='/product/a'){res.end('<title>Sign in</title><h1>Sign in</h1>'+text+'<input type="password">');return;}
  if(req.url==='/product/b'){res.end('<title>Fixture product</title><h1>A sufficiently named product</h1>'+text+'<form action="/commit" method="post"><input required><button id="buy">Buy now</button></form><script src="/app.js"></script><script>Object.defineProperty(document.getElementById("buy"),"__reactProps$fixture",{value:{onClick:function(){confirm("Continue?")}}})</script>');return;}
  if(req.url==='/cart'){res.end('<title>Shopping cart</title><h1>Your cart is empty</h1>'+text+'<button id="clear" disabled>Delete</button>');return;}
  if(req.url==='/keyboard-shortcuts'){res.end('<title>Keyboard shortcuts</title><h1>Keyboard shortcuts</h1>'+text+'<table><tr><td>Ctrl+Enter</td><td>Send message</td></tr></table>');return;}
  res.end('<title>Fixture shop</title>'+main+text+'<script src="/app.js"></script>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const corpus=path.join(root,'sites.csv'),seeds=path.join(root,'seeds.csv'),out=path.join(root,'out');
 fs.writeFileSync(corpus,toCSV([{site:'127.0.0.1',rank:'1',category:'commerce',entry_url:origin+'/',shopping_url:''}],['site','rank','category','entry_url','shopping_url']));fs.writeFileSync(seeds,'site,page_type,url\n');
 try{
  const args=[path.join(__dirname,'../cli.cjs'),'--corpus',corpus,'--seeds',seeds,'--output',out,'--local-test','--no-headed-retry','--workers','1','--settle-max-ms','1500','--nav-timeout-ms','4000'];if(process.env.WEBHID_NODE_MODULES)args.push('--module-dir',process.env.WEBHID_NODE_MODULES);
  const child=spawn(process.execPath,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);const code=await new Promise(resolve=>child.on('exit',resolve));assert.equal(code,0,output);
  const cov=parseCSV(fs.readFileSync(path.join(out,'coverage.csv'),'utf8'));assert.equal(cov.filter(r=>r.page_type!=='docs'&&r.status==='ready').length,3,output);assert.equal(cov.find(r=>r.page_type==='product').final_url,origin+'/product/b');assert(cov.some(r=>r.page_type==='docs'&&r.status==='ready'));
  const records=fs.readFileSync(path.join(out,'records.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert(records.some(r=>r.evidence_source==='static-bundle'));assert(records.some(r=>r.binding_basis==='documented-shortcut'));assert(records.every(r=>r.is_danger_cell===null&&r.consequence_tier==='unknown'));
  const product=records.filter(r=>r.page_type==='product'&&r.action_name==='Buy now');assert.equal(new Set(product.map(r=>r.action_id)).size,1);assert.equal(mutations,0);
  assert(product.some(r=>r.static_effect_signals.includes('network_call_syntax')),'Click handler effects should be linked syntactically');
  assert(!records.some(r=>r.output_sequence==='Delete'),'Click listeners must not create keyboard inventory rows');
  const diagnostic=JSON.parse(fs.readFileSync(path.join(out,'diagnostics_summary.json'),'utf8'));assert.equal(diagnostic.record_count,records.length);assert(diagnostic.evidence_gaps.length>0);
  const classification=JSON.parse(fs.readFileSync(path.join(out,'classification_summary.json'),'utf8'));assert.equal(classification.record_count,records.length);assert.equal(classification.confirmed_danger_cells,null);
  const requestsBeforeReplay=requestCount,sourceRunBefore=fs.readFileSync(path.join(out,'run.json'),'utf8');
  const replayed=path.join(root,'replayed'),diff=require('../reanalyze.cjs').replay(out,replayed);
  assert.equal(diff.new_navigation,false);assert.equal(diff.removed_paths,0);assert.equal(requestCount,requestsBeforeReplay);assert.equal(fs.readFileSync(path.join(out,'run.json'),'utf8'),sourceRunBefore);
  const raw=JSON.parse(fs.readFileSync(path.join(out,cov.find(r=>r.page_type==='product').raw_ref),'utf8'));assert(raw.cdp_crosscheck.some(t=>t.target==='#buy'&&t.listeners.some(l=>l.type==='click')));
  assert(raw.frames[0].handlers.some(h=>h.listener_kind==='react-dom-prop'&&h.type==='click'));
  assert(product.some(r=>r.static_effect_signals.includes('confirmation_call_syntax')));
  const primaries=fs.readFileSync(path.join(out,'page_telemetry.jsonl'),'utf8').trim().split('\n').map(JSON.parse).filter(t=>['main','product','cart'].includes(t.page_type));assert.equal(new Set(primaries.map(t=>t.session.id)).size,1,'Same-site normal context must be reused');
  for(const r of records){const [file,pointer]=r.evidence_ref.split('#');let item=JSON.parse(fs.readFileSync(path.join(out,file),'utf8'));for(const part of pointer.slice(1).split('/'))item=item[part];assert(item);}
  const publicText=fs.readFileSync(path.join(out,'public/aggregate.json'),'utf8')+fs.readFileSync(path.join(out,'public/report.html'),'utf8');assert(!publicText.includes('127.0.0.1'));assert(!publicText.includes(origin));assert(!publicText.includes('Control+Enter'));
  assert(JSON.parse(fs.readFileSync(path.join(out,'run.json'),'utf8')).completed);
  const findings=require('../analyze-run.cjs').analyzeRun(out);assert.equal(Object.values(findings.callback_availability).reduce((n,x)=>n+x.records,0),records.length);assert(findings.callback_availability.parsed_function_body.records>=product.length);assert(fs.existsSync(path.join(out,'handler_source_patterns.csv')));
  const resumed=path.join(root,'resumed');const resumeArgs=[...args];resumeArgs[resumeArgs.indexOf('--output')+1]=resumed;resumeArgs.push('--resume-from',out);
  const second=spawn(process.execPath,resumeArgs,{windowsHide:true,stdio:['ignore','pipe','pipe']});let resumeLog='';second.stdout.on('data',d=>resumeLog+=d);second.stderr.on('data',d=>resumeLog+=d);assert.equal(await new Promise(resolve=>second.on('exit',resolve)),0,resumeLog);
  const before=JSON.parse(fs.readFileSync(path.join(out,'summary.json'),'utf8')),after=JSON.parse(fs.readFileSync(path.join(resumed,'summary.json'),'utf8'));
  assert.equal(after.record_count,before.record_count);assert.equal(after.completed_core_slots,3);assert.equal(after.navigation_attempts,before.navigation_attempts);assert.equal(after.supplemental_document_pages,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
