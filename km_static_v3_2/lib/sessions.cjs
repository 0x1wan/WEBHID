'use strict';
const {hash}=require('./legacy.cjs');
async function attachSiteSession(ctx,site){ctx.__diagnosticSession={id:hash([site.site,Date.now(),Math.random()]).slice(0,12),headed:null,active:null,lastAt:0,blocks:0,attempts:0};return ctx;}
async function getHeaded(ctx,make){const s=ctx.__diagnosticSession;if(!s.headed){const state=await ctx.storageState();s.headed=await make(state);s.headed.__sessionId=s.id+'-headed';}return s.headed;}
async function closeSiteSession(ctx){if(ctx.__diagnosticSession?.headed)await ctx.__diagnosticSession.headed.close();await ctx.close();}
module.exports={attachSiteSession,getHeaded,closeSiteSession};
