// Re-enumeration may complete several seconds after the HID BOOT ACK.
// getDevices only returns connected devices with an existing origin grant.
export async function waitForPairedDfu({getDevices,sleep,now=()=>performance.now(),timeoutMs=10000,intervalMs=250,serialNumber=null,log=()=>{}}){
  const started=now();let polls=0;
  while(true){
    const list=(await getDevices()).filter(d=>d.vendorId===0x0483&&d.productId===0xdf11);polls++;
    const candidates=serialNumber?list.filter(d=>d.serialNumber===serialNumber):list;
    if(candidates.length>1||!serialNumber&&list.length>1)throw Error('승인된 DFU 장치가 여러 개입니다. 자동 선택하지 않습니다.');
    if(candidates.length===1){log('dfu.permission.reused',{serialNumber:candidates[0].serialNumber,polls,waitedMs:Math.round(now()-started),grantPromptCalled:false});return candidates[0];}
    if(list.length&&serialNumber)throw Error('승인된 DFU 장치의 Serial이 이번 보드와 다릅니다.');
    if(now()-started>=timeoutMs){log('dfu.permission.wait_timeout',{polls,waitedMs:Math.round(now()-started),grantPromptCalled:false});return null;}
    await sleep(Math.min(intervalMs,timeoutMs-(now()-started)));
  }
}
