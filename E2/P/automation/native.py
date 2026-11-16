"""Real HIDAPI + PyUSB controller; no browser permission is changed here."""
import os
import platform
import struct
import time
from .protocol import BASE, ExperimentError, catalog, erase_pages, frame, load_firmware, matches, memory_map, sha

class NativeBoard:
    def observation_checkpoint(self,row):
        if platform.system()!='Linux':return None
        from .linux_guard import checkpoint
        return checkpoint(self,row)

    @staticmethod
    def validate_observation_window(before,after):
        from .linux_guard import validate_window
        validate_window(before,after)

    def __init__(self,log=lambda *_:None,rom_serial=None):
        if platform.system()=='Linux':
            import hidraw as hid
        else:
            import hid
        import usb.core
        import usb.util
        import usb.backend.libusb1
        import libusb_package
        self.hid=hid;self.usb=usb.core;self.util=usb.util
        self.backend=usb.backend.libusb1.get_backend(find_library=libusb_package.find_library)
        if self.backend is None:raise ExperimentError('libusb backend unavailable')
        self.log=log;self.rom_serial=rom_serial;self.rows=catalog()

    def _runtime_devices(self):
        tuples={(r['expected']['vid'],r['expected']['pid']) for r in self.rows.values()}
        return [d for d in self.hid.enumerate() if (d['vendor_id'],d['product_id']) in tuples and
                (d.get('usage_page'),d.get('usage')) in ((0xff60,0x61),(0xff61,0x61),(0xff60,0x62))]

    def _open_runtime(self):
        devices=self._runtime_devices()
        if len(devices)!=1:raise ExperimentError(f'Expected one E2 control HID, found {len(devices)}')
        handle=self.hid.device();handle.open_path(devices[0]['path'])
        return handle,devices[0]

    def _exchange(self,handle,opcode,payload=b''):
        nonce=os.urandom(4);tx=frame(opcode,nonce,payload)
        if handle.write(b'\0'+tx)!=33:raise ExperimentError('Incomplete HID write')
        deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            rx=bytes(handle.read(32,max(1,int((deadline-time.monotonic())*1000))))
            if not matches(rx,opcode,nonce):continue
            if rx[6]:raise ExperimentError(f'HID firmware status {rx[6]}')
            if opcode==1 and rx[12:]!=tx[12:]:raise ExperimentError('PING data mismatch')
            return rx
        raise ExperimentError(f'HID response timeout: opcode={opcode}')

    def _descriptor(self,handle,kind,index=0,iface=0):
        output=bytearray();total=None
        while total is None or len(output)<total:
            rx=self._exchange(handle,5,bytes([kind,index])+struct.pack('<HH',iface,len(output)))
            size=struct.unpack_from('<H',rx,12)[0]
            if size>2048 or total is not None and size!=total:raise ExperimentError('Unstable descriptor size')
            total=size;output.extend(rx[14:14+min(18,total-len(output))])
        return bytes(output)

    def identify(self):
        handle,device=self._open_runtime()
        try:
            firmware=self._exchange(handle,2)[12:].rstrip(b'\0').decode('ascii')
            row=next((r for r in self.rows.values() if r['expectedFirmwareId']==firmware),None)
            if row is None:raise ExperimentError('Unknown E2 firmware: '+firmware)
            self._exchange(handle,1,os.urandom(20))
            cap=self._exchange(handle,6)
            dev=self._descriptor(handle,1)
            if len(dev)!=18:raise ExperimentError('Invalid USB device descriptor')
            vid,pid,bcd=struct.unpack_from('<HHH',dev,8)
            identity={'vid':vid,'pid':pid,'bcdDevice':bcd}
            for name,index in [('manufacturer',dev[14]),('productName',dev[15]),('serial',dev[16])]:
                if not index:identity[name]=None;continue
                data=self._descriptor(handle,3,index)
                if len(data)<2 or data[0]!=len(data) or data[1]!=3:raise ExperimentError('Invalid string descriptor')
                identity[name]=data[2:].decode('utf-16le')
            report=self._descriptor(handle,0x22,iface=cap[14])
            if len(report)<5 or report[0]!=6 or report[3]!=9:raise ExperimentError('Unsupported control descriptor')
            identity.update(usagePage=report[1]|report[2]<<8,usage=report[4])
            if identity!=row['expected']:raise ExperimentError(f'Firmware USB identity differs from manifest: {identity}')
            if (device['vendor_id'],device['product_id'])!=(vid,pid):raise ExperimentError('OS and firmware VID/PID disagree')
            os_serial=device.get('serial_number')
            if (os_serial or '')!=(identity['serial'] or ''):raise ExperimentError('OS and firmware serial disagree')
            flags={'add_collection':1,'add_interface':2,'add_feature':4}.get(row['descriptorMode'],0)
            raw=2 if row['descriptorMode']=='interface_order' else 1
            shared=0 if row.get('interfaceLayout')=='shared_keyboard' else 1 if raw==2 else 2
            if cap[12]!=int(row['id'][1:3]) or cap[13]!=flags or cap[14]!=raw or cap[15]!=shared:
                raise ExperimentError('Unexpected control interface capabilities')
            return {'caseId':row['id'],'firmwareId':firmware,'identity':identity,'osSerial':os_serial,
                    'descriptorSource':'firmware-reported; VID/PID/serial cross-checked with HIDAPI',
                    'controlReportSha256':sha(report),'nativeInfoAndPing':True,'hidBackend':self.hid.__name__}
        finally:handle.close()

    def wait_runtime(self,expected=None,timeout=45):
        deadline=time.monotonic()+timeout;last='runtime unavailable'
        while time.monotonic()<deadline:
            try:
                snapshot=self.identify()
                if expected is None or snapshot['caseId']==expected:return snapshot
                last='Unexpected runtime '+snapshot['caseId']
            except Exception as error:last=str(error)
            time.sleep(.25)
        raise ExperimentError('Runtime validation timeout: '+last)

    def boot(self):
        handle,_=self._open_runtime()
        try:self._exchange(handle,3,b'BOOT')
        finally:handle.close()
        self.log('native.boot.acknowledged',{})

    def _find_dfu(self,timeout=20):
        deadline=time.monotonic()+timeout
        last=None
        while time.monotonic()<deadline:
            # Windows can enumerate the new node before WinUSB can read its
            # descriptors. Retry discovery only; never retry an erase/write here.
            try:
                devices=list(self.usb.find(find_all=True,idVendor=0x0483,idProduct=0xdf11,backend=self.backend))
                serial=devices[0].serial_number if len(devices)==1 else None
            except (self.usb.USBError,NotImplementedError,ValueError) as error:
                if isinstance(error,ValueError) and 'langid' not in str(error).lower():raise
                last=f'{type(error).__name__}: {error}'
                self.log('native.dfu.enumeration.retry',{'error':last})
                time.sleep(.25);continue
            if len(devices)>1:raise ExperimentError('Multiple DFU boards connected')
            if devices:
                device=devices[0]
                if not serial or self.rom_serial and serial!=self.rom_serial:raise ExperimentError('DFU ROM serial mismatch')
                self.rom_serial=serial;return device
            time.sleep(.25)
        raise ExperimentError('DFU not found; verify WinUSB/udev/device ownership'+('; last discovery error: '+last if last else ''))

    def transition(self,case,force=True):
        payload,metadata=load_firmware(case)  # Validate before BOOT/erase.
        current=self.wait_runtime()
        if not force and current['caseId']==case:return current
        self.log('native.transition.begin',{'from':current['caseId'],'to':case,'file':metadata})
        self.boot()
        device=self._find_dfu()
        try:
            dfu=NativeDfu(device,self.util,self.log)
            dfu.open();dfu.flash(payload)
        finally:
            try:self.util.dispose_resources(device)
            except Exception:pass
        snapshot=self.wait_runtime(case)
        self.log('native.transition.verified',{'file':metadata,'runtime':snapshot,'romSerial':self.rom_serial})
        return snapshot

