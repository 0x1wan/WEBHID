#!/usr/bin/env python3
"""Install isolated E2 keymaps and compile selected cases. Never flashes hardware."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import time
import zlib

HERE = Path(os.path.abspath(__file__)).parent
PACKAGE = HERE.parents[1]
KEYBOARD = 'keychron/c2_pro_v2/ansi/non_light'

def digest(data):
    return hashlib.sha256(data).hexdigest()

def msys(path):
    s = str(path).replace('\\', '/')
    return '/' + s[0].lower() + s[2:] if re.match(r'^[A-Za-z]:/', s) else s

def case_fingerprint(variant,version,base=None):
    base=Path(base) if base is not None else HERE
    files=sorted(p for folder in ('common','core-overlay','keymaps/'+variant['keymap'])
                 for p in (base/folder).rglob('*') if p.is_file())
    metadata={key:variant.get(key) for key in ('id','keymap','expected','descriptorMode','expectedFirmwareId')}
    metadata['interfaceLayout']=variant.get('interfaceLayout','split_keyboard')
    return digest(b''.join(str(p.relative_to(base)).replace('\\','/').encode()+b'\0'+p.read_bytes()+b'\0' for p in files)+
                  (base/'source.json').read_bytes()+version.encode()+json.dumps(metadata,sort_keys=True).encode())

def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(path)

def install(root, variants):
    source = json.loads((HERE / 'source.json').read_text(encoding='utf-8-sig'))
    try:
        git=root/'.git';head=(git/'HEAD').read_text(encoding='ascii').strip()
        if head.startswith('ref: '):
            ref=head[5:];loose=git/ref
            if loose.exists():head=loose.read_text(encoding='ascii').strip()
            else:
                refs=(git/'packed-refs').read_text(encoding='ascii').splitlines()
                head=next(line.split()[0] for line in refs if line.endswith(' '+ref))
        source['actualCommit']=head
        if head!=source['commit']:raise RuntimeError('QMK HEAD differs from the pinned non-light branch commit.')
    except (OSError,StopIteration):source['actualCommit']=None
    for name, expected_hash in source['pinnedFiles'].items():
        if digest((root/name).read_bytes()) != expected_hash:
            raise RuntimeError(f'Pinned source changed: {name}; review before building.')
    target = root / 'tmk_core/protocol/usb_descriptor.h'
    current = target.read_bytes()
    overlay = (HERE / 'core-overlay/usb_descriptor.h').read_bytes()
    if digest(current) not in (source['descriptorHeaderOriginalSha256'], digest(overlay)):
        raise RuntimeError('usb_descriptor.h differs from the pinned source and E2 overlay; refusing to overwrite it.')
    if current != overlay:
        backup = HERE / 'state/usb_descriptor.h.original'
        backup.parent.mkdir(parents=True, exist_ok=True)
        if not backup.exists(): backup.write_bytes(current)
        target.write_bytes(overlay)
    keymaps = root / 'keyboards' / KEYBOARD / 'keymaps'
    for name in ['e2_tlc_common'] + [v['keymap'] for v in variants]:
        folder = keymaps / name
        if folder.exists() and not (folder / '.e2-generated').exists():
            raise RuntimeError(f'Unmanaged keymap exists: {folder}')
        folder.mkdir(parents=True, exist_ok=True)
        (folder / '.e2-generated').write_text('webhid-e2-batch-v2\n', encoding='ascii')
        origin = HERE / ('common' if name == 'e2_tlc_common' else 'keymaps/' + name)
        for file in origin.iterdir():
            if file.is_file(): shutil.copyfile(file, folder / file.name)
    return source

def unpack(data):
    suffix = None
    if len(data) >= 16 and data[-8:-5] == b'UFD':
        if data[-5] != 16: raise ValueError('Unsupported DFU suffix length')
        crc = (~zlib.crc32(data[:-4])) & 0xffffffff
        if crc != struct.unpack_from('<I', data, len(data)-4)[0]: raise ValueError('DFU CRC mismatch')
        suffix = {'length':16, 'crcVerified':True}
        data = data[:-16]
    return data, suffix

def symbols(elf, nm):
    result = subprocess.run([nm, '-S', '--defined-only', str(elf)], text=True, capture_output=True, check=True)
    found = {}
    for line in result.stdout.splitlines():
        m = re.match(r'^([0-9a-fA-F]+)\s+([0-9a-fA-F]+)\s+\w\s+(\S+)$', line)
        if m: found[m[3]] = (int(m[1],16), int(m[2],16))
    return found

def load_segments(elf_data):
    if elf_data[:6]!=b'\x7fELF\x01\x01':raise ValueError('Expected little-endian ELF32')
    phoff=struct.unpack_from('<I',elf_data,28)[0]
    phsize,phcount=struct.unpack_from('<HH',elf_data,42)
    return [struct.unpack_from('<8I',elf_data,phoff+i*phsize) for i in range(phcount)]

def symbol_bytes(name,syms,loads,elf_data,payload):
    address,size=syms[name]
    for kind,file_offset,vma,lma,file_size,_,_,_ in loads:
        if kind==1 and vma<=address and address+size<=vma+file_size:
            offset=lma+(address-vma)-0x08000000
            if offset<0 or offset+size>len(payload):raise ValueError(f'Symbol outside flash payload: {name}')
            raw=payload[offset:offset+size]
            if raw!=elf_data[file_offset+address-vma:file_offset+address-vma+size]:raise ValueError('ELF/binary load bytes differ')
            return raw
    raise ValueError(f'No file-backed ELF load segment for {name}')

def verify(root, variant, nm, publish=True):
    stem = 'keychron_c2_pro_v2_ansi_non_light_' + variant['keymap']
    binary = root / '.build' / (stem + '.bin')
    elf = root / '.build' / (stem + '.elf')
    data = binary.read_bytes()
    payload, suffix = unpack(data)
    syms = symbols(elf, nm)
    elf_data=elf.read_bytes()
    loads=load_segments(elf_data)
    def symbol(name):
        return symbol_bytes(name,syms,loads,elf_data,payload)
    device = symbol('DeviceDescriptor')
    vid, pid, version = struct.unpack_from('<HHH', device, 8)
    expected = variant['expected']
    if (vid,pid,version) != (expected['vid'],expected['pid'],expected['bcdDevice']): raise ValueError('Device identity mismatch')
    def string(name):
        raw = symbol(name)
        return raw[2:raw[0]].decode('utf-16le')
    if string('ProductString') != expected['productName']: raise ValueError('Product string mismatch')
    if string('ManufacturerString') != expected['manufacturer']: raise ValueError('Manufacturer mismatch')
    serial = string('SerialNumberString') if device[16] else None
    if serial != expected['serial']: raise ValueError('Serial mismatch')
    if (device[16] != 0) != (expected['serial'] is not None): raise ValueError('iSerialNumber mismatch')
    if ('E2_' + variant['id'] + ':v2').encode() not in payload: raise ValueError('Runtime case ID missing')
    if '__wrap_usb_get_report_cb' not in syms or 'get_usb_descriptor_kb' not in syms: raise ValueError('Descriptor/feature adapter missing')
    config = symbol('ConfigurationDescriptor')
    interfaces = []; endpoints = {}; current = None; hid_interfaces=[]
    pos = 0
    while pos < len(config):
        n, kind = config[pos:pos+2]
        if n < 2 or pos+n > len(config): raise ValueError('Malformed configuration')
        if kind == 4:
            current=config[pos+2]; interfaces.append(current); endpoints[current]=[]
            if config[pos+5]==3:hid_interfaces.append(current)
        if kind == 5: endpoints[current].append(config[pos+2])
        pos += n
    shared=variant.get('interfaceLayout')=='shared_keyboard'
    expected_count=(2 if shared else 3)+(1 if variant['descriptorMode']=='add_interface' else 0)
    if config[4] != expected_count: raise ValueError('Interface count mismatch')
    raw_iface = 2 if variant['descriptorMode']=='interface_order' else 1
    if endpoints.get(raw_iface) != ([0x81,0x01] if shared else [0x82,0x02]): raise ValueError('Raw endpoint address/order mismatch')
    all_endpoints=[ep for eps in endpoints.values() for ep in eps]
    if len(all_endpoints)!=len(set(all_endpoints)):raise ValueError('Endpoint address reused across active interfaces')
    if any(not 1<=ep&15<=3 for ep in all_endpoints):raise ValueError('Endpoint exceeds STM32F401 OTG1 limit (1..3)')
    if any(not any(ep&0x80 for ep in endpoints[i]) for i in hid_interfaces):raise ValueError('HID interface has no required interrupt IN endpoint')
    expected_numbered=bytes.fromhex('06 60 ff 09 61 a1 01 85 01 09 62 15 00 26 ff 00 95 1f 75 08 81 02 09 63 15 00 26 ff 00 95 1f 75 08 91 02 c0')
    expected_extra=bytes.fromhex('06 62 ff 09 01 a1 01 85 02 09 03 15 00 26 ff 00 75 08 95 1f b1 02 c0')
    effective_report=expected_numbered+(expected_extra if variant['descriptorMode']=='add_collection' else b'')
    if 'e2_numbered_raw_report' in syms:
        raw_report=symbol('e2_numbered_raw_report')
        if raw_report!=expected_numbered:raise ValueError('Numbered Raw descriptor mismatch')
        if variant['descriptorMode']=='add_collection' and symbol('e2_numbered_extra_collection')!=expected_extra:raise ValueError('Added TLC mismatch')
    else:
        # GCC can merge these arrays into one anonymous memcpy constant. The
        # original symbols are then garbage-collected despite attribute used.
        # Verify both its actual flash/ELF bytes and the callback's reference.
        offset=payload.find(effective_report)
        if offset<0:raise ValueError('Effective numbered descriptor absent from flash')
        address=0x08000000+offset
        callback=symbol('get_usb_descriptor_kb')
        if struct.pack('<I',address) not in callback:raise ValueError('Descriptor callback does not reference verified constant')
        syms['_verified_effective_descriptor']=(address,len(effective_report))
        if symbol('_verified_effective_descriptor')!=effective_report:raise ValueError('Effective descriptor ELF/flash mismatch')
        raw_report=expected_numbered
    if 'e2_feature_wire' not in syms or syms['e2_feature_wire'][1]!=32:raise ValueError('Feature wire buffer size mismatch')
    expected_prefix = bytes([0x06, expected['usagePage']&255, expected['usagePage']>>8,0x09,expected['usage']])
    if not raw_report.startswith(expected_prefix): raise ValueError('Raw HID usage mismatch')
    output = (PACKAGE / 'bins') / variant['file']
    if publish:
        output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(binary, output)
    return {'file':variant['file'], 'sha256':digest(data), 'size':len(data), 'payloadSize':len(payload),
            'payloadSha256':digest(payload), 'dfuSuffix':suffix,
            'verifiedStaticDescriptors':{'vid':vid,'pid':pid,'bcdDevice':version,'serial':serial,
                'productName':expected['productName'],'manufacturer':expected['manufacturer'],
                'interfaceNumbers':interfaces,'endpoints':endpoints,'rawReportHex':raw_report.hex(' '),'effectiveRawReportHex':effective_report.hex(' '),'rawReportIds':[1,2] if variant['descriptorMode']=='add_collection' else [1]},
            'verificationScope':'ELF identity/config/report symbols and runtime hook linkage; physical USB enumeration and feature GET_REPORT require hardware testing'}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qmk-root', required=True)
    parser.add_argument('--only', help='Comma-separated IDs, e.g. S00,S06,S07,S15,S18')
    parser.add_argument('--resume', action='store_true', help='Skip only successful files with matching hashes and source fingerprint')
    parser.add_argument('--prepare-only', action='store_true')
    args=parser.parse_args()
    root=Path(os.path.abspath(args.qmk_root))
    variants=json.loads((HERE/'variants.json').read_text(encoding='utf-8-sig'))
    source=install(root,variants)
    selected=set(args.only.split(',')) if args.only else {v['id'] for v in variants}
    if selected-{v['id'] for v in variants}: raise ValueError('Unknown case ID')
    if args.prepare_only:
        print(f'Prepared {len(variants)} isolated keymaps. No compilation or flashing performed.');return 0
    make=shutil.which('make'); qmk=shutil.which('qmk'); nm=shutil.which('arm-none-eabi-nm'); cc=shutil.which('arm-none-eabi-gcc')
    if not all((make,qmk,nm,cc)): raise RuntimeError('Run from QMK MSYS; make, qmk, arm-none-eabi-gcc and arm-none-eabi-nm must be on PATH.')
    logs=HERE/'logs';logs.mkdir(exist_ok=True)
    config=HERE/'state/qmk-build.ini';config.parent.mkdir(exist_ok=True)
    config.write_text('[user]\nqmk_home = '+str(root).replace('\\','/')+'\n',encoding='utf-8')
    wrapper=HERE/'state/e2_qmk'
    # Bash quoting for literal paths; no eval or command substitution.
    quote=lambda s: "'"+str(s).replace("'","'\\''")+"'"
    wrapper.write_text('#!/usr/bin/env bash\nexec '+quote(msys(qmk))+' --config-file '+quote(msys(config))+' "$@"\n',encoding='utf-8',newline='\n')
    os.chmod(wrapper,0o755)
    version=subprocess.run([cc,'--version'],capture_output=True,text=True,check=True).stdout.splitlines()[0]
    source_files=sorted(p for folder in ('common','keymaps','core-overlay') for p in (HERE/folder).rglob('*') if p.is_file())
    fingerprint=digest(b''.join(str(p.relative_to(HERE)).encode()+b'\0'+p.read_bytes()+b'\0' for p in source_files)+
                       (HERE/'variants.json').read_bytes()+(HERE/'source.json').read_bytes()+version.encode())
    manifest_path=PACKAGE/'web/variants.json'
    old={}
    if manifest_path.exists():
        previous=json.loads(manifest_path.read_text(encoding='utf-8-sig'))
        old={v['id']:v for v in previous.get('variants',[])}
    rows=[dict(v,buildStatus='pending') for v in variants]
    for row in rows:
        row['caseFingerprint']=case_fingerprint(row,version)
        prior=old.get(row['id'],{})
        existing=(PACKAGE / 'bins')/row['file']
        if prior.get('buildStatus')=='success' and prior.get('caseFingerprint')==row['caseFingerprint'] and existing.exists() and digest(existing.read_bytes())==prior.get('build',{}).get('sha256'):
            row.update(prior)
    manifest={'schema':'webhid-e2-variants-v2','source':source,'sourceFingerprint':fingerprint,'toolchain':{'gcc':version,'make':make,'qmk':qmk},'variants':rows + [v for k,v in old.items() if k not in {row['id'] for row in rows}]}
    write_json(manifest_path,manifest)
    failed=[]
    build_env=dict(os.environ)
    build_env['QMK_HOME']=str(root)
    build_env.pop('QMK_USERSPACE',None)
    for v in rows:
        if v['id'] not in selected:continue
        existing=(PACKAGE / 'bins')/v['file']
        if args.resume and v.get('buildStatus')=='success' and existing.exists() and digest(existing.read_bytes())==v.get('build',{}).get('sha256'):
            print(v['id']+' verified output exists; skipped.',flush=True);continue
        v['buildStatus']='building';write_json(manifest_path,manifest)
        if existing.exists():
            archive=HERE/'state/previous';archive.mkdir(exist_ok=True)
            existing.replace(archive/(existing.stem+'_'+digest(existing.read_bytes())[:12]+'.bin'))
        command=[make,KEYBOARD+':'+v['keymap'],'QMK_USERSPACE=','SKIP_GIT=1','QMK_BIN='+msys(wrapper)]
        start=time.monotonic();path=logs/(v['id']+'.log')
        print(f"[{v['id']}] Compiling {v['file']} (no flash)...",flush=True)
        with path.open('w',encoding='utf-8') as log:
            log.write('COMMAND '+json.dumps(command)+'\n');log.flush()
            process=subprocess.run(command,cwd=root,stdout=log,stderr=subprocess.STDOUT,env=build_env)
        try:
            if process.returncode:raise RuntimeError('make exit code '+str(process.returncode))
            v['build']=verify(root,v,nm);v['buildStatus']='success';v.pop('error',None)
            print(f"[{v['id']}] OK ({v['build']['size']} bytes, {time.monotonic()-start:.1f}s)",flush=True)
        except Exception as error:
            v['buildStatus']='failed';v['error']=str(error);failed.append(v['id'])
            print(f"[{v['id']}] FAILED: {error}; see {path}",flush=True)
        write_json(manifest_path,manifest)
    print('Finished. Failed: '+(', '.join(failed) if failed else 'none'),flush=True)
    return 1 if failed else 0

if __name__=='__main__':
    try:sys.exit(main())
    except Exception as error:
        print('ERROR: '+str(error),file=sys.stderr);sys.exit(1)
