export const colors = ["#536172", "#087a40", "#ffcc00", "#cb152b"];
export const labels = ["대기", "정상", "의심", "위험"];

colors[2.5] = "#c05a00";
labels[2.5] = "iframe";

export function caller(row) {
  const origin = row.origin && row.origin !== "null" ? row.origin : "출처 미확인";
  if (row.frameId === 0) return `최상위 페이지 ${origin}`;
  if (row.frameId == null) return `${origin} (프레임 미확인)`;
  return `iframe ${origin}`;
}

export function sourceStatus(local, scores, tabId, docs) {
  if (!docs || local.level > 2) return local;
  for (const site of scores) for (const {level,flow} of site.observations) {
    if (level === 2 && flow.signal === "입력량 상관" && flow.sourceTab === tabId &&
        docs.has(flow.sourceDocument)) return {level:2,
      text:`이 탭의 입력이 다른 출처(${site.origin})의 장치 채널과 상관됨 · 키 유출 의심`};
  }
  return local;
}
const activities = {
  sendReport: "장치 쓰기", sendFeatureReport: "피처 쓰기", receiveFeatureReport: "피처 읽기",
  inputreport: "입력 리포트 수신", close: "장치 연결 종료"
};

export function hasDeviceAccess(row) {
  return row.outcome !== "error" && (row.devices?.length > 0 ||
    (row.device && ["open", "connect", "inputreport", "sendReport", "sendFeatureReport", "receiveFeatureReport"].includes(row.method)));
}

export function frameStatus(grants, incidents, rows, references, analyze, rules, profiles) {
  if (!grants.length) return {level: 0, text: "이 탭에서 WebHID 장치 권한 승인을 기다리고 있습니다."};
  const docs = new Set(grants.map(g => g.documentId));
  const origins = new Set(grants.map(g => g.origin));
  const saved = incidents.filter(i => origins.has(i.origin)).sort((a,b) => b.time-a.time)[0];
  if (saved) return {level: 3, time: saved.time, text: `${caller(saved)}에서 ${saved.text}`};
  const local = rows.filter(r => docs.has(r.documentId));
  const scores = analyze(local, references, rules, profiles);
  const strongest = scores.flatMap(s => s.observations.map(o => ({...o, origin:s.origin})))
    .sort((a,b) => b.level-a.level)[0];
  const iframe = local.find(r => r.frameId > 0 && hasDeviceAccess(r));
  if (iframe && !(strongest?.level >= 3)) return {level:2.5,time:iframe.wallTime,
    text:`${caller(iframe)}에서 ${activities[iframe.method] ?? "장치 접근"} 관측` +
      (strongest?.level === 2 ? " · " + strongest.text : "")};
  if (strongest?.level >= 2) return {level:strongest.level, text:`${caller(local.find(r => r.id === strongest.ids.at(-1)) ?? strongest)}에서 ${strongest.text}`};
  const unresolved = local.find(r => r.channelResolution === "unresolved");
  if (unresolved) return {level:1, label:"판별 제한",time:unresolved.wallTime,text:`${caller(unresolved)}에서 채널 판별 불가`};
  const last = local.find(r => r.outcome !== "error" && (r.direction || r.method === "close"));
  if (last) return {level:1, time:last.wallTime, text:`${caller(last)}에서 ${activities[last.method] ?? last.method} 관측`};
  return {level:1, text:`${caller(grants[0])}에서 장치 접근 관측`};
}
