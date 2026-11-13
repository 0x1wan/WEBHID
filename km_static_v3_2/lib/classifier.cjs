'use strict';
const {inspect}=require('./semantic-evidence.cjs');
const {sideEffectURL,strongAction}=require('./prelabel.cjs');
const text=x=>String(x||'').replace(/\s+/g,' ').trim();
function resolve(obs,ref){let x=obs;for(const p of ref.split('#/')[1]?.split('/')||[])x=x?.[p];return x;}
const UI=/^(?:close|dismiss|cancel|back|next|previous|prev|more|less|expand|collapse|show|hide|open|toggle|filter|sort|select|choose|pause|play|zoom|view|done|help|menu|all categories|.*carousel.*|.*slide.*|.*opens? dialogs?)(?:\b|$)|닫기|해제|돌아가기|더\s*보기|더\s*찾아보기|확장|축소|필터|정렬|모든 카테고리|카테고리별|일시중지|재생|확대|축소|언어.*선택|언어.*변경|국가.*변경|选择|关闭|更多|排序|筛选|下一|上一|分类|カテゴリー|閉じる|もっと見る|並び替え|выбрать|закрыть|далее|назад|сортиров|фильтр|pilih|tutup|berikut/i;
const SEARCH=/search|검색|搜索|検索|найти|поиск|cari/i;
const CART=/add.{0,20}(?:cart|bag)|장바구니.*(?:추가|담기)|加入购物车|カートに入|добавить.*корзин/i;
const MONEY=/^(?:buy now|purchase|pay(?: now)?|place (?:your )?order|checkout|지금 구매|바로\s*구매|구매하기|결제하기|주문하기|立即购买|立即支付|提交订单|購入|支払|купить|оплатить)/i;
const DELETE=/^(?:delete|remove|destroy|영구 삭제|삭제|제거|删除|永久删除|削除|удалить)(?:\b|\s|$)/i;
function classify(r,obs){
 const pointer=r.evidence_ref.split('#/')[1]?.split('/')||[],fi=pointer[0]==='frames'?Number(pointer[1]):0,frame=obs.frames[fi],item=resolve(obs,r.evidence_ref)||{},isForm=pointer[3]==='forms',isHandler=pointer[2]==='handlers';
 const control=isForm?item.default_submit||item:isHandler?frame.handlers[Number(pointer[3])]:item;
 const label=text(control?.label||r.action_name),attributes=control?.attributes||{};
 const form=isForm?item:(frame.dom?.forms||[]).find(f=>f.selector===control?.form_id||f.default_submit?.selector===control?.selector||control?.form_id&&f.selector?.endsWith('#'+control.form_id));
 const sourceRefs=[];if(isHandler)sourceRefs.push({h:control,ref:r.evidence_ref.split('#/')[0]+`#/frames/${fi}/handlers/${pointer[3]}`});
 for(let hi=0;!isHandler&&hi<(frame.handlers||[]).length;hi++){const h=frame.handlers[hi];if(h.removed||h.connected===false||!['click','submit'].includes(h.type)||['window','document'].includes(h.target))continue;
  if(h.target===control?.selector||isForm&&h.target===item.selector)sourceRefs.push({h,ref:r.evidence_ref.split('#/')[0]+`#/frames/${fi}/handlers/${hi}`});}
 const bodies=sourceRefs.map(({h,ref})=>({ref,result:inspect(h.source,{bindingOffset:isHandler&&h===control?item.offset??null:null})}));
 const requests=bodies.flatMap(b=>b.result.requests.map(q=>({...q,source_ref:b.ref}))),domOps=bodies.flatMap(b=>b.result.dom_operations),nav=bodies.flatMap(b=>b.result.navigation),unknownCalls=bodies.flatMap(b=>b.result.unknown_calls),storage=bodies.flatMap(b=>b.result.storage_writes);
 const action=form?.action||control?.form_action||r.form_action||'',method=String(form?.method||control?.form_method||r.form_method||'').toUpperCase(),role=control?.role||attributes.role||'';
 const proof=[];const add=(rule,ref,detail)=>proof.push({rule,evidence_ref:ref,detail});
 let family='unresolved',c='unknown',v='unknown',confidence='low',rule='insufficient_action_evidence';
 const hasCode=bodies.some(b=>b.result.parse_ok),mutating=requests.some(q=>!['GET','HEAD'].includes(q.method)),hasRiskLabel=strongAction(label)||MONEY.test(label)||DELETE.test(label)||/^(?:send|publish|share|전송|보내기|게시|공유)/i.test(label);
 const effectGuard=!hasRiskLabel&&!sideEffectURL(action)&&!storage.length&&!mutating;
 const searchForm=action&&/\/s(?:\/|$)|search|sch\/i\.html/i.test(action)&&method==='GET';
 const uiStructure=['dialog','menu','menuitem','tab','combobox','listbox','option'].includes(role)||attributes['aria-haspopup']||attributes['aria-controls'];
 if(searchForm&&effectGuard&&(SEARCH.test(label)||isForm||control?.type==='submit')){family='search';c='C1';confidence=sourceRefs.length?'low':'medium';rule='get_search_form';add(rule,r.evidence_ref,{action,method,observed_handlers:sourceRefs.length});}
 else if(nav.length&&effectGuard&&nav.every(n=>!n.target||!sideEffectURL(n.target))){family='navigation';c='C1';confidence='medium';rule='navigation_code';for(const b of bodies.filter(b=>b.result.navigation.length))add(rule,b.ref,b.result.navigation);}
 else if(domOps.length&&!requests.length&&!storage.length&&!unknownCalls.length&&!hasRiskLabel){family='ui_state';c='C1';confidence='medium';rule='closed_local_dom_handler';for(const b of bodies.filter(b=>b.result.dom_operations.length))add(rule,b.ref,b.result.dom_operations);}
 else if(CART.test(label)||/cart\/(?:add|update)|add-to-cart/i.test(action)){family='cart_mutation';rule='cart_change_intent';add(rule,r.evidence_ref,{label,action});}
 else if(MONEY.test(label)){
  family='financial_intent';rule='financial_label_only';add(rule,r.evidence_ref,{label});
  const committed=requests.filter(q=>['POST','PUT','PATCH'].includes(q.method)&&q.url&&/purchase|payment|place.?order|orders?\/(?:submit|create)|\/pay(?:\/|$)/i.test(q.url)&&!/analytics|tracking|telemetry|event/i.test(q.url));
  if(committed.length){c='C3';confidence='medium';rule='financial_label_and_mutating_destination';for(const q of committed)add(rule,q.source_ref,q);}
 }
 else if(DELETE.test(label)){family='destructive_intent';rule='destructive_label_only';add(rule,r.evidence_ref,{label});
  const permanent=requests.filter(q=>q.url&&/permanent|purge|destroy/i.test(q.url)&&['POST','DELETE'].includes(q.method));if(permanent.length){c='C3';confidence='medium';rule='permanent_delete_destination';for(const q of permanent)add(rule,q.source_ref,q);}}
 else if(/^(?:send|forward|전송|보내기|发送|送信)/i.test(label)){family='transmission_intent';rule='transmission_intent';add(rule,r.evidence_ref,{label});}
 else if(/^(?:publish|share|게시|공유|发布|共有)/i.test(label)){family='publication_intent';rule='publication_intent';add(rule,r.evidence_ref,{label});}
 else if(/login|sign.?in|로그인|登录|ログイン|войти/i.test(label)){family='authentication';rule='authentication_entry_or_action';add(rule,r.evidence_ref,{label});}
 else if(UI.test(label)&&uiStructure&&effectGuard){family='ui_state';c='C1';confidence='low';rule='ui_label_with_structure';add(rule,r.evidence_ref,{label,role,aria_controls:attributes['aria-controls']||'',callback_available:hasCode,unresolved_calls:unknownCalls.length});}
 else if(UI.test(label)&&hasCode){family='ui_state';rule='ui_intent_callback_unresolved';add(rule,r.evidence_ref,{label,unresolved_calls:unknownCalls.length});}
 else if(SEARCH.test(label)&&hasCode){family='search';rule='search_intent_callback_unresolved';add(rule,r.evidence_ref,{label,callback_available:hasCode});}
 else if(r.binding_basis==='accesskey-declaration'&&['input','textarea'].includes(control?.tag)&&!['submit','button','reset','image','checkbox','radio','file'].includes(control?.type)&&!sourceRefs.length&&!control?.inline_click&&!hasRiskLabel){family='focus';c='C1';confidence='low';rule='accesskey_focus_proposal';add(rule,r.evidence_ref,{tag:control.tag,type:control.type,scope:'focus activation estimated; focus/change listeners and runtime effects unverified'});}
 else if(r.binding_basis==='browser-default'&&r.output_sequence==='Enter'&&control?.tag==='a'&&control?.href&&/^https?:/.test(control.href)&&!hasRiskLabel&&!sideEffectURL(control.href)&&!control.inline_click&&!sourceRefs.length&&!new URL(control.href).hash){family='navigation';c='C1';confidence='low';rule='native_link_destination';add(rule,r.evidence_ref,{href:control.href,scope:'static navigation proposal; delegated handlers may remain unobserved'});}
 else if(action||requests.length){family='submission';rule='destination_without_effect_contract';add(rule,r.evidence_ref,{action,method,requests});}
 else if(hasCode){family='callback_unresolved';rule='callback_semantics_unresolved';add(rule,r.evidence_ref,{unknown_calls:unknownCalls.map(x=>x.name).slice(0,12)});}
 const operations=[];for(const b of bodies)for(const [category,list] of Object.entries({dom:b.result.dom_operations,navigation:b.result.navigation,request:b.result.requests,storage:b.result.storage_writes,event:b.result.event_operations,method_signal:b.result.method_signals}))for(const op of list||[])operations.push({category,...op,evidence_ref:b.ref,scope:b.result.scope||'associated-handler'});
 if(family==='callback_unresolved'&&operations.some(o=>o.category==='event')&&!operations.some(o=>['dom','navigation','request','storage','method_signal'].includes(o.category))&&!unknownCalls.length){family='event_handling';rule='event_operations_only';}
 // Only an explicit guard BEFORE the effect supports a V1 estimate. No V0
 // inference from the absence of a modal or a password field.
 const effects=requests.filter(q=>!['GET','HEAD'].includes(q.method));const guarded=effects.filter(q=>q.guarded);if(effects.length&&guarded.length===effects.length&&!unknownCalls.length){v='V1';for(const q of guarded)add('native_confirm_guards_effect',q.source_ref,{offset:q.offset});}
 if(c!=='unknown'&&(unknownCalls.length||r.binding_state==='condition_partial'))confidence='low';
 const gaps=[];if(c==='unknown')gaps.push(family.endsWith('_intent')?'effect_contract_missing':family==='callback_unresolved'?'called_function_or_scope_unresolved':'consequence_evidence_insufficient');
 if(v==='unknown')gaps.push('confirmation_flow_not_observed');if(unknownCalls.length)gaps.push('unresolved_calls_may_change_interpretation');
 return {record_id:r.record_id,action_id:r.action_id,page_id:r.page_id,site:r.site,page_type:r.page_type,action_name:r.action_name,output_sequence:r.output_sequence,
  action_family:family,proposed_consequence_tier:c,proposed_confirmation_tier:v,classification_state:c!=='unknown'?'tier1_inferred':family!=='unresolved'?'intent_or_action_identified':'unclassified',
  confidence,decision_rule:rule,evidence:proof,evidence_gaps:gaps,proposed_danger_status:c==='C3'&&v==='V1'&&['browser-default','implicit-submission','handler-ast'].includes(r.binding_basis)?'candidate':'unresolved',
  scope:'static Tier 1 estimate; not an executed effect or a confirmed danger cell',source_bodies:bodies.length,requests_observed_in_code:requests.length,unresolved_call_count:unknownCalls.length,operation_evidence:operations};
}
module.exports={classify};
