import asyncio
import csv
import json
import os
import platform
import time
import traceback
import uuid
from datetime import datetime,timezone
from pathlib import Path
from .browsers import BrowserWorker,clone_profile
from .protocol import ROOT,CATALOG_PATH,BOARD,ExperimentError,catalog,classify,sha

def utc():return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')

class Evidence:
    def __init__(self,folder):
        self.folder=Path(folder);self.folder.mkdir(parents=True,exist_ok=False)
        self.stream=(self.folder/'events.jsonl').open('x',encoding='utf-8')
        self.seq=0

    def log(self,event,data):
        self.seq+=1
        record={'schema':'e2-unattended-event-v1','seq':self.seq,'time':utc(),'event':event,'data':data}
        self.stream.write(json.dumps(record,ensure_ascii=False)+'\n');self.stream.flush();os.fsync(self.stream.fileno())
        print(f'[{self.seq}] {event}',flush=True)

    def save(self,name,data):
        temporary=self.folder/(name+'.tmp')
        temporary.parent.mkdir(parents=True,exist_ok=True)
        with temporary.open('w',encoding='utf-8') as stream:
            json.dump(data,stream,ensure_ascii=False,indent=2);stream.flush();os.fsync(stream.fileno())
        temporary.replace(self.folder/name)

    def close(self):self.stream.close()

class DeviceLock:
    """A crashed writer leaves a lock for review; never auto-expire an in-flight write."""
    def __init__(self,operation):
        self.path=ROOT/'local-results/.unattended-device.lock'
        self.token=uuid.uuid4().hex;self.operation=operation

    def __enter__(self):
        self.path.parent.mkdir(parents=True,exist_ok=True)
        try:descriptor=os.open(self.path,os.O_CREAT|os.O_EXCL|os.O_WRONLY)
        except FileExistsError:raise ExperimentError('Device controller locked: '+str(self.path))
        with os.fdopen(descriptor,'w',encoding='utf-8') as stream:
            json.dump({'token':self.token,'pid':os.getpid(),'operation':self.operation,'host':platform.node(),'startedAt':utc()},stream)
        return self

    def __exit__(self,*_):
        if json.loads(self.path.read_text(encoding='utf-8')).get('token')==self.token:self.path.unlink()

def seed_index(state):
    path=Path(state)/'seeds/index.json'
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}

def validate_seed(metadata,brand,executable,origin,rom_serial):
    if not rom_serial:raise ExperimentError('Seed has no physical device binding')
    expected={'brand':brand,'origin':origin,'os':platform.system(),'osVersion':platform.version(),
              'executableSha256':sha(Path(executable).read_bytes()),'baseline':'S00','romSerial':rom_serial}
    if metadata.get('board',BOARD)!=BOARD:raise ExperimentError('Seed belongs to a different keyboard model')
    if BOARD == 'monsgeek/m2_v5/m2_v5_us':
        from .protocol import load_firmware
        if metadata.get('board')!=BOARD or metadata.get('baselineFile',{}).get('sha256')!=load_firmware('S00')[1]['sha256']:
            raise ExperimentError('M2 seed baseline does not match this build')
        if metadata.get('observerSha256')!=sha((ROOT/'web/observer.mjs').read_bytes()):
            raise ExperimentError('Observer changed since M2 seed preparation')
    for key,value in expected.items():
        if metadata.get(key)!=value:raise ExperimentError(f'Seed {brand} mismatch: {key}; prepare a new seed')
    if metadata.get('baselineVerified') is not True:raise ExperimentError('Unverified seed')

async def prepare(config,found,selected,playwright,board,state,seed_timeout):
    folder=Path(state)/'preparations'/uuid.uuid4().hex
    evidence=Evidence(folder)
    board.log=evidence.log
    try:return await _prepare(config,found,selected,playwright,board,state,seed_timeout,evidence)
    except BaseException as error:
        evidence.log('preparation.aborted',{'type':type(error).__name__,'message':str(error),'traceback':traceback.format_exc()})
        raise
    finally:evidence.close()

