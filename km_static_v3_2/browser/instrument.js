/* Observation only. Listener functions are never invoked or replaced. */
(() => {
  'use strict';
  const STORE = '__tier1CollectorV1';
  if (window[STORE]) return;
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  const records = [], targetMap = new WeakMap();
  const LIMIT = 8000, SOURCE_LIMIT = 20000;
  let dropped = 0, failures = 0, targetId = 0, keyboardCount=0, actionCount=0;
  function cap(options) { return typeof options === 'boolean' ? options : !!options?.capture; }
  function bucket(target) {
    if (!targetMap.has(target)) targetMap.set(target, {id: ++targetId, entries: []});
    return targetMap.get(target);
  }
  EventTarget.prototype.addEventListener = function(type, listener, options) {
    const returned = add.call(this, type, listener, options);
    if (!['keydown','keyup','keypress','click','submit'].includes(type) || !listener) return returned;
    try {
      if (options?.signal?.aborted) return returned;
      const target = bucket(this), capture = cap(options);
      if (target.entries.some(r => r.listener === listener && r.type === type && r.capture === capture && !r.removed)) return returned;
      const keyboard=['keydown','keyup','keypress'].includes(type);
      if (records.length >= LIMIT || keyboard&&keyboardCount>=5000 || !keyboard&&actionCount>=3000) { dropped++; return returned; }
      let source = '';
      if (typeof listener === 'function') source = Function.prototype.toString.call(listener);
      else {
        const d=Object.getOwnPropertyDescriptor(listener,'handleEvent') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(listener)||{},'handleEvent');
        if(typeof d?.value==='function')source=Function.prototype.toString.call(d.value);
      }
      const record = {seq: records.length, type, capture, once: !!options?.once, target_id: target.id,
        listener, element: this, source: source.slice(0, SOURCE_LIMIT), source_truncated: source.length > SOURCE_LIMIT,
        listener_kind: typeof listener === 'function' ? 'function' : 'object', removed: false,
        stack: String(new Error().stack || '').split('\n').slice(2, 9), registered_ms: Math.round(performance.now())};
      records.push(record); target.entries.push(record);if(keyboard)keyboardCount++;else actionCount++;
      if (options?.signal) add.call(options.signal, 'abort', () => { record.removed = true; record.removal_reason = 'signal-aborted'; }, {once:true});
    } catch { failures++; }
    return returned;
  };
  EventTarget.prototype.removeEventListener = function(type, listener, options) {
    const returned = remove.call(this, type, listener, options);
    try {
      const capture = cap(options);
      for (const r of targetMap.get(this)?.entries || []) if (r.listener === listener && r.type === type && r.capture === capture && !r.removed) { r.removed = true; r.removal_reason = 'removeEventListener'; }
    } catch { failures++; }
    return returned;
  };
  Object.defineProperty(window, STORE, {value: {records, stats: () => ({dropped, failures, keyboard_count:keyboardCount,action_count:actionCount,limit: LIMIT, source_limit: SOURCE_LIMIT})}, configurable: true});
})();
