"""Inspect recorded E2 evidence without changing raw records or device state."""
import argparse
import collections
import copy
import csv
import hashlib
import json
from pathlib import Path

def recover_last_cell(path, output):
    records=[json.loads(line) for line in Path(path).read_text(encoding='utf-8-sig').splitlines() if line.strip()]
    done=next(r for r in reversed(records) if r['event']=='cell.complete')
    original=done['data']
    evidence=[r for r in records if original['startedAt']<=r['time']<=done['time']]
    begins=[r['data']['target'] for r in evidence if r['event']=='runner.condition.begin']
    if begins!=original['plan']:raise ValueError('Condition transition evidence does not match plan')
    unique=[]
    duplicates=[]
    for result in original['results']:
        previous=next((r for r in unique if r['target']==result['target']),None)
        if previous is None:unique.append(result)
        elif previous!=result:raise ValueError('Conflicting repeated condition: '+result['target'])
        else:duplicates.append(result['target'])
    if [r['target'] for r in unique]!=original['plan']:raise ValueError('Missing or misordered conditions')
    flash=[r for r in evidence if r['event']=='flash.begin']
    readbacks=[r for r in evidence if r['event']=='dfu.flash.readback_verified']
    if len(flash)!=len(readbacks):raise ValueError('Missing flash readback evidence')
    for target in original['plan']:
        count=sum(r['data'].get('file',{}).get('caseId')==target for r in flash)
        if target=='S00' and count<1 or target!='S00' and count!=1:raise ValueError('Missing or repeated firmware transition: '+target)
    for target in duplicates:
        if sum(r['data'].get('file',{}).get('caseId')==target for r in flash)!=1:
            raise ValueError('Duplicate is not a single firmware transition')
    if not original.get('reloadVerified') or not original.get('connectedVerified'):raise ValueError('Missing reload evidence')
    for r in unique:
        if r.get('diagnosticVerified') is not True:raise ValueError('Missing diagnostic')
    normalized=copy.deepcopy(original)
    normalized['results']=unique
    normalized['referenceComparison']={'status':'match' if all(r['comparison']['matches'] for r in unique) else 'mismatch',
                                       'matched':sum(r['comparison']['matches'] for r in unique),'total':len(original['plan'])}
    session_ids={r['sessionId'] for r in evidence}
    environment=[r for r in records if r['sessionId'] in session_ids and r['event'] in ('session.begin','environment.host','environment.highEntropyUA')]
    firmware={r['data']['sha256']:r['data'] for r in evidence if r['event']=='firmware.selected'}
    report={'schema':'webhid-e2-recovered-cell-v1','environment':environment,'firmware':list(firmware.values()),'provenance':{'source':str(Path(path).resolve()),
        'sha256':hashlib.sha256(Path(path).read_bytes()).hexdigest(),'originalCompletion':{'sessionId':done['sessionId'],'seq':done['seq']},
        'correction':'Collapsed identical duplicate completion entries; no raw event or measurement changed.',
        'duplicateTargets':duplicates,'flashCount':len(flash),'verifiedReadbackCount':len(readbacks),
        'originalReportedComparison':original.get('referenceComparison')},'cell':normalized}
    destination=Path(output)
    destination.mkdir(parents=True,exist_ok=True)
    (destination/'recovered-cell-summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    with (destination/'recovered-cell-summary.csv').open('w',newline='',encoding='utf-8-sig') as stream:
        writer=csv.DictWriter(stream,fieldnames=['target','E','O','I','D','diagnosticVerified','referenceMatches'])
        writer.writeheader()
        for row in unique:
            result=row['comparison']['observed']
            writer.writerow({'target':row['target'],**result,'diagnosticVerified':row['diagnosticVerified'],'referenceMatches':row['comparison']['matches']})
    return report['provenance']

def inspect(path):
    records = [json.loads(line) for line in Path(path).read_text(encoding='utf-8-sig').splitlines() if line.strip()]
    sessions = collections.defaultdict(list)
    for r in records:
        sessions[r['sessionId']].append(r)
    session_status = []
    for sid, rows in sessions.items():
        seq = sorted(set(r['seq'] for r in rows))
        missing = sorted(set(range(1, max(seq)+1))-set(seq))
        session_status.append({'sessionId':sid,'records':len(rows),'first':min(seq),'last':max(seq),'missingSeq':missing})
    completed = [r for r in records if r['event']=='cell.complete']
    cells = []
    for done in completed:
        cell = done['data']
        relevant = [r for r in records if cell['startedAt']<=r['time']<=done['time']]
        counts = collections.Counter(r['event'] for r in relevant)
        cells.append({'id':cell['id'],'plan':cell['plan'],'resultOrder':[r['target'] for r in cell['results']],
                      'reportedComparison':cell.get('referenceComparison'),
                      'perCondition':[{'target':r['target'],'matches':r.get('comparison',{}).get('matches')} for r in cell['results']],
                      'counts':dict(counts),'timeline':[{'time':r['time'],'session':r['sessionId'][:8],'seq':r['seq'],'event':r['event'],
                          'target':r['data'].get('target'),'file':r['data'].get('file',{}).get('name'),
                          'message':r['data'].get('message')} for r in relevant if r['event'] in (
                              'session.begin','runner.condition.begin','runner.condition.complete','ns.reload.begin','ns.reload.complete',
                              'cell.complete','runner.error','cell.interrupted','usb.requestDevice.result','flash.download_and_readback.complete')]})
    return {'source':str(Path(path).resolve()),'recordCount':len(records),'sessions':session_status,'completedCells':cells}

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('path')
    parser.add_argument('--output')
    parser.add_argument('--recover-to')
    args=parser.parse_args()
    result=inspect(args.path)
    content=json.dumps(result,ensure_ascii=False,indent=2)
    if args.output:Path(args.output).write_text(content,encoding='utf-8')
    if args.recover_to:result['recovery']=recover_last_cell(args.path,args.recover_to)
    print(json.dumps(result,ensure_ascii=False,indent=2))
