export function webOrigin(value) {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol)) return url.origin;
  } catch { /* Restricted tabs and opaque documents have no selectable origin. */ }
  return null;
}

export async function blockedSites() {
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  const result = new Map();
  for (const rule of rules) {
    const filter = rule.condition.urlFilter;
    const origin = filter?.startsWith("|") && webOrigin(filter.slice(1));
    if (origin && filter === "|" + origin + "/" && rule.action.responseHeaders?.some(
      h => h.header.toLowerCase() === "permissions-policy" && h.value === "hid=()")) {
      result.set(origin, rule.id);
    }
  }
  return result;
}

export function setBlocked(origin, blocked) {
  if (!origin || origin !== webOrigin(origin)) throw new Error("유효한 사이트를 선택하세요.");
  return navigator.locks.request("hidview-site-rules", async () => {
    const existing = (await blockedSites()).get(origin);
    if (blocked && existing === undefined) {
      const all = await chrome.declarativeNetRequest.getDynamicRules();
      const used = new Set(all.map(rule => rule.id));
      let id = 1;
      while (used.has(id)) id++;
      await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [{
        id, priority: 1, action: { type: "modifyHeaders", responseHeaders: [
          { header: "Permissions-Policy", operation: "append", value: "hid=()" }
        ] }, condition: { urlFilter: "|" + origin + "/", resourceTypes: ["main_frame", "sub_frame"] }
      }] });
    } else if (!blocked && existing !== undefined) {
      await chrome.declarativeNetRequest.updateDynamicRules({removeRuleIds: [existing]});
    }
  });
}
