import { evidenceGraph } from "./graph.js";
import { activityEnvelope, telemetryProfile } from "./envelope.js";
import { loaderIds } from "./loader-ids.js";
// Prototype settings. Times are milliseconds on the recorded wall clock.
export const WINDOW = 120_000;
const WRITE_TO_DETACH = 3000;
const RECONNECT = 60000;
const DELTA = 20;
const BINS = 8192;
const isWrite = r => ["output", "feature-out"].includes(r.direction) && r.outcome === "success";
const isRead = r => ["input", "feature-in"].includes(r.direction) && r.outcome !== "error";
const instanceKey = (r, d) => JSON.stringify([r.documentId, d.instance]);
const channelKey = r => JSON.stringify([r.documentId, r.device?.instance, r.device?.vendorId, r.device?.productId,
  r.device?.collectionHash, r.direction, r.reportId, r.collectionIndex, r.channels]);
const identityChanged = (a, b) => a.vendorId !== b.vendorId || a.productId !== b.productId ||
  a.productName !== b.productName || (a.collectionHash && b.collectionHash && a.collectionHash !== b.collectionHash);

function relatedIdentity(a, b) {
  return (a.vendorId === b.vendorId && a.productId === b.productId) ||
    (a.productName && a.productName === b.productName && a.collectionHash && a.collectionHash === b.collectionHash);
}

function matchingRules(row, rules, profiles, viaDevices) {
  const d = row.device;
  if (!isWrite(row) || !d || !row.prefix || row.channels?.length !== 1) return null;
  const channel = row.channels[0];
  if (channel.usagePage !== 0xff60 || channel.usage !== 0x61) return null;
  const matches = profiles.filter(p => p.direction !== "input" && d.collectionHash && p.vendorId === d.vendorId && p.productId === d.productId &&
    p.collectionHash === d.collectionHash && p.usagePage === channel.usagePage && p.usage === channel.usage &&
    p.reportId === row.reportId && p.evidence);
  if (matches.length > 1) return null;
  const profile = matches[0];
  if (!profile && !viaDevices?.has(`${d.vendorId}:${d.productId}`)) return null;
  const candidates = rules.filter(rule => rule.protocol === (profile?.protocol ?? "VIA") &&
    rule.direction === row.direction && (rule.vid === null || rule.vid === d.vendorId) &&
    (rule.reportId === null || rule.reportId === row.reportId) &&
    (rule.usagePage === null || rule.usagePage === channel.usagePage) &&
    Object.entries(rule.requires).every(([k, v]) => k === "usage" ? v === channel.usage : profile?.facts?.[k] == null || profile.facts[k] === v) &&
    (!rule.pattern.exactPayloadLength || rule.pattern.exactPayloadLength === row.byteLength) &&
    rule.pattern.bytes.every((v, i) => v === row.prefix[i]));
  if (candidates.length !== 1) return null;
  const rule = candidates[0];
  const confirmed = !!profile && Object.entries(rule.requires).every(([k,v]) =>
    k === "usage" || profile.facts?.[k] === v);
  return {rule, confirmed};
}

export function identify(row, rules, profiles) {
  const match = matchingRules(row, rules, profiles);
  return match?.confirmed ? match.rule : null;
}

