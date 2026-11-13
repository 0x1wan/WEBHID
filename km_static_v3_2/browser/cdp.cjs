'use strict';
async function crosscheck(context,page){
 let session;const rows=[];try{
  session=await context.newCDPSession(page);
  const targets=await page.evaluate(()=>['window','document','body',...Array.from(document.querySelectorAll('button,input[type="submit"],[role="button"]')).filter(x=>x.id).slice(0,10).map(x=>'#'+CSS.escape(x.id))]);
  for(const target of targets){try{
   const expression=target==='window'?'window':target==='document'?'document':'document.querySelector('+JSON.stringify(target)+')';
   const obj=await session.send('Runtime.evaluate',{expression,objectGroup:'webhid-diagnostic'});if(!obj.result.objectId)continue;
   const result=await session.send('DOMDebugger.getEventListeners',{objectId:obj.result.objectId,depth:0});
   rows.push({target,listeners:result.listeners.filter(h=>['keydown','keyup','keypress','click','submit'].includes(h.type)).map(h=>({type:h.type,capture:h.useCapture,passive:h.passive,once:h.once,script_id:h.scriptId,line:h.lineNumber,column:h.columnNumber,description:(h.originalHandler?.description||h.handler?.description||'').slice(0,20000)}))});
  }catch(e){rows.push({target,error:e.message.slice(0,300)});}}
  await session.send('Runtime.releaseObjectGroup',{objectGroup:'webhid-diagnostic'});
 }catch(e){rows.push({error:e.message.slice(0,300)});}finally{if(session)await session.detach().catch(()=>{});}return rows;
}
module.exports={crosscheck};
