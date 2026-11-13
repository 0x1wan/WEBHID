"""Optional review sheet. Collection and automatic proposals never require this tool.

Inspired by KNU-NGWS-URP/crawl km_static/km/labelsheet.py at 5c6a6a0.
Automatic proposals never fill negative P/S predicates or final danger states.
"""
from __future__ import annotations
import argparse, csv, hashlib, json
from collections import Counter
from pathlib import Path
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter

INPUTS = ['review_status','reviewer','P1','P2','P3','P4','S','R1','R2','R3','E',
          'reachability','confirmation_tier','final_review','evidence_source','evidence_ref','notes']
FIXED = ['record_id','record_fingerprint','site','page_type','action_name','output_sequence',
         'source_evidence_ref','proposed_consequence_tier','proposed_confirmation_tier','proposal_rule','proposal_confidence']
AUTO = {'auto-prelabel','auto','automatic','system'}
def clean(x): return '' if x is None else str(x).strip()
def yn(x): return clean(x).upper()
def digest(data): return hashlib.sha256(data).hexdigest()
def fingerprint(r): return digest(json.dumps(r,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode())
def records(data): return [json.loads(x) for x in (data/'records.jsonl').read_text(encoding='utf-8-sig').splitlines() if x.strip()]
def consequence(row):
    p=[yn(row.get(f'P{i}')) for i in range(1,5)]
    if 'Y' in p: return 'C3'
    if p != ['N']*4: return 'unknown'
    if yn(row.get('S'))=='Y' and all(yn(row.get(f'R{i}'))=='Y' for i in range(1,4)): return 'C2'
    if yn(row.get('S'))=='N': return {'Y':'C1','N':'C0'}.get(yn(row.get('E')),'unknown')
    return 'unknown'
def human(row):
    return clean(row.get('review_status'))=='reviewed' and clean(row.get('reviewer')).lower() not in AUTO|{''} and bool(clean(row.get('evidence_ref'))) and bool(clean(row.get('evidence_source')))
def evaluate(row):
    if not human(row): return {'consequence_tier':'unknown','confirmation_tier':'unknown','reachability':'unknown','danger_status':'unresolved','is_danger_cell':None}
    c=consequence(row); v=clean(row.get('confirmation_tier')) or 'unknown'; reach=clean(row.get('reachability')) or 'unknown'
    if v not in ['V0','V1','V2','unknown'] or reach not in ['reachable','unreachable','unknown']: raise ValueError('Invalid reachability or confirmation tier')
    if reach=='unreachable' or c in ['C0','C1','C2'] or v=='V2': status='excluded'
    elif c=='C3' and reach=='reachable' and v in ['V0','V1'] and yn(row.get('final_review'))=='Y': status='confirmed'
    elif c=='C3': status='candidate'
    else: status='unresolved'
    return {'consequence_tier':c,'confirmation_tier':v,'reachability':reach,'danger_status':status,'is_danger_cell':{'confirmed':True,'excluded':False}.get(status)}
def read_sheet(p):
    w=load_workbook(p,data_only=False); sheet=w['labels']; heads=[x.value for x in sheet[1]]
    rows=[dict(zip(heads,x)) for x in sheet.iter_rows(min_row=2,values_only=True) if x and x[0]]
    if len({r['record_id'] for r in rows})!=len(rows): raise ValueError('Duplicate record ID in review sheet')
    return w,rows
def export(args):
    data=args.data; rs=records(data); props={}
    file=data/'classifications.jsonl'
    if file.exists(): props={x['record_id']:x for x in map(json.loads,file.read_text(encoding='utf-8').splitlines())}
    previous={}
    if args.prev: previous={r['record_id']:r for r in read_sheet(args.prev)[1]}
    out=args.out or data/'labels'/'label_sheet.xlsx'
    if out.exists(): raise ValueError('Output exists; choose a new --out and use --prev to preserve inputs')
    w=Workbook(); s=w.active;s.title='labels';heads=FIXED+INPUTS;s.append(heads);carried=0
    for r in rs:
        c=props.get(r['record_id'],{});fp=fingerprint(r)
        row={k:r.get(k,'') for k in FIXED};row.update(record_fingerprint=fp,source_evidence_ref=r['evidence_ref'],
             proposed_consequence_tier=c.get('proposed_consequence_tier','unknown'),proposed_confirmation_tier=c.get('proposed_confirmation_tier','unknown'),proposal_rule=c.get('decision_rule',''),proposal_confidence=c.get('confidence',''),review_status='pending')
        old=previous.get(r['record_id'])
        if old and old.get('record_fingerprint')==fp:
            row.update({k:old.get(k,'') for k in INPUTS});carried+=1
        s.append([row.get(k,'') for k in heads])
    s.freeze_panes='G2';s.auto_filter.ref=s.dimensions
    for i,k in enumerate(heads,1):
        s.column_dimensions[get_column_letter(i)].width=18 if k not in ['action_name','source_evidence_ref','evidence_ref','notes'] else 45
        for cell in s[get_column_letter(i)]:
            if isinstance(cell.value,str): cell.data_type='s'
            if cell.row==1: cell.font=Font(bold=True)
            else: cell.fill=PatternFill('solid',fgColor='E7E6E6' if k in FIXED else 'FFF2CC')
        choices=['Y','N'] if k in ['P1','P2','P3','P4','S','R1','R2','R3','E','final_review'] else {'review_status':['pending','reviewed'],'confirmation_tier':['V0','V1','V2','unknown'],'reachability':['reachable','unreachable','unknown']}.get(k)
        if choices:
            dv=DataValidation(type='list',formula1='"'+','.join(choices)+'"',allow_blank=True);dv.showErrorMessage=True;dv.error='Select an allowed value or leave blank';s.add_data_validation(dv);dv.add(f'{get_column_letter(i)}2:{get_column_letter(i)}{max(2,len(rs)+1)}')
    meta=w.create_sheet('metadata');meta.append(['records_sha256',digest((data/'records.jsonl').read_bytes())]);meta.append(['schema','3.2.0'])
    guide=w.create_sheet('guide')
    for line in ['Optional human review; collection and automatic classification already work without this sheet.',
                 'Grey columns are automatic proposals and source data. They never fill P/S negatives or final danger status.',
                 'Yellow columns are optional inputs. Leave unverified predicates blank, not N.',
                 'Apply requires review_status=reviewed, a named reviewer, evidence source and evidence reference.',
                 'C3: any P=Y; C2: all P=N,S=Y,all R=Y; C1: all P=N,S=N,E=Y; C0: all P=N,S=N,E=N.',
                 'V is entered only with evidence. Missing confirmation UI does not establish V0.',
                 'No automatic row is counted in human agreement. Identical automatic proposals are not independent labels.',
                 'One row per source record preserves page/focus context. Apply creates separate files and preserves original records.']:
        guide.append([line])
    guide.column_dimensions['A'].width=140;out.parent.mkdir(parents=True,exist_ok=True);w.save(out)
    print(json.dumps({'rows':len(rs),'previous_inputs_carried':carried,'output':str(out)}))
def apply(args):
    data=args.data;w,rows=read_sheet(args.sheet);meta=dict(w['metadata'].values)
    if meta.get('records_sha256')!=digest((data/'records.jsonl').read_bytes()): raise ValueError('Sheet belongs to different source records; export again with --prev')
    rs=records(data);byid={r['record_id']:r for r in rs};review={};counts=Counter()
    for row in rows:
        rid=row['record_id']
        if rid not in byid or row.get('record_fingerprint')!=fingerprint(byid[rid]): raise ValueError('Unknown or changed source record')
        if clean(row.get('review_status'))=='reviewed' and not human(row): raise ValueError('Reviewed row requires named reviewer and explicit evidence source/reference')
        if human(row):
            for k in ['P1','P2','P3','P4','S','R1','R2','R3','E','final_review']:
                if yn(row.get(k)) not in ['','Y','N']: raise ValueError('Invalid predicate: '+k)
            review[rid]=row
    result=[]
    for r in rs:
        new=dict(r);row=review.get(r['record_id'])
        if row:
            new.update(evaluate(row));new['human_review']={k:clean(row.get(k)) for k in INPUTS};counts[new['danger_status']]+=1
        result.append(new)
    out=args.out or data/'labels'
    if out.resolve()==data.resolve(): raise ValueError('Reviewed outputs must be separate from original run')
    out.mkdir(parents=True,exist_ok=True);target=out/'records_reviewed.jsonl'
    if target.exists(): raise ValueError('Reviewed output exists; choose a new --out')
    target.write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in result),encoding='utf-8')
    summary={'source_records':len(rs),'human_reviewed':len(review),'unreviewed':len(rs)-len(review),'human_risk_states':{k:counts[k] for k in ['candidate','confirmed','excluded','unresolved']},'automatic_proposals_promoted':0}
    (out/'review_summary.json').write_text(json.dumps(summary,indent=2),encoding='utf-8');print(json.dumps(summary))
