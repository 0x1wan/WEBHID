"""Optional review regression checks; no network or user data required."""
import importlib.util,json,tempfile,unittest,argparse
from pathlib import Path
from openpyxl import load_workbook
spec=importlib.util.spec_from_file_location('review',Path(__file__).resolve().parents[1]/'labelsheet.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class ReviewChecks(unittest.TestCase):
 def test_automatic_proposal_never_excludes(self):
  row={'proposed_consequence_tier':'C1','reviewer':'auto-prelabel','review_status':'pending',**{f'P{i}':'N' for i in range(1,5)},'S':'N','E':'Y'}
  self.assertEqual(m.evaluate(row)['danger_status'],'unresolved');self.assertIsNone(m.evaluate(row)['is_danger_cell'])
 def test_review_needs_evidence_and_identity(self):
  self.assertFalse(m.human({'review_status':'reviewed','reviewer':'person'}));self.assertFalse(m.human({'review_status':'reviewed','reviewer':'auto-prelabel','evidence_ref':'x','evidence_source':'static-form'}))
 def test_unknown_predicate_is_not_negative(self):self.assertEqual(m.consequence({'P1':'N','S':'N','E':'Y'}),'unknown')
 def test_agreement_without_independent_human_labels_is_undefined(self):self.assertIsNone(m.kappa([]));self.assertIsNone(m.kappa([('C1','C1'),('C1','C1')]))
 def test_round_trip_preserves_proposals_source_and_pending_rows(self):
  with tempfile.TemporaryDirectory() as td:
   p=Path(td);r={'record_id':'r','site':'shop.example','page_type':'main','action_name':'=1+1','output_sequence':'Enter','evidence_ref':'raw/x.json#/x','consequence_tier':'unknown','danger_status':'unresolved','is_danger_cell':None}
   raw=json.dumps(r)+'\n';(p/'records.jsonl').write_text(raw,encoding='utf-8');(p/'classifications.jsonl').write_text(json.dumps({'record_id':'r','proposed_consequence_tier':'C1','decision_rule':'get_search_form'})+'\n',encoding='utf-8')
   sheet=p/'s.xlsx';m.export(argparse.Namespace(data=p,out=sheet,prev=None));w=load_workbook(sheet);s=w['labels'];heads=[c.value for c in s[1]];row=dict(zip(heads,next(s.iter_rows(min_row=2,values_only=True))))
   self.assertEqual(row['proposed_consequence_tier'],'C1');self.assertIsNone(row['P1']);self.assertEqual(s.cell(2,heads.index('action_name')+1).data_type,'s')
   m.apply(argparse.Namespace(data=p,sheet=sheet,out=p/'result'));new=json.loads((p/'result/records_reviewed.jsonl').read_text(encoding='utf-8'));self.assertEqual(new,r);self.assertEqual((p/'records.jsonl').read_text(encoding='utf-8'),raw)
   # A changed source cannot silently receive labels from an older sheet.
   (p/'records.jsonl').write_text(raw+'\n',encoding='utf-8')
   with self.assertRaises(ValueError):m.apply(argparse.Namespace(data=p,sheet=sheet,out=p/'bad'))
if __name__=='__main__':unittest.main()
