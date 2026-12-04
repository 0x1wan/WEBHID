import { analyze } from "./analysis.js";
import { latest, pruneWindow, saveAmbientIncidents } from "./db.js";
import { timingReferences } from "./tab-timing.js";
import { colors, labels, frameStatus, sourceStatus } from "./status.js";

import { definitions } from "./definitions.js";
const sourceBadges = new Set();
let scheduled = false;
let running = false;

async function refresh() {
  if (running) { scheduleBadge(); return; }
  running = true;
  try {
    const [rows, [rules, profiles], tabs, grants, incidents] = await Promise.all([
      latest("window"), definitions, chrome.tabs.query({}), latest("grants"), latest("incidents")]);
    const refs = rows.filter(r => r.method === "referenceSession").concat(timingReferences());
    const ambient = refs.filter(r => r.kind === "tabTiming");
    if (ambient.length) await saveAmbientIncidents(analyze(rows,ambient,rules,profiles),rows,incidents);
    const scores = analyze(rows,refs.filter(r => r.kind === "activityBins"),rules,profiles);
    const sources = new Set(scores.flatMap(s => s.observations.filter(o => o.level === 2 &&
      o.flow.signal === "입력량 상관").map(o => o.flow.sourceTab)));
    for (const tab of tabs.filter(t => t.active || sources.has(t.id) || sourceBadges.has(t.id) || grants.some(g => g.tabId === t.id))) {
      try {
        const frames = await chrome.webNavigation.getAllFrames({tabId: tab.id});
        const docs = new Set((frames ?? []).map(f => f.documentId));
        const local = frameStatus(grants.filter(g => g.tabId === tab.id && docs.has(g.documentId)),
          incidents, rows, refs, analyze, rules, profiles);
        const state = sourceStatus(local,scores,tab.id,docs);
        if (state !== local) sourceBadges.add(tab.id); else sourceBadges.delete(tab.id);
        const level = state.level;
        await chrome.action.setBadgeBackgroundColor({tabId: tab.id, color: colors[level]});
        await chrome.action.setBadgeTextColor({tabId:tab.id, color:level === 2 ? "#171717" : "#ffffff"});
        await chrome.action.setBadgeText({tabId: tab.id, text: level ? state.label ?? labels[level] : ""});
        await chrome.action.setTitle({tabId:tab.id, title:state.text});
      } catch { /* Tab closed during the refresh. */ }
    }
  } finally {
    running = false;
  }
}
export function scheduleBadge() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    refresh().catch(error => console.warn("HIDVIEW badge", error.message));
  }, 750);
}
chrome.tabs.onRemoved.addListener(id => sourceBadges.delete(id));
chrome.tabs.onActivated.addListener(scheduleBadge);
chrome.webNavigation.onCommitted.addListener(event => {
  if (event.frameId === 0) chrome.action.setBadgeText({tabId: event.tabId, text: ""}).catch(() => {});
  scheduleBadge();
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "hidview-window") { pruneWindow().catch(console.warn); scheduleBadge(); }
});
chrome.alarms.create("hidview-window", { periodInMinutes: 1 });
