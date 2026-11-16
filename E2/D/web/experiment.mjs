import {normalizeFeature} from './transport.mjs';
import {hex,matches,sha256} from './core.mjs';
export const controlFilters=[{usagePage:0xff60,usage:0x61},{usagePage:0xff61,usage:0x61},{usagePage:0xff60,usage:0x62}];
export const isControl=d=>d.collections.some(c=>controlFilters.some(f=>c.usagePage===f.usagePage&&c.usage===f.usage));
export async function readDescriptor(exchange,d,type,index,iface,log){
  let total=null,offset=0;const chunks=[];
  do{
    const p=new Uint8Array(20);p.set([type,index,iface&255,iface>>8,offset&255,offset>>8]);
    const rx=await exchange(d,5,p);const size=rx[12]|rx[13]<<8;
    if(size>2048||total!==null&&size!==total)throw Error('Descriptor 크기가 유효하지 않거나 도중에 바뀌었습니다.');
    total=size;const capacity=rx.length-14;if(capacity<1)throw Error('Descriptor 응답이 너무 짧습니다.');const n=Math.min(capacity,total-offset);chunks.push(rx.slice(14,14+n));offset+=n;
  }while(offset<total);
  const bytes=new Uint8Array(total);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.length;}
  log('firmware.usb_descriptor',{type,index,interface:iface,length:total,hex:hex(bytes),
    provenance:'실험 펌웨어가 USB descriptor 콜백의 바이트를 반환함. OS의 독립적인 원시 descriptor 조회와 구분합니다.'});
  return bytes;
}
export async function inspectFirmware(exchange,d,log){
  const cap=await exchange(d,6);const capabilities={caseIndex:cap[12],featureFlags:cap[13],rawInterface:cap[14],sharedInterface:cap[15],featureInterface:cap[16]};
  log('firmware.capabilities',capabilities);
  const descriptors=[];
  const read=async(type,index,iface)=>{const bytes=await readDescriptor(exchange,d,type,index,iface,log);descriptors.push({type,index,interface:iface,length:bytes.length,sha256:await sha256(bytes)});return bytes;};
  const dev=await read(1,0,0);
  if(dev.length!==18)throw Error('Device descriptor 길이 불일치');
  const v=new DataView(dev.buffer);const identity={vid:v.getUint16(8,true),pid:v.getUint16(10,true),bcdDevice:v.getUint16(12,true)};
  for(const [key,index]of [['manufacturer',dev[14]],['productName',dev[15]],['serial',dev[16]]]){
    if(index===0){identity[key]=null;continue;}
    const s=await read(3,index,0);
    if(s.length<2||s[0]!==s.length||s[1]!==3)throw Error(`문자열 descriptor 오류: ${key}`);
    identity[key]=new TextDecoder('utf-16le').decode(s.slice(2));
  }
  const config=await read(2,0,0);const interfaces=[];
  for(let p=0;p+2<=config.length;){const n=config[p];if(n<2||p+n>config.length)throw Error('Configuration descriptor 오류');
    if(config[p+1]===4&&n>=9)interfaces.push({number:config[p+2],alternate:config[p+3],endpoints:config[p+4],class:config[p+5]});p+=n;
  }
  for(const i of interfaces.filter(i=>i.class===3)){
    const report=await read(0x22,0,i.number);
    if(i.number===capabilities.rawInterface&&report.length>=5&&report[0]===6&&report[3]===9){identity.usagePage=report[1]|report[2]<<8;identity.usage=report[4];}
  }
  log('firmware.identity',{identity,interfaces,provenance:'실험 펌웨어의 descriptor 응답. HIDDevice 표준 속성에서 읽은 Serial이 아닙니다.'});
  return {capabilities,identity,interfaces,descriptors,descriptorSource:"firmware-reported"};
}
export async function testFeature(exchange,control,list,capabilities,log){
  const flags=capabilities.featureFlags;
  if(!flags)return {required:false,passed:null};
  const ack=await exchange(control,4,crypto.getRandomValues(new Uint8Array(20)));
  const separate=!!(flags&2);
  // A new top-level collection may be represented by another HIDDevice object.
  // Select by advertised collection, not by assuming one JS object per USB interface.
  const candidates=(flags&3)?list.filter(d=>d.vendorId===control.vendorId&&d.productId===control.productId&&
    d.collections.some(c=>c.usagePage===0xff62&&c.usage===1&&c.featureReports?.some(r=>[0,2].includes(r.reportId)))):[control];
  log('feature.candidates',{expectedSeparateUsbInterface:separate,count:candidates.length});
  if(candidates.length!==1)throw Error(`추가 Feature 인터페이스 후보 ${candidates.length}개 (미노출 또는 모호함)`);
  const d=candidates[0];const collections=d.collections.filter(c=>c.featureReports?.some(r=>[0,2].includes(r.reportId)));
  if(!collections.length)throw Error('브라우저가 지원되는 Feature report를 노출하지 않았습니다.');
  const reportIds=[...new Set(collections.flatMap(c=>c.featureReports.filter(r=>[0,2].includes(r.reportId)).map(r=>r.reportId)))];
  if(reportIds.length!==1)throw Error('Feature Report ID가 모호합니다.');
  const reportId=reportIds[0];
  if(!d.opened){log('feature.open.begin',{expectedSeparateUsbInterface:separate,separateHidDeviceObject:d!==control});await d.open();log('feature.open.success',{expectedSeparateUsbInterface:separate,separateHidDeviceObject:d!==control});}
  log('feature.receive.begin',{reportId,expectedHex:hex(ack),
    method:'기존 Raw HID로 nonce/데이터를 설정한 뒤 Feature GET_REPORT로 같은 응답을 읽습니다.'});
  const view=await d.receiveFeatureReport(reportId);
  const raw=new Uint8Array(view.buffer,view.byteOffset,view.byteLength);
  // Platforms can retain the report-ID prefix in the feature response.
  const normalized=normalizeFeature(raw,ack.length,reportId);
  const bytes=normalized.bytes;const removedZeroId=normalized.removedReportIdPrefix;
  log('feature.receive.result',{length:raw.length,hex:hex(raw),normalizedLength:bytes.length,removedZeroReportIdPrefix:removedZeroId});
  if(bytes.length!==ack.length||!matches(bytes,4,ack.slice(8,12))||!bytes.every((b,i)=>b===ack[i]))throw Error('Feature report의 nonce/전체 데이터가 일치하지 않습니다.');
  const result={required:true,passed:true,reportId,expectedSeparateUsbInterface:separate,separateHidDeviceObject:d!==control,collections:collections.map(c=>({usagePage:c.usagePage,usage:c.usage})),method:'Raw SET challenge + Feature GET response',bytes:bytes.length};
  log('feature.verified',result);return result;
}

