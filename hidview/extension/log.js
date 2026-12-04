import { definitions } from "./definitions.js";
import { latest } from "./db.js";
import { analyze } from "./analysis.js";
import { drawGraph } from "./graph-view.js";
import { blockedSites, setBlocked, webOrigin } from "./site-policy.js";
import { frameStatus, sourceStatus, labels, colors, caller } from "./status.js";

const site = document.querySelector("#site");
const main = document.querySelector("main");
const status = document.querySelector("#status");
let records = [];
let deviceIndex, currentTabId;
let grants = [], incidents = [], currentDocs = null;
let indexError = false;
let references = [], rules = [], profiles = [], analysisError = false;
let viaDevices = new Set(), blocked = new Map(), firstLoad = true;
const policy = document.querySelector("#policy");
const policyStatus = document.querySelector("#policy-status");
const writeButton = document.querySelector("#restrict-write");
const writeStatus = document.querySelector("#write-status");
let writeSettings = {};

function showPolicy() {
  const origin = webOrigin(site.value);
  policy.hidden = !origin;
  writeButton.hidden = !origin;
  const restricted = writeSettings["restrict-write:" + origin] === true;
  writeButton.textContent = restricted ? "기기 변경 제한 해제" : "이 사이트에선 기기 변경 제한";
  writeButton.setAttribute("aria-pressed", String(restricted));
  writeStatus.textContent = origin ? `기기 변경 제한 ${restricted ? "켜짐" : "꺼짐"} · 페이지와 하위 프레임의 출력·피처 송신에 적용` : "";
  policy.textContent = blocked.has(origin) ? "WebHID 차단 해제" : "WebHID 차단";
  policyStatus.textContent = origin
    ? `${origin} · HIDVIEW 차단 ${blocked.has(origin) ? "켜짐" : "꺼짐"} · 변경은 페이지를 다시 불러올 때 적용됩니다.`
    : "사이트를 선택하면 WebHID 차단을 설정할 수 있습니다.";
}
writeButton.onclick = async () => {
  const origin = webOrigin(site.value);
  if (!origin) return;
  const key = "restrict-write:" + origin;
  writeButton.disabled = true;
  try {
    if (writeSettings[key]) await chrome.storage.local.remove(key);
    else await chrome.storage.local.set({[key]:true});
    await refresh();
  } catch (error) {
    writeStatus.textContent = `기기 변경 제한 설정 실패 · ${error.message}`;
  } finally { writeButton.disabled = false; }
};
policy.onclick = async () => {
  const origin = site.value;
  policy.disabled = true;
  try {
    await setBlocked(origin, !blocked.has(origin));
    blocked = await blockedSites();
    showPolicy();
  } catch (error) {
    policyStatus.textContent = `차단 설정 변경 실패 · ${error.message}`;
  } finally { policy.disabled = false; }
};

