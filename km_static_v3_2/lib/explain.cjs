'use strict';
const acorn=require('../vendor/acorn/acorn.cjs');
function walk(n,fn){if(!n||typeof n!=='object')return;fn(n);for(const v of Object.values(n))if(Array.isArray(v))v.forEach(x=>walk(x,fn));else if(v&&typeof v==='object')walk(v,fn);}
function property(n){return n?.type==='MemberExpression'?(n.computed?n.property.value:n.property.name):null;}
const fixed=n=>n?.type==='Literal'||n?.type==='TemplateLiteral'&&n.expressions.length===0;
function explain(source,analysis={}){
 const out={parse_ok:false,calls:[],literal_endpoints:[],writes:[],signals:[],key_fields:[],unresolved_key_expressions:[],identifier_references:[],reason:null};
 if(!source){out.reason='source_unavailable';return out;}
 if(/\[native code\]/.test(source)){out.reason='native_or_bound_function';return out;}
 let ast;for(const s of ['('+source+')','({'+source+'})'])try{ast=acorn.parse(s,{ecmaVersion:'latest'});break;}catch{}
 if(!ast){out.reason='parse_failed';return out;}out.parse_ok=true;
 const calls=new Set(),signals=new Set(),keys=new Set(),writes=new Set(),refs=new Set();
 try{walk(ast,n=>{
  if(n.type==='Identifier')refs.add(n.name);
  if(n.type==='MemberExpression'&&['key','code','keyCode','which','ctrlKey','altKey','shiftKey','metaKey'].includes(property(n)))keys.add(property(n));
  if(n.type==='CallExpression'){
   const name=n.callee.type==='Identifier'?n.callee.name:property(n.callee);if(name)calls.add(name);
   if(['fetch','sendBeacon','open','send','post','put','delete','request'].includes(name)){
    signals.add('network_call_syntax');for(const a of n.arguments)if(a.type==='Literal'&&typeof a.value==='string'&&(/^(?:https?:|\/)/.test(a.value)))out.literal_endpoints.push(a.value.slice(0,500));
   }
   if(['setItem','removeItem','clear'].includes(name)&&/Storage/.test(n.callee.object?.name||''))signals.add('storage_write_syntax');
   if(['preventDefault','stopPropagation','stopImmediatePropagation'].includes(name))signals.add('event_cancellation_syntax');
   if(['confirm','prompt','showModal'].includes(name))signals.add('confirmation_call_syntax');
   if(['focus','blur','remove','appendChild','replaceChildren','setAttribute','toggle','add','removeAttribute'].includes(name))signals.add('dom_operation_syntax');
  }
  if(n.type==='AssignmentExpression'){
   const p=property(n.left);if(p)writes.add(p);
   if(['location','href'].includes(p)||n.left.name==='location')signals.add('navigation_write_syntax');
   if(['innerHTML','textContent','hidden','className','value','checked'].includes(p))signals.add('dom_write_syntax');
  }
  if(n.type==='BinaryExpression'&&['==','==='].includes(n.operator)){
   const a=property(n.left),b=property(n.right);if(['key','code','keyCode','which'].includes(a)&&!fixed(n.right))out.unresolved_key_expressions.push(source.slice(Math.max(0,n.start-1),n.end-1).slice(0,250));
   if(['key','code','keyCode','which'].includes(b)&&!fixed(n.left))out.unresolved_key_expressions.push(source.slice(Math.max(0,n.start-1),n.end-1).slice(0,250));
  }
 });}catch(e){out.error=e.message;}
 out.calls=[...calls].slice(0,40);out.signals=[...signals];out.writes=[...writes].slice(0,30);out.key_fields=[...keys];out.identifier_references=[...refs].slice(0,60);
 if(analysis.bindings?.length)out.reason=analysis.bindings.some(b=>b.other_conditions)?'key_with_extra_conditions':'key_conditions_extracted';
 else if(out.unresolved_key_expressions.length)out.reason='dynamic_key_operand';
 else if(keys.size)out.reason='key_used_without_supported_condition';
 else if(calls.size)out.reason='indirect_dispatch_or_framework_wrapper';
 else out.reason='no_key_condition_in_listener';
 return out;
}
module.exports={explain};
