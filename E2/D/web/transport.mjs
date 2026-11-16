// Report IDs are separate WebHID API arguments, not part of the data view.
export function controlChannel(device,filters) {
  const collection=device.collections.find(c=>filters.some(f=>c.usagePage===f.usagePage&&c.usage===f.usage));
  if(!collection)throw Error('실험 Raw HID collection을 찾지 못했습니다.');
  const input=collection.inputReports?.[0],output=collection.outputReports?.[0];
  const bytes=report=>{const items=report?.items||[];return items.length?Math.ceil(items.reduce((n,i)=>n+i.reportSize*i.reportCount,0)/8):32;};
  const inputId=input?.reportId??0,outputId=output?.reportId??0,length=bytes(input);
  if(length!==bytes(output)||!((inputId===0&&outputId===0&&length===32)||(inputId===1&&outputId===1&&length===31)))throw Error('지원하지 않는 Raw HID Report ID/길이 조합입니다.');
  return {inputId,outputId,length};
}
export function normalizeFeature(raw,expectedLength,reportId) {
  if(raw.length===expectedLength+1&&raw[0]===reportId)return {bytes:raw.slice(1),removedReportIdPrefix:true};
  return {bytes:raw,removedReportIdPrefix:false};
}
