// Minimal STM32 ROM DfuSe transport. Protocol references: ST AN3156 and
// https://github.com/devanlai/webdfu (independent implementation).
import {BASE, hex, sleep, memoryMap, flashPlan} from './core.mjs';
export class DfuSe {
  constructor(device, log) { this.device = device; this.log = log; }
  async input(request, value, length) {
    const setup = {requestType:'class', recipient:'interface', request, value, index:this.iface};
    const result = await this.device.controlTransferIn(setup, length);
    if (result.status !== 'ok' || !result.data) throw Error(`USB IN: ${result.status}`);
    const bytes = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
    return bytes;
  }
  async output(request, value=0, bytes=new Uint8Array()) {
    const setup = {requestType:'class', recipient:'interface', request, value, index:this.iface};
    const result = await this.device.controlTransferOut(setup, bytes);
    if (result.status !== 'ok' || result.bytesWritten !== bytes.length) throw Error(`USB OUT: ${result.status}, ${result.bytesWritten}/${bytes.length}`);
  }
  async status() {
    const b = await this.input(3,0,6);
    if (b.length !== 6) throw Error('짧은 DFU 상태 응답');
    const s = {status:b[0], pollMs:b[1] | b[2]<<8 | b[3]<<16, state:b[4], stringIndex:b[5]};
    return s;
  }
  async idle() {
    let s = await this.status();
    if (s.state === 10) { await this.output(4); s = await this.status(); }
    if ([5,9].includes(s.state)) { await this.output(6); s = await this.status(); }
    if (s.status || s.state !== 2) throw Error(`DFU가 idle이 아닙니다: ${JSON.stringify(s)}`);
  }
  async downloaded() {
    const deadline = performance.now() + 120000;
    while (performance.now() < deadline) {
      const s = await this.status();
      if (s.status) throw Error(`DFU 오류: ${JSON.stringify(s)}`);
      if (s.state === 5) return;
      if (![3,4].includes(s.state)) throw Error(`예상 밖 DFU 상태: ${s.state}`);
      if (s.pollMs > 120000) throw Error('DFU 대기 시간이 제한을 초과합니다.');
      await sleep(Math.max(s.pollMs, 5));
    }
    throw Error('DFU 상태 대기 120초 초과');
  }
  async command(command, address) {
    const b = new Uint8Array(5);
    b[0] = command;
    new DataView(b.buffer).setUint32(1,address,true);
    await this.output(1,0,b);
    await this.downloaded();
  }
  async configurationBytes(index) {
    const setup={requestType:'standard',recipient:'device',request:6,value:0x0200|index,index:0};
    const header=await this.device.controlTransferIn(setup,9);
    if(header.status!=='ok'||header.data?.byteLength<9)throw Error('USB configuration header 읽기 실패');
    const result=await this.device.controlTransferIn(setup,header.data.getUint16(2,true));
    if(result.status!=='ok'||!result.data)throw Error('USB configuration descriptor 읽기 실패');
    const b=new Uint8Array(result.data.buffer,result.data.byteOffset,result.data.byteLength);
    this.log('dfu.configuration_descriptor',{index,hex:hex(b)});
    return b;
  }
  async string(index) {
    const setup={requestType:'standard',recipient:'device',request:6,value:0x0300,index:0};
    const langs=await this.device.controlTransferIn(setup,255);
    if(langs.status!=='ok'||langs.data?.byteLength<4)throw Error('USB 문자열 언어 조회 실패');
    setup.value|=index;setup.index=langs.data.getUint16(2,true);
    const result=await this.device.controlTransferIn(setup,255);
    if(result.status!=='ok'||result.data?.byteLength<2)throw Error('USB 인터페이스 문자열 조회 실패');
    const b=new Uint8Array(result.data.buffer,result.data.byteOffset,Math.min(result.data.byteLength,result.data.getUint8(0)));
    const value=new TextDecoder('utf-16le').decode(b.slice(2));
    this.log('dfu.string_descriptor',{index,language:setup.index,value,hex:hex(b)});
    return value;
  }
  async open() {
    const d = this.device;
    if (d.vendorId !== 0x0483 || d.productId !== 0xdf11) throw Error('STM32 ROM DFU 장치가 아닙니다.');
    await d.open();
    const candidates = [], configs=new Map();
    for (const c of d.configurations) for (const i of c.interfaces) for (const a of i.alternates) {
      this.log('dfu.interface', {configuration:c.configurationValue, interface:i.interfaceNumber,
        alternate:a.alternateSetting, name:a.interfaceName, class:a.interfaceClass,
        subclass:a.interfaceSubclass, protocol:a.interfaceProtocol});
      if (a.interfaceClass === 0xfe && a.interfaceSubclass === 1 && a.interfaceProtocol === 2) {
        let name=a.interfaceName;
        if(!name?.startsWith('@')){
          const index=d.configurations.indexOf(c);
          if(!configs.has(index))configs.set(index,await this.configurationBytes(index));
          const bytes=configs.get(index);
          for(let p=0;p+2<=bytes.length;){
            const len=bytes[p];if(len<2||p+len>bytes.length)throw Error('손상된 USB descriptor');
            if(bytes[p+1]===4&&len>=9&&bytes[p+2]===i.interfaceNumber&&bytes[p+3]===a.alternateSetting&&bytes[p+8])name=await this.string(bytes[p+8]);
            p+=len;
          }
        }
        if(/Internal Flash/i.test(name||''))candidates.push({c,i,a,name});
      }
    }
    if (candidates.length !== 1) throw Error(`Internal Flash 인터페이스가 ${candidates.length}개입니다. 자동 선택을 중단합니다.`);
    const {c,i,a,name} = candidates[0];
    this.iface = i.interfaceNumber;
    if (d.configuration?.configurationValue !== c.configurationValue) await d.selectConfiguration(c.configurationValue);
    await d.claimInterface(this.iface);
    await d.selectAlternateInterface(this.iface,a.alternateSetting);
    this.pages = memoryMap(name);
    const configIndex = d.configurations.indexOf(c);
    const b = configs.get(configIndex)||await this.configurationBytes(configIndex);
    let target = false, functional;
    for (let p = 0; p + 2 <= b.length;) {
      const len = b[p];
      if (len < 2 || p + len > b.length) throw Error('손상된 USB descriptor');
      // The functional descriptor can follow the final alternate setting.
      if (b[p+1] === 4 && len >= 9) target = b[p+2] === this.iface;
      if (target && b[p+1] === 0x21 && len >= 9) functional = b.slice(p,p+len);
      p += len;
    }
    if (!functional) throw Error('DFU functional descriptor를 찾지 못했습니다.');
    this.transferSize = functional[5] | functional[6]<<8;
    if (this.transferSize < 8 || this.transferSize > 16384 || (functional[2] & 3) !== 3) throw Error('DFU 읽기·쓰기 또는 전송 크기를 지원하지 않습니다.');
    this.log('dfu.ready', {interface:this.iface, alternate:a.alternateSetting,
      transferSize:this.transferSize, functional:hex(functional), memory:this.pages});
    await this.idle();
  }
  plan(bytes) { return flashPlan(bytes,this.pages); }
  async flash(bytes, progress) {
    const plan = this.plan(bytes);
    await this.idle();
    for (const page of plan.pages) {
      await this.command(0x41,page.start);
    }
    await this.command(0x21,BASE);
    for (let offset=0, block=2; offset < bytes.length; offset+=this.transferSize, block++) {
      const chunk = bytes.slice(offset,offset+this.transferSize);
      await this.output(1,block,chunk);
      await this.downloaded();
      progress('쓰기',Math.min(offset+chunk.length,bytes.length),bytes.length);
    }
    await this.output(6);
    await this.idle();
    await this.command(0x21,BASE);
    await this.output(6);
    await this.idle();
    for (let offset=0, block=2; offset < bytes.length; offset+=this.transferSize, block++) {
      const n = Math.min(this.transferSize,bytes.length-offset);
      const actual = await this.input(2,block,n);
      if (actual.length !== n) throw Error(`읽기 검증 길이 불일치: ${offset}`);
      for (let j=0;j<n;j++) if (actual[j] !== bytes[offset+j]) throw Error(`읽기 검증 바이트 불일치: 0x${(BASE+offset+j).toString(16)}`);
      progress('읽기 검증',offset+n,bytes.length);
    }
    this.log('dfu.flash.readback_verified', {bytes:bytes.length});
    await this.output(6);
    await this.idle();
    await this.command(0x21,BASE);
    await this.output(1,0,new Uint8Array());
    try {
      const s = await this.status();
      if (s.status || ![6,7,8,2].includes(s.state)) throw Error(`실행 복귀 상태: ${JSON.stringify(s)}`);
      this.log('dfu.leave.status',s);
    } catch (error) {
      if (error.name !== 'NetworkError' && error.name !== 'NotFoundError') throw error;
      this.log('dfu.leave.transport_closed', {name:error.name,message:error.message,
        interpretation:'복귀 요청 뒤 전송 종료 관측. 실행 펌웨어 복귀는 HID에서 별도 확인해야 합니다.'});
    }
    return plan;
  }
}
