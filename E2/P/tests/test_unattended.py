import asyncio
import contextlib
import io
import json
import platform
import struct
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import Mock,patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from automation.protocol import CASES,BASE,ExperimentError,classify,erase_pages,frame,load_firmware,matches,memory_map,sha
from automation.coordinator import DeviceLock,hardware_transition,run,validate_seed
from automation.native import NativeBoard,NativeDfu

class DfuDiscoveryTest(unittest.TestCase):
    def board(self):
        board=NativeBoard.__new__(NativeBoard)
        board.usb=Mock();board.usb.USBError=type('UsbFailure',(Exception,),{})
        board.backend=object();board.rom_serial='ROM';board.log=Mock()
        return board

    def test_transient_descriptor_failure_retries_discovery_only(self):
        board=self.board();device=Mock(serial_number='ROM')
        board.usb.find.side_effect=[NotImplementedError('driver starting'),iter([device])]
        with patch('automation.native.time.sleep'):
            self.assertIs(board._find_dfu(),device)
        self.assertEqual(board.usb.find.call_count,2)
        self.assertEqual(board.log.call_args[0][0],'native.dfu.enumeration.retry')

    def test_wrong_or_multiple_boards_are_not_retried(self):
        for devices in ([Mock(serial_number='OTHER')],[Mock(),Mock()]):
            board=self.board();board.usb.find.return_value=iter(devices)
            with self.assertRaises(ExperimentError):board._find_dfu()
            self.assertEqual(board.usb.find.call_count,1)

    def test_langid_not_ready_is_retried_but_other_value_errors_are_not(self):
        board=self.board();device=Mock(serial_number='ROM')
        board.usb.find.side_effect=[ValueError('The device has no langid (permission issue)'),iter([device])]
        with patch('automation.native.time.sleep'):self.assertIs(board._find_dfu(),device)
        self.assertEqual(board.usb.find.call_count,2)
        board=self.board();board.usb.find.side_effect=ValueError('malformed descriptor')
        with self.assertRaisesRegex(ValueError,'malformed'):board._find_dfu()
        self.assertEqual(board.usb.find.call_count,1)

class ProtocolTest(unittest.TestCase):
    def test_all_core_payloads_validate_suffix_hash_and_vectors(self):
        for case in CASES:
            payload,meta=load_firmware(case)
            self.assertEqual(meta['payloadSha256'],sha(payload))
            self.assertGreater(len(payload),256)

    def test_nonce_and_status_frame_matching(self):
        nonce=b'ABCD';data=bytearray(frame(2,nonce));data[5]|=128
        self.assertTrue(matches(data,2,nonce));self.assertFalse(matches(data,2,b'ABCE'))
        self.assertFalse(matches(data[:-1],2,nonce))

    def test_memory_plan_does_not_erase_outside_writable_flash(self):
        pages=memory_map('@Internal Flash /0x08000000/04*016Kg,01*064Kg,01*128Kg')
        self.assertEqual(erase_pages(65504,pages),[BASE,BASE+16384,BASE+32768,BASE+49152])
        with self.assertRaises(ExperimentError):erase_pages(300000,pages)
        with self.assertRaises(ExperimentError):erase_pages(256,[{'start':BASE,'end':BASE+4096,'permissions':1}])

    def test_deviations_do_not_become_infrastructure_errors_or_permission_deletion(self):
        a={'status':'ok','E':True};no={'status':'ok','E':False}
        self.assertEqual(classify(a,no,a,'S01')['status'],'standard')
        self.assertEqual(classify(a,a,a,'S01')['status'],'deviation')
        self.assertEqual(classify(a,no,no,'S01')['status'],'deviation')
        error=classify(a,{'status':'error','E':None},a,'S01')
        self.assertEqual(error['status'],'error');self.assertIsNone(error['referenceMatches'])
        self.assertEqual(classify(a,no,a,'S01')['permissionRecordDeletion'],'not-inferred')

class UsbFake:
    def __init__(self,corrupt=False):self.memory=bytearray(256);self.state=2;self.corrupt=corrupt
    def ctrl_transfer(self,kind,request,value,iface,data,timeout=10000):
        if kind==0xa1:
            if request==3:return bytes([0,0,0,0,self.state,0])
            offset=(value-2)*16
            result=bytes(self.memory[offset:offset+data])
            return bytes([result[0]^1])+result[1:] if self.corrupt else result
        if request==6:self.state=2
        elif request==1:
            if value==0 and not data:self.state=6
            elif value>=2:self.memory[(value-2)*16:(value-2)*16+len(data)]=data;self.state=5
            else:self.state=5
        return len(data)

