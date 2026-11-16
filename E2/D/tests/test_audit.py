import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec=importlib.util.spec_from_file_location('audit',Path(__file__).resolve().parents[1]/'audit_run.py')
audit=importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
PLAN=['S00','S01','S02','S03','S04','S05','S08','S15']

class AuditTest(unittest.TestCase):
    def test_duplicate_recovery_preserves_raw_and_rejects_conflict(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            results=[{'target':x,'diagnosticVerified':True,'comparison':{'matches':True,'observed':{'E':False,'O':None,'I':None,'D':None}}} for x in PLAN]
            rows=[]
            def event(name,data):
                rows.append({'event':name,'data':data,'time':f'{len(rows):04d}','seq':len(rows)+1,'sessionId':'test'})
            for target in PLAN:
                event('runner.condition.begin',{'target':target})
                event('flash.begin',{'file':{'caseId':target}})
                event('dfu.flash.readback_verified',{})
            duplicate=results[:6]+[results[5]]+results[6:]
            cell={'startedAt':'0000','id':'cell','plan':PLAN,'results':duplicate,'reloadVerified':True,'connectedVerified':True,'referenceComparison':{'matched':9,'total':8}}
            event('cell.complete',cell)
            path=folder/'events.jsonl'
            original='\n'.join(json.dumps(row) for row in rows)
            path.write_text(original,encoding='utf-8')
            audit.recover_last_cell(path,folder/'recovered')
            recovered=json.loads((folder/'recovered/recovered-cell-summary.json').read_text(encoding='utf-8'))
            self.assertEqual(recovered['cell']['referenceComparison'],{'status':'match','matched':8,'total':8})
            self.assertEqual(recovered['provenance']['duplicateTargets'],['S05'])
            self.assertEqual(path.read_text(encoding='utf-8'),original)
            cell['results'][6]={**cell['results'][6],'diagnosticVerified':False}
            path.write_text('\n'.join(json.dumps(row) for row in rows),encoding='utf-8')
            with self.assertRaisesRegex(ValueError,'Conflicting'):
                audit.recover_last_cell(path,folder/'invalid')

if __name__=='__main__':unittest.main()
