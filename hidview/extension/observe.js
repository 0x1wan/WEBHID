(() => {
  let hid;
  try {
    const policy = document.permissionsPolicy ?? document.featurePolicy;
    if (policy?.allowsFeature("hid") !== false) hid = navigator.hid;
  } catch { return; }
  const manager = hid ? Object.getPrototypeOf(hid) : globalThis.HID?.prototype;
  if (!manager) return;
  const dispatch = document.dispatchEvent.bind(document);
  const policyTarget = document.createComment("hidview");
  let restricted = null;
  const policyReady = new Promise(resolve => {
    // Missing policy information must not silently permit a write.
    const timer = setTimeout(() => { restricted = true; resolve(); }, 3000);
    policyTarget.addEventListener("policy", event => {
      restricted = event.detail !== false;
      clearTimeout(timer);
      resolve();
    });
  });
  function connectPolicy() {
    document.appendChild(policyTarget);
    policyTarget.dispatchEvent(new Event("hidview:init-write-policy", {bubbles:true}));
    policyTarget.remove();
  }
  document.addEventListener("hidview:bridge-ready", connectPolicy, {once:true});
  policyTarget.addEventListener("policy-connected", () => {
    document.removeEventListener("hidview:bridge-ready", connectPolicy);
  }, {once:true});
  connectPolicy();
  const observed = new WeakSet();
  const hashes = new WeakMap();
  const pendingInfo = new WeakMap();
  const channelIndexes = new WeakMap();
  const deviceIds = new WeakMap();
  const lastReports = new WeakMap();
  const distributions = new WeakMap();
  const backgrounds = new WeakMap();
  const predictors = new WeakMap();
  let nextDeviceId = 1;
  const direction = {
    sendReport: "output", sendFeatureReport: "feature-out",
    receiveFeatureReport: "feature-in", inputreport: "input"
  };
  function context(method) {
    return { method, wallTime: Date.now(), monotonicMs: performance.now(),
      visibility: document.visibilityState, focused: document.hasFocus() };
  }
  async function publish(record) {
    try {
      const devices = record.devices ?? (record.device ? [record.device] : []);
      await Promise.all(devices.map(async device => {
        device.collectionHash = await pendingInfo.get(device);
      }));
      dispatch(new CustomEvent("hidview:record", { detail: JSON.stringify(record) }));
    } catch {
      // Collection is best effort.
    }
  }
  function deviceInfo(device) {
    if (!deviceIds.has(device)) deviceIds.set(device, nextDeviceId++);
    const info = { vendorId: device.vendorId, productId: device.productId,
      productName: device.productName, instance: deviceIds.get(device) };
    if (device.collections.some(c => c.usagePage >= 0xff00)) info.vendorCollection = true;
    if (!hashes.has(device)) {
      hashes.set(device, collectionHash(device).catch(() => null));
    }
    pendingInfo.set(info, hashes.get(device));
    return info;
  }
  async function collectionHash(device) {
    const canonical = JSON.stringify(device.collections, (_, value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
    });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }
  function filterSnapshot(options) {
    const snapshot = {};
    for (const key of ["filters", "exclusionFilters"]) {
      const list = options && Object.getOwnPropertyDescriptor(options, key)?.value;
      if (!Array.isArray(list)) continue;
      snapshot[key] = list.slice(0, 64).map(filter => {
        const values = {};
        for (const field of ["vendorId", "productId", "usagePage", "usage"]) {
          const value = Object.getOwnPropertyDescriptor(filter, field)?.value;
          if (Number.isInteger(value)) values[field] = value;
        }
        return values;
      });
    }
    return snapshot;
  }
  function report(record, device, reportId, byteLength) {
    record.direction = direction[record.method];
    if (Number.isInteger(reportId)) record.reportId = reportId;
    if (Number.isSafeInteger(byteLength)) record.byteLength = byteLength;
    const field = { input: "inputReports", output: "outputReports",
      "feature-in": "featureReports", "feature-out": "featureReports" }[record.direction];
    if (!channelIndexes.has(device)) {
      const index = new Map();
      for (const [collectionIndex, root] of device.collections.entries()) {
        const pending = [root];
        const entries = new Map();
        while (pending.length) {
          const collection = pending.pop();
          for (const type of ["inputReports", "outputReports", "featureReports"]) {
            for (const descriptor of collection[type] ?? []) {
              const key = type + ":" + descriptor.reportId;
              const items = descriptor.items;
              const known = items?.length && items.every(item =>
                Number.isSafeInteger(item.reportSize) && item.reportSize > 0 &&
                Number.isSafeInteger(item.reportCount) && item.reportCount > 0);
              const bits = known ? items.reduce((n,i) => n + i.reportCount*i.reportSize, 0) : null;
              // A shared ID described in several nested collections may be a
              // single composite report. Do not guess its length from one part.
              entries.set(key, entries.has(key) || bits == null ? null : Math.ceil(bits/8));
            }
          }
          pending.push(...(collection.children ?? []));
        }
        for (const [key,length] of entries) {
          if (!index.has(key)) index.set(key, []);
          index.get(key).push({usagePage:root.usagePage, usage:root.usage, collectionIndex, length});
        }
      }
      channelIndexes.set(device, index);
    }
    const all = channelIndexes.get(device).get(field + ":" + reportId) ?? [];
    // A numbered feature read may include the OS-supplied leading ID byte.
    const lengths = record.direction === "feature-in" && reportId > 0 ? [byteLength,byteLength-1] : [byteLength];
    const candidates = all.length === 1 ? all :
      all.filter(c => c.length == null || byteLength == null || lengths.includes(c.length));
    const chosen = candidates.length === 1 && (all.length === 1 || lengths.includes(candidates[0].length));
    record.channelResolution = chosen ? (all.length === 1 ? "id" : "length") : "unresolved";
    record.channels = chosen ? [{usagePage:candidates[0].usagePage, usage:candidates[0].usage}] : [];
    if (!chosen || all.length > 1) record.channelCandidates = all.slice(0,32);
    if (chosen) record.collectionIndex = candidates[0].collectionIndex;
  }
  function watch(device) {
    if (observed.has(device)) return;
    observed.add(device);
    device.addEventListener("inputreport", event => {
      const record = context("inputreport");
      report(record, device, event.reportId, event.data.byteLength);
      describePayload(record, device, event.data);
      publish({ ...record, device: deviceInfo(device), outcome: "event" });
    });
  }

  // Keep only a change flag in the log. Compare consecutive samples on the
  // same vendor channel; a first sample is never counted as a change.
  function describePayload(record, device, source) {
    if (record.channels?.length !== 1 || record.channels[0].usagePage < 0xff00) return;
    if (!ArrayBuffer.isView(source) && !(source instanceof ArrayBuffer)) return;
    const bytes = ArrayBuffer.isView(source)
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);
    if (record.direction === "output" && record.channels.length === 1 &&
        record.channels[0].usagePage === 0xff60 && record.channels[0].usage === 0x61) {
      record.prefix = Array.from(bytes.subarray(0, 3));
    }
    if (record.direction === "output" && record.reportId === 0 && bytes.length === 32 &&
        record.channels[0].usagePage === 0xff60 && [0x61,0x63].includes(record.channels[0].usage)) {
      if ([69,50,72,76,1,3].every((v,i) => bytes[i] === v) &&
          [66,79,79,84].every((v,i) => bytes[12+i] === v)) record.bootCommandShape = true;
    }
    if (bytes.length > 4096) return;
    if (!lastReports.has(device)) lastReports.set(device, new Map());
    const history = lastReports.get(device);
    const key = [record.direction, record.reportId, record.collectionIndex].join(":");
    const previous = history.get(key);
    if (previous) record.changed = previous.length !== bytes.length || bytes.some((v, i) => v !== previous[i]);
    if (record.method === "inputreport") {
      if (!backgrounds.has(device)) backgrounds.set(device,new Map());
      const windows = backgrounds.get(device);
      if (record.focused && record.visibility === "visible") windows.delete(key);
      if (!predictors.has(device)) predictors.set(device,new Map());
      const channels = predictors.get(device);
      const state = channels.get(key) ?? {recent:[],delta:null};
      let signature = 2166136261;
      for (const v of bytes) signature = Math.imul(signature ^ v,16777619);
      if (record.changed && (!record.focused || record.visibility === "hidden")) {
        // Bound transient symbol counts to one uninterrupted background sample.
        let sample = windows.get(key);
        if (!sample || record.wallTime-sample.start >= 120000 || sample.n >= 512) {
          sample = {start:record.wallTime,counts:new Map(),n:0,peak:0};
          windows.set(key,sample);
        }
        const count = (sample.counts.get(signature) ?? 0)+1;
        sample.counts.set(signature,count);
        sample.peak = Math.max(sample.peak,count);
        sample.n++;
        record.backgroundSymbols = {start:sample.start, samples:sample.n,
          alphabet:sample.counts.size, top1:sample.peak/sample.n};
      }
      const token = bytes.length + "/" + signature;
      if (previous) {
        const delta = previous.length === bytes.length ? bytes.map((v,i) => v-previous[i]) : null;
        const steady = delta && state.delta?.length === delta.length && delta.every((v,i) => v === state.delta[i]);
        const h = state.recent;
        const cyclic = [2,3,4].some(n => h.length >= 2*n && token === h[h.length-n] &&
          h.slice(-n).every((v,i) => v === h[h.length-2*n+i]));
        const predicted = !record.changed || steady || cyclic;
        const bin = Math.floor(record.wallTime/2000);
        if (state.bin !== bin || state.focused !== record.focused || state.visibility !== record.visibility) {
          Object.assign(state,{bin,focused:record.focused,visibility:record.visibility,predicted:0,novel:0});
        }
        if (predicted) state.predicted++; else state.novel++;
        record.predictionStats = {predicted:state.predicted,novel:state.novel};
        state.delta = delta;
      }
      state.recent.push(token);
      if (state.recent.length > 8) state.recent.shift();
      channels.set(key,state);
    }
    history.set(key, bytes.slice());
    if (record.changed && ["input", "feature-in"].includes(record.direction)) {
      // Retain symbol counts only within one two-second bin. Persistent records
      // contain aggregate entropy, never a symbol or a payload fingerprint.
      if (!distributions.has(device)) distributions.set(device, new Map());
      const groups = distributions.get(device);
      const bin = Math.floor(record.wallTime / 2000);
      const background = !record.focused || record.visibility === "hidden";
      let state = groups.get(key);
      if (!state || state.bin !== bin || state.background !== background) {
        state = { bin, background, counts: new Map(), n: 0, sum: 0 };
        groups.set(key, state);
      }
      if (state.n < 512) {
        let symbol = 2166136261;
        for (const byte of bytes) symbol = Math.imul(symbol ^ byte, 16777619);
        const n = state.counts.get(symbol) ?? 0;
        state.counts.set(symbol, n + 1);
        state.n++;
        state.sum += (n + 1) * Math.log2(n + 1) - (n ? n * Math.log2(n) : 0);
        state.peak = Math.max(state.peak ?? 0,n+1);
        record.symbolStats = { top1:state.peak/state.n, samples: state.n, alphabet: state.counts.size,
          entropy: Math.max(0, Math.log2(state.n) - state.sum / state.n) };
      }
    }
  }

  for (const name of ["connect", "disconnect"]) {
    if (!hid) break;
    try { hid.addEventListener(name, event => {
      if (name === "connect") watch(event.device);
      publish({ ...context(name), device: deviceInfo(event.device), outcome: "event" });
    }); } catch { break; }
  }

  function wrap(proto, method, listsDevices = false) {
    const descriptor = proto && Object.getOwnPropertyDescriptor(proto, method);
    if (!descriptor) return;
    const native = descriptor.value;
    function wrapped(...args) {
      const outgoing = method === "sendReport" || method === "sendFeatureReport";
      if (outgoing && restricted === null) {
        const source = args[1];
        if (ArrayBuffer.isView(source)) args[1] = new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice();
        else if (source instanceof ArrayBuffer) args[1] = source.slice(0);
        return policyReady.then(() => Reflect.apply(wrapped, this, args));
      }
      const record = context(method);
      const fail = error => publish({ ...record, outcome: "error",
        errorName: String(error?.name), errorMessage: String(error?.message) });
      try {
        if (method === "requestDevice") record.requestOptions = filterSnapshot(args[0]);
        if (!listsDevices) {
          record.device = deviceInfo(this);
          watch(this);
          if (direction[method]) {
            const source = args[1];
            const bytes = ArrayBuffer.isView(source) || source instanceof ArrayBuffer ?
              source.byteLength : undefined;
            report(record, this, args[0], bytes);
          }
        }
      } catch {
        // Invalid receivers and argument errors belong to the native call.
      }
      let pending;
      if (outgoing && restricted) {
        const error = new DOMException("HIDVIEW 기기 변경 제한", "NotAllowedError");
        record.policyBlocked = true;
        fail(error);
        return Promise.reject(error);
      }
      let sentData;
      if (record.direction === "output" || record.direction === "feature-out") {
        try {
          const source = args[1];
          if (source?.byteLength <= 4096) sentData = ArrayBuffer.isView(source)
            ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice() :
              new Uint8Array(source).slice();
        } catch { /* The native call handles invalid arguments. */ }
      }
      try {
        pending = Reflect.apply(native, this, args);
      } catch (error) {
        fail(error);
        throw error;
      }
      return pending.then(result => {
        try {
          record.completedWallTime = Date.now();
          if (listsDevices) {
            for (const device of result) {
              hashes.delete(device);
              channelIndexes.delete(device);
            }
            result.forEach(watch);
            record.devices = result.map(deviceInfo);
          }
          if (method === "receiveFeatureReport") {
            report(record, this, args[0], result.byteLength);
            describePayload(record, this, result);
          }
          if (sentData) describePayload(record, this, sentData);
          publish({ ...record, outcome: "success" });
        } catch {
          // Preserve native results even if metadata is unavailable.
        }
        return result;
      }, error => {
        fail(error);
        throw error;
      });
    }
    Object.defineProperty(proto, method, { ...descriptor, value: Object.freeze(wrapped),
      configurable: false, writable: false });
  }
  for (const name of ["getDevices", "requestDevice"]) wrap(manager, name, true);
  for (const name of ["open", "close", "sendReport", "sendFeatureReport", "receiveFeatureReport"]) {
    wrap(globalThis.HIDDevice?.prototype, name);
  }
})();
