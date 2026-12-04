// Establish the private DOM target during document_start, before page scripts.
document.addEventListener("hidview:init-write-policy", event => {
  const target = event.target;
  if (target.nodeType !== Node.COMMENT_NODE) return;
  event.stopImmediatePropagation();
  target.dispatchEvent(new Event("policy-connected"));
  const ancestors = Array.from(location.ancestorOrigins);
  const keys = [...new Set([self.origin, ...ancestors])].map(origin => "restrict-write:" + origin);
  let revision = 0;
  async function update() {
    const current = ++revision;
    let blocked = true;
    try {
      const settings = await chrome.storage.local.get(keys);
      blocked = keys.some(key => settings[key] === true);
    } finally {
      if (current === revision) target.dispatchEvent(new CustomEvent("policy", {detail:blocked}));
    }
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && keys.some(key => key in changes)) update().catch(console.warn);
  });
  update().catch(console.warn);
}, {once:true, capture:true});
document.dispatchEvent(new Event("hidview:bridge-ready"));

const opened = new Set();
let timingPort, armed = false, lastInput = 0;
function connectTiming() {
  if (timingPort || !chrome.runtime?.id) return;
  const port = chrome.runtime.connect({name:"hidview-timing"});
  timingPort = port;
  port.postMessage({type:"focus",focused:document.hasFocus() && !document.hidden});
  port.onMessage.addListener(message => { armed = message.active === true; });
  port.onDisconnect.addListener(() => {
    timingPort = null;
    armed = false;
    if ((opened.size || document.hasFocus()) && chrome.runtime?.id) setTimeout(connectTiming,500);
  });
  if (opened.size) port.postMessage({type:"channel",open:true});
}
connectTiming();
window.addEventListener("focus",connectTiming);
function reportFocus() {
  timingPort?.postMessage({type:"focus",focused:document.hasFocus() && !document.hidden});
}
window.addEventListener("focus",reportFocus);
window.addEventListener("blur",reportFocus);
document.addEventListener("visibilitychange",reportFocus);
window.addEventListener("keydown", event => {
  if (armed && event.isTrusted && !event.repeat &&
      document.hasFocus() && !document.hidden) timingPort?.postMessage({type:"timing", time:Date.now()});
},true);

document.addEventListener("hidview:record", event => {
  if (event.target !== document || typeof event.detail !== "string" ||
      event.detail.length > 131072) return;
  let data;
  try {
    data = JSON.parse(event.detail);
  } catch {
    return;
  }
  const ancestors = location.ancestorOrigins;
  if (data.device && data.outcome !== "error") {
    const id = data.device.instance;
    const open = data.method === "open" && data.device.vendorCollection;
    const close = ["close","disconnect"].includes(data.method);
    const recent = data.method === "inputreport" && data.channels?.length === 1 &&
      data.channels[0].usagePage >= 0xff00 && Date.now()-lastInput > 3000;
    if (open || close || recent) {
      if (open) opened.add(id);
      if (close) opened.delete(id);
      if (recent) lastInput = Date.now();
      connectTiming();
      timingPort?.postMessage({type:"channel",open:opened.size > 0,recent});
    }
  }
  const topOrigin = window === window.top ? self.origin : ancestors.item(ancestors.length - 1);
  chrome.runtime.sendMessage({ type: "hidview-record", data, topOrigin }).then(reply => {
    if (!reply?.ok) console.warn("HIDVIEW: 로컬 기록 실패");
  }).catch(error => console.warn("HIDVIEW:", error.message));
});
