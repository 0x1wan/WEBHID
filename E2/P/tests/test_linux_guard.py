import asyncio
import copy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock,patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from automation import linux_guard
from automation.coordinator import observe_all
from automation.protocol import ExperimentError,catalog
from automation.browsers import discover
from automation.coordinator import validate_seed
from automation.protocol import sha
import platform

class LinuxGuardTest(unittest.TestCase):
    def test_vendor_wrapper_does_not_hide_a_binary_update(self):
        with tempfile.TemporaryDirectory() as tmp:
            wrapper=Path(tmp)/'google-chrome';wrapper.write_text('#!/bin/sh\nexec chrome\n')
            binary=Path(tmp)/'chrome';binary.write_bytes(b'\x7fELFbuild-one')
            with patch('automation.browsers.platform.system',return_value='Linux'):
                found=discover({'chrome':str(wrapper)})['chrome']
            self.assertEqual(found,str(binary.resolve()))
            metadata={'brand':'chrome','origin':'http://localhost:8765','os':platform.system(),'osVersion':platform.version(),
                      'executableSha256':sha(binary.read_bytes()),'baseline':'S00','romSerial':'ROM','baselineVerified':True}
            validate_seed(metadata,'chrome',found,'http://localhost:8765','ROM')
            binary.write_bytes(b'\x7fELFbuild-two')
            with self.assertRaisesRegex(ExperimentError,'executableSha256'):validate_seed(metadata,'chrome',found,'http://localhost:8765','ROM')

    def test_kernel_identity_and_serial_are_checked(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);usb=root/'usb';device=usb/'1-2';device.mkdir(parents=True)
            sequence=root/'sequence';sequence.write_text('100')
            row=catalog()['S00']
            for key,value in {'idVendor':'3434','idProduct':'052c','bcdDevice':'0100',
                              'manufacturer':'Keychron','product':'Keychron C2 Pro V2 Non-Light','serial':'E2-LAB-0001'}.items():
                (device/key).write_text(value+'\n')
            board=Mock();board.identify.return_value={'firmwareId':row['expectedFirmwareId']}
            with patch.object(linux_guard,'USB',usb),patch.object(linux_guard,'SEQUENCE',sequence):
                before=linux_guard.checkpoint(board,row)
                linux_guard.validate_window(before,linux_guard.checkpoint(board,row))
                (device/'serial').write_text('WRONG\n')
                with self.assertRaisesRegex(ExperimentError,'identity differs'):linux_guard.checkpoint(board,row)

    def test_a_device_event_invalidates_an_otherwise_identical_window(self):
        before={'sequence':10,'usb':{'path':'1-2'}}
        after=copy.deepcopy(before);after['sequence']=11
        with self.assertRaisesRegex(ExperimentError,'device state changed'):linux_guard.validate_window(before,after)

    def test_unchanged_event_counter_does_not_hide_a_replaced_device(self):
        with self.assertRaises(ExperimentError):
            linux_guard.validate_window({'sequence':1,'usb':{'path':'1-2'}},{'sequence':1,'usb':{'path':'1-3'}})

class ObservationGuardTest(unittest.IsolatedAsyncioTestCase):
    async def test_lost_usb_is_an_error_not_a_valid_permission_absence(self):
        class Worker:
            brand='chrome'
            async def observe(self,*_):return {'status':'ok','E':False}
        class Board:
            count=0
            def observation_checkpoint(self,row):
                self.count+=1
                return {'sequence':self.count,'usb':{'path':'1-2'}}
            validate_observation_window=staticmethod(linux_guard.validate_window)
        result=await observe_all([Worker()],catalog()['S01'],{'samples':3,'sampleIntervalMs':750},Mock(),'B',Board())
        self.assertEqual(result['chrome']['status'],'error')
        self.assertIn('osVerificationError',result['chrome'])

if __name__=='__main__':unittest.main()
