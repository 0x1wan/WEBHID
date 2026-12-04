import { append } from "./db.js";
import { scheduleBadge } from "./badge.js";

const directions = new Map([
  ["sendReport", "output"], ["sendFeatureReport", "feature-out"],
  ["receiveFeatureReport", "feature-in"], ["inputreport", "input"]
]);
const listMethods = new Set(["getDevices", "requestDevice"]);
const events = new Set(["inputreport", "connect", "disconnect"]);
const methods = new Set([...listMethods, ...events, ...directions.keys(), "open", "close"]);
const uint16 = value => Number.isInteger(value) && value >= 0 && value <= 65535;
function deviceInfo(device) {
  if (!device || !uint16(device.vendorId) || !uint16(device.productId) ||
      typeof device.productName !== "string") throw new Error("Invalid device");
  return { vendorId: device.vendorId, productId: device.productId,
    instance: Number.isSafeInteger(device.instance) && device.instance > 0 ? device.instance : null,
    productName: device.productName.slice(0, 512),
    collectionHash: typeof device.collectionHash === "string" && /^[a-f0-9]{64}$/.test(device.collectionHash)
      ? device.collectionHash : null };
}

function normalize(data) {
  const { method, wallTime, monotonicMs, visibility, focused, outcome } = data;
  if (!methods.has(method) || !Number.isSafeInteger(wallTime) || Math.abs(wallTime) > 8.64e15 ||
      !Number.isFinite(monotonicMs) || typeof focused !== "boolean" ||
      !["hidden", "visible"].includes(visibility)) return;
  if (events.has(method) ? outcome !== "event" : !["error", "success"].includes(outcome)) return;
  const record = { method, wallTime, monotonicMs, visibility, focused, outcome };
  if (Number.isSafeInteger(data.completedWallTime) && data.completedWallTime >= wallTime &&
      data.completedWallTime <= 8.64e15) record.completedWallTime = data.completedWallTime;
  if (method === "requestDevice" && data.requestOptions) {
    record.requestOptions = {};
    for (const key of ["filters", "exclusionFilters"]) {
      const list = data.requestOptions[key];
      if (!Array.isArray(list)) continue;
      record.requestOptions[key] = list.slice(0, 64).map(filter => Object.fromEntries(
        Object.entries(filter).filter(([name, value]) =>
          ["vendorId", "productId", "usagePage", "usage"].includes(name) && uint16(value))
      ));
    }
  }
  if (outcome === "error") {
    if (typeof data.errorName !== "string" || typeof data.errorMessage !== "string") return;
    record.errorName = data.errorName.slice(0, 128);
    record.errorMessage = data.errorMessage.slice(0, 1024);
  }
  if (listMethods.has(method) && outcome === "success") record.devices = data.devices.map(deviceInfo);
  if (!listMethods.has(method) && (data.device || outcome !== "error")) record.device = deviceInfo(data.device);
  if (directions.has(method)) {
    record.direction = directions.get(method);
    if (uint16(data.reportId) && data.reportId <= 255) record.reportId = data.reportId;
    if (Number.isSafeInteger(data.byteLength) && data.byteLength >= 0) record.byteLength = data.byteLength;
    if (Array.isArray(data.channels)) {
      record.channels = data.channels.filter(c => c && uint16(c.usagePage) && uint16(c.usage))
        .map(({ usagePage, usage }) => ({ usagePage, usage }));
    }
    if (typeof data.changed === "boolean") record.changed = data.changed;
    if (["length","id","unresolved"].includes(data.channelResolution)) record.channelResolution = data.channelResolution;
    if (Array.isArray(data.channelCandidates)) {
      record.channelCandidates = data.channelCandidates.slice(0,32).filter(c =>
        c && uint16(c.usagePage) && uint16(c.usage) && uint16(c.collectionIndex)).map(c => ({
          usagePage:c.usagePage, usage:c.usage, collectionIndex:c.collectionIndex,
          length:Number.isSafeInteger(c.length) && c.length >= 0 ? c.length : null
        }));
    }
    if (Number.isSafeInteger(data.collectionIndex) && data.collectionIndex >= 0) record.collectionIndex = data.collectionIndex;
    if (outcome === "error" && data.policyBlocked === true && data.errorName === "NotAllowedError") record.policyBlocked = true;
    if (record.direction === "output" && record.channels?.length === 1 &&
        record.channels[0].usagePage === 0xff60 && [0x61,0x63].includes(record.channels[0].usage) &&
        record.reportId === 0 && record.byteLength === 32 && data.bootCommandShape === true)
      record.bootCommandShape = true;
    const stats = data.symbolStats;
    const bg = data.backgroundSymbols;
    if (method === "inputreport" && record.changed && (!focused || visibility === "hidden") &&
        record.channels?.length === 1 && record.channels[0].usagePage >= 0xff00 &&
        Number.isSafeInteger(bg?.start) && bg.start <= wallTime && wallTime-bg.start < 120000 &&
        Number.isInteger(bg.samples) && bg.samples >= 1 && bg.samples <= 512 &&
        Number.isInteger(bg.alphabet) && bg.alphabet >= 1 && bg.alphabet <= bg.samples &&
        Number.isFinite(bg.top1) && bg.top1 >= 1/bg.alphabet && bg.top1 <= 1) {
      const {start,samples,alphabet,top1} = bg;
      record.backgroundSymbols = {start,samples,alphabet,top1};
    }
    const prediction = data.predictionStats;
    if (method === "inputreport" && record.channels?.length === 1 && record.channels[0].usagePage >= 0xff00 &&
        prediction && [prediction.predicted,prediction.novel].every(n => Number.isSafeInteger(n) && n >= 0)) {
      record.predictionStats = {predicted:prediction.predicted,novel:prediction.novel};
    }
    if (record.changed && ["input", "feature-in"].includes(record.direction) &&
        stats && Number.isInteger(stats.samples) && stats.samples >= 1 && stats.samples <= 512 &&
        Number.isInteger(stats.alphabet) && stats.alphabet >= 1 && stats.alphabet <= stats.samples &&
        Number.isFinite(stats.entropy) && stats.entropy >= 0 && stats.entropy <= Math.log2(stats.alphabet) + 1e-8) {
      record.symbolStats = { samples: stats.samples, alphabet: stats.alphabet, entropy: stats.entropy };
      if (Number.isFinite(stats.top1) && stats.top1 >= 0 && stats.top1 <= 1) record.symbolStats.top1 = stats.top1;
    }
    if (record.direction === "output" && record.channels?.length === 1 &&
        record.channels[0].usagePage === 0xff60 && record.channels[0].usage === 0x61 &&
        Array.isArray(data.prefix) && data.prefix.length <= 3 &&
        data.prefix.every(v => uint16(v) && v <= 255)) record.prefix = data.prefix;
  }
  return record;
}