function assessment() {
  const panel = document.querySelector("#assessment");
  const applicable = grants.filter(g => currentDocs ? currentDocs.has(g.documentId) : !site.value || g.origin === site.value);
  const localState = frameStatus(applicable, incidents, records, references, analyze, rules, profiles);
  const state = sourceStatus(localState,analyze(records,references.filter(r => r.kind === "activityBins"),rules,profiles),currentTabId,currentDocs);
  const current = document.querySelector("#current");
  current.style.background = colors[state.level];
  current.style.color = state.level === 2 ? "#171717" : "white";
  current.replaceChildren(element("strong", state.label ?? labels[state.level]), element("p",
    (state.time ? new Date(state.time).toLocaleString("ko-KR") + " · " : "") + state.text));
  const history = document.querySelector("#history");
  history.replaceChildren();
  const alerts = incidents.filter(i => !site.value || site.value === i.origin || site.value === i.topOrigin).sort((a,b) => b.time-a.time);
  if (alerts.length) history.append(element("h2", "위험 관측 이력"));
  for (const i of alerts) history.append(element("p", `${new Date(i.time).toLocaleString("ko-KR")} · ${caller(i)}에서 ${i.text}`));
  const selected = records.filter(r => !site.value || r.origin === site.value || r.topOrigin === site.value);
  const results = analyze(selected, references, rules, profiles, Date.now(), viaDevices);
  panel.replaceChildren();
  if (!results.length) panel.textContent = "비활성 · 보관 기록 중 최근 2분간 관측 없음";
  if (records.some(r => r.summary)) panel.append(element("p", "최근 2분 분석에 보관 요약 포함 · 상세 원본 최근 500건"));
  const names = ["비활성", "정상", "의심", "위험"];
  for (const result of results) {
    const section = document.createElement("section");
    section.append(element("h3", result.origin));
    const permitted = grants.some(g => g.origin === result.origin);
    const local = selected.filter(r => r.origin === result.origin && (r.completedWallTime ?? r.wallTime) > Date.now()-120000);
    const unresolved = local.filter(r => r.channelResolution === "unresolved" ||
      (r.direction && r.channels?.length > 1));
    const gradeName = (score,dirs) => score === 1 && unresolved.some(r => dirs.includes(r.direction))
      ? "판별 제한" : names[score];
    const grades = element("p", permitted ? `읽기 ${gradeName(result.read,["input","feature-in"])} · 쓰기 ${gradeName(result.write,["output","feature-out"])}` : "장치 접근 권한 미관측");
    grades.className = "grade g" + Math.max(result.read, result.write);
    const child = local.find(r => r.frameId > 0 && r.outcome !== "error" && (r.device || r.devices?.length));
    if (child) section.append(element("p", `${caller(child)}에서 WebHID 관측`));
    if (unresolved.length) section.append(element("p", `채널 판별 불가 ${unresolved.length}건 · 벤더 판정 제외`));
    const lastWrite = local.filter(r => ["output","feature-out"].includes(r.direction))
      .sort((a,b) => b.wallTime-a.wallTime)[0];
    if (lastWrite) {
      const meaning = result.commands.get(lastWrite.id)?.meaning ?? (result.estimates.has(lastWrite.id) ?
        result.estimates.get(lastWrite.id).meaning + " 추정" : "명령 미상");
      section.append(element("p", new Date(lastWrite.wallTime).toLocaleTimeString() + " · " + caller(lastWrite) +
        (lastWrite.policyBlocked ? "에서 장치 쓰기 차단" : lastWrite.outcome === "error" ? "에서 송신 실패" : "에서 장치 쓰기 관측 · " + meaning)));
    }
    section.append(grades, element("p", `수신 ${result.reads}건 (숨김·포커스 밖 ${result.background}건) · 성공한 송신 ${result.writes}건`));
    if (result.background && !references.some(r => r.kind==="activityBins" && r.origin!==result.origin)) {
      section.append(element("p","활동량 비교 기준 부족 · 브라우저 밖 타이핑은 관측할 수 없습니다."));
    }
    section.append(element("p", analysisError ? "L1 규칙 파일 조회 실패" :
      `L1 식별 ${result.commands.size}건 · 추정 ${result.estimates.size}건 · 미상 ${result.writes-result.commands.size-result.estimates.size}건`));
    for (const [id, cmd] of result.estimates) {
      section.append(element("p", `#${id} ${cmd.meaning} (추정 · 미확인) · 장치 번호, 채널, 메시지 패턴 일치 · ${cmd.evidence.source}`));
    }
    for (const [id, cmd] of result.commands) {
      section.append(element("p", `#${id} ${cmd.meaning} · 위험도 ${cmd.risk} · 신뢰도 ${cmd.confidence} · ${cmd.evidence.source} / ${cmd.evidence.path} L${cmd.line}`));
    }
    const meters = result.graph.meters;
    section.append(element("p", "읽기 · 경로별 타이밍 추정 합계 " +
      (meters.timingBits == null ? "미측정" : meters.timingBits.toFixed(1) + "비트")));
    section.append(element("p", `쓰기 근거 · 사실 ${meters.writeFacts}건 · 의심 ${meters.writeCandidates}건 · 모양 점수 합계 ${meters.shapeScore.toFixed(1)}`));
    const evidenceRows = [];
    for (const axis of ["read","write"]) section.append(drawGraph(result.graph, axis, i => {
      evidenceRows[i].focus();
      evidenceRows[i].scrollIntoView({block:"center"});
    }));
    for (const path of result.paths) {
      const evidence = element("div", path.nodes.join(" → "));
      evidence.className = "flow-evidence";
      evidence.tabIndex = -1;
      evidenceRows.push(evidence);
      evidence.append(element("div", path.text));
      if (path.timingBits !== null) evidence.append(element("div",
        `시간 일치 여부의 정보량 추정 ${path.timingBits.toFixed(1)}비트 (균등 표본 가정)`));
      for (const id of new Set(path.ids)) {
        const reference = references.find(r => r.id === id);
        if (reference) {
          evidence.append(element("span", reference.kind === "activityBins" ? " 일반 탭 · 2초 입력량 집계 " :
            ` ${reference.kind === "tabTiming" ? "일반 탭" : "입력 실험"} #${id} (${reference.marks.length}회) `));
        } else if (records.find(r => r.id === id)?.summary) {
          evidence.append(element("span", ` 요약 #${id} (원본 만료) `));
        } else {
          const link = element("a", `#${id} `);
          link.href = "#record-" + id;
          link.onclick = () => {
            const details = document.querySelector(`#record-${id} details`);
            if (details) details.open = true;
          };
          evidence.append(link);
        }
      }
      section.append(evidence);
    }
    if (!result.observations.length && result.reads) {
      const vendor = local.filter(r => ["input","feature-in"].includes(r.direction) && r.channels?.length === 1 && r.channels[0].usagePage >= 0xff00);
      section.append(element("p", `벤더 읽기 ${vendor.length}건 · 값 변화 ${vendor.filter(r => r.changed).length}건 · 시간 상관 기준 통과 없음`));
    }
    panel.append(section);
  }
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function outcome(record) {
  if (record.policyBlocked) return "장치 쓰기 차단";
  if (record.outcome === "error") return `실패 · ${record.errorName}`;
  if (record.devices) return `성공 · 장치 ${record.devices.length}개`;
  const parts = [record.outcome === "event" ? "이벤트" : "성공"];
  if (record.reportId !== undefined) parts.push(`Report ID ${record.reportId}`);
  if (record.byteLength !== undefined) parts.push(`${record.byteLength} B`);
  return parts.join(" · ");
}
function render() {
  const visible = records.filter(row => !row.summary && (!site.value || row.origin === site.value || row.topOrigin === site.value));
  showPolicy();
  assessment();
  main.replaceChildren();
  status.textContent = visible.length ? `최근 기록 ${visible.length}건` : "기록이 없습니다.";
  let received = 0;
  let sent = 0;
  let backgroundReports = 0;
  for (const record of visible) {
    if (record.outcome !== "error") {
      if (["input", "feature-in"].includes(record.direction)) received += record.byteLength ?? 0;
      if (["output", "feature-out"].includes(record.direction)) sent += record.byteLength ?? 0;
      if (record.method === "inputreport" && (record.visibility === "hidden" || !record.focused)) {
        backgroundReports++;
      }
    }
    const item = document.createElement("article");
    item.id = "record-" + record.id;
    item.append(element("strong", `${record.method}${record.outcome === "event" ? "" : "()"} · ${outcome(record)}`),
      element("div", `${new Date(record.wallTime).toLocaleString()} · ${caller(record)}`));
    const details = document.createElement("details");
    details.append(element("summary", "기록 상세"));
    details.addEventListener("toggle", () => {
      if (!details.open || details.querySelector(".devices")) return;
      const section = document.createElement("div");
      section.className = "devices";
      for (const device of record.devices ?? (record.device ? [record.device] : [])) {
        const candidates = deviceIndex?.[`${device.vendorId}:${device.productId}`] ?? [];
        section.append(element("div", `${device.productName} · wave-07 VID/PID 후보 ${indexError ? "조회 실패" : candidates.length + "건"}`));
        for (const [name, source] of candidates) section.append(element("div", `${name} (${source})`));
      }
      details.prepend(section);
      details.prepend(details.querySelector("summary"));
    });
    const display = record.prefix ? { ...record, prefix: `마스킹 · ${record.prefix.length}바이트` } : record;
    details.append(element("pre", JSON.stringify(display, null, 2)));
    item.append(details);
    main.append(item);
  }
  document.querySelector("#volume").textContent = `수신 ${received} B · 송신 ${sent} B · 숨김 또는 포커스 밖 입력 리포트 ${backgroundReports}건`;
}
async function refresh() {
  try {
    if (!deviceIndex && !indexError) {
      try {
        const response = await fetch("devices.json.gz");
        if (!response.ok) throw new Error("KB unavailable");
        deviceIndex = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
      } catch {
        indexError = true;
      }
    }
    const [all, savedGrants, savedIncidents] = await Promise.all([latest("window"),latest("grants"),latest("incidents")]);
    grants = savedGrants;
    incidents = savedIncidents;
    references = all.filter(r => r.method === "referenceSession").concat(await chrome.runtime.sendMessage({type:"hidview-references"}) ?? []);
    records = all.filter(r => r.method !== "referenceSession");
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    currentTabId = tab?.id;
    const active = webOrigin(tab?.url);
    currentDocs = active ? new Set((await chrome.webNavigation.getAllFrames({tabId:tab.id}) ?? []).map(f => f.documentId)) : null;
    blocked = await blockedSites();
    writeSettings = await chrome.storage.local.get(null);
    const restrictedOrigins = Object.keys(writeSettings).filter(key => key.startsWith("restrict-write:"))
      .map(key => key.slice("restrict-write:".length));
    const previous = firstLoad ? active : site.value;
    firstLoad = false;
    site.replaceChildren(new Option("전체", ""));
    for (const origin of new Set([...records.map(row => row.origin), ...blocked.keys(), ...restrictedOrigins, active].filter(Boolean))) {
      site.add(new Option(origin, origin));
    }
    site.value = previous ?? "";
    render();
  } catch (error) {
    status.textContent = `기록 조회 실패 · ${error.message}`;
  }
}
site.addEventListener("change", render);
document.querySelector("#refresh").addEventListener("click", refresh);
try {
  [rules, profiles, viaDevices] = await definitions;
} catch {
  analysisError = true;
}
await refresh();
setInterval(() => {
  if (!document.querySelector("details[open]") && document.activeElement !== site) refresh();
  else Promise.all([latest("window"),latest("grants"),latest("incidents")]).then(async ([all,g,i]) => {
    references = all.filter(r => r.method === "referenceSession").concat(await chrome.runtime.sendMessage({type:"hidview-references"}) ?? []);
    records = all.filter(r => r.method !== "referenceSession");
    grants = g;
    incidents = i;
    assessment();
  }).catch(error => { status.textContent = error.message; });
}, 3000);
