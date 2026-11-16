"""Loopback-only lab with append-only JSONL and CSV evidence."""
import csv
import json
import platform
import re
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
LOCK = threading.Lock()
UUID = re.compile(r'^[0-9a-fA-F-]{36}$')
FIELDS = ['time', 'sessionId', 'seq', 'reason', 'expectedCase', 'actualCase',
          'E', 'O', 'I', 'D', 'identityMatches', 'caseMatches', 'error']
PLAN = ['S00', 'S01', 'S02', 'S03', 'S04', 'S05', 'S08', 'S15']

def save_cell_summary(folder, record):
    cell = record['data']
    if cell.get('plan') != PLAN or [r.get('target') for r in cell.get('results', [])] != PLAN:
        raise ValueError('Incomplete cell plan')
    if not all(r.get('diagnosticVerified') is True for r in cell['results']):
        raise ValueError('Missing cell diagnostics')
    if not cell.get('reloadVerified') or not cell.get('connectedVerified'):
        raise ValueError('Missing serial observations')
    if cell.get('scope', {}).get('reconnection') != 'excluded':
        raise ValueError('Invalid cell scope')
    evidence = [json.loads(line) for line in (folder / 'events.jsonl').read_text(encoding='utf-8').splitlines()]
    environment = [r for r in evidence if r.get('event') in ('session.begin', 'environment.host', 'environment.highEntropyUA')]
    hashes = [r['data'] for r in evidence if r.get('event') == 'firmware.selected']
    summary = {'schema':'webhid-e2-cell-v2', 'runId':record['runId'], 'environment':environment,
               'firmware':hashes, 'cell':cell}
    pending = folder / 'cell-summary.json.tmp'
    pending.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    pending.replace(folder / 'cell-summary.json')
    fields = ['kind', 'target', 'observation', 'E', 'O', 'I', 'D', 'diagnosticVerified', 'referenceMatches']
    pending = folder / 'cell-summary.csv.tmp'
    with pending.open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for kind, rows, key in [('condition', cell['results'], 'preReauthorization')]:
            for row in rows:
                results = row[key]
                observation = 'not-exposed' if not results else 'accessible' if all(r.get('E') and r.get('O') and r.get('I') for r in results) else 'error'
                measurement = results[0] if results else {'E':False}
                writer.writerow({'kind':kind, 'target':row['target'], 'observation':observation,
                                 **{k:measurement.get(k) for k in ('E', 'O', 'I', 'D')}, 'diagnosticVerified':row['diagnosticVerified'],
                                 'referenceMatches':row.get('comparison', {}).get('matches')})
    pending.replace(folder / 'cell-summary.csv')

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / 'web'), **kwargs)

    def allowed(self):
        return self.headers.get('Host') in ('localhost:8765', '127.0.0.1:8765')

    def do_GET(self):
        if not self.allowed():
            self.send_error(403)
            return
        if urlsplit(self.path).path == '/api/environment':
            body = json.dumps({'os': platform.system(), 'release': platform.release(),
                               'version': platform.version(), 'machine': platform.machine()}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def translate_path(self, path):
        path = unquote(urlsplit(path).path)
        if path.startswith('/bins/'):
            name = path.removeprefix('/bins/')
            if '/' not in name and '\\' not in name and name.endswith('.bin'):
                return str(ROOT / 'bins' / name)
            return str(ROOT / 'web' / '__missing__')
        return super().translate_path(path)

    def list_directory(self, path):
        self.send_error(403, 'Directory listing disabled')
        return None

    def do_POST(self):
        if not self.allowed() or self.headers.get('Origin') not in ('http://localhost:8765', 'http://127.0.0.1:8765'):
            self.send_error(403)
            return
        if self.path != '/api/events':
            self.send_error(404)
            return
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 1024 * 1024:
                raise ValueError('Invalid body size')
            record = json.loads(self.rfile.read(size))
            if not isinstance(record, dict) or any(not UUID.fullmatch(str(record.get(k, ''))) for k in ('runId', 'sessionId')):
                raise ValueError('Invalid experiment ID')
            if not isinstance(record.get('seq'), int) or record['seq'] < 1 or not isinstance(record.get('data'), dict):
                raise ValueError('Invalid record')
            self.save(record)
        except (ValueError, TypeError) as error:
            self.send_error(400, str(error))
            return
        self.send_response(204)
        self.send_header('Content-Length', '0')
        self.end_headers()

    @staticmethod
    def save(record):
        folder = ROOT / 'local-results' / record['runId']
        with LOCK:
            folder.mkdir(parents=True, exist_ok=True)
            with (folder / 'events.jsonl').open('a', encoding='utf-8') as stream:
                stream.write(json.dumps(record, ensure_ascii=False) + '\n')
            if record.get('event') == 'cell.complete':
                save_cell_summary(folder, record)
            if record.get('event') != 'measurement.result':
                return
            data = record['data']
            path = folder / 'measurements.csv'
            first = not path.exists()
            with path.open('a', newline='', encoding='utf-8-sig') as stream:
                writer = csv.DictWriter(stream, fieldnames=FIELDS)
                if first:
                    writer.writeheader()
                for result in data.get('results') or [{'E': False}]:
                    row = {k: result.get(k) for k in FIELDS}
                    row.update({k: record.get(k) for k in ('time', 'sessionId', 'seq')})
                    row.update(reason=data.get('reason'), expectedCase=data.get('expectedCase'))
                    writer.writerow(row)

if __name__ == '__main__':
    print('Open http://localhost:8765/ in Chrome or Edge. Stop with Ctrl+C.', flush=True)
    print('Evidence: E2/local-results/<runId>/{events.jsonl,measurements.csv}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8765), Handler).serve_forever()
