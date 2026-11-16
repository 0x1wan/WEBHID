import importlib.util
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('lab', Path(__file__).resolve().parents[1] / 'serve.py')
lab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lab)

class ServerTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / 'web').mkdir()
        (self.root / 'web' / 'index.html').write_text('lab', encoding='utf-8')
        (self.root / 'bins').mkdir()
        (self.root / 'bins' / 'test.bin').write_bytes(b'test')
        self.patcher = patch.object(lab, 'ROOT', self.root)
        self.patcher.start()
        self.server = lab.ThreadingHTTPServer(('127.0.0.1', 0), lab.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.patcher.stop()
        self.temp.cleanup()

    def request(self, method, path, body=None, origin='http://localhost:8765', host='localhost:8765'):
        connection = http.client.HTTPConnection('127.0.0.1', self.server.server_port)
        connection.request(method, path, body=body, headers={'Host':host, 'Origin':origin})
        response = connection.getresponse()
        status, data = response.status, response.read()
        connection.close()
        return status, data

    def test_assets_and_request_boundaries(self):
        self.assertEqual(self.request('GET', '/')[0], 200)
        self.assertEqual(self.request('GET', '/bins/test.bin'), (200, b'test'))
        self.assertNotEqual(self.request('GET', '/bins/../serve.py')[0], 200)
        self.assertEqual(self.request('GET', '/', host='external.example')[0], 403)
        self.assertEqual(self.request('POST', '/api/events', '{}', origin='https://external.example')[0], 403)
        self.assertEqual(self.request('POST', '/api/events', '{}')[0], 400)

    def test_jsonl_and_e0_csv(self):
        rid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
        record = {'runId':rid, 'sessionId':rid, 'seq':1, 'time':'test', 'event':'measurement.result',
                  'data':{'reason':'pre-reauthorization', 'expectedCase':'S01', 'results':[]}}
        self.assertEqual(self.request('POST', '/api/events', json.dumps(record))[0], 204)
        folder = self.root / 'local-results' / rid
        self.assertEqual(json.loads((folder / 'events.jsonl').read_text())['seq'], 1)
        import csv
        with (folder / 'measurements.csv').open(encoding='utf-8-sig', newline='') as stream:
            row = next(csv.DictReader(stream))
        self.assertEqual(row['E'], 'False')
        self.assertEqual(row['O'], '')
        self.assertEqual(row['I'], '')

    def test_cell_summary_requires_8_conditions_but_no_reconnection(self):
        rid = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
        cell = {'plan':lab.PLAN, 'results':[{'target':x, 'preReauthorization':[], 'diagnosticVerified':True} for x in lab.PLAN],
                'scope':{'reconnection':'excluded'}, 'connectedVerified':True, 'reloadVerified':True}
        record = {'runId':rid, 'sessionId':rid, 'seq':1, 'event':'cell.complete', 'data':cell}
        self.assertEqual(self.request('POST', '/api/events', json.dumps(record))[0], 204)
        folder = self.root / 'local-results' / rid
        summary = json.loads((folder / 'cell-summary.json').read_text(encoding='utf-8'))
        self.assertEqual(len(summary['cell']['results']),8)
        import csv
        with (folder / 'cell-summary.csv').open(encoding='utf-8-sig', newline='') as stream:
            rows=list(csv.DictReader(stream))
        self.assertEqual(len(rows),8)
        self.assertEqual(rows[0]['O'],'')
        cell['results'].pop()
        self.assertEqual(self.request('POST', '/api/events', json.dumps(record))[0],400)

if __name__ == '__main__':
    unittest.main()
