"""M2 V5 USB/HID controller. Browser permission stores are never edited."""
import json
import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import platform
import re
import struct
import subprocess
import tempfile
import threading
import time
import uuid
from .native import NativeBoard
from .protocol import ROOT, STATE_ROOT, ExperimentError, catalog, load_firmware, sha


class M2Board(NativeBoard):
    def __init__(self, log=lambda *_: None, rom_serial=None):
        if platform.system() != 'Windows':
            raise ExperimentError('M2 physical-port guard is currently validated on Windows only')
        import hid
        import usb.core
        import usb.util
        import usb.backend.libusb1
        self.hid = hid
        self.usb = usb.core
        self.util = usb.util
        self.log = log
        self.rows = catalog()
        self.rom_serial = rom_serial  # Legacy seed field stores an opaque port binding, NOT a ROM serial.
        default_tool = ROOT / 'local-results/monsgeek-research/wb32-cli/ucrt64/bin/wb32-dfu-updater_cli.exe'
        self.tool = Path(os.environ.get('WB32_UPDATER', str(default_tool))).expanduser().resolve()
        self.dll = self.tool.parent / 'libusb-1.0.dll'
        self.backend = usb.backend.libusb1.get_backend(find_library=lambda _: str(self.dll))
        if self.backend is None or not self.tool.is_file():
            raise ExperimentError('Verified WB32 updater and its MSYS2 libusb DLL are required')
        self._watcher = None
        self.device_binding = None

    def _runtime_devices(self):
        tuples = {(r['expected']['vid'], r['expected']['pid']) for r in self.rows.values()}
        devices=[]
        for path in self._present_paths():
            match=re.search(r'vid_([0-9a-f]{4})&pid_([0-9a-f]{4})&mi_01#',path,re.I)
            if match and (int(match[1],16),int(match[2],16)) in tuples:
                identity=self._hid_identity(path)
                if (identity['usage_page'],identity['usage'])==(0xff60,0x61):devices.append(identity)
        return devices

    @staticmethod
    def _present_paths():
        # Configuration Manager lists PRESENT interfaces without issuing slow
        # manufacturer/product-string IOCTLs to every unrelated HID collection.
        cfg=ctypes.WinDLL('cfgmgr32.dll')
        guid=ctypes.create_string_buffer(uuid.UUID('4d1e55b2-f16f-11cf-88cb-001111000030').bytes_le)
        size=wintypes.ULONG()
        get_size=cfg.CM_Get_Device_Interface_List_SizeW
        get_size.argtypes=[ctypes.POINTER(wintypes.ULONG),ctypes.c_void_p,wintypes.LPCWSTR,wintypes.ULONG]
        get_size.restype=wintypes.ULONG
        get_list=cfg.CM_Get_Device_Interface_ListW
        get_list.argtypes=[ctypes.c_void_p,wintypes.LPCWSTR,wintypes.LPWSTR,wintypes.ULONG,wintypes.ULONG]
        get_list.restype=wintypes.ULONG
        for _ in range(3):
            if get_size(ctypes.byref(size),guid,None,0)!=0:raise ExperimentError('Cannot size present HID interface list')
            buffer=ctypes.create_unicode_buffer(max(2,size.value))
            status=get_list(guid,None,buffer,len(buffer),0)
            if status==0:return [path for path in buffer[:].split('\0') if path]
            if status!=0x1a:raise ExperimentError('Cannot enumerate present HID interfaces')
        raise ExperimentError('Unstable Windows HID interface list')

    @staticmethod
    def _hid_identity(path):
        class Attributes(ctypes.Structure):
            _fields_=[('Size',wintypes.ULONG),('VendorID',wintypes.USHORT),
                      ('ProductID',wintypes.USHORT),('VersionNumber',wintypes.USHORT)]
        kernel=ctypes.WinDLL('kernel32.dll',use_last_error=True)
        kernel.CreateFileW.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,ctypes.c_void_p,
                                     wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
        kernel.CreateFileW.restype=wintypes.HANDLE
        kernel.CloseHandle.argtypes=[wintypes.HANDLE]
        handle=kernel.CreateFileW(path,0,3,None,3,0,None)
        if handle==ctypes.c_void_p(-1).value:raise ExperimentError('Present HID interface cannot be opened')
        hid=ctypes.WinDLL('hid.dll',use_last_error=True)
        hid.HidD_GetAttributes.argtypes=[wintypes.HANDLE,ctypes.POINTER(Attributes)]
        hid.HidD_GetAttributes.restype=wintypes.BOOLEAN
        hid.HidD_GetSerialNumberString.argtypes=[wintypes.HANDLE,ctypes.c_void_p,wintypes.ULONG]
        hid.HidD_GetSerialNumberString.restype=wintypes.BOOLEAN
        hid.HidD_GetPreparsedData.argtypes=[wintypes.HANDLE,ctypes.POINTER(ctypes.c_void_p)]
        hid.HidD_GetPreparsedData.restype=wintypes.BOOLEAN
        hid.HidP_GetCaps.argtypes=[ctypes.c_void_p,ctypes.c_void_p]
        hid.HidP_GetCaps.restype=wintypes.LONG
        hid.HidD_FreePreparsedData.argtypes=[ctypes.c_void_p]
        try:
            attributes=Attributes();attributes.Size=ctypes.sizeof(attributes)
            if not hid.HidD_GetAttributes(handle,ctypes.byref(attributes)):
                raise ExperimentError('Cannot read OS HID VID/PID')
            serial=ctypes.create_unicode_buffer(256)
            has_serial=hid.HidD_GetSerialNumberString(handle,serial,ctypes.sizeof(serial))
            preparsed=ctypes.c_void_p()
            if not hid.HidD_GetPreparsedData(handle,ctypes.byref(preparsed)):
                raise ExperimentError('Cannot read OS HID capabilities')
            caps=(wintypes.USHORT*32)()
            try:
                if hid.HidP_GetCaps(preparsed,caps)!=0x00110000:
                    raise ExperimentError('Cannot decode OS HID capabilities')
            finally:hid.HidD_FreePreparsedData(preparsed)
            return dict(path=path.encode(),vendor_id=attributes.VendorID,product_id=attributes.ProductID,
                        release_number=attributes.VersionNumber,serial_number=serial.value if has_serial else None,
                        usage_page=caps[1],usage=caps[0])
        finally:kernel.CloseHandle(handle)

    def _port(self, vid, pid):
        pattern = f'USB\\VID_{vid:04X}&PID_{pid:04X}\\*'
        command = "$rows=@(Get-PnpDevice -PresentOnly | Where-Object {$_.InstanceId -like '" + pattern + "'} | ForEach-Object { "
        command += "$p=Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName DEVPKEY_Device_LocationPaths -ErrorAction Stop; "
        command += "[PSCustomObject]@{status=[string]$_.Status;paths=@($p.Data)}}); ConvertTo-Json -InputObject $rows -Compress -Depth 4"
        result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command],
                                capture_output=True, text=True, timeout=30, check=True)
        rows = json.loads(result.stdout)
        if len(rows) != 1 or rows[0]['status'] != 'OK' or not rows[0]['paths']:
            raise ExperimentError('Expected one healthy physical USB node with a location path')
        paths = sorted(rows[0]['paths'])
        binding = 'm2-windows-usb-port:' + sha(json.dumps(paths).encode())
        if self.rom_serial and self.rom_serial != binding:
            raise ExperimentError('M2 changed physical USB port; prepare new seeds after review')
        self.rom_serial = binding
        self.device_binding = dict(kind='windows-usb-location-path', paths=paths, dfuSerial=None,
                                   chipId='0x3a50e980', limitation='single keyboard; no claim of unique ROM identity')
        return paths

    def identify(self):
        result = super().identify()
        row = self.rows[result['caseId']]
        expected = row['build']
        handle, device = self._open_runtime()
        try:
            if self._descriptor(handle, 1).hex() != expected['deviceDescriptorHex']:
                raise ExperimentError('Device descriptor differs from built firmware')
            if self._descriptor(handle, 2).hex() != expected['configurationDescriptorHex']:
                raise ExperimentError('Configuration descriptor differs from built firmware')
            if self._descriptor(handle, 0x22, iface=1).hex() != expected['rawReportHex']:
                raise ExperimentError('Raw HID descriptor differs from built firmware')
            result['controlPath'] = os.fsdecode(device['path'])
        finally:
            handle.close()
        result['physicalUsbPaths'] = self._port(row['expected']['vid'], row['expected']['pid'])
        result['deviceBinding'] = self.device_binding
        return result

    def observation_checkpoint(self, row):
        # Native enumeration continues while browsers enumerate permission. A
        # missing/changed control path invalidates X as well as O observations.
        if self._watcher is not None:
            stop, thread, samples, failures = self._watcher
            stop.set();thread.join(timeout=10)
            self._watcher = None
            if thread.is_alive():raise ExperimentError('HID continuity watcher did not stop')
            runtime = self.identify()
            return dict(runtime=runtime, continuitySamples=len(samples), failures=list(failures))
        runtime = self.identify()
        if runtime['caseId'] != row['id']:raise ExperimentError('Wrong runtime at observation start')
        stop = threading.Event();samples=[];failures=[]
        wanted = runtime['controlPath']

        def watch():
            while not stop.is_set():
                try:
                    paths={path.casefold() for path in self._present_paths()}
                    if wanted.casefold() not in paths:
                        failures.append('Runtime disappeared or control path changed during observation')
                    samples.append(time.monotonic())
                except Exception as error:failures.append(str(error))
                stop.wait(.1)

        thread = threading.Thread(target=watch, daemon=True)
        self._watcher = (stop, thread, samples, failures)
        thread.start()
        return dict(runtime=runtime)

    @staticmethod
    def validate_observation_window(before, after):
        if after['runtime'] != before['runtime'] or after['failures'] or after['continuitySamples'] < 2:
            raise ExperimentError('M2 runtime was not continuously present throughout observation')

    def _dfu_command(self, device, command):
        if device.write(1, command, timeout=5000) != len(command):
            raise ExperimentError('Incomplete WB32 command')
        reply = bytes(device.read(0x81, 1024, timeout=5000))
        if len(reply) < 2 or reply[:2] != bytes([command[0], 0]):
            # In particular, NEVER disable read protection as a side effect.
            raise ExperimentError('WB32 command rejected: '+reply.hex())
        return reply

    def _find_dfu(self, timeout=25):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                devices = list(self.usb.find(find_all=True, idVendor=0x342d, idProduct=0xdfa0, backend=self.backend))
            except self.usb.USBError as error:
                self.log('native.dfu.enumeration.retry', {'error':str(error)})
                time.sleep(.25);continue
            if len(devices)>1:raise ExperimentError('Multiple WB32 DFU devices')
            if not devices:
                time.sleep(.25);continue
            device = devices[0]
            try:
                if (device.manufacturer, device.product) != ('Westberry Tech.', 'WB Device in DFU Mode'):
                    raise ExperimentError('Unexpected WB32 DFU strings')
                self._port(0x342d, 0xdfa0)
                self.util.claim_interface(device, 0)
                reply = self._dfu_command(device, b'\x01\x00')
                if len(reply)!=16 or reply[2]!=13:raise ExperimentError('Invalid WB32 chip info')
                version, chip, flash, ram = struct.unpack('<BIII', reply[3:])
                if (version, chip, flash, ram) != (4, 0x3a50e980, 262144, 36864):
                    raise ExperimentError('WB32 hardware differs from validated M2')
                check = self._dfu_command(device, b'\x72\0\0\0' + struct.pack('<IH', 0x08000000, 256))
                if len(check)!=258:raise ExperimentError('Cannot read WB32 app flash before writing')
                self.log('native.dfu.ready', {'chipId':hex(chip), 'flashSize':flash, 'sramSize':ram,
                                             'deviceBinding':self.device_binding})
                return
            finally:self.util.dispose_resources(device)
        raise ExperimentError('WB32 DFU did not appear after BOOT')

    def _tool(self, args, event):
        completed = subprocess.run([str(self.tool), *map(str,args)], capture_output=True, timeout=45)
        self.log(event, {'returncode':completed.returncode,
                         'stdout':completed.stdout.decode(errors='replace'),
                         'stderr':completed.stderr.decode(errors='replace')})
        if completed.returncode:raise ExperimentError('WB32 updater failed; no automatic flash retry')
        if b'read protection' in (completed.stdout+completed.stderr).lower():
            raise ExperimentError('Unexpected read-protection handling; stop for review')

    def transition(self, case, force=True):
        payload, metadata = load_firmware(case)
        current = self.wait_runtime()
        if not force and current['caseId']==case:return current
        self.log('native.transition.begin', {'from':current['caseId'], 'to':case, 'file':metadata})
        self.boot()
        self._find_dfu()
        self._tool(['-s','0x08000000','-D',ROOT/'devices/monsgeek-m2-v5-us/bins'/metadata['file']], 'native.wb32.download')
        STATE_ROOT.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=STATE_ROOT, prefix='readback-') as folder:
            path = Path(folder)/'app.bin'
            self._tool(['-U',path,'-Z',len(payload)], 'native.wb32.upload')
            if path.read_bytes()!=payload:raise ExperimentError('WB32 complete payload readback mismatch')
        self.log('native.dfu.readback.verified', {'bytes':len(payload),'sha256':sha(payload)})
        self._tool(['-R'], 'native.wb32.reset')
        snapshot = self.wait_runtime(case)
        self.log('native.transition.verified', {'file':metadata,'runtime':snapshot,'deviceBinding':self.device_binding})
        return snapshot
