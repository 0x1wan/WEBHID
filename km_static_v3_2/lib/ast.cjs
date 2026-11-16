'use strict';
const acorn=require('../vendor/acorn/acorn.cjs');
const NUM={8:'Backspace',9:'Tab',13:'Enter',27:'Escape',32:'Space',33:'PageUp',34:'PageDown',35:'End',36:'Home',37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',46:'Delete'};
const UNKNOWN=Symbol('unknown');
function parse(source,handler=false){
 const options={ecmaVersion:'latest',sourceType:'script',allowReturnOutsideFunction:true,allowAwaitOutsideFunction:true};
 for(const text of handler?['('+source+')','({'+source+'})']: [source])try{return acorn.parse(text,options);}catch{}
 if(!handler)try{return acorn.parse(source,{...options,sourceType:'module'});}catch{}
 return null;
}
function member(n){return n?.type==='MemberExpression'&&!n.computed?n.property.name:n?.type==='MemberExpression'&&n.property.type==='Literal'?n.property.value:null;}
function each(n,fn){if(!n||typeof n!=='object')return;fn(n);for(const [k,v]of Object.entries(n)){if(['start','end','loc'].includes(k))continue;if(Array.isArray(v))v.forEach(x=>each(x,fn));else if(v&&typeof v==='object')each(v,fn);}}
function keyName(value,property='key'){
 if(property==='keyCode'||property==='which')return NUM[value]||null;
 if(typeof value!=='string'||!value||value.length>24)return null;
 if(value===' '||value==='Spacebar')return 'Space';if(value==='Esc')return 'Escape';
 if(property==='code'&&/^Key[A-Z]$/.test(value))return value.slice(3);
 if(property==='code'&&/^Digit\d$/.test(value))return value.slice(5);
 return value;
}
function shortcut(value){
 if(typeof value!=='string'||value.length>100)return null;
 const steps=value.trim().split(/\s+/);if(steps.length>3)return null;
 const named={ctrl:'Control',control:'Control',alt:'Alt',option:'Alt',shift:'Shift',meta:'Meta',cmd:'Meta',command:'Meta',esc:'Escape',escape:'Escape',enter:'Enter',return:'Enter',space:'Space',tab:'Tab',del:'Delete',delete:'Delete',home:'Home',end:'End',up:'ArrowUp',down:'ArrowDown',left:'ArrowLeft',right:'ArrowRight',backspace:'Backspace',pageup:'PageUp',pagedown:'PageDown'};
 const normalized=[];
 for(const step of steps){const parts=step.split('+').map(x=>named[x.toLowerCase()]||(/^f(?:[1-9]|1\d|2[0-4])$/i.test(x)?x.toUpperCase():x.length===1?x:null));if(parts.some(x=>!x))return null;normalized.push(parts.join('+'));}
 return normalized.join(' → ');
}
function analyze(source,{handler=false,maxNodes=160000}={}){
 const ast=parse(source,handler);if(!ast)return {parse_ok:false,bindings:[],libraries:[],truncated:false};
 const bindings=[],libraries=[];let nodes=0,truncated=false;
 const mutations=new Set();each(ast,n=>{if(n.type==='AssignmentExpression'||n.type==='UpdateExpression'){let x=n.left||n.argument;while(x?.type==='MemberExpression')x=x.object;if(x?.type==='Identifier')mutations.add(x.name);}if(n.type==='CallExpression'&&['push','pop','shift','unshift','splice','sort','reverse','fill','copyWithin'].includes(member(n.callee))){let x=n.callee.object;while(x?.type==='MemberExpression')x=x.object;if(x?.type==='Identifier')mutations.add(x.name);}});
 function resolve(n,env,event,depth=0){
  if(!n||depth>8)return UNKNOWN;
  if(n.type==='Literal')return n.value;
  if(n.type==='TemplateLiteral'&&n.expressions.length===0)return n.quasis[0].value.cooked??n.quasis[0].value.raw;
  if(n.type==='ArrayExpression'){const values=n.elements.map(x=>resolve(x,env,event,depth+1));return values.some(x=>x===UNKNOWN)?UNKNOWN:values;}
  if(n.type==='Identifier'){if(n.name===event)return {event:true};const v=env.get(n.name);return v===undefined||mutations.has(n.name)?UNKNOWN:v;}
  if(n.type==='MemberExpression'){
   const o=resolve(n.object,env,event,depth+1),p=n.computed?resolve(n.property,env,event,depth+1):n.property.name;
   if(o?.event&&['key','code','keyCode','which','ctrlKey','altKey','shiftKey','metaKey'].includes(p))return {eventProperty:p};
   if(o&&o!==UNKNOWN&&typeof o==='object'&&Object.hasOwn(o,p))return o[p];
  }
  if(n.type==='ObjectExpression'){
   const out={};for(const p of n.properties){if(p.type!=='Property'||p.method||p.kind!=='init')return UNKNOWN;const k=p.computed?resolve(p.key,env,event,depth+1):p.key.name??p.key.value;const v=resolve(p.value,env,event,depth+1);if(v===UNKNOWN)return UNKNOWN;out[k]=v;}return out;
  }
  if(n.type==='UnaryExpression'&&n.operator==='-'&&n.argument.type==='Literal')return -n.argument.value;
  return UNKNOWN;
 }
 function condition(n,env,event){
  if(!n)return [{mods:{},extra:true}];
  if(n.type==='LogicalExpression'){
   const a=condition(n.left,env,event),b=condition(n.right,env,event);
   if(n.operator==='||')return [...a,...b].slice(0,32);
   if(n.operator==='&&')return a.flatMap(x=>b.map(y=>merge(x,y))).filter(Boolean).slice(0,32);
  }
  let value=resolve(n,env,event);if(value?.eventProperty?.endsWith('Key'))return [{mods:{[value.eventProperty]:true}}];
  if(n.type==='UnaryExpression'&&n.operator==='!'){value=resolve(n.argument,env,event);if(value?.eventProperty?.endsWith('Key'))return [{mods:{[value.eventProperty]:false}}];}
  if(n.type==='BinaryExpression'&&['===','=='].includes(n.operator)){
   let a=resolve(n.left,env,event),b=resolve(n.right,env,event);if(b?.eventProperty)[a,b]=[b,a];
   if(a?.eventProperty?.endsWith('Key')&&typeof b==='boolean')return [{mods:{[a.eventProperty]:b}}];
   if(a?.eventProperty&&b!==UNKNOWN){const key=keyName(b,a.eventProperty);if(key)return [{key,property:a.eventProperty,mods:{}}];}
  }
  if(n.type==='CallExpression'&&member(n.callee)==='includes'&&n.arguments.length===1){
   const values=resolve(n.callee.object,env,event),field=resolve(n.arguments[0],env,event);
   if(Array.isArray(values)&&values.length<=32&&['key','code','keyCode','which'].includes(field?.eventProperty)){
    const keys=values.map(v=>keyName(v,field.eventProperty));if(keys.every(Boolean))return keys.map(key=>({key,property:field.eventProperty,mods:{}}));
   }
  }
  return [{mods:{},extra:true}];
 }
 function merge(a,b){
  if(a.key&&b.key&&(a.key!==b.key||a.property!==b.property))return null;
  for(const k of Object.keys(a.mods||{}))if(k in(b.mods||{})&&a.mods[k]!==b.mods[k])return null;
  return {...a,...b,key:a.key||b.key,property:a.property||b.property,mods:{...a.mods,...b.mods},extra:a.extra||b.extra};
 }
 function calls(n){const out=[];function walk(x){if(!x||typeof x!=='object')return;if(['FunctionExpression','ArrowFunctionExpression','FunctionDeclaration'].includes(x.type))return;if(x.type==='CallExpression'){const c=x.callee;const name=c.type==='Identifier'?c.name:c.type==='MemberExpression'?member(c):'';if(name&&!['preventDefault','stopPropagation'].includes(name))out.push(name);}for(const v of Object.values(x))if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v);}walk(n);return [...new Set(out)].slice(0,8);}
 function emit(pattern,body,offset,kind='handler-condition'){
  if(!pattern?.key)return;const mods=['ctrlKey','altKey','shiftKey','metaKey'].filter(k=>pattern.mods?.[k]).map(k=>({ctrlKey:'Control',altKey:'Alt',shiftKey:'Shift',metaKey:'Meta'})[k]);
  bindings.push({key:pattern.key,property:pattern.property,output_sequence:[...mods,pattern.key].join('+'),modifier_constraints:pattern.mods||{},other_conditions:!!pattern.extra,action_calls:calls(body),offset,kind});
 }
 function walk(n,env=new Map(),event=null,guards=[{mods:{}}]){
  if(!n||typeof n!=='object'||++nodes>maxNodes){if(nodes>maxNodes)truncated=true;return;}
  if(n.type==='Program'||n.type==='BlockStatement'){
   const scope=new Map(env);for(const x of n.body)if(x.type==='VariableDeclaration')for(const d of x.declarations)if(d.id.type==='Identifier')scope.delete(d.id.name);
   for(const x of n.body){if(x.type==='VariableDeclaration')for(const d of x.declarations)if(x.kind==='const'&&d.id.type==='Identifier'&&!mutations.has(d.id.name)){const v=resolve(d.init,scope,event);if(v!==UNKNOWN)scope.set(d.id.name,v);}walk(x,scope,event,guards);}return;
  }
  if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type)){
   // A new lexical scope: shadowed names never inherit outer constants.
   const scope=new Map(env);for(const p of n.params)if(p.type==='Identifier')scope.delete(p.name);
   const p=n.params[0]?.type==='Identifier'?n.params[0].name:null;walk(n.body,scope,p,[{mods:{}}]);return;
  }
  if(n.type==='IfStatement'){
   const patterns=guards.flatMap(g=>condition(n.test,env,event).map(c=>merge(g,c))).filter(Boolean).slice(0,32);
   for(const p of patterns)emit(p,n.consequent,n.test.start);
   walk(n.consequent,new Map(env),event,patterns);if(n.alternate)walk(n.alternate,new Map(env),event,[{mods:{},extra:true}]);return;
  }
  if(n.type==='SwitchStatement'){
   const value=resolve(n.discriminant,env,event);
   for(const c of n.cases){const literal=resolve(c.test,env,event),key=value?.eventProperty?keyName(literal,value.eventProperty):null;let next=guards;if(key){const p={key,property:value.eventProperty,mods:{}};next=guards.map(g=>merge(g,p)).filter(Boolean);for(const m of next)emit(m,{body:c.consequent},c.start);}for(const x of c.consequent)walk(x,new Map(env),event,next);}return;
  }
  if(n.type==='LogicalExpression'&&n.operator==='&&'){
   for(const g of guards)for(const c of condition(n.left,env,event)){const p=merge(g,c);emit(p,n.right,n.start);}walk(n.right,env,event,guards);return;
  }
  if(n.type==='ConditionalExpression'){
   const patterns=guards.flatMap(g=>condition(n.test,env,event).map(c=>merge(g,c))).filter(Boolean).slice(0,32);
   for(const p of patterns)emit(p,n.consequent,n.test.start,'conditional-expression');
   walk(n.consequent,new Map(env),event,patterns);walk(n.alternate,new Map(env),event,[{mods:{},extra:true}]);return;
  }
  if(n.type==='CallExpression'){
   const c=n.callee,root=c.type==='Identifier'?c.name:c.object?.name,name=member(c);
   if((root==='Mousetrap'&&['bind','bindGlobal'].includes(name))||(root==='hotkeys'&&c.type==='Identifier')){
    const raw=resolve(n.arguments[0],env,event),values=typeof raw==='string'?raw.split(','):n.arguments[0]?.type==='ArrayExpression'?n.arguments[0].elements.map(x=>resolve(x,env,event)):[];
    for(const v of values){const seq=shortcut(v);if(seq)bindings.push({output_sequence:seq,key:seq,property:'library-declaration',modifier_constraints:{},other_conditions:true,action_calls:calls(n.arguments.at(-1)?.body),offset:n.start,kind:root+'-registration'});}
   }
  }
  for(const [k,v]of Object.entries(n)){if(['start','end'].includes(k))continue;if(Array.isArray(v))v.forEach(x=>walk(x,new Map(env),event,guards));else if(v&&typeof v==='object')walk(v,new Map(env),event,guards);}
 }
 walk(ast);
 for(const name of ['Mousetrap','hotkeys','keymaster','KeyboardJS'])if(new RegExp('\\b'+name+'\\b','i').test(source))libraries.push(name);
 const seen=new Set();return {parse_ok:true,truncated:truncated||bindings.length>1000,nodes,libraries,bindings:bindings.filter(b=>{const k=JSON.stringify([b.output_sequence,b.offset,b.kind,b.action_calls]);if(seen.has(k))return false;seen.add(k);return true;}).slice(0,1000)};
}
function safeAnalyze(source,options){try{return analyze(source,options);}catch(e){return {parse_ok:false,bindings:[],libraries:[],truncated:true,error:e.message.slice(0,200)};}}
module.exports={analyze:safeAnalyze,shortcut,keyName};