class DfuTest(unittest.TestCase):
    def test_complete_readback_and_corruption_detection(self):
        payload=bytes(range(256));logs=[]
        for corrupt in (False,True):
            dfu=NativeDfu(UsbFake(corrupt),None,lambda event,data:logs.append(event))
            dfu.iface=0;dfu.transfer=16;dfu.pages=[{'start':BASE,'end':BASE+4096,'permissions':7}]
            if corrupt:
                before=len(logs)
                with self.assertRaisesRegex(ExperimentError,'readback mismatch'):dfu.flash(payload)
                self.assertNotIn('native.dfu.readback.verified',logs[before:])
            else:dfu.flash(payload);self.assertIn('native.dfu.readback.verified',logs)

class CoordinatorTest(unittest.IsolatedAsyncioTestCase):
    async def test_five_browsers_share_transitions_and_preserve_deviation(self):
        with tempfile.TemporaryDirectory() as tmp:
            state=Path(tmp);binary=state/'browser.exe';binary.write_bytes(b'fake-test-executable')
            brands=['chrome','opera','whale','edge','brave'];index={};board=FakeBoard()
            for brand in brands:
                seed=state/'seeds'/brand;profile=seed/'profile';profile.mkdir(parents=True)
                (profile/'Preferences').write_text('seed',encoding='utf-8')
                metadata={'brand':brand,'origin':'http://localhost:8765','os':platform.system(),'osVersion':platform.version(),
                          'executableSha256':sha(binary.read_bytes()),'baseline':'S00','baselineVerified':True,'romSerial':'ROM'}
                (seed/'metadata.json').write_text(json.dumps(metadata),encoding='utf-8');index[platform.system()+':'+brand]=str(seed)
            (state/'seeds/index.json').write_text(json.dumps(index),encoding='utf-8')
            config={'origin':'http://localhost:8765','cases':CASES,'samples':3,'sampleIntervalMs':750,'settleSeconds':0}
            FakeWorker.board=board;FakeWorker.verify_open=0;FakeWorker.observing=0;FakeWorker.max_observing=0
            with contextlib.redirect_stdout(io.StringIO()):
                result=await run(config,{brand:str(binary) for brand in brands},brands,None,board,state,FakeWorker)
            self.assertEqual(result['status'],'complete');self.assertEqual(len(result['results']),40)
            self.assertEqual(result['deviationCount'],1);self.assertEqual(result['standardCount'],39)
            self.assertEqual(board.transitions.count(('S01',True)),1)
            self.assertEqual(sum(force for _,force in board.transitions),8)
            self.assertGreater(FakeWorker.max_observing,1)
            folder=next((state/'runs').iterdir())
            self.assertTrue((folder/'anomalies/S01-brave.json').is_file())
            self.assertEqual(len(list((folder/'profiles').glob('*/*/Preferences'))),40)
            self.assertEqual(board.case,'S00')

    async def test_cancellation_waits_for_native_write_to_finish(self):
        started=threading.Event();finished=threading.Event()
        class Board:
            def transition(self,*_):started.set();time.sleep(.05);finished.set()
        task=asyncio.create_task(hardware_transition(Board(),'S00',True))
        while not started.is_set():await asyncio.sleep(.001)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):await task
        self.assertTrue(finished.is_set())

    async def test_device_lock_and_seed_version_guards(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch('automation.coordinator.ROOT',Path(tmp)):
                with DeviceLock('test'):
                    with self.assertRaises(ExperimentError):
                        with DeviceLock('other'):pass
                self.assertFalse((Path(tmp)/'local-results/.unattended-device.lock').exists())
            executable=Path(tmp)/'browser';executable.write_bytes(b'new-version')
            with self.assertRaises(ExperimentError):validate_seed({},'chrome',executable,'http://localhost:8765','ROM')

class FakeBoard:
    def __init__(self):self.case='S00';self.transitions=[];self.rom_serial='ROM';self.log=lambda *_:None
    def transition(self,case,force):
        self.transitions.append((case,force));self.case=case;return {'caseId':case,'nativeInfoAndPing':True}

class FakeWorker:
    def __init__(self,brand,executable,profile,origin):self.brand=brand;self.executable=executable
    async def launch(self,*_):return {'hid':True,'executableSha256':sha(Path(self.executable).read_bytes())}
    async def observe(self,row,*_):
        type(self).observing+=1;type(self).max_observing=max(self.max_observing,self.observing)
        await asyncio.sleep(.001)
        type(self).observing-=1
        exposed=self.board.case not in ('S01','S02','S03','S04','S05') or self.brand=='brave' and self.board.case=='S01'
        return {'status':'ok','E':exposed,'grantPromptCalled':False}
    async def verify(self,row):
        type(self).verify_open+=1
        assert self.verify_open==1,'HID verification opened in parallel'
        await asyncio.sleep(.001);type(self).verify_open-=1
        return {'status':'ok','firmwareId':row['expectedFirmwareId']}
    async def close(self):pass

if __name__=='__main__':unittest.main()
