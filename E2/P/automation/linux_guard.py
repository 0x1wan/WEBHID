"""Reject permission observations made across a Linux device-state change."""
from pathlib import Path
from .protocol import ExperimentError

USB=Path('/sys/bus/usb/devices')
SEQUENCE=Path('/sys/kernel/uevent_seqnum')
PAIRS={(0x3434,0x052c),(0x3434,0x052d),(0x3435,0x052c)}

def checkpoint(board,row):
    start=int(SEQUENCE.read_text())
    runtime=board.identify()
    if runtime['firmwareId']!=row['expectedFirmwareId']:
        raise ExperimentError('Linux observation firmware mismatch')
    devices=[]
    for path in USB.iterdir():
        if not (path/'idVendor').is_file():continue
        vid=int((path/'idVendor').read_text(),16);pid=int((path/'idProduct').read_text(),16)
        if (vid,pid) not in PAIRS:continue
        item={'vid':vid,'pid':pid,'bcdDevice':int((path/'bcdDevice').read_text(),16)}
        for field,file in (('manufacturer','manufacturer'),('productName','product'),('serial','serial')):
            item[field]=(path/file).read_text().rstrip('\n') if (path/file).exists() else None
        devices.append({'path':str(path),'identity':item})
    if len(devices)!=1:raise ExperimentError('Linux must expose exactly one E2 USB device')
    expected={key:row['expected'][key] for key in ('vid','pid','bcdDevice','manufacturer','productName','serial')}
    actual=devices[0]['identity']
    if {**actual,'serial':actual['serial'] or ''}!={**expected,'serial':expected['serial'] or ''}:
        raise ExperimentError('Linux USB identity differs from firmware manifest')
    end=int(SEQUENCE.read_text())
    if start!=end:raise ExperimentError('Kernel device event during Linux identity check')
    return {'sequence':end,'usb':devices[0],'runtime':runtime}

def validate_window(before,after):
    # Conservative: even an unrelated kernel uevent invalidates this interval.
    # This avoids silently treating lost USB passthrough as E=False.
    if before['sequence']!=after['sequence'] or before['usb']!=after['usb']:
        raise ExperimentError('Kernel device state changed during permission observation')
