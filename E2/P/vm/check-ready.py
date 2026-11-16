"""Read-only VM readiness check; never requests a grant or boots/flashes the board."""
import argparse
import asyncio
import json
import platform
import sys
import uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from automation.__main__ import ObserverServer,load_config
from automation.browsers import BrowserWorker,discover
from automation.coordinator import DeviceLock
from automation.native import NativeBoard
from automation.protocol import ROOT,catalog

async def check(hardware):
    from playwright.async_api import async_playwright
    config=load_config(ROOT/'automation/config.json')
    report={'scope':'read-only readiness; not an experiment result','os':platform.system(),'kernel':platform.release(),'browsers':{}}
    if platform.system()=='Linux':report['distribution']=platform.freedesktop_os_release()
    folder=ROOT/'local-results/vm-checks'/uuid.uuid4().hex
    folder.mkdir(parents=True)
    saved=ROOT/'local-results/unattended/browser-paths.json'
    overrides=json.loads(saved.read_text()).get(platform.system(),{}) if saved.exists() else {}
    found=discover({**overrides,**config.get('executables',{})})
    if hardware:
        with DeviceLock('read-only-vm-check'):
            board=NativeBoard();row=catalog()['S00']
            before=board.observation_checkpoint(row)
            await asyncio.sleep(2)
            after=board.observation_checkpoint(row)
            board.validate_observation_window(before,after)
            report['hardware']={'before':before,'after':after}
    with ObserverServer(config['origin']):
        async with async_playwright() as playwright:
            for brand in config['browsers']:
                if not found[brand]:
                    report['browsers'][brand]={'status':'error','error':'not installed'};continue
                worker=BrowserWorker(brand,found[brand],folder/brand,config['origin'])
                try:
                    environment=await worker.launch(playwright)
                    observation=await worker.observe(catalog()['S00'],3,750)
                    report['browsers'][brand]={'status':observation['status'],'environment':environment,'observation':observation}
                except Exception as error:report['browsers'][brand]={'status':'error','error':str(error)}
                finally:
                    try:await worker.close()
                    except Exception as error:report['browsers'][brand].update(status='error',closeError=str(error))
                    (folder/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    report['ready']=len(report['browsers'])==5 and all(row['status']=='ok' for row in report['browsers'].values())
    (folder/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    print(json.dumps({'ready':report['ready'],'browsers':{key:value['status'] for key,value in report['browsers'].items()},'report':str(folder/'report.json')},indent=2))
    return report['ready']

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--hardware',action='store_true')
    args=parser.parse_args()
    raise SystemExit(0 if asyncio.run(check(args.hardware)) else 2)
