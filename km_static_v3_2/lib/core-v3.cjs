'use strict';
const base=require('./core-v22.cjs');const quality=require('./quality.cjs');const {shortcut}=require('./ast.cjs');
function buildRecords(obs,status,ref,browser){const copy={...obs,frames:obs.frames.map(f=>({...f,dom:f.dom?{...f.dom,controls:f.dom.controls.map(c=>({...c,shortcuts:[...(c.shortcuts||[]),...(c.shortcuts||[]).filter(d=>['data-hotkey','data-shortcut','data-keyboard-shortcut'].includes(d.attribute)).map(d=>({attribute:'aria-keyshortcuts',value:shortcut(d.value)})).filter(d=>d.value&&!d.value.includes(' → '))]}))}:null}))};
 const rows=base.buildRecords(copy,status,ref,browser);for(const r of rows){if(r.evidence_source!=='static-dom'||r.reach_path!=='hotkey')continue;const p=r.evidence_ref.split('#/')[1].split('/'),c=obs.frames[Number(p[1])].dom.controls[Number(p[4])];if(c?.shortcuts?.some(d=>d.attribute!=='aria-keyshortcuts'&&shortcut(d.value)===r.output_sequence)&&!c.shortcuts.some(d=>d.attribute==='aria-keyshortcuts'&&d.value.split(/\s+/).includes(r.output_sequence))){r.binding_basis='custom-declaration';r.binding_state='declaration_only';r.target_state='dom_target_identified';r.candidate_note='비표준 단축키 속성 선언. 실제 구현·발동 미검증';}}
 return rows;
}
module.exports={...base,buildRecords,classifyPage:quality.classifyPage};
