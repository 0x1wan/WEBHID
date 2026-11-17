import argparse
import asyncio
import importlib.util
import json
import platform
import threading
import urllib.error
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from .browsers import BRANDS,BrowserWorker,discover,validate_origin
from .coordinator import DeviceLock,prepare,run,seed_index
from .native import NativeBoard as KeychronBoard
from .protocol import BOARD,CASES,ROOT,DEVICE,CATALOG_PATH,STATE_ROOT,FIRMWARE_ROOT,ExperimentError,load_firmware

def NativeBoard():
    if DEVICE == 'keychron':return KeychronBoard()
    from .monsgeek import M2Board
    return M2Board()

class ObserverServer:
    def __init__(self,origin):self.origin=origin;self.server=None

    def __enter__(self):
        expected=(ROOT/'web/observer.html').read_bytes()
        try:
            with urllib.request.urlopen(self.origin+'/observer.html',timeout=3) as response:actual=response.read()
            if actual!=expected:raise ExperimentError('A different server is using the observer origin')
            with urllib.request.urlopen(self.origin+'/variants.json',timeout=3) as response:actual=response.read()
            if actual!=CATALOG_PATH.read_bytes():raise ExperimentError('A different board catalog is using the observer origin')
        except urllib.error.URLError as error:
            if isinstance(error,urllib.error.HTTPError):raise ExperimentError('Existing server cannot serve observer.html') from error
            port=urlsplit(self.origin).port or 80
            class Handler(SimpleHTTPRequestHandler):
                def do_GET(self):
                    if urlsplit(self.path).path == '/variants.json':
                        data=CATALOG_PATH.read_bytes()
                        self.send_response(200);self.send_header('Content-Type','application/json')
                        self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(data)))
                        self.end_headers();self.wfile.write(data)
                    else:super().do_GET()
            handler=partial(Handler,directory=str(ROOT/'web'))
            self.server=ThreadingHTTPServer(('127.0.0.1',port),handler)
            threading.Thread(target=self.server.serve_forever,daemon=True).start()
        return self

    def __exit__(self,*_):
        if self.server:self.server.shutdown();self.server.server_close()

def load_config(path):
    config=json.loads(Path(path).read_text(encoding='utf-8'))
    config['origin']=validate_origin(config['origin'])
    if not config['cases'] or len(set(config['cases']))!=len(config['cases']) or any(case not in CASES for case in config['cases']):
        raise ExperimentError('Cases must be unique supported core conditions')
    if type(config['samples']) is not int or not 3<=config['samples']<=20 or not 250<=config['sampleIntervalMs']<=10000 or not 1<=config['settleSeconds']<=60:
        raise ExperimentError('Observation timing is outside validated bounds')
    return config

async def execute(args):
    config=load_config(args.config)
    paths_file=Path(args.state)/'browser-paths.json'
    saved=json.loads(paths_file.read_text(encoding='utf-8')) if paths_file.exists() else {}
    overrides={**saved.get(platform.system(),{}),**config.get('executables',{})}
    found=discover(overrides)
    selected=[brand for brand in BRANDS if found[brand]] if args.browsers=='installed' else (args.browsers.split(',') if args.browsers else config['browsers'])
    if not selected or any(brand not in BRANDS for brand in selected) or len(set(selected))!=len(selected):raise ExperimentError('Invalid browser selection')
    dependencies={name:importlib.util.find_spec(name) is not None for name in ('hidraw' if platform.system()=='Linux' else 'hid','usb','libusb_package','playwright')}
    if args.command=='doctor':
        if args.save_paths:
            saved[platform.system()]={brand:path for brand,path in found.items() if path}
            paths_file.parent.mkdir(parents=True,exist_ok=True)
            paths_file.write_text(json.dumps(saved,ensure_ascii=False,indent=2),encoding='utf-8')
        report={'os':platform.system(),'osVersion':platform.version(),'origin':config['origin'],'browsers':found,
                'selected':selected,'missingBrowsers':[brand for brand in selected if not found[brand]],
                'dependencies':dependencies,'seeds':seed_index(args.state),'hardwareRequested':args.hardware}
        if args.hardware and all(dependencies.values()):
            try:
                with DeviceLock('doctor'):report['runtime']=NativeBoard().identify()
            except Exception as error:report['hardwareError']=str(error)
        report['readyForPrepare']=all(dependencies.values()) and not report['missingBrowsers'] and not report.get('hardwareError')
        print(json.dumps(report,ensure_ascii=False,indent=2));return report
    if args.confirm_board!=BOARD:raise ExperimentError('Pass --confirm-board '+BOARD+' after checking the exact board model')
    if not all(dependencies.values()):raise ExperimentError('Install automation requirements first')
    for case in config['cases']:load_firmware(case)
    missing=[brand for brand in selected if not found[brand]]
    if missing:raise ExperimentError('Browsers not installed/configured: '+', '.join(missing))
    if len({Path(found[brand]).resolve() for brand in selected})!=len(selected):raise ExperimentError('Different browser brands cannot use the same executable')
    from playwright.async_api import async_playwright
    with DeviceLock(args.command),ObserverServer(config['origin']):
        async with async_playwright() as playwright:
            if args.command=='prepare':return await prepare(config,found,selected,playwright,NativeBoard(),args.state,args.seed_timeout)
            return await run(config,found,selected,playwright,NativeBoard(),args.state)

def main():
    parser=argparse.ArgumentParser(description='E2 unattended permission-only A→B→A experiment')
    parser.add_argument('command',choices=['doctor','prepare','run'])
    parser.add_argument('--config',default=str(ROOT/'automation/config.json' if DEVICE=='keychron' else FIRMWARE_ROOT/'config.json'))
    parser.add_argument('--state',default=str(STATE_ROOT))
    parser.add_argument('--browsers',help='comma-separated products, or installed; default requires all configured browsers')
    parser.add_argument('--confirm-board',default='')
    parser.add_argument('--hardware',action='store_true',help='doctor: also identify the connected runtime (read only)')
    parser.add_argument('--save-paths',action='store_true',help='doctor: save local executable paths for use from other terminals')
    parser.add_argument('--seed-timeout',type=int,default=600)
    args=parser.parse_args()
    try:
        result=asyncio.run(execute(args))
        if args.command=='doctor' and not result['readyForPrepare']:raise SystemExit(2)
        if isinstance(result,dict) and result.get('status')=='completed-with-errors':raise SystemExit(2)
    except KeyboardInterrupt:raise SystemExit('Stopped; partial evidence preserved, no automatic resume')
    except Exception as error:raise SystemExit(type(error).__name__+': '+str(error))

if __name__=='__main__':main()
