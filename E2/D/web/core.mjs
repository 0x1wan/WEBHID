export const BASE = 0x08000000;
export const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function sha256(bytes) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).replaceAll(' ', '');
}
export function dfuCrc(bytes) {
  let crc=0xffffffff;
  for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return crc>>>0;
}
export function unpackFirmware(bytes) {
  const n=bytes.length;
  if(n<16||bytes[n-8]!==0x55||bytes[n-7]!==0x46||bytes[n-6]!==0x44)return {payload:bytes,suffix:null};
  const v=new DataView(bytes.buffer,bytes.byteOffset+n-16,16), length=bytes[n-5];
  if(length!==16)throw Error(`지원하지 않는 DFU suffix 길이: ${length}`);
  const expected=v.getUint32(12,true), actual=dfuCrc(bytes.subarray(0,n-4));
  if(actual!==expected)throw Error('DFU suffix CRC가 일치하지 않습니다. 파일을 다시 확인하세요.');
  return {payload:bytes.slice(0,n-length),suffix:{length,bcdDevice:v.getUint16(0,true),
    productId:v.getUint16(2,true),vendorId:v.getUint16(4,true),bcdDfu:v.getUint16(6,true),
    crc32:expected.toString(16).padStart(8,'0'),crcVerified:true,
    note:'파일의 DFU 부가 정보이며 실행 펌웨어의 USB 식별자로 해석하지 않습니다.'}};
}
export function memoryMap(text) {
  if (!text?.startsWith('@')) throw Error('DfuSe 메모리 설명 문자열이 없습니다.');
  const parts = text.split('/');
  const pages = [];
  for (let i = 1; i + 1 < parts.length; i += 2) {
    if (!/^\s*0x[\da-f]+\s*$/i.test(parts[i])) throw Error('잘못된 메모리 주소');
    let address = Number(parts[i].trim());
    for (const token of parts[i + 1].split(',')) {
      const m = token.trim().match(/^(\d+)\s*\*\s*(\d+)\s*([BKM ])\s*([a-g])$/i);
      if (!m) throw Error(`알 수 없는 메모리 영역: ${token}`);
      const count = Number(m[1]);
      const size = Number(m[2]) * ({B:1, ' ':1, K:1024, M:1048576}[m[3].toUpperCase()]);
      const permissions = m[4].toLowerCase().charCodeAt(0) - 96;
      if (!count || count > 4096 || !size) throw Error('잘못된 메모리 영역 크기');
      for (let j = 0; j < count; j++) {
        pages.push({start:address, end:address + size, size, permissions});
        address += size;
      }
    }
  }
  if (!pages.length) throw Error('메모리 영역을 찾지 못했습니다.');
  return pages;
}
export function flashPlan(bytes, pages) {
  if (bytes.length < 256 || bytes.length > 1024 * 1024) throw Error('바이너리 크기가 유효하지 않습니다.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sp = view.getUint32(0, true), reset = view.getUint32(4, true);
  if (sp < 0x20000000 || sp > 0x20020000 || sp % 8) throw Error('STM32F401 RAM 벡터가 아닙니다.');
  if (!(reset & 1) || (reset & ~1) < BASE || (reset & ~1) >= BASE + bytes.length) throw Error('실행 시작 벡터가 바이너리 범위 밖입니다.');
  let cursor = BASE;
  const selected = [];
  while (cursor < BASE + bytes.length) {
    const page = pages.find(p => p.start <= cursor && cursor < p.end);
    if (!page || (page.permissions & 7) !== 7) throw Error('읽기·지우기·쓰기가 가능한 내부 Flash 범위를 벗어났습니다.');
    selected.push(page);
    cursor = page.end;
  }
  return {address:BASE, size:bytes.length, stackPointer:sp, resetVector:reset, pages:selected};
}
export function frame(opcode, nonce, payload = []) {
  const bytes = new Uint8Array(32);
  bytes.set([69,50,72,76,1,opcode,0,0]);
  bytes.set(nonce, 8);
  bytes.set(new Uint8Array(payload).subarray(0,20), 12);
  return bytes;
}
export function matches(bytes, opcode, nonce) {
  return (bytes.length === 32 || bytes.length === 31) && bytes[0] === 69 && bytes[1] === 50 && bytes[2] === 72 && bytes[3] === 76 &&
    bytes[4] === 1 && bytes[5] === (opcode | 128) && nonce.every((n,i) => bytes[8+i] === n);
}
