import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from automation.monsgeek import M2Board
from automation.protocol import ExperimentError


class M2GuardTest(unittest.TestCase):
    def test_runtime_loss_or_path_change_invalidates_permission_absence(self):
        before={'runtime':{'caseId':'S01','controlPath':'one'}}
        valid={'runtime':dict(before['runtime']),'continuitySamples':10,'failures':[]}
        M2Board.validate_observation_window(before,valid)
        for bad in ({**valid,'failures':['temporarily absent']},
                    {**valid,'runtime':{'caseId':'S01','controlPath':'two'}},
                    {**valid,'continuitySamples':0}):
            with self.assertRaises(ExperimentError):M2Board.validate_observation_window(before,bad)

    def test_read_protection_is_an_error_not_a_request_to_unlock(self):
        board=M2Board.__new__(M2Board)
        device=Mock();device.write.return_value=2;device.read.return_value=b'\x01\x1a'
        with self.assertRaises(ExperimentError):board._dfu_command(device,b'\x01\x00')
        device.write.assert_called_once_with(1,b'\x01\x00',timeout=5000)

    def test_updater_failure_is_not_retried(self):
        from unittest.mock import patch
        import subprocess
        board=M2Board.__new__(M2Board);board.tool=Path('updater.exe');board.log=Mock()
        with patch('automation.monsgeek.subprocess.run',return_value=subprocess.CompletedProcess([],74,b'',b'USB error')) as run:
            with self.assertRaises(ExperimentError):board._tool(['-D','image.bin'],'download')
        self.assertEqual(run.call_count,1)


if __name__=='__main__':unittest.main()
