export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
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
