'use strict';
const base=require('./core-base.cjs');
const diag=require('./diagnostics.cjs');
function annotate(obs){base.annotate(obs);return diag.annotateDetails(obs);}
function classifyPage(obs,expected){const status=base.classifyPage(obs,expected);if(status.status!=='ready')return status;
 const content=obs.frames.find(f=>f.is_top)?.dom?.content_signals;
 if(content?.skeletons>=8&&content.price_tokens===0&&expected.page_type!=='cart')return {status:'partial_content',reason:'반복 로딩 placeholder가 남고 가격 정보가 아직 관측되지 않음'};
 return status;
}
function buildRecords(obs,status,rawRef,browserVersion){
 const keyOnly={...obs,frames:obs.frames.map(f=>({...f,handlers:(f.handlers||[]).map(h=>diag.KEY_TYPES.has(h.type)?h:{...h,removed:true})}))};
 return base.buildRecords(keyOnly,status,rawRef,browserVersion).map(r=>diag.enrichRecord(r,obs));
}
const FIELDS=[...base.FIELDS,'binding_state','target_state','effect_state','confirmation_state','reachability_reasons','consequence_reasons','confirmation_reasons','evidence_gaps','static_effect_signals','associated_handler_calls','associated_handler_refs','form_action','form_method','navigation_href','next_step'];
module.exports={...base,annotate,classifyPage,buildRecords,FIELDS};
