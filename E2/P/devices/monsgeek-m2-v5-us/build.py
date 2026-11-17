#!/usr/bin/env python3
"""Build vendor VIA and the isolated E2 S00 keymap. Never access USB hardware."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess

HERE = Path(__file__).resolve().parent
BOARD = 'monsgeek/m2_v5/m2_v5_us'
PREFIX = 'monsgeek_m2_v5_m2_v5_us_'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def run(args, root):
    return subprocess.check_output(args, cwd=root, text=True).strip()


def symbol_data(root, keymap):
    elf = root / '.build' / (PREFIX + keymap + '.elf')
    blob = elf.read_bytes()
    if blob[:6] != b'\x7fELF\x01\x01':
        raise ValueError('Expected ARM ELF32')
    offset = struct.unpack_from('<I', blob, 28)[0]
    size, count = struct.unpack_from('<HH', blob, 42)
    loads = [struct.unpack_from('<8I', blob, offset + i * size) for i in range(count)]
    syms = {}
    for line in run(['arm-none-eabi-nm', '-S', '--defined-only', str(elf)], root).splitlines():
        parts = line.split()
        if len(parts) == 4:
            syms[parts[3]] = (int(parts[0], 16), int(parts[1], 16))

    def read(name):
        address, length = syms[name]
        for kind, start, vma, _, file_size, *_ in loads:
            if kind == 1 and vma <= address and address + length <= vma + file_size:
                return blob[start + address - vma:start + address - vma + length]
        raise ValueError('Symbol not backed by ELF bytes: ' + name)

    return elf, syms, loads, read


def verify(root, keymap, experiment, case='S00'):
    data = (root / '.build' / (PREFIX + keymap + '.bin')).read_bytes()
    elf, syms, loads, read = symbol_data(root, keymap)
    if not 256 <= len(data) <= 128 * 1024:
        raise ValueError('Firmware exceeds WB32FQ95 flash range')
    # Check every flash-backed segment, not just the USB identity strings.
    elf_data = elf.read_bytes()
    for kind, start, _, physical, length, *_ in loads:
        if kind == 1 and length and 0x08000000 <= physical < 0x08020000:
            pos = physical - 0x08000000
            if data[pos:pos + length] != elf_data[start:start + length]:
                raise ValueError('ELF/binary load segment mismatch')
    sp, reset = struct.unpack_from('<II', data)
    if not 0x20000000 < sp <= 0x20007000 or sp % 8 or not reset & 1 or not 0x08000000 <= (reset & ~1) < 0x08000000 + len(data):
        raise ValueError('Invalid WB32FQ95 application vectors')
    device = read('DeviceDescriptor')
    vid, pid, version = struct.unpack_from('<HHH', device, 8)
    if (vid, pid) != (0x342e if case == 'S03' else 0x342d, 0xe4d4 if case == 'S02' else 0xe4d3):
        raise ValueError('Wrong board VID/PID')

    def string(name):
        raw = read(name)
        return raw[2:raw[0]].decode('utf-16le')

    identity = dict(vid=vid, pid=pid, bcdDevice=version, manufacturer=string('ManufacturerString'),
                    product=string('ProductString'), iSerialNumber=device[16])
    if experiment:
        serial = string('SerialNumberString') if device[16] else None
        expected_serial = {'S01': 'E2-M2V5-B', 'S04': None, 'S05': ''}.get(case, 'E2-M2V5-A')
        if serial != expected_serial:
            raise ValueError('Wrong experiment serial')
        if string('ProductString') != ('MonsGeek E2 renamed' if case == 'S08' else 'MonsGeek Keyboard'):
            raise ValueError('Wrong experiment product string')
        for name in ('e2_command', 'e2_task', 'bootloader_jump', 'via_command_kb'):
            if name not in syms:
                raise ValueError('Missing control symbol: ' + name)
        if read('e2_firmware_id').rstrip(b'\0') != ('E2_M2_' + case + ':v1').encode():
            raise ValueError('Missing firmware ID')
        identity['serial'] = serial
    return data, dict(size=len(data), sha256=sha(data), elfSha256=sha(elf_data), identity=identity,
                     deviceDescriptorHex=device.hex(), rawReportHex=read('RawReport').hex(),
                     configurationDescriptorHex=read('ConfigurationDescriptor').hex(),
                     hardwareVerified=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qmk-root', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=HERE)
    args = parser.parse_args()
    root = args.qmk_root.resolve()
    source = json.loads((HERE / 'source.json').read_text())
    if run(['git', 'rev-parse', 'HEAD'], root) != source['commit']:
        raise ValueError('Source commit differs from source.json')
    for name, commit in source['submodules'].items():
        if run(['git', 'rev-parse', 'HEAD'], root / name) != commit:
            raise ValueError('Wrong submodule: ' + name)
    # Permit only pristine source or exactly the patch generated below.
    board = root / 'keyboards' / BOARD
    patch_specs = {
        'wls/wls.c': ('#include "../keymaps/e2_base/e2lab.h"\n',
                      'bool via_command_kb(uint8_t *data, uint8_t length) {',
                      '\n    if (e2_command(data, length)) return true;'),
        'm2_v5_us.c': ('#include "keymaps/e2_base/e2lab.h"\n',
                       'void housekeeping_task_user(void) { // loop', '\n    e2_task();'),
    }
    patches = {}
    for relative, (include, anchor, addition) in patch_specs.items():
        name = 'keyboards/' + BOARD + '/' + relative
        original = subprocess.check_output(['git', 'show', 'HEAD:' + name], cwd=root)
        if sha(original) != source['pinnedFiles'][name]:
            raise ValueError('Pinned source mismatch: ' + name)
        anchor_bytes = anchor.encode('ascii')
        if original.count(anchor_bytes) != 1:
            raise ValueError('Ambiguous hook: ' + relative)
        # Vendor comments contain non-UTF8 bytes; preserve the original bytes.
        patched = include.encode('ascii') + original.replace(anchor_bytes, anchor_bytes + addition.encode('ascii'))
        current = (board / relative).read_bytes()
        if current not in (original, patched):
            raise ValueError('Unmanaged source changes: ' + relative)
        patches[relative] = (original, patched)
    for name, expected in source['pinnedFiles'].items():
        relative = name.removeprefix('keyboards/' + BOARD + '/')
        allowed = patches[relative] if relative in patches else ()
        current = (root / name).read_bytes()
        if sha(current) != expected and current not in allowed:
            raise ValueError('Pinned source changed: ' + name)
    changed = set(run(['git', 'diff', '--name-only', 'HEAD'], root).splitlines())
    allowed_changes = {'keyboards/' + BOARD + '/' + name for name in patches}
    if changed - allowed_changes:
        raise ValueError('Unmanaged tracked source changes: ' + ', '.join(sorted(changed - allowed_changes)))
    keymap = board / 'keymaps/e2_base'
    if keymap.exists() and not (keymap / '.e2-generated').exists():
        raise ValueError('Unmanaged e2_base keymap')
    keymap.mkdir(parents=True, exist_ok=True)
    (keymap / '.e2-generated').write_text('webhid-m2-baseline\n')
    for file in (HERE / 'firmware').iterdir():
        if file.is_file():
            shutil.copyfile(file, keymap / file.name)
    # Always compile the vendor reference with its original hooks.
    for relative, (original, _) in patches.items():
        (board / relative).write_bytes(original)
    env = dict(os.environ, LC_ALL='C.UTF-8')
    subprocess.run(['make', BOARD + ':via', '-j4'], cwd=root, env=env, check=True)
    vendor, vendor_info = verify(root, 'via', False)
    for relative, (_, patched) in patches.items():
        (board / relative).write_bytes(patched)
    subprocess.run(['make', BOARD + ':e2_base', '-j4'], cwd=root, env=env, check=True)
    experiment, experiment_info = verify(root, 'e2_base', True)
    # Serial is the only descriptor change in S00; preserve the Raw HID interface.
    for field in ('rawReportHex', 'configurationDescriptorHex'):
        if vendor_info[field] != experiment_info[field]:
            raise ValueError('S00 unexpectedly changed ' + field)
    vendor_device = bytes.fromhex(vendor_info['deviceDescriptorHex'])
    experiment_device = bytes.fromhex(experiment_info['deviceDescriptorHex'])
    if vendor_device[:16] + vendor_device[17:] != experiment_device[:16] + experiment_device[17:]:
        raise ValueError('S00 changed device fields other than iSerialNumber')
    output = args.output.resolve()
    (output / 'bins').mkdir(parents=True, exist_ok=True)
    artifacts = {'M2V5_VENDOR_VIA.bin': (vendor, vendor_info), 'M2V5_S00.bin': (experiment, experiment_info)}
    for name, (data, _) in artifacts.items():
        (output / 'bins' / name).write_bytes(data)
    metadata = dict(schema=1, board=BOARD, source=source,
                    compiler=run(['arm-none-eabi-gcc', '--version'], root).splitlines()[0],
                    qmkCli=run(['qmk', '--version'], root),
                    patchSha256={p.name: sha(p.read_bytes()) for p in sorted((HERE / 'firmware').iterdir()) if p.is_file()},
                    files={name: info for name, (_, info) in artifacts.items()})
    (output / 'build.json').write_text(json.dumps(metadata, indent=2) + '\n')
    print(json.dumps({name: info['sha256'] for name, (_, info) in artifacts.items()}, indent=2))


if __name__ == '__main__':
    main()
