'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const {analyze}=require('../lib/ast.cjs');const {inspect}=require('../lib/semantic-evidence.cjs');
test('Fixed template key and modifiers resolve while interpolated keys remain unknown',()=>{
 const a=analyze('e=>{if(e.key===`Enter`&&!e.shiftKey)send();if(e.key===`Escape`)close();if(e.key===`${value}`)other()}',{handler:true});
 assert.deepEqual(a.bindings.map(x=>x.output_sequence),['Enter','Escape']);assert.equal(a.bindings[0].modifier_constraints.shiftKey,false);
});
test('Membership in a literal key list resolves only positive known candidates',()=>{
 const a=analyze('e=>{if([`Enter`,` `].includes(e.key))go();if(![`Escape`].includes(e.key))other();if(keys.includes(e.key))dynamic()}',{handler:true});
 assert.deepEqual(a.bindings.map(x=>x.output_sequence),['Enter','Space']);
});
test('Immutable key array and ternary retain conditional scope',()=>{
 const src='e=>{const keys=[`ArrowUp`,`ArrowDown`];keys.includes(e.key)?document.querySelector(`#box`).focus():fetch(`/unrelated`,{method:`POST`})}';
 const a=analyze(src,{handler:true});assert.deepEqual(a.bindings.map(x=>x.output_sequence),['ArrowUp','ArrowDown']);
 const s=inspect(src,{bindingOffset:a.bindings[0].offset});assert.equal(s.requests.length,0);assert.equal(s.dom_operations[0].kind,'focus');
});
test('Mutated or dynamic key list never becomes a resolved static list',()=>{
 for(const src of ['e=>{const keys=[`Enter`];keys[0]=read();if(keys.includes(e.key))go()}','e=>{const keys=[`Enter`];keys.push(read());if(keys.includes(e.key))go()}','e=>{if([`Enter`,dynamic].includes(e.key))go()}','e=>{if([`Enter`].includes(other.key))go()}'])assert.equal(analyze(src,{handler:true}).bindings.length,0);
});
test('Fixed request templates retain endpoints and method without evaluating interpolation',()=>{
 const a=inspect('()=>fetch(`/payment`,{method:`POST`})');assert.equal(a.requests[0].url,'/payment');assert.equal(a.requests[0].method,'POST');
 assert.equal(inspect('()=>fetch(`/payment/${id}`,{method:`POST`})').requests[0].url,null);
});
test('Selected template key branch records cancellation and focus separately from another key request',()=>{
 const src='e=>{if(e.key===`Escape`){e.preventDefault();document.querySelector(`#dialog`).focus()}if(e.key===`Enter`)fetch(`/pay`,{method:`POST`})}';const a=analyze(src,{handler:true});
 const result=inspect(src,{bindingOffset:a.bindings.find(b=>b.key==='Escape').offset});assert.equal(result.requests.length,0);assert.equal(result.event_operations[0].kind,'preventDefault');assert.equal(result.method_signals[0].kind,'focus');
});
