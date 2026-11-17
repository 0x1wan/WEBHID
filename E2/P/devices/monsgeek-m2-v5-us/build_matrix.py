#!/usr/bin/env python3
"""Build the eight M2 conditions and validate their USB descriptor differences."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from build import HERE, BOARD, PREFIX, sha, verify

CASES = ['S00', 'S01', 'S02', 'S03', 'S04', 'S05', 'S08', 'S15']
DESCRIPTOR = 'tmk_core/protocol/usb_descriptor.c'
FEATURE = bytes.fromhex('0964150026ff0075089520b102')


def descriptor_overlay(original):
    start = original.index(b'const USB_Descriptor_HIDReport_Datatype_t PROGMEM RawReport[]')
    end = original.index(b'    HID_RI_END_COLLECTION(0),', start)
    addition = b'#ifdef E2_ADD_FEATURE\n    0x09,0x64,0x15,0x00,0x26,0xff,0x00,0x75,0x08,0x95,0x20,0xb1,0x02,\n#endif\n'
    return original[:end] + addition + original[end:]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qmk-root', type=Path, required=True)
    args = parser.parse_args()
    root = args.qmk_root.resolve()
    source = json.loads((HERE / 'source.json').read_text())
    original = subprocess.check_output(['git', 'show', 'HEAD:' + DESCRIPTOR], cwd=root)
    if sha(original) != source['pinnedFiles'][DESCRIPTOR]:
        raise ValueError('Unexpected descriptor source')
    overlay = descriptor_overlay(original)
    if (root / DESCRIPTOR).read_bytes() not in (original, overlay):
        raise ValueError('Unmanaged descriptor changes')
    (root / DESCRIPTOR).write_bytes(original)
    subprocess.run([sys.executable, str(HERE / 'build.py'), '--qmk-root', str(root)], check=True)
    metadata = json.loads((HERE / 'build.json').read_text())
    baseline = metadata['files']['M2V5_S00.bin']
    variants = []
    (root / DESCRIPTOR).write_bytes(overlay)
    try:
        for case in CASES:
            if case == 'S00':
                info = baseline
            else:
                keymap = root / 'keyboards' / BOARD / 'keymaps' / ('e2_' + case.lower())
                if keymap.exists() and not (keymap / '.e2-generated').exists():
                    raise ValueError('Unmanaged keymap: ' + str(keymap))
                keymap.mkdir(parents=True, exist_ok=True)
                (keymap / '.e2-generated').write_text('webhid-m2-matrix\n')
                for file in (HERE / 'firmware').iterdir():
                    if file.is_file():
                        shutil.copyfile(file, keymap / file.name)
                config = ['#pragma once', f'#define E2_CASE_ID "{case}"', f'#define E2_CASE_INDEX {int(case[1:])}']
                for name, value in [('VENDOR_ID', '0x342e' if case == 'S03' else '0x342d'),
                                    ('PRODUCT_ID', '0xe4d4' if case == 'S02' else '0xe4d3'),
                                    ('PRODUCT', '"MonsGeek E2 renamed"' if case == 'S08' else '"MonsGeek Keyboard"')]:
                    config += ['#undef ' + name, '#define ' + name + ' ' + value]
                config += ['#undef SERIAL_NUMBER']
                if case != 'S04':
                    serial = {'S01': 'E2-M2V5-B', 'S05': ''}.get(case, 'E2-M2V5-A')
                    config += ['#define SERIAL_NUMBER ' + json.dumps(serial)]
                if case == 'S15':
                    config += ['#define E2_ADD_FEATURE 1']
                    with (keymap / 'rules.mk').open('a') as stream:
                        stream.write('\nEXTRALDFLAGS += -Wl,--wrap=usb_get_report_cb\n')
                (keymap / 'config.h').write_text('\n'.join(config) + '\n')
                subprocess.run(['make', BOARD + ':' + keymap.name, '-j4'], cwd=root,
                               env=dict(os.environ, LC_ALL='C.UTF-8'), check=True)
                data, info = verify(root, keymap.name, True, case)
                (HERE / 'bins' / ('M2V5_' + case + '.bin')).write_bytes(data)
            device = bytes.fromhex(info['deviceDescriptorHex'])
            base_device = bytearray.fromhex(baseline['deviceDescriptorHex'])
            if case == 'S02': base_device[10:12] = (0xe4d4).to_bytes(2, 'little')
            if case == 'S03': base_device[8:10] = (0x342e).to_bytes(2, 'little')
            if case == 'S04': base_device[16] = 0
            if device != bytes(base_device):
                raise ValueError('Unexpected device descriptor differences: ' + case)
            expected_raw = bytes.fromhex(baseline['rawReportHex'])
            if case == 'S15': expected_raw = expected_raw[:-1] + FEATURE + b'\xc0'
            if bytes.fromhex(info['rawReportHex']) != expected_raw:
                raise ValueError('Unexpected Raw HID differences: ' + case)
            expected_config = bytearray.fromhex(baseline['configurationDescriptorHex'])
            if case == 'S15':
                # Raw interface 1: change only its advertised report length.
                pos = 0
                iface = None
                while pos < len(expected_config):
                    length, kind = expected_config[pos:pos+2]
                    if kind == 4: iface = expected_config[pos+2]
                    if kind == 0x21 and iface == 1:
                        expected_config[pos+7:pos+9] = len(expected_raw).to_bytes(2, 'little')
                    pos += length
            if bytes.fromhex(info['configurationDescriptorHex']) != bytes(expected_config):
                raise ValueError('Unexpected configuration differences: ' + case)
            identity = info['identity']
            expected = dict(vid=identity['vid'], pid=identity['pid'], serial=identity['serial'],
                            productName=identity['product'], manufacturer=identity['manufacturer'],
                            bcdDevice=identity['bcdDevice'], usagePage=0xff60, usage=0x61)
            variants.append(dict(id=case, file='M2V5_' + case + '.bin', expected=expected,
                                 expectedFirmwareId='E2_M2_' + case + ':v1',
                                 descriptorMode='add_feature' if case == 'S15' else 'base',
                                 build=dict(info, payloadSha256=info['sha256'])))
    finally:
        (root / DESCRIPTOR).write_bytes(original)
    (HERE / 'variants.json').write_text(json.dumps(dict(board=BOARD, variants=variants), indent=2) + '\n')
    print('PASS: eight compiled conditions and exact descriptor differences')


if __name__ == '__main__':
    main()
