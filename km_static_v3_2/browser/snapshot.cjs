'use strict';
const {snapshotFrame:baseSnapshot}=require('./base-snapshot.cjs');
function extraSnapshot(){
 const trim=x=>String(x||'').replace(/\s+/g,' ').trim();
 const roots=[document],all=[];for(let i=0;i<roots.length;i++)for(const x of roots[i].querySelectorAll('*')){all.push(x);if(x.shadowRoot)roots.push(x.shadowRoot);}
 function visible(el){const s=getComputedStyle(el);return !!el.getClientRects().length&&s.display!=='none'&&s.visibility!=='hidden'&&s.visibility!=='collapse';}
 function inherited(el,check){for(let n=el;n;n=n.parentElement||n.getRootNode()?.host)if(check(n))return true;return false;}
 function describeExtra(el){
  const r=el.getBoundingClientRect(),s=getComputedStyle(el);
  return {autofocus:el.hasAttribute('autofocus'),form_action:el.form?.action||'',form_method:el.form?.method||'',form_id:el.form?.id||'',
   attributes:Object.fromEntries(['name','role','aria-label','aria-controls','aria-expanded','aria-haspopup','autocomplete','data-action','data-testid','data-test','data-hotkey','data-shortcut','data-confirm'].map(k=>[k,el.getAttribute(k)]).filter(([,v])=>v)),
   inline_click:el.getAttribute('onclick')||'',inline_submit:el.getAttribute('onsubmit')||'',link_target:el.getAttribute('target')||'',
   inert:inherited(el,n=>n instanceof Element&&n.hasAttribute('inert')),
   aria_hidden:inherited(el,n=>n instanceof Element&&n.getAttribute('aria-hidden')==='true'),
   contenteditable:el.isContentEditable,disabled_fieldset:el.matches(':disabled'),in_viewport:r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth,
   opacity:s.opacity,visible:visible(el),rect:{x:r.x,y:r.y,width:r.width,height:r.height}};
 }
 const interesting=all.filter(el=>el.matches('button,input,select,textarea,a[href],[role="button"],[tabindex],[accesskey],[aria-keyshortcuts],[data-hotkey],[data-keyboard-shortcut],[data-shortcut]'));
 const controls_extra=interesting.slice(0,2500).map(describeExtra);
 const frameworkHandlers=[];
 for(let ci=0;ci<Math.min(interesting.length,2500);ci++){
  const el=interesting[ci];
  for(const name of Object.getOwnPropertyNames(el).filter(k=>/^__react(?:Props|EventHandlers)\$/.test(k))){
   const props=Object.getOwnPropertyDescriptor(el,name)?.value;if(!props||typeof props!=='object')continue;
   for(const [prop,type]of [['onClick','click'],['onSubmit','submit'],['onKeyDown','keydown'],['onKeyUp','keyup'],['onKeyPress','keypress']]){
    const fn=Object.getOwnPropertyDescriptor(props,prop)?.value;if(typeof fn!=='function')continue;
    const source=Function.prototype.toString.call(fn);frameworkHandlers.push({control_index:ci,type,source:source.slice(0,20000),source_truncated:source.length>20000,listener_kind:'react-dom-prop',property_name:prop});
   }
  }
 }
 // Framework cache adapters informed by peer collect_dom.js; no callbacks or
 // jQuery helpers are invoked. Only data descriptors are read.
 const types={onkeydown:'keydown',onkeyup:'keyup',onkeypress:'keypress',onclick:'click',onsubmit:'submit'};
 for(const [ci,el]of [[-1,window],[-2,document],...interesting.slice(0,2500).map((el,i)=>[i,el])]){
  const own=Object.getOwnPropertyNames(el);
  const vei=Object.getOwnPropertyDescriptor(el,'_vei')?.value||Object.getOwnPropertySymbols(el).map(s=>Object.getOwnPropertyDescriptor(el,s)?.value).find(v=>v&&typeof v==='object'&&Object.keys(v).some(k=>/^onKey|^onClick|^onSubmit/.test(k)));
  if(vei&&typeof vei==='object')for(const [event,inv]of Object.entries(vei)){
   const type=types[event.replace(/Capture|Once|Passive/g,'').toLowerCase()];if(!type)continue;
   const val=Object.getOwnPropertyDescriptor(inv||{},'value')?.value;for(const fn of Array.isArray(val)?val:[val])if(typeof fn==='function'){const src=Function.prototype.toString.call(fn);frameworkHandlers.push({control_index:ci,type,source:src.slice(0,20000),source_truncated:src.length>20000,listener_kind:'vue3-invoker-value',property_name:event});}
  }
  for(const key of own.filter(k=>/^jQuery\d+/.test(k))){const data=Object.getOwnPropertyDescriptor(el,key)?.value;if(!data||typeof data!=='object'||!data.events)continue;
   for(const type of ['keydown','keyup','keypress','click','submit'])for(const item of data.events[type]||[]){if(typeof item.handler!=='function')continue;const src=Function.prototype.toString.call(item.handler);let matches=[];
    if(item.selector)try{matches=interesting.map((x,i)=>({x,i})).filter(({x})=>x.matches(item.selector)).slice(0,20).map(({i})=>i);}catch{}
    frameworkHandlers.push({control_index:ci,type,source:src.slice(0,20000),source_truncated:src.length>20000,listener_kind:'jquery-cache-handler',delegate_selector:item.selector||null,delegate_match_indices:matches,namespace:item.namespace||''});
   }
  }
 }
 const form_extra=all.filter(el=>el.tagName==='FORM').slice(0,150).map(form=>{
  const owned=all.filter(x=>['BUTTON','INPUT','TEXTAREA','SELECT'].includes(x.tagName)&&x.form===form);
  const submitters=owned.filter(x=>x.tagName==='BUTTON'&&x.type==='submit'||x.tagName==='INPUT'&&['submit','image'].includes(x.type));
  const blockers=owned.filter(x=>x.tagName==='INPUT'&&['text','search','url','tel','email','password','date','month','week','time','datetime-local','number'].includes(x.type));
  return {default_submit_index:interesting.indexOf(submitters[0]),blocking_inputs:blockers.length,
   input_candidates:blockers.map(x=>({index:interesting.indexOf(x),visible:visible(x),disabled:x.matches(':disabled'),inert:describeExtra(x).inert})),
   no_button_implicit_candidate:submitters.length===0&&blockers.length<=1&&blockers.some(x=>visible(x)&&!x.matches(':disabled'))};
 });
 const links=all.filter(x=>x.tagName==='A'&&x.href).slice(0,4000).map(x=>({url:x.href,text:trim(x.getAttribute('aria-label')||x.innerText||x.title).slice(0,160),visible:visible(x),rel:x.rel,hreflang:x.hreflang||'',area:x.closest('nav,header,footer')?.tagName.toLowerCase()||'main',has_image:!!x.querySelector('img'),has_price:/[$₩€£¥₹]|\d[,.]\d{2}/.test(x.innerText||'')}));
 const docRows=[];
 for(const el of all.filter(x=>x.matches('tr,li,dt,[role="row"]'))){
  if(!visible(el))continue;
  const kbd=Array.from(el.querySelectorAll('kbd')).map(x=>trim(x.innerText)).filter(Boolean);
  const cells=Array.from(el.querySelectorAll(':scope > td,:scope > th,[role="cell"]')).map(x=>trim(x.innerText));
  if(kbd.length||cells.length>=2)docRows.push({text:trim(el.innerText).slice(0,500),keys:kbd,columns:cells.slice(0,6)});
  if(docRows.length>=250)break;
 }
 const scripts=Array.from(document.scripts||[]).slice(0,160).map((x,i)=>({index:i,src:String(x.src||''),type:String(x.type||''),inline:x.src?'':String(x.textContent||'').slice(0,750000),inline_truncated:!x.src&&String(x.textContent||'').length>750000}));
 const dialogs=all.filter(x=>visible(x)&&x.matches('dialog[open],[role="dialog"],[aria-modal="true"]')).map(x=>({text:trim(x.innerText).slice(0,2000),native_modal:x.matches(':modal')}));
 const selectedLocale=document.documentElement.lang||'';
 const skeletons=all.filter(el=>visible(el)&&/skeleton|placeholder|shimmer/i.test(String(el.className?.baseVal??el.className??''))&&el.getBoundingClientRect().width>30&&el.getBoundingClientRect().height>20).length;
 const localizedPrices=(document.body?.innerText||'').match(/\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b|\d+(?:[.,]\d{2})?\s*(?:원|円|руб\.?|₽|€)/g)||[];
 const priceNodes=all.filter(x=>visible(x)&&x.matches('[itemprop="price"],[data-testid*="price" i],[class*="price" i]')&&/\d/.test(x.innerText||x.getAttribute('content')||'')).length;
 const contentSignals={visible_images:all.filter(el=>el.tagName==='IMG'&&visible(el)&&el.complete&&el.naturalWidth>20).length,
  visible_controls:interesting.filter(visible).length,skeletons,visible_headings:all.filter(x=>/^H[1-3]$/.test(x.tagName)&&visible(x)).length,
  price_tokens:(document.body?.innerText||'').match(/[$₩€£¥₹]\s*\d[\d,.]*/g)?.length||0,localized_price_tokens:localizedPrices.length,visible_price_nodes:priceNodes};
 return {extra:{controls:controls_extra,forms:form_extra,links,doc_rows:docRows,scripts,dialogs,selected_locale:selectedLocale,content_signals:contentSignals,framework_handlers:frameworkHandlers,
  limits:{links_truncated:all.filter(x=>x.tagName==='A'&&x.href).length>4000,scripts_truncated:document.scripts.length>120}}};
}
const snapshotFrame=new Function('return function snapshotFrame(){ const base=('+baseSnapshot.toString()+')(); const ext=('+extraSnapshot.toString()+')(); for(let i=0;i<base.dom.controls.length;i++)Object.assign(base.dom.controls[i],ext.extra.controls[i]||{});for(let i=0;i<base.dom.forms.length;i++)Object.assign(base.dom.forms[i],ext.extra.forms[i]||{});for(const [i,h]of ext.extra.framework_handlers.entries()){const owner=h.control_index===-1?{target:"window",selector:"window",visible:true,connected:true}:h.control_index===-2?{target:"document",selector:"document",visible:true,connected:true}:base.dom.controls[h.control_index];const matched=h.delegate_match_indices?.length===1?base.dom.controls[h.delegate_match_indices[0]]:null;base.handlers.push({...owner,...h,...(matched?{label:matched.label,matched_target:matched.selector}:{}),seq:"framework-"+i,removed:false});}delete ext.extra.framework_handlers;delete ext.extra.controls;delete ext.extra.forms;Object.assign(base.dom,ext.extra);return base;}')();
module.exports={snapshotFrame};
