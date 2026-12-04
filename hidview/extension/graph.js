import { caller } from "./status.js";

// Rebuilt from the bounded analysis window. One observation can span two
// edges, so meters accumulate observations, never the sum of both edges.
export function evidenceGraph(records, observations) {
  const rows = new Map(records.map(row => [row.id, row]));
  const nodes = new Map(), edges = new Map(), paths = [];
  const meters = {timingBits:null, surplusBits:null, writeFacts:0, writeCandidates:0, shapeScore:0};
  function node(type, key, label) {
    const id = JSON.stringify([type, ...key]);
    if (!nodes.has(id)) nodes.set(id, {id, type, label});
    return nodes.get(id);
  }
  for (const obs of observations) {
    const end = rows.get(obs.ids.at(-1));
    const row = rows.get(obs.flow.writeId) ?? end;
    const d = row.device ?? obs.device;
    const collections = (row.channels ?? []).map(c => [c.usagePage, c.usage]).sort();
    const collection = collections.map(([page, usage]) => page.toString(16) + "/" + usage.toString(16)).join(", ");
    const deviceLabel = d ? [d.vendorId, d.productId].map(n => n.toString(16).padStart(4,"0")).join(":") : "미확인";
    const channel = node("channel", [row.documentId, d?.instance, d?.collectionHash, collections, row.collectionIndex, row.direction, row.reportId],
      "장치 " + deviceLabel + (collection ? " · 컬렉션 " + collection : "") +
      (row.reportId == null ? "" : " · Report " + row.reportId));
    const actor = () => node("origin", [row.origin, row.documentId, row.frameId], caller(row));
    let route, unit = "건", weight = 1, kind;
    if (obs.axis === "read") {
      const context = obs.context ?? (obs.timingBits != null ? "입력 실험 탭" : "포커스 밖 · 출처 미확정");
      const label = context + (obs.flow.source ? " " + obs.flow.source : "");
      route = [node("input", [context, obs.flow.source ?? row.documentId], label), channel, actor()];
      kind = obs.flow.signal ?? context;
      if (obs.timingBits != null) {
        unit = "타이밍 비트";
        weight = obs.timingBits;
        meters.timingBits = (meters.timingBits ?? 0) + weight;
      }
    } else {
      if (obs.level === 3) meters.writeFacts++;
      if (obs.level === 2) meters.writeCandidates++;
      if (obs.flow.state) {
        const target = obs.device ?? end.device;
        const state = node("state", [end.documentId, target?.instance, obs.flow.state],
          obs.flow.state + (target?.productName ? " · " + target.productName : ""));
        route = obs.flow.writeId != null ? [actor(), channel, state] : [channel, state];
        kind = obs.flow.state;
      } else {
        route = [actor(), channel];
        kind = obs.flow.command ? "식별 명령" : "쓰기 모양";
        if (obs.flow.shapeScore != null) {
          unit = "모양 점수";
          weight = obs.flow.shapeScore;
          meters.shapeScore += weight;
        }
      }
    }
    const pathIndex = paths.length;
    paths.push({...obs, nodes:route.map(n => n.label), weight, unit});
    for (let i = 1; i < route.length; i++) {
      const from = route[i-1].id, to = route[i].id;
      const key = JSON.stringify([from, to, kind, obs.level, unit]);
      if (!edges.has(key)) edges.set(key, {from, to, kind, axis:obs.axis, level:obs.level, unit, weight:0, paths:[]});
      const edge = edges.get(key);
      edge.weight += weight;
      edge.paths.push(pathIndex);
    }
  }
  return {graph:{nodes:[...nodes.values()], edges:[...edges.values()], meters}, paths};
}