// Circular shifts of the whole reference train preserve its inter-key intervals.
// No device bytes, key identities or between-clock performance.now values are used.
export function echo(reference, reports) {
  const span = reference.end - reference.start;
  const marks = reference.marks;
  if (span < 10000 || span > 90000 || marks.length < 32 || marks.length > 256) return null;
  const changes = reports.filter(r => r.changed === true && r.wallTime >= reference.start &&
    r.wallTime < reference.end).map(r => r.wallTime - reference.start).sort((a,b) => a-b);
  if (changes.length < 16) return null;
  // A change votes for a contiguous range of shifts. Merge overlapping ranges
  // for each mark before adding them: several changes may follow one press.
  const advance = reference.kind === "tabTiming" ? 10 : 0;
  const votes = new Int32Array(BINS+1);
  for (const mark of marks) {
    const intervals = [];
    for (const change of changes) {
      const end = (change - (mark-reference.start) + advance + span) % span;
      const start = end - DELTA;
      if (start < 0) intervals.push([Math.ceil((start+span)*BINS/span), BINS-1]);
      intervals.push([Math.max(0, Math.ceil(start*BINS/span)), Math.floor(end*BINS/span)]);
    }
    intervals.sort((a,b) => a[0]-b[0]);
    let last = -1;
    for (const [first, end] of intervals) {
      const begin = Math.max(first, last+1);
      if (begin > end) continue;
      votes[begin]++;
      votes[end+1]--;
      last = end;
    }
  }
  const observed = votes[0];
  let atLeast = 1, sum = 0, hits = observed;
  for (let i = 1; i < BINS; i++) {
    hits += votes[i];
    sum += hits;
    if (hits >= observed) atLeast++;
  }
  const h = observed / marks.length, b = sum / ((BINS - 1) * marks.length);
  const entropy = x => x <= 0 || x >= 1 ? 0 : -x*Math.log2(x) - (1-x)*Math.log2(1-x);
  // Equal-prior observed-vs-shifted timing classification, not key identity.
  const timingBits = marks.length * Math.max(0, entropy((h+b)/2) - (entropy(h)+entropy(b))/2);
  return { n: marks.length, hits: observed, h, b, timingBits, p: atLeast / BINS,
    index: b < 1 ? (h - b) / (1 - b) : null };
}

function* writeShapes(reports, now) {
  // Non-overlapping one-second buckets. Compare only against this channel's
  // observed active buckets. Silence is not a measured low-volume baseline.
  const buckets = new Map();
  for (const r of reports) {
    if (!isWrite(r) || typeof r.changed !== "boolean") continue;
    const t = Math.floor(r.wallTime / 1000);
    const b = buckets.get(t) ?? { bytes: 0, changes: 0, count: 0, lastId: null };
    b.bytes += r.byteLength ?? 0;
    b.changes += Number(r.changed);
    b.count++;
    b.lastId = r.id;
    buckets.set(t, b);
  }
  const closed = [...buckets].filter(([t]) => (t + 1) * 1000 <= now).sort(([a],[b]) => a-b);
  if (closed.length < 31) return null;
  const score = b => b.bytes * (b.changes / b.count) * Math.log2(1 + b.count);
  const history = [];
  for (const [, bucket] of closed) {
    const s = score(bucket);
    if (history.length >= 30) {
      const p = (1 + history.filter(previous => previous >= s).length) / (history.length + 1);
      yield {p, s, baseline:history.length, id:bucket.lastId};
    }
    history.push(s);
  }
}

// Compare a background bin against foreground activity on this same channel.
// Score is empirical payload-symbol entropy per bin, gated by discrete values
// and irregular change intervals. It does not estimate recovered key bits.
function backgroundShape(reports, now) {
  const bins = new Map();
  for (const r of reports) {
    const t = Math.floor(r.wallTime / 2000);
    if ((t + 1) * 2000 > now) continue;
    if (!bins.has(t)) bins.set(t, []);
    bins.get(t).push(r);
  }
  const baseline = [], targets = [];
  for (const group of bins.values()) {
    const foreground = r => r.focused && r.visibility === "visible";
    if (!group.every(r => foreground(r) === foreground(group[0]))) continue;
    const changes = group.filter(r => r.changed && r.symbolStats);
    const stats = changes.at(-1)?.symbolStats;
    if (!stats || stats.samples !== changes.length) continue;
    const gaps = changes.slice(1).map((r,i) => r.wallTime - changes[i].wallTime);
    const discrete = stats.samples >= 4 && stats.alphabet >= 2 && stats.alphabet < stats.samples;
    const irregular = gaps.some(g => g >= 40 && g <= 300) && gaps.some(g => g >= 300);
    const score = discrete && irregular ? stats.samples * stats.entropy : 0;
    const item = { score, id: changes.at(-1).id, t: group[0].wallTime };
    (foreground(group[0]) ? baseline : targets).push(item);
  }
  const target = targets.at(-1);
  if (!target?.score) return null;
  const prior = baseline.filter(b => b.t < target.t);
  if (prior.length < 20) return null;
  return { ...target, baseline: prior.length,
    p: (1 + prior.filter(b => b.score >= target.score).length) / (1 + prior.length) };
}