class NativeDfu:
    def __init__(self,device,util,log):
        self.device=device;self.util=util;self.log=log

    def _in(self,request,value,length):
        return bytes(self.device.ctrl_transfer(0xa1,request,value,self.iface,length,timeout=10000))

    def _out(self,request,value=0,data=b''):
        if self.device.ctrl_transfer(0x21,request,value,self.iface,data,timeout=10000)!=len(data):
            raise ExperimentError('Incomplete DFU transfer')

    def status(self):
        data=self._in(3,0,6)
        if len(data)!=6:raise ExperimentError('Short DFU status')
        return data[0],int.from_bytes(data[1:4],'little'),data[4]

    def idle(self):
        status,_,state=self.status()
        if state==10:self._out(4);status,_,state=self.status()
        if state in (5,9):self._out(6);status,_,state=self.status()
        if status or state!=2:raise ExperimentError(f'DFU not idle: {status}/{state}')

    def downloaded(self):
        deadline=time.monotonic()+120
        while time.monotonic()<deadline:
            status,poll,state=self.status()
            if status:raise ExperimentError(f'DFU status error {status}')
            if state==5:return
            if state not in (3,4) or poll>120000:raise ExperimentError('Unexpected DFU download state')
            time.sleep(max(.005,poll/1000))
        raise ExperimentError('DFU download timeout')

    def command(self,opcode,address):
        self._out(1,0,bytes([opcode])+struct.pack('<I',address));self.downloaded()

    def open(self):
        candidates=[]
        for index,config in enumerate(self.device):
            for interface in config:
                if (interface.bInterfaceClass,interface.bInterfaceSubClass,interface.bInterfaceProtocol)!=(0xfe,1,2):continue
                name=self.util.get_string(self.device,interface.iInterface) if interface.iInterface else ''
                if 'Internal Flash' in name:candidates.append((index,config,interface,name))
        if len(candidates)!=1:raise ExperimentError('Expected one Internal Flash alternate')
        index,config,interface,name=candidates[0]
        self.iface=interface.bInterfaceNumber
        try:active=self.device.get_active_configuration()
        except (ValueError,self.usb_error()):active=None
        if active is None or active.bConfigurationValue!=config.bConfigurationValue:self.device.set_configuration(config.bConfigurationValue)
        self.util.claim_interface(self.device,self.iface)
        self.device.set_interface_altsetting(interface=self.iface,alternate_setting=interface.bAlternateSetting)
        self.pages=memory_map(name)
        header=bytes(self.device.ctrl_transfer(0x80,6,0x0200|index,0,9))
        if len(header)!=9:raise ExperimentError('Invalid configuration header')
        length=struct.unpack_from('<H',header,2)[0]
        raw=bytes(self.device.ctrl_transfer(0x80,6,0x0200|index,0,length))
        selected=False;functional=None;offset=0
        while offset+2<=len(raw):
            size,kind=raw[offset:offset+2]
            if size<2 or offset+size>len(raw):raise ExperimentError('Malformed configuration descriptor')
            if kind==4 and size>=9:selected=raw[offset+2]==self.iface
            if selected and kind==0x21 and size>=9:functional=raw[offset:offset+size]
            offset+=size
        if functional is None or functional[2]&3!=3:raise ExperimentError('DFU upload/download unsupported')
        self.transfer=struct.unpack_from('<H',functional,5)[0]
        if not 8<=self.transfer<=16384:raise ExperimentError('Invalid DFU transfer size')
        self.idle()
        self.log('native.dfu.ready',{'romSerial':self.device.serial_number,'transferSize':self.transfer})

    def flash(self,payload):
        self.idle()
        for address in erase_pages(len(payload),self.pages):self.command(0x41,address)
        self.command(0x21,BASE)
        for offset in range(0,len(payload),self.transfer):
            self._out(1,2+offset//self.transfer,payload[offset:offset+self.transfer]);self.downloaded()
        self._out(6);self.idle();self.command(0x21,BASE);self._out(6);self.idle()
        verified=bytearray()
        for offset in range(0,len(payload),self.transfer):
            expected=payload[offset:offset+self.transfer]
            actual=self._in(2,2+offset//self.transfer,len(expected))
            if actual!=expected:raise ExperimentError(f'Flash readback mismatch at 0x{BASE+offset:08x}')
            verified.extend(actual)
        self.log('native.dfu.readback.verified',{'bytes':len(verified),'sha256':sha(verified)})
        self._out(6);self.idle();self.command(0x21,BASE);self._out(1,0,b'')
        try:
            status,_,state=self.status()
            if status or state not in (2,6,7,8):raise ExperimentError('Invalid DFU leave state')
        except self.usb_error() as error:
            self.log('native.dfu.leave.transport_closed',{'error':str(error),'runtimeVerificationRequired':True})

    @staticmethod
    def usb_error():
        from usb.core import USBError
        return USBError
