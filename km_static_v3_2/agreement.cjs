'use strict';
// Phase-3 helper. Empty/unknown labels are reported separately, never counted as agreement.
const fs=require('node:fs');const {parseCSV}=require('./lib/legacy.cjs');
function agreement(a,b,field){
 const right=new Map(b.map(r=>[r.action_id,r]));const pairs=a.map(r=>[r[field],right.get(r.action_id)?.[field]]).filter(([x,y])=>x&&y&&x!=='unknown'&&y!=='unknown');
 const n=pairs.length;if(!n)return {paired_known:0,agreement:null,kappa:null};
 const levels=[...new Set(pairs.flat())],pa=pairs.filter(([x,y])=>x===y).length/n;
 const pe=levels.reduce((s,l)=>s+pairs.filter(([x])=>x===l).length/n*pairs.filter(([,y])=>y===l).length/n,0);
 return {paired_known:n,agreement:pa,kappa:pe===1?null:(pa-pe)/(1-pe)};
}
if(require.main===module){const [a,b]=process.argv.slice(2);if(!a||!b)throw new Error('Usage: node agreement.cjs rater-a.csv rater-b.csv');const read=p=>parseCSV(fs.readFileSync(p,'utf8'));const left=read(a),right=read(b);console.log(JSON.stringify(Object.fromEntries(['consequence_tier','confirmation_tier','reachability'].map(k=>[k,agreement(left,right,k)])),null,2));}
module.exports={agreement};
