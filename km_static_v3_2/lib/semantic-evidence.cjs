'use strict';
const acorn=require('../vendor/acorn/acorn.cjs');
function parse(source){for(const s of ['('+source+')','({'+source+'})'])try{return acorn.parse(s,{ecmaVersion:'latest'});}catch{}return null;}
const prop=n=>n?.type==='MemberExpression'?(n.computed?n.property.value:n.property.name):null;
function chain(n){if(!n)return '';if(n.type==='Identifier')return n.name;if(n.type==='ThisExpression')return 'this';if(n.type==='MemberExpression')return chain(n.object)+'.'+prop(n);if(n.type==='CallExpression')return chain(n.callee)+'()';return '';}
const literal=n=>n?.type==='Literal'?n.value:n?.type==='TemplateLiteral'&&n.expressions.length===0?n.quasis[0].value.cooked??n.quasis[0].value.raw:undefined;
function confirmCall(n){return n?.type==='CallExpression'&&(chain(n.callee)==='window.confirm'||chain(n.callee)==='confirm');}
function guardedConfirm(n){if(confirmCall(n))return true;if(n?.type==='LogicalExpression'&&n.operator==='&&')return guardedConfirm(n.left)||guardedConfirm(n.right);return false;}
function returnOnly(n){return n?.type==='ReturnStatement'||n?.type==='BlockStatement'&&n.body.length>0&&n.body.every(x=>x.type==='ReturnStatement');}
function inspect(source,{bindingOffset=null}={}){
 const out={parse_ok:false,dom_operations:[],navigation:[],requests:[],unknown_calls:[],local_calls_resolved:[],confirmation_guards:[],storage_writes:[],opaque_native:false,branch_conditions:[],event_operations:[],method_signals:[]};
 if(!source)return out;if(/\[native code\]/.test(source)){out.opaque_native=true;return out;}const ast=parse(source);if(!ast)return out;out.parse_ok=true;
 const fns=new Map(),seen=new Set(),shadowed=new Set();
 function index(n){if(!n||typeof n!=='object')return;if(n.type==='FunctionDeclaration'&&n.id)fns.set(n.id.name,n);if(n.type==='VariableDeclarator'&&n.id.type==='Identifier'&&['FunctionExpression','ArrowFunctionExpression'].includes(n.init?.type))fns.set(n.id.name,n.init);for(const v of Object.values(n))if(Array.isArray(v))v.forEach(index);else if(v&&typeof v==='object')index(v);}
 index(ast);let root=ast.body[0]?.expression;if(root?.type==='ObjectExpression')root=root.properties[0]?.value;
 function names(n){if(!n||typeof n!=='object')return;if(n.type==='VariableDeclarator'&&n.id?.type==='Identifier')shadowed.add(n.id.name);if(n.type==='FunctionDeclaration'&&n.id)shadowed.add(n.id.name);for(const v of Object.values(n))if(Array.isArray(v))v.forEach(names);else if(v&&typeof v==='object')names(v);}names(ast);for(const p of root?.params||[])if(p.type==='Identifier')shadowed.add(p.name);
 const nativeConfirm=n=>confirmCall(n)&&!(chain(n.callee)==='confirm'?shadowed.has('confirm'):shadowed.has('window'));
 const nativeGuard=n=>nativeConfirm(n)||n?.type==='LogicalExpression'&&n.operator==='&&'&&(nativeGuard(n.left)||nativeGuard(n.right));
 function walk(n,guard=false,depth=0){
  if(!n||typeof n!=='object'||depth>80)return;
  if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type))return;
  if(n.type==='BlockStatement'){
   let g=guard;for(const statement of n.body){walk(statement,g,depth+1);if(statement.type==='IfStatement'&&statement.test?.type==='UnaryExpression'&&statement.test.operator==='!'&&nativeConfirm(statement.test.argument)&&returnOnly(statement.consequent))g=true;}return;
  }
  if(n.type==='IfStatement'){
   const g=nativeGuard(n.test);if(g)out.confirmation_guards.push({offset:n.test.start,kind:'positive-confirm-branch'});
   if(n.test?.type==='UnaryExpression'&&nativeConfirm(n.test.argument)&&returnOnly(n.consequent))out.confirmation_guards.push({offset:n.test.start,kind:'cancel-return-guard'});
   walk(n.test,guard,depth+1);walk(n.consequent,guard||g,depth+1);walk(n.alternate,guard,depth+1);return;
  }
  if(n.type==='AssignmentExpression'){
   const p=prop(n.left),object=chain(n.left?.object);
   if(['innerHTML','textContent','className','hidden','value','checked','selectedIndex'].includes(p)||object.endsWith('.style'))out.dom_operations.push({kind:'write',property:p,offset:n.start});
   if(['location','href'].includes(p)||n.left.name==='location')out.navigation.push({target:literal(n.right)||null,guarded:guard,offset:n.start});
  }
  if(n.type==='CallExpression'){
   const name=n.callee.type==='Identifier'?n.callee.name:prop(n.callee),full=chain(n.callee);
   if(['preventDefault','stopPropagation','stopImmediatePropagation'].includes(name))out.event_operations.push({kind:name,offset:n.start});
   if(['focus','blur','showModal','close','scrollIntoView','scrollTo','scrollBy'].includes(name))out.method_signals.push({kind:name,receiver:chain(n.callee.object),offset:n.start,interpretation:'method syntax; receiver identity and runtime effect not verified'});
   if(n.callee.type==='Identifier'&&fns.has(name)&&!seen.has(name)){
    seen.add(name);out.local_calls_resolved.push(name);walk(fns.get(name).body,guard,depth+1);
   }else if(full==='fetch'||full==='window.fetch'){
    let method='GET';const options=n.arguments[1];if(options?.type==='ObjectExpression')for(const p of options.properties)if((p.key?.name||p.key?.value)==='method')method=String(literal(p.value)||'unknown').toUpperCase();
    out.requests.push({url:literal(n.arguments[0])||null,method,guarded:guard,offset:n.start});
   }else if(['window.open','location.assign','location.replace','window.location.assign','window.location.replace','history.back','history.forward','window.scrollTo','window.scrollBy'].includes(full))out.navigation.push({kind:full,target:literal(n.arguments[0])||null,guarded:guard,offset:n.start});
   else if(['requestSubmit','submit'].includes(name))out.requests.push({url:null,method:'FORM',guarded:guard,offset:n.start,form_selector:n.callee.object?.type==='CallExpression'&&/getElementById|querySelector/.test(chain(n.callee.object.callee))?literal(n.callee.object.arguments[0]):null});
   else if(['focus','blur','setAttribute','removeAttribute','showModal','close','toggle','add','remove','appendChild','replaceChildren','scrollIntoView'].includes(name)&&/document\.|\.currentTarget|\.target|this|\.classList|\.style/.test(full))out.dom_operations.push({kind:name,receiver:chain(n.callee.object),attribute:literal(n.arguments[0])||'',offset:n.start});
   else if(/(?:localStorage|sessionStorage)\.(?:setItem|removeItem|clear)/.test(full))out.storage_writes.push({kind:full,key:literal(n.arguments[0])||null,offset:n.start});
   else if(!['preventDefault','stopPropagation','stopImmediatePropagation','confirm','querySelector','querySelectorAll','getElementById','getAttribute','contains','includes','toLowerCase','toUpperCase','indexOf','slice','trim','match','test','String','Number','Boolean','isArray'].includes(name))out.unknown_calls.push({name:full||name||'dynamic',offset:n.start});
  }
  for(const v of Object.values(n))if(Array.isArray(v))v.forEach(x=>walk(x,guard,depth+1));else if(v&&typeof v==='object')walk(v,guard,depth+1);
 }
 let selected=root?.body||root,initialGuard=false;
 if(bindingOffset!==null){let match=null;function locate(n,guard=false){if(!n||typeof n!=='object'||match)return;
   if(n.type==='IfStatement'&&n.test.start===bindingOffset){match=n.consequent;initialGuard=guard||nativeGuard(n.test);return;}
   if(n.type==='ConditionalExpression'&&n.test.start===bindingOffset){match=n.consequent;initialGuard=guard||nativeGuard(n.test);return;}
   if(n.type==='SwitchCase'&&n.start===bindingOffset){match={type:'BlockStatement',body:n.consequent};initialGuard=guard;return;}
   if(n.type==='LogicalExpression'&&n.operator==='&&'&&n.start===bindingOffset){match=n.right;initialGuard=guard||nativeGuard(n.left);return;}
   for(const [k,v]of Object.entries(n)){const g=guard||(n.type==='IfStatement'&&k==='consequent'&&nativeGuard(n.test));if(Array.isArray(v))v.forEach(x=>locate(x,g));else if(v&&typeof v==='object')locate(v,g);}
  }locate(root);if(!match){out.branch_unresolved=true;return out;}selected=match;out.scope='selected-key-branch';}
 walk(selected,initialGuard);return out;
}
module.exports={inspect};