// Compare arrivals only within one resolved streaming input channel. These
// engineering thresholds describe transport behavior, not recovered user data.
function promoteShape(group, shape) {
  const end = group.findIndex(r => r.id === shape.id);
  const sample = group[end]?.backgroundSymbols;
  if (!sample || sample.samples < 8 || sample.alphabet < 12 || sample.alphabet > 70 ||
      sample.top1 < Math.max(0.08,3/sample.alphabet) || sample.top1 > 0.30) return;
  const times = group.slice(0,end+1).filter(r => r.backgroundSymbols?.start === sample.start && r.changed)
    .map(r => r.wallTime);
  if (times.length !== sample.samples) return;
  const gaps = times.slice(1).map((t,i) => t-times[i]).sort((a,b) => a-b);
  const median = (gaps[Math.floor((gaps.length-1)/2)] + gaps[Math.floor(gaps.length/2)])/2;
  const max = gaps.at(-1);
  if (!median || max < 3000 || max/median < 10) return;
  const mean = (times.at(-1)-times[0])/gaps.length;
  const cv = Math.sqrt(gaps.reduce((sum,g) => sum+(g-mean)**2,0)/gaps.length)/mean;
  if (cv >= 0.6) return {cv,ratio:max/median,...sample};
}

function backgroundTraffic(group) {
  let start = 0, run = 0, bytes = 0, changes = 0, unmeasuredLarge = 0;
  let burst = null, periodic = null;
  const oversized = r => r.byteLength > 4096 && r.changed == null;
  for (let i = 0; i < group.length; i++) {
    const r = group[i];
    if (r.method !== "inputreport" || !(r.focused === false || r.visibility === "hidden") ||
        !Number.isSafeInteger(r.byteLength) || r.byteLength < 1) {
      start = run = i+1;
      bytes = changes = unmeasuredLarge = 0;
      continue;
    }
    bytes += r.byteLength;
    changes += Number(r.changed === true);
    unmeasuredLarge += Number(oversized(r));
    while (group[start].wallTime <= r.wallTime-1000) {
      const old = group[start++];
      bytes -= old.byteLength;
      changes -= Number(old.changed === true);
      unmeasuredLarge -= Number(oversized(old));
    }
    if ((bytes >= 4096 && (changes > 0 || unmeasuredLarge > 0)) || changes >= 64) {
      burst = {ids:[group[start].id,r.id], bytes, changes, unmeasuredLarge};
    }
    if (i-run < 8) continue;
    const first = group[i-8];
    const mean = (r.wallTime-first.wallTime)/8;
    if (mean <= 0) continue;
    let variance = 0, varying = 0, positiveGaps = true;
    for (let j = i-7; j <= i; j++) {
      const gap = group[j].wallTime-group[j-1].wallTime;
      if (gap <= 0) positiveGaps = false;
      variance += (gap-mean)**2;
      varying += Number(group[j].changed === true);
    }
    const jitter = Math.sqrt(variance/8)/mean;
    if (positiveGaps && varying >= 4 && jitter <= 0.10) {
      periodic = {ids:[first.id,r.id], mean, jitter, varying};
    }
  }
  return {burst, periodic};
}