def kappa(pairs):
    if not pairs:return None
    n=len(pairs);a=Counter(x for x,y in pairs);b=Counter(y for x,y in pairs);pe=sum(a[k]*b[k] for k in a.keys()|b.keys())/n**2
    if pe==1:return None
    return (sum(x==y for x,y in pairs)/n-pe)/(1-pe)
def agree(args):
    a={r['record_id']:r for r in read_sheet(args.a)[1] if human(r)};b={r['record_id']:r for r in read_sheet(args.b)[1] if human(r)}
    shared=[k for k in a.keys()&b.keys() if a[k]['record_fingerprint']==b[k]['record_fingerprint']]
    out={'human_pairs':len(shared),'automatic_rows_included':0,'metrics':{}}
    for f in ['consequence_tier','confirmation_tier','danger_status']:
        all_pairs=[(evaluate(a[k])[f],evaluate(b[k])[f]) for k in shared]
        pairs=[(x,y) for x,y in all_pairs if x not in ['unknown','unresolved'] and y not in ['unknown','unresolved']]
        out['metrics'][f]={'known_pairs':len(pairs),'unknown_or_unresolved_pairs':len(all_pairs)-len(pairs),'agreement':sum(x==y for x,y in pairs)/len(pairs) if pairs else None,'kappa':kappa(pairs)}
    print(json.dumps(out))
def main():
    ap=argparse.ArgumentParser(description='Optional review; automatic proposals remain separate');sub=ap.add_subparsers(dest='cmd',required=True)
    e=sub.add_parser('export');e.add_argument('--data',type=Path,required=True);e.add_argument('--out',type=Path);e.add_argument('--prev',type=Path)
    a=sub.add_parser('apply');a.add_argument('--data',type=Path,required=True);a.add_argument('--sheet',type=Path,required=True);a.add_argument('--out',type=Path)
    g=sub.add_parser('agree');g.add_argument('--a',type=Path,required=True);g.add_argument('--b',type=Path,required=True)
    args=ap.parse_args();{'export':export,'apply':apply,'agree':agree}[args.cmd](args)
if __name__=='__main__':main()