const recentWrites = new Map();
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || message?.type !== "hidview-record") return;
  let record;
  try {
    record = normalize(message.data);
  } catch {
    return;
  }
  if (!record) return;
  let topOrigin = sender.frameId === 0 ? sender.origin : null;
  if (sender.frameId !== 0 && typeof message.topOrigin === "string") {
    try { topOrigin = new URL(message.topOrigin).origin; } catch { /* Opaque or unavailable. */ }
  }
  const key = JSON.stringify([sender.documentId,record.device?.instance]);
  if (record.device?.instance && record.outcome === "success" &&
      ["output","feature-out"].includes(record.direction) && record.channels?.length === 1 &&
      record.channels[0].usagePage >= 0xff00) {
    clearTimeout(recentWrites.get(key)?.timer);
    recentWrites.set(key,{time:record.completedWallTime ?? record.wallTime,
      timer:setTimeout(() => recentWrites.delete(key),3100)});
  } else if (record.method === "disconnect") {
    const last = recentWrites.get(key);
    if (last && record.wallTime >= last.time && record.wallTime-last.time <= 3000)
      record.previousVendorWriteTime = last.time;
    clearTimeout(last?.timer);
    recentWrites.delete(key);
  }
  append({ ...record, origin: sender.origin, topOrigin, tabId: sender.tab.id,
    frameId: sender.frameId, documentId: sender.documentId })
    .then(() => { scheduleBadge(); reply({ ok: true }); }, error => {
      console.warn("HIDVIEW:", error.message);
      reply({ ok: false });
    });
  return true;
});
