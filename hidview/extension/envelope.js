// Source bins are complete two-second periods with focus and observation
// coverage. Never treat an unobserved source document as idle.
export function activityEnvelope(group,ref,now) {
  const first=group[0], last=group.at(-1);
  if (first.method !== "inputreport" || !Number.isInteger(ref.tabId) ||
      !Number.isInteger(first.tabId) || ref.tabId===first.tabId || ref.origin===first.origin) return;
  const traffic=new Map();
  for (const row of group) {
    const t=Math.floor(row.wallTime/2000)*2000;
    const b=traffic.get(t) ?? {bytes:0};
    if ((row.focused && row.visibility!=="hidden") || !Number.isSafeInteger(row.byteLength)) b.exclude=true;
    else {
      b.bytes+=row.byteLength;
      b.first ??= row.id;
      b.last=row.id;
      if (row.predictionStats) b.stats=row.predictionStats;
    }
    traffic.set(t,b);
  }
  const pairs=[];
  let count=0, predicted=0, novel=0;
  const ids=[];
  for (const [t,x] of ref.bins) {
    if (t<now-120000 || t+2000>now || t<Math.floor(first.wallTime/2000)*2000 ||
        t>last.wallTime || !Number.isSafeInteger(x) || x<0) continue;
    const b=traffic.get(t);
    if (b?.exclude) continue;
    pairs.push([x,b?.bytes ?? 0]);
    count+=x;
    if (b) {
      ids.push(b.first,b.last);
      predicted+=b.stats?.predicted ?? 0;
      novel+=b.stats?.novel ?? 0;
    }
  }
  if (pairs.length<6 || count<24 || !ids.length) return;
  const mx=count/pairs.length, my=pairs.reduce((sum,p)=>sum+p[1],0)/pairs.length;
  let xx=0, yy=0, xy=0;
  for (const [x,y] of pairs) {
    xx+=(x-mx)**2; yy+=(y-my)**2; xy+=(x-mx)*(y-my);
  }
  if (!xx || !yy) return;
  const r=xy/Math.sqrt(xx*yy);
  if (r<0.6) return;
  const total=predicted+novel;
  return {r,n:pairs.length,count,ids:[ref.id,ids[0],ids.at(-1)],
    predictable:total ? predicted/total : null, suppress:total>=8 && predicted/total>=0.9};
}

export function telemetryProfile(group,profiles) {
  const {device,channels,reportId}=group[0];
  return device?.collectionHash && profiles.some(p => p.evidence && p.direction==="input" &&
    ["telemetry","rgb"].includes(p.facts?.inputRole) && p.vendorId===device.vendorId &&
    p.productId===device.productId && p.collectionHash===device.collectionHash &&
    p.reportId===reportId && p.usagePage===channels[0].usagePage && p.usage===channels[0].usage);
}