async def _prepare(config,found,selected,playwright,board,state,seed_timeout,evidence):
    from .protocol import load_firmware
    evidence.log('preparation.begin',{'browsers':selected,'origin':config['origin']})
    rows=catalog();index=seed_index(state)
    runtime=await hardware_transition(board,'S00',True)
    print('Baseline S00 verified. Approve the keyboard once in each new browser window.',flush=True)
    for brand in selected:
        folder=Path(state)/'seeds'/platform.system()/brand/uuid.uuid4().hex
        folder.mkdir(parents=True,exist_ok=False)
        worker=BrowserWorker(brand,found[brand],folder/'profile',config['origin'])
        try:
            environment=await worker.launch(playwright,'seed')
            evidence.log('preparation.browser',environment)
            if not environment['hid']:raise ExperimentError(brand+' has no WebHID; record unsupported separately')
            print(f'{brand}: 최초 준비 창에서 S00 장치를 한 번 승인하세요. 이후 실험에는 승인창이 없습니다.',flush=True)
            await worker.page.wait_for_function('e2Observer.seedReady',timeout=seed_timeout*1000)
            baseline=await worker.observe(rows['S00'],3,750)
            verify=await worker.verify(rows['S00'])
            if baseline.get('status')!='ok' or baseline.get('E') is not True or verify['status']!='ok':
                raise ExperimentError('Seed baseline could not be validated')
            if config.get('coldSeedCheck'):
                # Allow the browser's own delayed preference writes to finish.
                await asyncio.sleep(5)
            metadata={'schema':'e2-seed-v1','brand':brand,'origin':config['origin'],'os':platform.system(),
                      'osVersion':platform.version(),'executableSha256':environment['executableSha256'],
                      'baseline':'S00','baselineVerified':True,'runtime':runtime,'romSerial':board.rom_serial,'board':BOARD,
                      'deviceBinding':getattr(board,'device_binding',None),
                      'createdAt':utc(),'environment':environment,'observation':baseline,'info':verify,
                      'baselineFile':load_firmware('S00')[1],'observerSha256':sha((ROOT/'web/observer.mjs').read_bytes())}
        finally:await worker.close()
        if config.get('coldSeedCheck'):
            cold=folder/'cold-check'
            clone_profile(folder/'profile',cold)
            worker=BrowserWorker(brand,found[brand],cold,config['origin'])
            try:
                await worker.launch(playwright)
                restored=await worker.observe(rows['S00'],3,750)
                check=await worker.verify(rows['S00']) if restored.get('E') else None
                evidence.log('preparation.cold.validation',{'browser':brand,'observation':restored,'info':check})
                if restored.get('status')!='ok' or restored.get('E') is not True or not check or check['status']!='ok':
                    raise ExperimentError('Browser did not retain the seed permission after a cold restart: '+brand)
            finally:await worker.close()
            metadata['coldRestartVerified']=True
        # Only a successfully closed browser may become an immutable seed.
        (folder/'metadata.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding='utf-8')
        index[platform.system()+':'+brand]=str(folder.resolve())
        index_path=Path(state)/'seeds/index.json';temporary=index_path.with_suffix('.tmp')
        temporary.write_text(json.dumps(index,indent=2),encoding='utf-8');temporary.replace(index_path)
        print(brand+': cold seed saved',flush=True)
        evidence.log('preparation.seed.saved',{'browser':brand,'metadata':metadata,'folder':str(folder)})
    evidence.log('preparation.complete',{'browsers':selected})
    return index

async def observe_all(workers,row,config,evidence,phase,board=None):
    checkpoint=None
    if board is not None and hasattr(board,'observation_checkpoint'):
        try:checkpoint=await asyncio.to_thread(board.observation_checkpoint,row)
        except Exception as error:
            result={worker.brand:{'status':'error','E':None,'osVerificationError':str(error)} for worker in workers}
            for brand,observation in result.items():evidence.log('browser.observation',{'phase':phase,'caseId':row['id'],'browser':brand,'observation':observation})
            return result
    observations=await asyncio.gather(*(worker.observe(row,config['samples'],config['sampleIntervalMs']) for worker in workers))
    result={worker.brand:observation for worker,observation in zip(workers,observations)}
    # Permission enumeration is concurrent; actual HID opens are strictly serial.
    for worker in workers:
        observation=result[worker.brand]
        if observation.get('status')=='ok' and observation.get('E') is True:
            check=await worker.verify(row);observation['firmwareVerification']=check
            if check['status']!='ok':observation['status']='error'
    if checkpoint is not None:
        try:
            after=await asyncio.to_thread(board.observation_checkpoint,row)
            board.validate_observation_window(checkpoint,after)
            for observation in result.values():observation['osVerification']={'before':checkpoint,'after':after}
        except Exception as error:
            for observation in result.values():observation.update(status='error',osVerificationError=str(error))
    for brand,observation in result.items():
        evidence.log('browser.observation',{'phase':phase,'caseId':row['id'],'browser':brand,'observation':observation})
    return result

async def hardware_transition(board,case,force):
    task=asyncio.create_task(asyncio.to_thread(board.transition,case,force))
    try:return await asyncio.shield(task)
    except asyncio.CancelledError:
        # Do not release the device lock while an erase/download thread still runs.
        await task
        raise

def write_summary(evidence,summary):
    evidence.save('summary.json',summary)
    path=evidence.folder/'summary.csv'
    with path.open('w',newline='',encoding='utf-8-sig') as stream:
        fields=['case','browser','A_before','B','A_after','status','referenceMatches','interpretation']
        writer=csv.DictWriter(stream,fieldnames=fields);writer.writeheader()
        for row in summary['results']:
            writer.writerow({'case':row['case'],'browser':row['browser'],
                **{stage:row[stage].get('E') for stage in ('A_before','B','A_after')},
                **{key:row['classification'][key] for key in ('status','referenceMatches','interpretation')}})

async def run(config,found,selected,playwright,board,state,worker_class=BrowserWorker):
    index=seed_index(state);seeds={};rom=None
    for brand in selected:
        folder=Path(index.get(platform.system()+':'+brand,''))
        if not folder.resolve().is_relative_to((Path(state)/'seeds').resolve()):raise ExperimentError('Seed path is outside the seed store')
        if not (folder/'metadata.json').is_file():raise ExperimentError('Missing prepared seed: '+brand)
        metadata=json.loads((folder/'metadata.json').read_text(encoding='utf-8'))
        if rom and rom!=metadata['romSerial']:raise ExperimentError('Seeds belong to different physical boards')
        rom=metadata['romSerial'];validate_seed(metadata,brand,found[brand],config['origin'],rom)
        seeds[brand]=(folder,metadata)
    board.rom_serial=rom
    identifier=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+uuid.uuid4().hex[:8]
    evidence=Evidence(Path(state)/'runs'/identifier)
    board.log=evidence.log
    summary={'schema':'e2-unattended-summary-v1','id':identifier,'startedAt':utc(),'os':platform.system(),
             'kernel':platform.release(),
             'deployment':json.loads((Path(state)/'environment.json').read_text(encoding='utf-8')) if (Path(state)/'environment.json').exists() else {},
             'osVersion':platform.version(),'config':config,'browsers':selected,'results':[],'status':'running',
             'board':BOARD,
             'scope':{'permission':'WebHID getDevices exposure','approvalDuringRun':False,'firmwareShared':True,
                      'physicalReconnect':'excluded','featureD':'not-measured','profilePerCondition':'cold seed clone',
                      'permissionRecordDeletion':'not-inferred'},
             'source':{'catalogSha256':sha(CATALOG_PATH.read_bytes()),
                       'observerSha256':sha((ROOT/'web/observer.mjs').read_bytes()),
                       'standardReference':'README.md Windows permission table; A return checked separately'}}
    try:
        evidence.log('campaign.begin',summary)
        for case in config['cases']:
            workers=[]
            try:
                evidence.log('condition.begin',{'caseId':case})
                baseline=await hardware_transition(board,'S00',False)
                evidence.log('runtime.A_before',baseline)
                for brand in selected:
                    folder,metadata=seeds[brand]
                    profile=evidence.folder/'profiles'/case/brand
                    clone_profile(folder/'profile',profile)
                    worker=worker_class(brand,found[brand],profile,config['origin']);workers.append(worker)
                    environment=await worker.launch(playwright)
                    if environment['executableSha256']!=metadata['executableSha256']:raise ExperimentError('Browser updated after preflight')
                    evidence.log('browser.environment',{'caseId':case,'environment':environment,'seed':str(folder)})
                    if config.get('serialBrowserStartup'):
                        deadline=time.monotonic()+45
                        while True:
                            initial=await worker.observe(catalog()['S00'],config['samples'],config['sampleIntervalMs'])
                            evidence.log('browser.baseline.startup',{'caseId':case,'browser':brand,'observation':initial})
                            if initial.get('status')=='ok' and initial.get('E') is True:break
                            if initial.get('status')!='ok' or time.monotonic()>=deadline:
                                raise ExperimentError('Cold baseline unavailable before launching next browser: '+brand)
                            # Wait only for initial A readiness, never retry a B result.
                            await asyncio.sleep(2)
                before=await observe_all(workers,catalog()['S00'],config,evidence,'A_before',board)
                if any(row.get('status')!='ok' or row.get('E') is not True for row in before.values()):
                    raise ExperimentError('A_before baseline is not valid for every selected browser')
                target=await hardware_transition(board,case,True)
                evidence.log('runtime.B',target)
                await asyncio.sleep(config['settleSeconds'])
                observed=await observe_all(workers,catalog()[case],config,evidence,'B',board)
                restored=await hardware_transition(board,'S00',False)
                evidence.log('runtime.A_after',restored)
                await asyncio.sleep(config['settleSeconds'])
                after=await observe_all(workers,catalog()['S00'],config,evidence,'A_after',board)
                for brand in selected:
                    result={'case':case,'browser':brand,'A_before':before[brand],'B':observed[brand],'A_after':after[brand],
                            'classification':classify(before[brand],observed[brand],after[brand],case)}
                    summary['results'].append(result);evidence.log('condition.result',result)
                    if result['classification']['status']!='standard':evidence.save(f'anomalies/{case}-{brand}.json',result)
                write_summary(evidence,summary)
            finally:
                closed=await asyncio.gather(*(worker.close() for worker in workers),return_exceptions=True)
                failures=[str(error) for error in closed if isinstance(error,BaseException)]
                if failures:raise ExperimentError('Browser shutdown failed: '+'; '.join(failures))
        expected=len(config['cases'])*len(selected)
        if len(summary['results'])!=expected:raise ExperimentError('Incomplete campaign matrix')
        summary['status']='complete' if all(row['classification']['status']!='error' for row in summary['results']) else 'completed-with-errors'
        summary['standardCount']=sum(row['classification']['status']=='standard' for row in summary['results'])
        summary['deviationCount']=sum(row['classification']['status']=='deviation' for row in summary['results'])
        summary['errorCount']=sum(row['classification']['status']=='error' for row in summary['results'])
        summary['completedAt']=utc();evidence.log('campaign.complete',summary);write_summary(evidence,summary)
    except BaseException as error:
        summary.update(status='aborted',error={'type':type(error).__name__,'message':str(error),'traceback':traceback.format_exc()},stoppedAt=utc())
        evidence.log('campaign.aborted',summary['error']);write_summary(evidence,summary)
        raise
    finally:evidence.close()
    print(str(evidence.folder/'summary.json'),flush=True)
    return summary
