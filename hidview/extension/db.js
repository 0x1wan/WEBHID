import { analyze } from "./analysis.js";
import { hasDeviceAccess } from "./status.js";

import { definitions } from "./definitions.js";
// Keep one channel header per second/chunk. Preserve sample times and flags
// needed by the existing tests of coincidence, burst size and background bins.
function archive(store, old) {
  const {id,wallTime,completedWallTime,byteLength,changed,symbolStats,backgroundSymbols,predictionStats,prefix,
    monotonicMs,requestOptions,errorMessage,channelCandidates,...header} = old;
  const expires = (completedWallTime ?? wallTime) + 120000;
  if (expires <= Date.now()) return;
  const key = JSON.stringify([Math.floor(wallTime/1000), Math.floor(id/128),header]);
  const read = store.get(key);
  read.onsuccess = () => {
    const bucket = read.result ?? {id:key, header, samples:[], expires};
    bucket.samples.push({id,wallTime,completedWallTime,byteLength,changed,symbolStats,backgroundSymbols,predictionStats,prefix});
    bucket.expires = Math.max(bucket.expires, expires);
    store.put(bucket);
  };
}
function unpack(buckets) {
  const cutoff = Date.now()-120000;
  return buckets.flatMap(b => b.samples.filter(s => (s.completedWallTime ?? s.wallTime)>cutoff)
    .map(s => ({...b.header,...s,summary:true})));
}
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open("hidview-l0", 3);
  request.onupgradeneeded = event => {
    request.result.createObjectStore("window", {keyPath:"id"}).createIndex("time","expires");
    if (event.oldVersion < 1) request.result.createObjectStore("calls", { keyPath: "id", autoIncrement: true });
    if (event.oldVersion < 2) request.result.createObjectStore("grants", {keyPath: "documentId"});
    if (event.oldVersion < 2) request.result.createObjectStore("incidents", {keyPath: ["origin", "axis", "trigger"]});
  };
  request.onsuccess = () => {
    const db = request.result;
    db.onversionchange = () => db.close();
    resolve(db);
  };
  request.onerror = () => reject(request.error?.name === "VersionError"
    ? new Error("HIDVIEW가 업데이트되었습니다. 이 페이지를 새로고침해주세요.") : request.error);
});

// A stale popup may open before its first query after a reload.
database.catch(() => {});

export async function append(record) {
  const [db, [rules, profiles]] = await Promise.all([database, definitions]);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["calls", "grants", "incidents","window"], "readwrite");
    const store = transaction.objectStore("calls");
    const insert = store.add(record);
    insert.onsuccess = () => {
      if (record.documentId && hasDeviceAccess(record)) {
        transaction.objectStore("grants").put({documentId:record.documentId, tabId:record.tabId, origin:record.origin,
          topOrigin:record.topOrigin, frameId:record.frameId});
      }
      if (record.outcome !== "error" && (record.device || record.devices?.length || record.method === "referenceSession")) {
        const read = store.getAll();
        read.onsuccess = () => {
          const process = rows => {
            const refs = rows.filter(r => r.method === "referenceSession");
            const local = record.method === "referenceSession" ? rows : rows.filter(r => r.documentId === record.documentId);
            const byId = new Map(rows.map(r => [r.id,r]));
            for (const site of analyze(local, refs, rules, profiles)) {
              for (const obs of site.observations) {
                if (obs.level !== 3 || !obs.ids.includes(insert.result)) continue;
                const end = byId.get(obs.ids.at(-1));
                if (!end) continue;
                transaction.objectStore("incidents").put({origin:site.origin, axis:obs.axis,
                  trigger:end.id, time:end.completedWallTime ?? end.wallTime, text:obs.text,
                  evidence:obs.ids, documentId:end.documentId, tabId:end.tabId, topOrigin:end.topOrigin, frameId:end.frameId});
              }
            }
          };
          const devices = record.devices ?? (record.device ? [record.device] : []);
          const needsHistory = devices.some(d => !read.result.some(r => r.id !== insert.result &&
            r.documentId === record.documentId && (r.devices ?? [r.device]).some(old => old?.instance === d.instance)));
          if (record.method === "referenceSession" || (insert.result > 500 && needsHistory)) {
            const archived = transaction.objectStore("window").index("time").getAll(IDBKeyRange.lowerBound(Date.now(),true));
            archived.onsuccess = () => process([...unpack(archived.result),...read.result]);
          } else process(read.result);
        };
      }
      if (insert.result > 500) {
        const evict = store.get(insert.result-500);
        evict.onsuccess = () => {
          const old = evict.result;
          if (!old) return;
          archive(transaction.objectStore("window"),old);
          store.delete(old.id);
        };
      }
    };
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function latest(name = "calls") {
  const db = await database;
  if (name === "window") {
    const tx = db.transaction(["calls","window"]);
    const read = req => new Promise((resolve,reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const [raw, older] = await Promise.all([read(tx.objectStore("calls").getAll()),
      read(tx.objectStore("window").index("time").getAll(IDBKeyRange.lowerBound(Date.now(),true)))]);
    return raw.reverse().concat(unpack(older).sort((a,b) => b.id-a.id));
  }
  return new Promise((resolve, reject) => {
    const read = db.transaction(name).objectStore(name).getAll();
    read.onsuccess = () => resolve(read.result.reverse());
    read.onerror = () => reject(read.error);
  });
}

export async function pruneWindow() {
  const db = await database;
  const tx = db.transaction("window","readwrite");
  const store = tx.objectStore("window");
  const cursor = store.index("time").openKeyCursor(IDBKeyRange.upperBound(Date.now()));
  cursor.onsuccess = () => {
    if (!cursor.result) return;
    store.delete(cursor.result.primaryKey);
    cursor.result.continue();
  };
}

export async function saveAmbientIncidents(sites,rows,saved) {
  const byId=new Map(rows.map(r=>[r.id,r]));
  const fresh=[];
  for (const site of sites) for (const obs of site.observations) {
    if (obs.level!==3 || obs.context!=="다른 탭 입력") continue;
    const end=byId.get(obs.ids.at(-1));
    if (!end || saved.some(i=>i.origin===site.origin && i.axis==="read" && i.trigger===end.id)) continue;
    fresh.push({origin:site.origin,axis:"read",trigger:end.id,time:end.wallTime,text:obs.text,
      evidence:obs.ids.filter(Number.isSafeInteger),documentId:end.documentId,tabId:end.tabId,
      topOrigin:end.topOrigin,frameId:end.frameId});
  }
  if (!fresh.length) return;
  const db=await database;
  const tx=db.transaction("incidents","readwrite");
  for (const item of fresh) tx.objectStore("incidents").put(item);
  await new Promise((resolve,reject)=>{ tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error); });
}