export function analyze(rows, references, rules, profiles, now = Date.now(), viaDevices) {
  
  const time = r => r.completedWallTime ?? r.wallTime;
  const recent = rows.filter(r => time(r) > now - WINDOW && time(r) <= now &&
    r.method !== "referenceSession").sort((a,b) => time(a)-time(b) || a.monotonicMs-b.monotonicMs || a.id-b.id);
  const sites = new Map();
  for (const row of recent) {
    if (!sites.has(row.origin)) sites.set(row.origin, []);
    sites.get(row.origin).push(row);
  }
  const result = [];
  for (const [origin, records] of sites) {
    const commands = new Map(), estimates = new Map(), observations = [], groups = new Map();
    const lastVendorWrite = new Map();
    const lastSeen = new Map(), lastWrite = new Map(), detached = new Map(), featureQuery = new Map();
    const snapshots = new Map(), active = new Set(), transitions = new Map();
    let writes = 0, reads = 0, background = 0;
    function observe(axis, level, text, ids, timingBits = null, device = null, context = null, flow = {}) {
      observations.push({ axis, level, text, ids, timingBits, device, context, flow });
    }
    function replacement(before, after, r, ids, written) {
      if (!identityChanged(before, after) || (!written && !relatedIdentity(before, after))) return;
      const pair = JSON.stringify([r.documentId, before.instance, after.instance]);
      if (transitions.get(pair) >= ids[0]) return;
      transitions.set(pair, r.id);
      const loader = loaderIds[`${after.vendorId}:${after.productId}`];
      const reason = written ? "쓰기·해제 후 새 장치 관측 · 모드 전환 후보" :
        "권한 장치 재관측 중 식별 변화 후보 · 동일 물리 장치 미확인";
      const hex = d => [d.vendorId,d.productId].map(n => n.toString(16).padStart(4,"0")).join(":");
      observe("write", written ? 3 : 2, `${reason} (${hex(before)} → ${hex(after)})` +
        (loader ? ` · ${loader.label} 일치 (${loader.source})` : ""), ids, null, after, written ? null : "권한 장치 식별",
        {state:written ? "모드 전환 후보" : "식별 변화 후보", writeId:written ? ids[0] : null});
    }
    for (const r of records) {
      if (r.outcome === "error") continue;
      const listed = r.devices ?? (r.device ? [r.device] : []);
      const arrivals = listed.filter(d => d.instance && !active.has(instanceKey(r,d)));
      if (r.documentId && r.method === "getDevices" && Array.isArray(r.devices)) {
        const previous = snapshots.get(r.documentId);
        if (previous) {
          const minus = previous.devices.filter(a => !listed.some(b => b.instance === a.instance));
          const plus = listed.filter(b => !previous.devices.some(a => b.instance === a.instance));
          const off = minus.length === 1 && detached.get(instanceKey(r, minus[0]));
          if (minus.length === 1 && plus.length === 1 && minus[0].instance && plus[0].instance &&
              (!off || time(r) - time(off.r) > (off.write ? RECONNECT : WRITE_TO_DETACH))) {
            replacement(minus[0], plus[0], r, [previous.id,r.id], false);
          }
          for (const d of minus) active.delete(instanceKey(r,d));
        }
        snapshots.set(r.documentId, r);
      }
      for (const d of r.devices ?? (r.device ? [r.device] : [])) {
        if (!d.instance || !r.documentId) continue;
        const key = instanceKey(r, d), prior = lastSeen.get(key);
        if (prior && identityChanged(prior.device, d)) {
          observe("write", 3, "동일 문서의 장치 객체에서 식별 정보 변화", [prior.id, r.id], null, d, null, {state:"식별 정보 변화"});
        }
        lastSeen.set(key, {device: d, id: r.id,
          observationId: isWrite(r) ? prior?.observationId : r.id});
        if (r.method === "disconnect") {
          const previous = lastVendorWrite.get(key);
          const write = previous && time(r)-time(previous) <= WRITE_TO_DETACH ? previous : null;
          if (write) observe("write",2,"벤더 쓰기 후 장치 해제 · 모드 전환 후보" +
            (write.bootCommandShape ? " · 알려진 부트 명령 형태 일치" : ""),
            [write.id,r.id],null,d,null,{state:"쓰기 후 장치 해제",writeId:write.id});
          detached.set(key, {d, r, prior, write});
          lastWrite.delete(key);
          lastVendorWrite.delete(key);
          active.delete(key);
        } else {
          if (["connect","requestDevice","getDevices"].includes(r.method) && arrivals.includes(d)) {
            const pending = [...detached.values()].filter(p => p.r.documentId === r.documentId &&
              time(r) - time(p.r) <= (p.write ? RECONNECT : WRITE_TO_DETACH));
            if (arrivals.length === 1 && pending.length === 1) {
              const p = pending[0];
              const written = !!p.write;
              if (p.d.instance !== d.instance && (written || p.prior?.observationId != null)) {
                replacement(p.d, d, r, [written ? p.write.id : p.prior.observationId, p.r.id,r.id], written);
              }
            }
            for (const p of pending) detached.delete(instanceKey(r,p.d));
          }
          active.add(key);
        }
        if (isWrite(r)) {
          lastWrite.set(key,r);
          if (r.channels?.length === 1 && r.channels[0].usagePage >= 0xff00) lastVendorWrite.set(key,r);
        }
        if (r.direction === "feature-in") {
          const channel = channelKey(r), prev = featureQuery.get(channel), write = lastWrite.get(key);
          if (prev && write && time(write) >= time(prev) && r.wallTime >= time(write) && r.changed === true) {
            observe("write", 1, "쓰기 전후 같은 피처 ID의 응답 변화", [prev.id, write.id, r.id], null, null, null, {state:"피처 응답 변화", writeId:write.id});
          }
          featureQuery.set(channel, r);
        }
      }
      if (isWrite(r)) {
        writes++;
        const match = matchingRules(r, rules, profiles, viaDevices);
        if (match?.confirmed) {
          const cmd = match.rule;
          commands.set(r.id, cmd);
          observe("write", cmd.risk === "high" ? 3 : 1, cmd.meaning, [r.id], null, null, null, {command:true});
        } else if (match) estimates.set(r.id, match.rule);
      }
      if (isRead(r)) {
        reads++;
        if (!r.focused || r.visibility === "hidden") background++;
      }
      if ((isRead(r) || isWrite(r)) && r.device?.instance && r.documentId &&
          r.channels?.length === 1 && r.channels[0].usagePage >= 0xff00) {
        const key = channelKey(r);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
      }
    }
    const inputs = [...groups.values()].filter(g => isRead(g[0]));
    const outputs = [...groups.values()].filter(g => isWrite(g[0]));
    for (const group of outputs) {
      for (const shape of writeShapes(group, now)) {
        if (shape.p * outputs.length >= 0.05) continue;
        observe("write", 2,
        `쓰기 크기·변화·빈도 이상 · 기준 ${shape.baseline}구간, p=${shape.p.toFixed(3)}`, [shape.id], null, null, null, {shapeScore:shape.s});
      }
    }
    const trials = references.filter(ref => ref.kind !== "activityBins" && ref.start > now - WINDOW && ref.end <= now);
    const activity = references.filter(ref => ref.kind === "activityBins");
    const telemetry = new Set(inputs.filter(group => telemetryProfile(group,profiles)));
    for (const group of inputs) {
      const {burst, periodic} = backgroundTraffic(group);
      if (burst) observe("read", 1, `포커스 밖 벤더 입력 · 1초간 ${burst.bytes} B 수신, 값 변화 ${burst.changes}건` +
        (burst.unmeasuredLarge ? ` · 내용 변화 미측정 대형 리포트 ${burst.unmeasuredLarge}건` : ""),
        burst.ids, null, null, "포커스 밖 · 출처 미확정", {signal:"입력 처리량"});
      if (periodic) observe("read", 1,
        `포커스 밖 벤더 입력 · 연속 8간격 평균 ${periodic.mean.toFixed(1)}ms, 간격 변동계수 ${(periodic.jitter*100).toFixed(1)}%, 값 변화 ${periodic.varying}건`,
        periodic.ids, null, null, "포커스 밖 · 출처 미확정", {signal:"주기적 입력"});
      const shape = backgroundShape(group, now);
      const promotion = shape && shape.p * inputs.length < 0.05 && !telemetry.has(group) && promoteShape(group,shape);
      if (promotion) observe("read",2,`포커스 밖 입력 패턴 이상 · 입력 출처 미확정 · CV ${promotion.cv.toFixed(2)} · 심볼 ${promotion.alphabet}종 · 최빈 비율 ${promotion.top1.toFixed(2)} · 유휴비 ${promotion.ratio.toFixed(1)}`,
        [shape.id],null,null,"입력 출처 미확정",{signal:"S3"});
      else if (shape && shape.p * inputs.length < 0.05) observe("read", 1,
        `포커스 밖 입력 패턴 이상 · 같은 채널 기준 ${shape.baseline}구간, p=${shape.p.toFixed(3)} · 입력 출처 미확정`, [shape.id]);
      if (telemetry.has(group)) {
        observe("read",1,"검증된 입력 프로필 · 텔레메트리/RGB 채널",[group.at(-1).id]);
        continue;
      }
      for (const ref of activity) {
        const e=activityEnvelope(group,ref,now);
        if (e) observe("read",e.suppress ? 1 : 2,
          `입력량·수신량 상관 r=${e.r.toFixed(2)} · 2초 구간 ${e.n}개 · 입력 ${e.count}회` +
          (e.predictable == null ? " · 예측률 미측정" : ` · 예측률 ${Math.round(e.predictable*100)}%`) +
          (e.suppress ? " · 참고" : ""),e.ids,null,null,"다른 탭 입력",{source:ref.origin,sourceTab:ref.tabId,sourceDocument:ref.documentId,signal:"입력량 상관"});
      }
    }
    const comparisons = [];
    for (const ref of trials) {
      const ambient = ref.kind === "tabTiming";
      for (const group of inputs) {
        if (telemetry.has(group)) continue;
        if (ambient && (group[0].tabId === ref.tabId || group[0].origin === ref.origin ||
            group[0].tabId == null || ref.tabId == null)) continue;
        const matches = group.filter(r => r.changed && r.wallTime >= ref.start && r.wallTime < ref.end);
        if (matches.length >= 16) comparisons.push({ref, group, ambient, matches});
      }
    }
    for (const {ref,group,ambient,matches} of comparisons) {
        if (ambient) {
          const bins = new Map();
          for (const r of matches) if (r.predictionStats) bins.set(Math.floor(r.wallTime/2000),r.predictionStats);
          let predicted = 0, novel = 0;
          for (const s of bins.values()) { predicted += s.predicted; novel += s.novel; }
          if (predicted+novel >= 8 && predicted >= 0.9*(predicted+novel)) continue;
        }
        const stats = echo(ref, group);
        if (!stats || stats.index === null || stats.index <= 0 || (ambient && stats.h < 0.5)) continue;
        if (stats.p * comparisons.filter(c => c.ambient === ambient).length >= 0.001) continue;
        const source = ambient ? ref.origin : "입력 실험 탭";
        observe("read", 3, `${source} → 장치 채널 → ${origin} · 시간 상관 ${stats.hits}/${stats.n}, 지수 ${stats.index.toFixed(2)}, p=${stats.p.toFixed(4)}`,
          [ref.id, matches[0].id, matches.at(-1).id], stats.timingBits, null, ambient ? "다른 탭 입력" : null, {source:ref.origin});
    }
    const grade = axis => Math.max(1, ...observations.filter(o => o.axis === axis).map(o => o.level));
    const {graph, paths} = evidenceGraph(records, observations);
    const writeFacts = graph.meters.writeFacts;
    const writeSuspicions = graph.meters.writeCandidates;
    result.push({ origin, reads, writes, background, commands, estimates, observations, graph, paths, writeFacts, writeSuspicions,
      read: grade("read"), write: grade("write") });
  }
  return result;
}
