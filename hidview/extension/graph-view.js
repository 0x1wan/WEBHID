const ns = "http://www.w3.org/2000/svg";
const types = {input:"입력 맥락", channel:"장치 채널", origin:"호출 주체", state:"장치 상태"};
const colors = ["", "#425467", "#8a5900", "#ba2424"];
function svg(tag, attributes) {
  const el = document.createElementNS(ns, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}
export function drawGraph(graph, axis, openPath) {
  const edges = graph.edges.filter(edge => edge.axis === axis);
  if (!edges.length) return document.createDocumentFragment();
  const figure = document.createElement("figure");
  const caption = document.createElement("figcaption");
  caption.textContent = (axis === "read" ? "읽기" : "쓰기") + " 근거 그래프";
  figure.append(caption);
  const ids = new Set(edges.flatMap(e => [e.from, e.to]));
  const layers = axis === "read" ? ["input","channel","origin"] : ["origin","channel","state"];
  const columns = layers.map(type => graph.nodes.filter(n => ids.has(n.id) && n.type === type));
  const height = Math.max(...columns.map(c => c.length)) * 84;
  const drawing = svg("svg", {viewBox:"0 0 600 " + height, role:"img", "aria-label":caption.textContent});
  const points = new Map();
  columns.forEach((column, i) => column.forEach((n,j) => {
    points.set(n.id, {x:208*i+2, y:(j+0.5)*height/column.length});
  }));
  // Edges with the same endpoints share a line. The evidence list below
  // keeps different grades, weights and kinds individually selectable.
  const drawn = new Set();
  for (const edge of edges) {
    const key = JSON.stringify([edge.from, edge.to]);
    if (drawn.has(key)) continue;
    drawn.add(key);
    const a = points.get(edge.from), b = points.get(edge.to);
    const x = b.x-2, y = b.y;
    drawing.append(svg("path", {d:`M ${a.x+180} ${a.y} C ${a.x+198} ${a.y} ${x-19} ${y} ${x-4} ${y}`,
      fill:"none", stroke:"#576575","stroke-width":2}), svg("path", {d:`M ${x-7} ${y-4} l 7 4 -7 4 z`,fill:"#576575"}));
  }
  for (const n of graph.nodes.filter(n => ids.has(n.id))) {
    const {x,y} = points.get(n.id);
    const box = svg("foreignObject", {x,y:y-35,width:180,height:70});
    const label = document.createElement("div");
    label.className = "flow-node";
    label.title = n.label;
    const type = document.createElement("small");
    type.textContent = types[n.type];
    label.append(type, document.createTextNode(n.label));
    box.append(label);
    drawing.append(box);
  }
  figure.append(drawing);
  const names = new Map(graph.nodes.map(n => [n.id,n.label]));
  for (const edge of edges) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.style.color = colors[edge.level];
    summary.textContent = (edge.axis==="read" && edge.level===1 ? "참고" : ["","관측","의심","위험"][edge.level]) + " · " + edge.kind + " · " +
      edge.weight.toLocaleString("ko-KR",{maximumFractionDigits:2}) + " " + edge.unit;
    const route = document.createElement("div");
    route.textContent = names.get(edge.from) + " → " + names.get(edge.to);
    details.append(summary, route);
    for (const index of edge.paths) {
      const button = document.createElement("button");
      button.textContent = "근거 " + (index+1);
      button.onclick = () => openPath(index);
      details.append(button);
    }
    figure.append(details);
  }
  return figure;
}
