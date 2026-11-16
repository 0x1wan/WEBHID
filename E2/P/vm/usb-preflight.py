"""One-time transport setup check. Writes firmware; never measures browser grants."""
import argparse
import json
import sys
import time
import uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from automation.coordinator import DeviceLock,Evidence
from automation.native import NativeBoard,NativeDfu
from automation.protocol import BOARD,ROOT,catalog,load_firmware

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--confirm-board',required=True)
parser.add_argument('--rom-serial',required=True)
parser.add_argument('--recover-dfu',action='store_true',help='Explicit recovery of the known ROM serial to S00 before the setup check')
args=parser.parse_args()
if args.confirm_board!=BOARD:raise SystemExit('Exact board confirmation required')
with DeviceLock('one-time-usb-transport-preflight'):
    evidence=Evidence(ROOT/'local-results/usb-preflight'/uuid.uuid4().hex)
    board=NativeBoard(evidence.log,rom_serial=args.rom_serial)
    report={'scope':'USB/DFU transport setup only; not a WebHID permission result','states':[],'status':'running'}
    try:
        if args.recover_dfu:
            payload,metadata=load_firmware('S00')
            device=board._find_dfu()
            try:
                dfu=NativeDfu(device,board.util,evidence.log);dfu.open();dfu.flash(payload)
            finally:board.util.dispose_resources(device)
            recovered=board.wait_runtime('S00')
            report['dfuRecovery']={'file':metadata,'runtime':recovered}
            evidence.log('transport.recovery.verified',report['dfuRecovery'])
        if board.identify()['caseId']!='S00':raise RuntimeError('Start this setup check from verified S00')
        for case in ('S02','S03','S04','S00'):
            runtime=board.transition(case,True)
            time.sleep(2)
            before=board.observation_checkpoint(catalog()[case])
            time.sleep(1)
            after=board.observation_checkpoint(catalog()[case])
            if before is not None:board.validate_observation_window(before,after)
            record={'case':case,'runtime':runtime,'osBefore':before,'osAfter':after}
            report['states'].append(record);evidence.log('transport.state.verified',record)
        report['status']='complete';evidence.save('summary.json',report)
    except Exception as error:
        report.update(status='aborted',error=str(error));evidence.save('summary.json',report)
        raise
    finally:evidence.close()
    print(json.dumps({'status':report['status'],'states':[row['case'] for row in report['states']],'report':str(evidence.folder/'summary.json')},indent=2))
