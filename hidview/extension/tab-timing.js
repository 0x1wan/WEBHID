// Worker memory only. Ports bind state to sender documents and disappear on navigation.
const peers = new Map();
const sessions = new Map();
const closedCoverage = new Map();
function updateCoverage(p, now) {
  if (p.since != null) {
    // Only fully focused, armed bins are eligible, including observed silence.
    for (let t=Math.max(Math.ceil(p.since/2000)*2000,Math.ceil((now-120000)/2000)*2000);
         t+2000<=now; t+=2000) {
      if (!p.counts.has(t)) p.counts.set(t,0);
      p.complete.add(t);
    }
    p.since = Math.max(p.since,Math.floor(now/2000)*2000);
  }
  for (const t of p.counts.keys()) if (t<now-120000) { p.counts.delete(t); p.complete.delete(t); }
  if (!(p.focused && p.active)) p.since=null;
  else if (p.since == null) p.since=now;
}
function publish() {
  const receivers = [...peers.values()].filter(p => p.open || p.until > Date.now());
  for (const p of peers.values()) {
    const active = receivers.some(b => b.tabId !== p.tabId && b.origin !== p.origin);
    if (active === p.active) continue;
    p.active = active;
    updateCoverage(p,Date.now());
    p.port.postMessage({active});
  }
}
export function timingReferences(now = Date.now()) {
  const refs = [];
  for (const p of [...closedCoverage.values(),...peers.values()]) {
    updateCoverage(p,now);
    const bins = [...p.complete].map(t => [t,p.counts.get(t)]);
    if (bins.length >= 6) refs.push({kind:"activityBins",id:"bins-"+p.doc,
      origin:p.origin,tabId:p.tabId,documentId:p.doc,bins});
  }
  for (const [doc,s] of sessions) {
    s.marks = s.marks.filter(t => t > now-90000);
    if (!s.marks.length) { clearTimeout(s.expiry); sessions.delete(doc); continue; }
    const marks = s.marks.filter(t => t <= now-25).slice(-256);
    if (marks.length < 32) continue;
    const start = marks[0]-11, end = Math.min(now, marks.at(-1)+25);
    if (end-start < 10000 || end-start > 90000) continue;
    refs.push({kind:"tabTiming", id:"tab-"+doc, origin:s.origin, tabId:s.tabId, marks, start, end});
  }
  return refs;
}
chrome.runtime.onConnect.addListener(port => {
  const sender = port.sender;
  if (port.name !== "hidview-timing" || sender?.id !== chrome.runtime.id ||
      !sender.tab || !sender.documentId || !/^https?:\/\//.test(sender.origin)) return;
  closedCoverage.delete(sender.documentId);
  const p = {port, doc:sender.documentId, tabId:sender.tab.id, origin:sender.origin, open:false, until:0, active:false,
    focused:false,since:null,counts:new Map(),complete:new Set()};
  peers.set(port,p);
  publish();
  port.onMessage.addListener(msg => {
    if (msg.type === "focus") {
      p.focused = msg.focused === true;
      updateCoverage(p,Date.now());
    } else if (msg.type === "channel") {
      p.open = msg.open === true;
      p.until = msg.recent ? Date.now()+10000 : 0;
      clearTimeout(p.timer);
      if (p.until && !p.open) p.timer = setTimeout(publish,10050);
      publish();
    } else if (msg.type === "timing" && p.active && Number.isSafeInteger(msg.time) &&
               Math.abs(Date.now()-msg.time) <= 2000) {
      const doc = sender.documentId;
      const s = sessions.get(doc) ?? {origin:p.origin,tabId:p.tabId,marks:[]};
      if (p.focused && p.since != null && msg.time >= p.since) {
        const t = Math.floor(msg.time/2000)*2000;
        p.counts.set(t,(p.counts.get(t) ?? 0)+1);
      }
      if (s.marks.at(-1) >= msg.time) return;
      s.marks.push(msg.time);
      if (s.marks.length > 256) s.marks.shift();
      sessions.set(doc,s);
      clearTimeout(s.expiry);
      s.expiry = setTimeout(() => sessions.delete(doc),90010);
    }
  });
  port.onDisconnect.addListener(() => {
    clearTimeout(p.timer);
    peers.delete(port);
    p.active=false;
    updateCoverage(p,Date.now());
    if (p.complete.size) {
      closedCoverage.set(p.doc,p);
      setTimeout(()=>{if (closedCoverage.get(p.doc)===p) closedCoverage.delete(p.doc);},120000);
    }
    publish();
  });
});
chrome.runtime.onMessage.addListener((msg,sender,reply) => {
  if (msg?.type === "hidview-references" && sender.url === chrome.runtime.getURL("log.html")) {
    reply(timingReferences());
  }
});
