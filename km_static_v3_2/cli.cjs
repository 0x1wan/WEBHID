#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {parseCSV,toCSV,hash,classifyPage,annotate,buildRecords,actionsFrom,FIELDS}=require('./lib/core-v3.cjs');
const {allowed,canonical,candidates,parseSitemap}=require('./lib/discovery.cjs');
const {analyze}=require('./lib/ast.cjs');
const {snapshotFrame}=require('./browser/snapshot.cjs');
const {report}=require('./lib/report.cjs');
const {handlerRows,controlRows}=require('./lib/diagnostics.cjs');
const {writeDiagnostics}=require('./lib/diagnostic-report.cjs');
const {crosscheck}=require('./browser/cdp.cjs');
const {attachSiteSession,getHeaded,closeSiteSession}=require('./lib/sessions.cjs');
const {classifyAll,writeClassificationReport}=require('./lib/classification-report.cjs');
const args=process.argv.slice(2);
function option(k,d){const i=args.indexOf(k);if(i<0)return d;if(!args[i+1]||args[i+1].startsWith('--'))throw new Error('Missing '+k);return args[i+1];}
function number(k,d,min,max){const n=Number(option(k,d));if(!Number.isFinite(n)||n<min||n>max)throw new Error('Invalid '+k);return n;}
const kst=()=>new Date(Date.now()+32400000).toISOString().replace('Z','+09:00');
const runId=kst().replace(/\D/g,'').slice(0,14);
const out=path.resolve(option('--output',path.join(__dirname,'data',runId)));
const config={version:'3.2.0',sites:path.resolve(option('--corpus',path.join(__dirname,'config/sites.csv'))),seeds:path.resolve(option('--seeds',path.join(__dirname,'config/seed-pages.csv'))),profiles:path.resolve(option('--profiles',path.join(__dirname,'config/profiles.csv'))),
 filters:option('--sites','').split(',').filter(Boolean),headless:!args.includes('--headed'),headed_retry:!args.includes('--no-headed-retry'),locale:'ko-KR',country:'KR',timezone:'Asia/Seoul',
 workers:number('--workers',2,1,4),nav_timeout_ms:number('--nav-timeout-ms',25000,1000,90000),settle_max_ms:number('--settle-max-ms',10000,1000,20000),control_sample:number('--control-sample',3,0,20),
 max_candidates:number('--max-candidates',3,1,8),max_intermediates:number('--max-intermediates',2,0,5),max_docs:2,max_sitemap_requests:3,
 max_frames:16,max_bundles:14,max_bundle_bytes:2500000,max_bundle_total_bytes:15000000,max_output_events:3,viewport:{width:1280,height:720},
 module_dir:option('--module-dir',process.env.WEBHID_NODE_MODULES||''),local_test:args.includes('--local-test'),auth_manifest:option('--auth-manifest',''),resume_from:option('--resume-from','')};
const coverage=[],attempts=[],signals=[],allRecords=[],requestLog=[];
const handlerDiagnostics=[],controlDiagnostics=[],telemetry=[];let controlSites=new Set(),siteProfiles=new Map();const observationCache=new Map();
const coverageFields=['site','rank','category','page_type','status','reason','requested_url','final_url','attempt_count','records','actions','page_id','raw_ref','snapshot_ref','discovery_source'];
let browser,headedPromise;const bundleCache=new Map();
function writeJSON(name,x){fs.mkdirSync(path.dirname(path.join(out,name)),{recursive:true});fs.writeFileSync(path.join(out,name),JSON.stringify(x,null,2)+'\n');}
function csv(name,rows,fields){fs.writeFileSync(path.join(out,name),toCSV(rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v&&typeof v==='object'?JSON.stringify(v):v]))),fields));}
function flush(){csv('coverage.csv',coverage,coverageFields);csv('records.csv',allRecords,FIELDS);fs.writeFileSync(path.join(out,'records.jsonl'),allRecords.map(x=>JSON.stringify(x)).join('\n')+(allRecords.length?'\n':''));csv('review.csv',allRecords.filter(x=>x.review_priority==='higher'),FIELDS);
 fs.writeFileSync(path.join(out,'attempts.jsonl'),attempts.map(x=>JSON.stringify(x)).join('\n')+'\n');fs.writeFileSync(path.join(out,'page_signals.jsonl'),signals.map(x=>JSON.stringify(x)).join('\n')+'\n');
 fs.writeFileSync(path.join(out,'discovery_requests.jsonl'),requestLog.map(x=>JSON.stringify(x)).join('\n')+'\n');
 const actions=actionsFrom(allRecords);writeJSON('actions.json',actions);csv('actions.csv',actions.map(a=>({...a,output_sequences:a.output_sequences.join(' | '),reach_paths:a.reach_paths.join(' | '),record_ids:a.record_ids.join(' | '),evidence_refs:a.evidence_refs.join(' | ')})),['action_id','site','page_type','action_name','action_label','output_sequences','reach_paths','record_ids','evidence_refs','danger_status']);
 report(out,{coverage,records:allRecords,actions,attempts,signals,config,runId,requestLog});
 writeDiagnostics(out,{coverage,records:allRecords,handlerDiagnostics,controlDiagnostics,telemetry});
 const classifications=classifyAll(allRecords,ref=>{if(!observationCache.has(ref))observationCache.set(ref,JSON.parse(fs.readFileSync(path.join(out,ref),'utf8')));return observationCache.get(ref);});
 writeClassificationReport(out,classifications);}
