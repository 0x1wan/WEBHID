// Apply before allocating records, and to legacy records on copy/export.
export function logData(event,data={},level='info') {
  if(level==='error'||level==='warn'||/error|unavailable/.test(event))return data;
  if(/^(ui\.action\.(begin|end)|page\.|hid\.(sendReport\.|inputreport$|open\.|response\.matched$)|measurement\.open\.|dfu\.(control\.|state$|command$|erase\.complete$|flash\.plan$|configuration_descriptor$|string_descriptor$|interface$)|firmware\.(usb_descriptor$|capabilities$|identity$)|feature\.(open\.|receive\.))/.test(event))return null;
  if(event==='hid.getDevices.begin')return null;
  if(event==='hid.getDevices.result') {
    if(data.reason!=='manual-enumeration')return null;
    return {...data,devices:(data.devices||[]).map(compactDevice)};
  }
  if(event==='package.build_manifest')return null; // Legacy v1, not the active case catalog.
  if(event==='package.variant_manifest')return {schema:data.schema,sourceCommit:data.source?.actualCommit||data.source?.commit,variants:(data.variants||[]).map(v=>({id:v.id,status:v.buildStatus,sha256:v.build?.sha256}))};
  if(event==='experiment.case.selected') {const v=data.variant;return {reason:data.reason,variant:v?{id:v.id,title:v.title,file:v.file,expected:v.expected,expectedFirmwareId:v.expectedFirmwareId,referenceCase:v.referenceCase||'S00',sha256:v.build?.sha256}:null};}
  if(data.devices)return {...data,devices:data.devices.map(compactDevice)};
  if(data.device)return {...data,device:compactDevice(data.device)};
  if(event==='hid.connect'||event==='hid.disconnect')return compactDevice(data);
  return data;
}
export function compactDevice(d) {
  const report=r=>({reportId:r.reportId,items:(r.items||[]).map(i=>({reportSize:i.reportSize,reportCount:i.reportCount,usages:i.usages,usageMinimum:i.usageMinimum,usageMaximum:i.usageMaximum}))});
  const col=c=>({usagePage:c.usagePage,usage:c.usage,type:c.type,inputReports:(c.inputReports||[]).map(report),outputReports:(c.outputReports||[]).map(report),featureReports:(c.featureReports||[]).map(report),children:(c.children||[]).map(col)});
  return {vendorId:d.vendorId,productId:d.productId,productName:d.productName,opened:d.opened,collections:(d.collections||[]).map(col)};
}
export function compactRecord(record) {
  const data=logData(record.event,record.data,record.level);
  return data===null?null:{...record,data};
}
