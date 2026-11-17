import hashlib
import os
import json
import re
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = 0x08000000
BOARD = 'keychron/c2_pro_v2/ansi/non_light'
DEVICE = os.environ.get('E2_DEVICE', 'keychron')
if DEVICE not in ('keychron', 'monsgeek-m2-v5-us'):
    raise ValueError('Unknown E2_DEVICE')
FIRMWARE_ROOT = ROOT if DEVICE == 'keychron' else ROOT / 'devices' / DEVICE
CATALOG_PATH = ROOT / 'web/variants.json' if DEVICE == 'keychron' else FIRMWARE_ROOT / 'variants.json'
STATE_ROOT = ROOT / 'local-results/unattended' if DEVICE == 'keychron' else ROOT / 'local-results' / DEVICE
if DEVICE != 'keychron':
    BOARD = 'monsgeek/m2_v5/m2_v5_us'
CASES = ['S00', 'S01', 'S02', 'S03', 'S04', 'S05', 'S08', 'S15']

class ExperimentError(RuntimeError):
    pass

def sha(data):
    return hashlib.sha256(data).hexdigest()

def catalog():
    data=json.loads(CATALOG_PATH.read_text(encoding='utf-8'))
    return {row['id']:row for row in data['variants']}

def load_firmware(case):
    row=catalog()[case]
    path=FIRMWARE_ROOT/'bins'/row['file']
    data=path.read_bytes()
    if sha(data)!=row['build']['sha256']:
        raise ExperimentError('Firmware file hash mismatch: '+case)
    payload=data
    if len(data)>=16 and data[-8:-5]==b'UFD':
        _,pid,vid,_,_,length,crc=struct.unpack('<HHHH3sBI',data[-16:])
        if length!=16 or ((zlib.crc32(data[:-4])^0xffffffff)&0xffffffff)!=crc:
            raise ExperimentError('Invalid DFU suffix CRC')
        if vid not in (0xffff,0x0483) or pid not in (0xffff,0xdf11):
            raise ExperimentError('Wrong DFU suffix target')
        payload=data[:-16]
    if sha(payload)!=row['build']['payloadSha256']:
        raise ExperimentError('Firmware payload hash mismatch')
    if not 256<=len(payload)<=1024*1024:
        raise ExperimentError('Invalid firmware size')
    sp,reset=struct.unpack_from('<II',payload)
    ram_end = 0x20020000 if DEVICE == 'keychron' else 0x20007000
    flash_limit = 1024*1024 if DEVICE == 'keychron' else 128*1024
    if not 0x20000000<sp<=ram_end or sp%8 or not reset&1 or not BASE<=reset&~1<BASE+len(payload) or len(payload)>flash_limit:
        raise ExperimentError('Invalid application vectors or flash size for '+BOARD)
    return payload,{'caseId':case,'file':row['file'],'sha256':sha(data),'payloadSha256':sha(payload),'payloadSize':len(payload)}

def frame(opcode,nonce,payload=b''):
    if len(nonce)!=4:raise ExperimentError('Invalid nonce')
    data=bytearray(32)
    data[:8]=bytes([69,50,72,76,1,opcode,0,0])
    data[8:12]=nonce
    data[12:12+min(20,len(payload))]=payload[:20]
    return bytes(data)

def matches(data,opcode,nonce):
    return len(data)==32 and data[:6]==b'E2HL'+bytes([1,opcode|128]) and data[8:12]==nonce

def memory_map(text):
    if not text.startswith('@'):raise ExperimentError('Missing DfuSe memory map')
    parts=text.split('/')
    pages=[]
    for i in range(1,len(parts)-1,2):
        address=int(parts[i].strip(),16)
        for token in parts[i+1].split(','):
            match=re.fullmatch(r'\s*(\d+)\s*\*\s*(\d+)\s*([BKM ])\s*([a-g])\s*',token,re.I)
            if not match:raise ExperimentError('Invalid DfuSe memory region')
            count,size,unit,permission=match.groups()
            count=int(count);size=int(size)*{'B':1,' ':1,'K':1024,'M':1048576}[unit.upper()]
            if not 0<count<=4096 or not 0<size<=1024*1024:raise ExperimentError('Invalid memory dimensions')
            for _ in range(count):
                pages.append({'start':address,'end':address+size,'permissions':ord(permission.lower())-96})
                address+=size
    if not pages:raise ExperimentError('Empty memory map')
    return pages

def erase_pages(size,pages):
    cursor=BASE
    selected=[]
    while cursor<BASE+size:
        page=next((p for p in pages if p['start']<=cursor<p['end']),None)
        if page is None or page['permissions']&7!=7:raise ExperimentError('Flash range is not readable/erasable/writable')
        selected.append(page['start']);cursor=page['end']
    return selected

def expected_exposure(case):
    return case not in ('S01','S02','S03','S04','S05')

def classify(before,target,after,case):
    # E is never inferred from an exception, absent runtime, or unsupported API.
    stages={'A_before':before,'B':target,'A_after':after}
    if any(row.get('status')!='ok' or type(row.get('E')) is not bool for row in stages.values()):
        return {'status':'error','referenceMatches':None,'interpretation':'invalid-observation'}
    if not before['E']:
        return {'status':'error','referenceMatches':None,'interpretation':'baseline-not-authorized'}
    expected=expected_exposure(case)
    match=target['E']==expected and after['E'] is True
    interpretation=('permission-applied-to-B' if target['E'] else 'permission-not-applied-to-B')
    interpretation+=';baseline-access-restored' if after['E'] else ';baseline-reapplication-failed'
    return {'status':'standard' if match else 'deviation','referenceMatches':match,'expectedB':expected,
            'interpretation':interpretation,'permissionRecordDeletion':'not-inferred'}
