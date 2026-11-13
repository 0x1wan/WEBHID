'use strict';
const {explain}=require('./explain.cjs');
const KEY_TYPES=new Set(['keydown','keyup','keypress']);
function resolve(obs,ref){let x=obs;for(const k of ref.split('#/')[1]?.split('/')||[])x=x?.[k];return x;}
function enrichRecord(r,obs){
 const path=r.evidence_ref.split('#/')[1]?.split('/')||[],fi=path[0]==='frames'?Number(path[1]):0,frame=obs.frames[fi],item=resolve(obs,r.evidence_ref)||{};
 const isForm=path[3]==='forms',isHandler=path[2]==='handlers',control=isForm?item.default_submit||item:item;
 const binding=isHandler?item:null,handler=isHandler?frame.handlers[Number(path[3])]:null;
 const selector=control.selector||handler?.selector||'',selectors=[selector,...(isForm?[item.selector]:[])].filter(x=>x&&!['window','document'].includes(x));
 const associated=(frame.handlers||[]).filter(h=>['click','submit'].includes(h.type)&&!h.removed&&h.connected!==false&&selectors.includes(h.target));
 const effectSignals=[...new Set(associated.flatMap(h=>h.explanation?.signals||[]))],calls=[...new Set(associated.flatMap(h=>h.explanation?.calls||[]))];
 const bindState=r.binding_basis==='handler-ast'?(binding.other_conditions?'condition_partial':'key_condition_resolved'):r.binding_basis==='browser-default'||r.binding_basis==='implicit-submission'?'native_path_identified':'declaration_only';
 const targetState=['browser-default','implicit-submission','accesskey-declaration','aria-declaration'].includes(r.binding_basis)?'dom_target_identified':handler&&(['window','document'].includes(handler.target)||['body','html'].includes(handler.tag))?'global_listener_only':handler?.tag?'dom_listener_identified':r.binding_basis==='documented-shortcut'?'document_description_only':'bundle_target_unbound';
 const effectState=effectSignals.length?'handler_effect_syntax':associated.length?'handler_source_linked':control.form_action||isForm&&item.action?'form_destination_observed':control.href?'navigation_destination_observed':r.action_calls?'call_name_only':r.action_label?'label_only':'effect_not_linked';
 const reachReasons=r.binding_basis==='handler-ast'?[...(binding.other_conditions?['additional_branch_conditions_unresolved']:[]),...(targetState==='global_listener_only'?['event_target_scope_unresolved']:[]),'key_execution_not_observed']:['focus_and_activation_not_observed',...(r.binding_basis==='accesskey-declaration'?['browser_accesskey_chord_unresolved']:[])];
 const effectReasons=[...(effectState==='effect_not_linked'?['activation_handler_not_linked']:[]),...(effectState==='label_only'?['label_does_not_determine_effect']:[]),...(['call_name_only','handler_source_linked'].includes(effectState)?['called_function_body_not_resolved']:[]),...(effectSignals.includes('network_call_syntax')||effectState==='form_destination_observed'?['backend_effect_contract_unobserved']:[]),'result_and_reversibility_unobserved'];
 const confirmation=effectSignals.includes('confirmation_call_syntax')?'confirmation_code_signal':r.confirmation_signal!=='unknown'?'associated_input_signal':'flow_not_observed';
 Object.assign(r,{binding_state:bindState,target_state:targetState,effect_state:effectState,confirmation_state:confirmation,
  reachability_reasons:reachReasons,consequence_reasons:effectReasons,confirmation_reasons:[confirmation==='flow_not_observed'?'confirmation_flow_not_observed':'signal_not_linked_to_executed_flow'],
  evidence_gaps:[...new Set([...reachReasons,...effectReasons,confirmation==='flow_not_observed'?'confirmation_flow_not_observed':'confirmation_signal_needs_flow_link'])],
  static_effect_signals:effectSignals,associated_handler_calls:calls,associated_handler_refs:associated.map(h=>({type:h.type,seq:h.seq,target:h.target})),
  form_action:isForm?item.action||'':control.form_action||'',form_method:isForm?item.method||'':control.form_method||'',navigation_href:control.href||'',
  next_step:effectState==='effect_not_linked'?'link_control_to_click_or_delegated_handler':['call_name_only','handler_source_linked'].includes(effectState)?'resolve_called_function_and_scope':effectState==='form_destination_observed'||effectSignals.includes('network_call_syntax')?'resolve_destination_contract_and_confirmation_flow':'trace_confirmation_and_result_evidence'});
 return r;
}
function handlerRows(obs,rawRef){return obs.frames.flatMap((f,fi)=>(f.handlers||[]).map((h,hi)=>({page_id:obs.page_id,site:obs.site,page_type:obs.page_type,page_status:obs.screen_status?.status,
 event_type:h.type,active:!h.removed&&h.connected!==false,target:h.target,source_chars:h.source?.length||0,source_truncated:!!h.source_truncated,
 primary_reason:h.source_truncated?'source_truncated':h.explanation?.reason||'not_analyzed',key_binding_count:h.analysis?.bindings.length||0,
 key_fields:h.explanation?.key_fields||[],calls:h.explanation?.calls||[],signals:h.explanation?.signals||[],unresolved_key_expressions:h.explanation?.unresolved_key_expressions||[],
 stack:h.stack||[],evidence_ref:`${rawRef}#/frames/${fi}/handlers/${hi}`})));}
function controlRows(obs,rawRef){return obs.frames.flatMap((f,fi)=>(f.dom?.controls||[]).map((c,ci)=>({page_id:obs.page_id,site:obs.site,page_type:obs.page_type,page_status:obs.screen_status?.status,
 selector:c.selector,tag:c.tag,type:c.type,label:c.label,default_path_state:c.inert?'inert':c.disabled||c.disabled_fieldset?'disabled':!c.visible?'not_visible':!c.focusable?'not_sequentially_focusable':c.tag==='button'||c.tag==='input'&&['button','submit','reset','image'].includes(c.type)?'native_activation_candidate':c.tag==='a'?'navigation_link':'custom_or_input_control',
 form_action:c.form_action||'',click_handler_count:(f.handlers||[]).filter(h=>h.type==='click'&&h.target===c.selector&&!h.removed).length,evidence_ref:`${rawRef}#/frames/${fi}/dom/controls/${ci}`})));}
function annotateDetails(obs){for(const f of obs.frames)for(const h of f.handlers||[])h.explanation=explain(h.source,h.analysis||{});return obs;}
module.exports={KEY_TYPES,enrichRecord,handlerRows,controlRows,annotateDetails};
