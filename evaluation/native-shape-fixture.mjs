// Synthetic aggregate reports for the evaluation panel and detector regression.
export function nativeShapeRows(now, base) {
  const start = Math.floor(now/2000)*2000-60000;
  const rows = [];
  let n = 0, peak = 0;
  const totals = new Map();
  let first;
  for (let bin = 0; bin < 28; bin++) {
    const focused = bin < 21;
    if (bin === 23 || bin === 24) continue;
    const local = new Map();
    for (const [j,offset] of [10,100,190,280,370,460,550,1040].entries()) {
      const t = start+bin*2000+offset;
      const value = focused ? j : (j%4 === 0 ? 0 : 1+n%14);
      local.set(value,(local.get(value) ?? 0)+1);
      const probs = [...local.values()].map(v => v/(j+1));
      const stats = {samples:j+1, alphabet:local.size,top1:Math.max(...probs),
        entropy:-probs.reduce((sum,v) => sum+v*Math.log2(v),0)};
      const row = base({wallTime:t,focused,visibility:focused?"visible":"hidden",symbolStats:stats});
      if (!focused) {
        first ??= t;
        const count = (totals.get(value) ?? 0)+1;
        totals.set(value,count);
        peak = Math.max(peak,count);
        row.backgroundSymbols = {start:first,samples:++n,alphabet:totals.size,top1:peak/n};
      }
      rows.push(row);
    }
  }
  return rows;
}