async function bounded(promise,ms){let t;try{return await Promise.race([promise,new Promise((_,reject)=>{t=setTimeout(()=>reject(new Error('inspection-timeout')),ms);})]);}finally{clearTimeout(t);}}
async function settle(page,type){
 const start=Date.now();let last='',stable=0,polls=0;
 try{await page.waitForFunction(()=>document.body&&(document.body.innerText.length>80||document.querySelector('iframe,[role="dialog"],input[type="password"]')),{},{timeout:Math.min(config.settle_max_ms,4000)});}catch{}
 while(Date.now()-start<config.settle_max_ms){
  let sig='',contentReady=false;try{const s=await bounded(page.evaluate(()=>{const text=document.body?.innerText||'',sk=Array.from(document.querySelectorAll('[class*="skeleton" i],[class*="shimmer" i],[class*="placeholder" i]')).slice(0,500).filter(x=>{const r=x.getBoundingClientRect();return r.width>30&&r.height>20}).length;return {signature:[document.readyState,text.length,document.querySelectorAll('button,input,a[href]').length,window.__tier1CollectorV1?.records.length||0,sk].join(':'),skeletons:sk,prices:/[$₩€£¥₹]\s*\d/.test(text)||(text.match(/\b\d{1,3}(?:,\d{3})+\b/g)||[]).length>=3};}),2000);sig=s.signature;contentReady=type==='cart'||s.skeletons<8||s.prices;}catch{break;}
  polls++;stable=sig===last?stable+1:0;last=sig;if(stable>=2&&contentReady&&Date.now()-start>=1500)return {stable:true,content_ready:true,polls,elapsed_ms:Date.now()-start};
  await page.waitForTimeout(450);
 }
 return {stable:false,content_ready:false,polls,elapsed_ms:Date.now()-start};
}
async function capture(page){
 const frames=[],skipped=[];
 for(const frame of page.frames()){
  let visible=true;
  if(frame!==page.mainFrame())try{const h=await frame.frameElement(),box=await h.boundingBox();visible=!!box&&box.width>5&&box.height>5;await h.dispose();}catch{visible=false;}
  if(!visible||frames.length>=config.max_frames){skipped.push({url:frame.url(),reason:!visible?'hidden-or-detached':'frame-limit'});continue;}
  try{frames.push({frame_url:frame.url(),is_top:frame===page.mainFrame(),visible,...await bounded(frame.evaluate(snapshotFrame),7000)});}catch(e){
   skipped.push({url:frame.url(),reason:e.message.slice(0,1500)});
   if(frame===page.mainFrame())try{const dom=await bounded(frame.evaluate(()=>({url:location.href,title:document.title||'',body_text:(document.body?.innerText||'').slice(0,60000),controls:[],forms:[],headings:[],overlays:[],scripts:[],links:[],fallback_snapshot:true})),2000);frames.push({frame_url:frame.url(),is_top:true,visible,dom,handlers:[]});}catch{}
  }
 }
 return {frames,frames_skipped:skipped};
}
async function observe(context,site,type,url,source,mode='headless'){
 const page=await context.newPage(),id=hash([runId,site.site,type,url,attempts.length,mode]).slice(0,20),rawRef=`raw/${id}.json`,png=`snapshots/${id}.png`;
 let http=null,error='',totalBytes=0;const bundles=[],responses=[],bundleSkipped=[],pageErrors=[],network=[];
 const beforeCookies=(await context.cookies()).length;
 page.on('dialog',d=>d.dismiss().catch(()=>{}));page.on('pageerror',e=>{if(pageErrors.length<10)pageErrors.push(e.message.slice(0,250));});
 page.on('response',r=>{
  if(r.request().isNavigationRequest()&&r.frame()===page.mainFrame())http=r.status();
  if(network.length<250&&(r.status()>=400||['document','fetch','xhr'].includes(r.request().resourceType())))network.push({url:r.url(),status:r.status(),resource_type:r.request().resourceType(),method:r.request().method(),retry_after:r.headers()['retry-after']||'',server:r.headers().server||''});
  if(r.request().resourceType()==='script'){if(responses.length<100)responses.push(r);else bundleSkipped.push({url:r.url(),reason:'response-metadata-limit'});}
 });
 const observedAt=kst();let observation,status;
 try{
  try{await page.goto(url,{waitUntil:'domcontentloaded',timeout:config.nav_timeout_ms});}catch(e){error=e.message.split('\n')[0];}
  const wait=await settle(page,type);let captured=await capture(page);
  observation={run_id:runId,page_id:id,site:site.site,category:site.category||'commerce',page_type:type,requested_url:url,final_url:page.url(),http_status:http,error,observed_at:observedAt,auth_mode:context.__authMode||'logged-out',wait,...captured};
  const initial=classifyPage(observation,{site:site.site,page_type:type});
  let screenshotError='';try{await page.screenshot({path:path.join(out,png),timeout:7000});}catch(e){screenshotError=e.message.split('\n')[0];}
  await page.waitForTimeout(650);captured=await capture(page);Object.assign(observation,captured,{final_url:page.url(),http_status:http});
  status=classifyPage(observation,{site:site.site,page_type:type});
  if(status.status==='ready'&&!['ready','partial_content','content_unavailable'].includes(initial.status))status={status:'review_required',reason:'수집 도중 화면 상태 변경: '+initial.status+' → ready'};
  // Final screen evidence must correspond to the final DOM, not the first load.
  try{await page.screenshot({path:path.join(out,png),timeout:7000});}catch(e){screenshotError=e.message.split('\n')[0];}
  try{const last=await bounded(page.mainFrame().evaluate(snapshotFrame),7000);const i=observation.frames.findIndex(f=>f.is_top);if(i>=0)observation.frames[i]={...observation.frames[i],...last};observation.final_url=page.url();observation.http_status=http;const after=classifyPage(observation,{site:site.site,page_type:type});if(after.status!=='ready')status=after;}catch(e){if(status.status==='ready')status={status:'review_required',reason:'최종 주 프레임 확인 실패'};}
  if(screenshotError&&status.status==='ready')status={status:'review_required',reason:'스크린샷 저장 실패'};
  const priority=r=>{try{const u=new URL(r.url());return (/google-analytics|googletag|doubleclick|facebook|clarity|hotjar|criteo/.test(u.hostname)?-10:0)+(allowed(r.url(),site.site,config.local_test)?5:0)+(/app|main|chunk|webpack|bundle|runtime/.test(u.pathname)?2:0);}catch{return -20;}};
  for(const r of responses.sort((a,b)=>priority(b)-priority(a))){
   if(bundles.length>=config.max_bundles){bundleSkipped.push({url:r.url(),reason:'script-count-limit'});continue;}
   try{const length=Number(r.headers()['content-length']||0);if(length>config.max_bundle_bytes){bundleSkipped.push({url:r.url(),reason:'script-size-limit'});continue;}
    const buf=await bounded(r.body(),5000);if(buf.length>config.max_bundle_bytes||totalBytes+buf.length>config.max_bundle_total_bytes){bundleSkipped.push({url:r.url(),reason:'script-total-size-limit'});continue;}totalBytes+=buf.length;
    const sha=hash(buf.toString('utf8')),filename=`bundles/${sha}.js`;if(!fs.existsSync(path.join(out,filename)))fs.writeFileSync(path.join(out,filename),buf);
    bundles.push({url:r.url(),sha256:sha,source_ref:filename,bytes:buf.length,selection_priority:priority(r)});
   }catch(e){bundleSkipped.push({url:r.url(),reason:e.message.slice(0,300)});}
  }
  annotate(observation);
  for(const frame of observation.frames)for(const script of frame.dom?.scripts||[]){
   if(script.src||!script.inline||script.type&&!/javascript|module|ecmascript/i.test(script.type))continue;
   if(bundles.length>=config.max_bundles){bundleSkipped.push({url:'inline:'+script.index,reason:'script-count-limit'});continue;}
   const sha=hash(script.inline),filename=`bundles/${sha}.js`;if(!fs.existsSync(path.join(out,filename)))fs.writeFileSync(path.join(out,filename),script.inline);
   bundles.push({url:frame.frame_url+'#inline-'+script.index,sha256:sha,source_ref:filename,bytes:Buffer.byteLength(script.inline),truncated:script.inline_truncated});
  }
  for(const b of bundles){if(!bundleCache.has(b.sha256))bundleCache.set(b.sha256,analyze(fs.readFileSync(path.join(out,b.source_ref),'utf8')));b.analysis=bundleCache.get(b.sha256);}
  observation.bundles=bundles;observation.bundle_skipped=bundleSkipped;observation.screen_status=status;observation.initial_screen_status=initial;observation.page_errors=pageErrors;
  observation.cdp_crosscheck=await bounded(crosscheck(context,page),10000).catch(e=>[{error:e.message}]);
  observation.network_diagnostics=network;observation.session={id:context.__sessionId||context.__diagnosticSession?.id||'',cookies_before:beforeCookies,cookies_after:(await context.cookies()).length,mode};
  observation.instrumented=context.__instrumented!==false;
  try{fs.writeFileSync(path.join(out,`snapshots/${id}.html`),await page.content());}catch{}
  writeJSON(rawRef,observation);
 }catch(e){status={status:'collection_error',reason:e.message.split('\n')[0]};observation=observation||{run_id:runId,page_id:id,site:site.site,page_type:type,requested_url:url,final_url:page.url(),http_status:http,error,observed_at:observedAt,frames:[]};observation.screen_status=status;writeJSON(rawRef,observation);}
 finally{await page.close().catch(()=>{});}
 const handlers=observation.frames.flatMap(f=>f.handlers||[]),records=buildRecords(observation,status,rawRef,browser.version());
 const hd=handlerRows(observation,rawRef),cd=controlRows(observation,rawRef);handlerDiagnostics.push(...hd);controlDiagnostics.push(...cd);
 for(const [file,rows] of [['handler_diagnostics.jsonl',hd],['control_diagnostics.jsonl',cd]])if(rows.length)fs.appendFileSync(path.join(out,file),rows.map(x=>JSON.stringify(x)).join('\n')+'\n');
 const tele={page_id:id,site:site.site,page_type:type,status:status.status,mode,is_control:type==='control-main',session:observation.session||null,wait:observation.wait,network_errors:network.filter(n=>n.status>=400),frame_failures:observation.frames_skipped||[],content_signals:observation.frames.find(f=>f.is_top)?.dom?.content_signals||null};telemetry.push(tele);fs.appendFileSync(path.join(out,'page_telemetry.jsonl'),JSON.stringify(tele)+'\n');
 const row={site:site.site,rank:site.rank,category:site.category||'commerce',page_type:type,status:status.status,reason:status.reason,requested_url:url,final_url:observation.final_url,records:records.length,actions:new Set(records.map(r=>r.action_id)).size,page_id:id,raw_ref:rawRef,snapshot_ref:fs.existsSync(path.join(out,png))?png:'',discovery_source:source,attempt_count:1};
 attempts.push({...row,mode,observed_at:observedAt});signals.push({page_id:id,site:site.site,page_type:type,status:status.status,handlers:handlers.length,handlers_with_ast_keys:handlers.filter(h=>h.analysis?.bindings.length).length,handler_parse_failures:handlers.filter(h=>!h.analysis?.parse_ok).length,uninterpreted_handlers:handlers.filter(h=>!h.analysis?.bindings.length).length,frames_skipped:observation.frames_skipped||[],bundles:bundles.length,bundle_skipped:bundleSkipped,libraries:[...new Set(bundles.flatMap(b=>b.analysis?.libraries||[]))],bundle_condition_signals:bundles.reduce((n,b)=>n+(b.analysis?.bindings.length||0),0),wait:observation.wait});
 console.log(JSON.stringify({site:site.site,view:type,status:status.status,records:records.length,mode}));
 return {row,observation,records,links:observation.frames.flatMap((f,fi)=>(f.dom?.links||[]).map((l,li)=>({...l,source:rawRef+`#/frames/${fi}/dom/links/${li}`})))};
}
function needsRetry(status){return ['timeout','network_error','http_error','content_unavailable','collection_error','review_required','partial_content'].includes(status);}
async function contextFor(b,site,authManifest,state=null,instrument=true){
 const entry=authManifest?.[site.site];const opts={locale:config.locale,timezoneId:config.timezone,viewport:config.viewport,acceptDownloads:false};
 const profile=siteProfiles.get(site.site);if(profile){opts.locale=profile.locale||opts.locale;opts.timezoneId=profile.timezone||opts.timezoneId;}
 if(entry){if(entry.owner_test_account!==true||!entry.storage_state)throw new Error('Auth manifest requires owner_test_account=true and storage_state');opts.storageState=path.resolve(path.dirname(config.auth_manifest),entry.storage_state);}
 if(state)opts.storageState=state;
 const ctx=await b.newContext(opts);ctx.__authMode=entry?'owner-test-account-provided':'logged-out';ctx.__instrumented=instrument;if(instrument)await ctx.addInitScript({path:path.join(__dirname,'browser/instrument.js')});return ctx;
}
async function probe(ctx,site,type,url,source,authManifest){
 const session=ctx.__diagnosticSession,active=session?.active||ctx;
 if(session?.lastAt)await new Promise(r=>setTimeout(r,Math.max(0,Math.min(6000,900+session.blocks*1300)-(Date.now()-session.lastAt))));
 let result=await observe(active,site,type,url,source,active===ctx?(config.headless?'headless':'headed'):'headed-session'),count=1;
 if(needsRetry(result.row.status)){
  await new Promise(r=>setTimeout(r,1800));const next=await observe(active,site,type,url,source+'; retry',active===ctx?(config.headless?'headless':'headed'):'headed-session');count++;result=next;
 }
 if(config.headless&&config.headed_retry&&active===ctx&&['blocked','captcha'].includes(result.row.status)){
  try{
   if(!headedPromise)headedPromise=browser.browserType().launch({channel:'chrome',headless:false});const hb=await headedPromise,hc=await getHeaded(ctx,state=>contextFor(hb,site,authManifest,state));
   const next=await observe(hc,site,type,url,source+'; same-site session retry','headed-retry');count++;session.active=hc;if(['ready','selection_required','login_required','view_mismatch','review_required','partial_content'].includes(next.row.status))result=next;
  }catch(e){requestLog.push({site:site.site,type:'headed-retry-unavailable',reason:e.message.split('\n')[0]});}
 }
 if(session){session.lastAt=Date.now();session.attempts+=count;session.blocks=['blocked','captcha'].includes(result.row.status)?session.blocks+1:0;}
 result.row.attempt_count=count;return result;
}
async function sitemapLinks(ctx,site){
 const links=[],queue=[],seen=new Set();
 try{const url=new URL('/robots.txt',site.entry_url).href,r=await ctx.request.get(url,{timeout:9000,maxRedirects:2});requestLog.push({site:site.site,url,status:r.status(),kind:'robots'});if(r.ok()){const text=(await r.text()).slice(0,1000000);for(const m of text.matchAll(/^Sitemap:\s*(\S+)/gmi))if(allowed(m[1],site.site,config.local_test))queue.push(m[1]);}}catch(e){requestLog.push({site:site.site,kind:'robots',error:e.message.split('\n')[0]});}
 while(queue.length&&seen.size<config.max_sitemap_requests){const url=queue.shift();if(seen.has(url))continue;seen.add(url);try{const r=await ctx.request.get(url,{timeout:9000,maxRedirects:2});requestLog.push({site:site.site,url,status:r.status(),kind:'sitemap'});if(!r.ok())continue;const length=Number(r.headers()['content-length']||0);if(length>3000000)continue;const text=await r.text();if(text.length>3000000)continue;const found=parseSitemap(text,site.site,config.local_test);if(/<sitemapindex/i.test(text))queue.push(...found.slice(0,8).map(x=>x.url));else links.push(...found.map(x=>({...x,source:url})));}catch(e){requestLog.push({site:site.site,url,kind:'sitemap',error:e.message.split('\n')[0]});}}
 return links;
}
function bestResult(list){return list.find(x=>x.row.status==='ready')||list.find(x=>x.row.status==='login_required')||list.find(x=>x.row.status==='captcha')||list[0];}
async function collectSite(site,seeds,authManifest){
 const ctx=await attachSiteSession(await contextFor(browser,site,authManifest),site),visited=new Set();let links=[];
 for(const row of coverage.filter(r=>r.site===site.site&&r.status==='ready'&&r.final_url))visited.add(canonical(row.final_url));
 const previous=type=>coverage.find(r=>r.site===site.site&&r.page_type===type&&r.status==='ready');
 function restore(row){const obs=JSON.parse(fs.readFileSync(path.join(out,row.raw_ref),'utf8'));return {row,observation:obs,records:[],links:obs.frames.flatMap((f,fi)=>(f.dom?.links||[]).map((l,li)=>({...l,source:row.raw_ref+`#/frames/${fi}/dom/links/${li}`})))};}
 function register(result){coverage.push(result.row);allRecords.push(...result.records);flush();}
 try{
  const entries=site.shopping_url?[site.shopping_url]:[site.entry_url,...seeds.filter(x=>x.site===site.site&&x.page_type==='main').map(x=>x.url)].filter(Boolean);
  const mainResults=[];const oldMain=previous('main');if(oldMain){const restored=restore(oldMain);mainResults.push(restored);links.push(...restored.links);visited.add(canonical(oldMain.final_url));}
  else for(const url of [...new Set(entries)].slice(0,2)){if(!allowed(url,site.site,config.local_test))continue;const r=await probe(ctx,site,'main',url,'corpus-entry',authManifest);mainResults.push(r);visited.add(canonical(url));links.push(...r.links);if(r.row.status==='ready')break;}
  let main=bestResult(mainResults);if(!main)throw new Error('No permitted entry URL');
  // A regional choice is followed only through an observed KR-specific link.
  if(main.row.status==='selection_required'){
   const regional=links.find(l=>allowed(l.url,site.site,config.local_test)&&(/(?:대한민국|한국|south korea|republic of korea)/i.test(l.text)||/^ko(?:-KR)?$/i.test(l.hreflang)||/\/kr\/(?:ko\/)?/i.test(new URL(l.url).pathname)));
   if(regional){const next=await probe(ctx,site,'main',regional.url,'observed-country-link; '+main.row.page_id,authManifest);mainResults.push(next);links.push(...next.links);if(next.row.status==='ready')main=next;}
  }
  main.row.attempt_count=mainResults.reduce((n,r)=>n+Number(r.row.attempt_count),0);if(!oldMain)register(main);
  if(controlSites.has(site.site)&&!config.resume_from){const control=await contextFor(browser,site,{},null,false);try{await observe(control,site,'control-main',site.shopping_url||site.entry_url,'uninstrumented-observation-control','headless');}finally{await control.close();}}
  const seedLinks=seeds.filter(x=>x.site===site.site&&x.url&&x.page_type!=='main').map(x=>({url:x.url,text:'',source:'previous-observed-seed',seed_type:x.page_type}));
  const profile=siteProfiles.get(site.site);if(profile?.search_url&&!config.resume_from){const search=profile.search_url.replace('{q}',encodeURIComponent(profile.search_keyword||'earbuds'));if(allowed(search,site.site,config.local_test)){const r=await probe(ctx,site,'discovery-search',search,'peer-configured-search-template; '+profile.source_commit,authManifest);links.push(...r.links);}}
  // Discover from actual anchors first, then previous observed URLs and robots-declared sitemaps.
  let sitemapDone=false;
  for(const type of ['product','cart']){
   const old=previous(type);if(old){const restored=restore(old);links.push(...restored.links);visited.add(canonical(old.final_url));continue;}
   const results=[],tried=new Set();let intermediates=0;
   while(tried.size<config.max_candidates){
    let options=candidates(links,type,site.site,{local:config.local_test,exclude:tried,limit:10});
    const seed=seedLinks.filter(l=>l.seed_type===type&&allowed(l.url,site.site,config.local_test)&&!tried.has(canonical(l.url))).map(l=>({...l,url:canonical(l.url),score:7}));options.push(...seed);options.sort((a,b)=>b.score-a.score||a.url.localeCompare(b.url));
    if(!options.length&&!sitemapDone){links.push(...await sitemapLinks(ctx,site));sitemapDone=true;continue;}
    if(!options.length&&intermediates<config.max_intermediates){
     const middle=candidates(links,'intermediate',site.site,{local:config.local_test,exclude:visited,limit:1})[0];if(!middle)break;visited.add(middle.url);intermediates++;const r=await probe(ctx,site,'intermediate',middle.url,'observed-intermediate-link',authManifest);links.push(...r.links);continue;
    }
    if(!options.length)break;const link=options[0];tried.add(canonical(link.url));visited.add(canonical(link.url));
    const result=await probe(ctx,site,type,link.url,link.source||'observed-anchor',authManifest);links.push(...result.links);results.push(result);if(result.row.status==='ready')break;
   }
   const picked=bestResult(results);if(picked){picked.row.attempt_count=results.reduce((n,r)=>n+r.row.attempt_count,0);register(picked);}else register({row:{site:site.site,rank:site.rank,category:site.category||'commerce',page_type:type,status:'not_discovered',reason:'지정 탐색 예산 안에서 실제 링크·사이트맵·기존 관측 URL을 확보하지 못함',attempt_count:0,records:0,actions:0},records:[]});
  }
  for(const link of candidates(links,'docs',site.site,{local:config.local_test,exclude:visited,limit:config.max_docs})){const r=await probe(ctx,site,'docs',link.url,'observed-shortcut-document-link',authManifest);register(r);}
 }finally{await closeSiteSession(ctx);}
}
async function main(){
 const siteCSV=fs.readFileSync(config.sites,'utf8'),seedCSV=fs.readFileSync(config.seeds,'utf8');let sites=parseCSV(siteCSV),seeds=parseCSV(seedCSV);
 const profileCSV=fs.readFileSync(config.profiles,'utf8');siteProfiles=new Map(parseCSV(profileCSV).map(r=>[r.site,r]));
 if(new Set(sites.map(x=>x.site)).size!==sites.length)throw new Error('Duplicate site');if(config.filters.some(s=>!sites.some(x=>x.site===s)))throw new Error('Unknown --sites');if(config.filters.length)sites=sites.filter(x=>config.filters.includes(x.site));
 if(!sites.length)throw new Error('Empty corpus');
 controlSites=new Set(sites.slice(0,config.control_sample).map(s=>s.site));
 if(args.includes('--dry-run')){console.log(JSON.stringify({config,sites:sites.length,planned_core_slots:sites.length*3,output:out},null,2));return;}
 if(fs.existsSync(out)&&fs.readdirSync(out).length)throw new Error('Output directory must be empty');for(const dir of ['raw','snapshots','bundles','public'])fs.mkdirSync(path.join(out,dir),{recursive:true});
 const meta={run_id:runId,started_at:kst(),config:{...config,module_dir:config.module_dir?'provided':'',auth_manifest:config.auth_manifest?'provided':''},corpus_sha256:hash(siteCSV),seeds_sha256:hash(seedCSV),profiles_sha256:hash(profileCSV),peer_commit:'5c6a6a09f0211872fe6e2e2730f7d8c1e34ad8a5',source_hashes:{},node:process.version,completed:false};
 for(const folder of ['lib','browser','vendor/acorn'])for(const name of fs.readdirSync(path.join(__dirname,folder)))if(fs.statSync(path.join(__dirname,folder,name)).isFile())meta.source_hashes[folder+'/'+name]=hash(fs.readFileSync(path.join(__dirname,folder,name),'utf8'));meta.source_hashes['cli.cjs']=hash(fs.readFileSync(__filename,'utf8'));
 writeJSON('run.json',meta);fs.writeFileSync(path.join(out,'corpus_sites.csv'),siteCSV);fs.writeFileSync(path.join(out,'seed_pages.csv'),seedCSV);fs.writeFileSync(path.join(out,'profiles.csv'),profileCSV);
 const auth=config.auth_manifest?JSON.parse(fs.readFileSync(config.auth_manifest,'utf8')):{};
 if(config.resume_from){
  const src=path.resolve(config.resume_from),prior=JSON.parse(fs.readFileSync(path.join(src,'run.json'),'utf8'));
  if(!prior.completed||prior.config.version!=='3.2.0'||prior.corpus_sha256!==meta.corpus_sha256||prior.seeds_sha256!==meta.seeds_sha256||prior.profiles_sha256!==meta.profiles_sha256||config.filters.length)throw new Error('Resume requires completed v3 run, identical corpus/seeds/profiles and no --sites filter');
  if(out===src||out.startsWith(src+path.sep))throw new Error('Resume output must be outside source run');
  for(const dir of ['raw','snapshots','bundles'])fs.cpSync(path.join(src,dir),path.join(out,dir),{recursive:true});
  if(fs.existsSync(path.join(src,'provenance')))fs.cpSync(path.join(src,'provenance'),path.join(out,'provenance'),{recursive:true});
  writeJSON('provenance/'+prior.run_id+'.json',prior);
  if(fs.existsSync(path.join(src,'previous_run.json'))){const older=JSON.parse(fs.readFileSync(path.join(src,'previous_run.json'),'utf8'));writeJSON('provenance/'+older.run_id+'.json',older);}
  const readLines=file=>fs.readFileSync(path.join(src,file),'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  attempts.push(...readLines('attempts.jsonl'));signals.push(...readLines('page_signals.jsonl'));requestLog.push(...readLines('discovery_requests.jsonl'));
  for(const [name,rows]of [['handler_diagnostics.jsonl',handlerDiagnostics],['control_diagnostics.jsonl',controlDiagnostics],['page_telemetry.jsonl',telemetry]])if(fs.existsSync(path.join(src,name))){rows.push(...readLines(name));fs.copyFileSync(path.join(src,name),path.join(out,name));}
  const oldCoverage=parseCSV(fs.readFileSync(path.join(src,'coverage.csv'),'utf8'));
  for(const row of oldCoverage.filter(r=>r.status==='ready')){
   const obs=JSON.parse(fs.readFileSync(path.join(out,row.raw_ref),'utf8')),checked=classifyPage(obs,{site:row.site,page_type:row.page_type});
   if(checked.status!=='ready')continue;
   const records=buildRecords(obs,checked,row.raw_ref,prior.browser_version);row.records=records.length;row.actions=new Set(records.map(r=>r.action_id)).size;
   coverage.push(row);allRecords.push(...records);
  }
  meta.reused_ready_pages=coverage.length;meta.resumed_from=src;writeJSON('previous_run.json',prior);writeJSON('run.json',meta);flush();
 }
 const playwright=require(config.module_dir?path.join(config.module_dir,'playwright'):'playwright');
 try{
  browser=await playwright.chromium.launch({channel:'chrome',headless:config.headless});meta.browser_version=browser.version();meta.playwright_version=require(config.module_dir?path.join(config.module_dir,'playwright/package.json'):'playwright/package.json').version;writeJSON('run.json',meta);
  const queue=[...sites];async function worker(){while(queue.length){const site=queue.shift();try{await collectSite(site,seeds,auth);}catch(e){for(const type of ['main','product','cart'])if(!coverage.some(r=>r.site===site.site&&r.page_type===type))coverage.push({site:site.site,rank:site.rank,category:site.category||'commerce',page_type:type,status:'site_error',reason:e.message.split('\n')[0],attempt_count:0,records:0,actions:0});flush();}}}
  await Promise.all(Array.from({length:config.workers},worker));meta.completed=true;meta.finished_at=kst();flush();writeJSON('run.json',meta);console.log('Saved '+out);
 }finally{if(browser)await browser.close();if(headedPromise)try{await(await headedPromise).close();}catch{}}
}
main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
