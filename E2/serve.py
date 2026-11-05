"""Serve the lab locally without changing device state."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import partial

if __name__ == '__main__':
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parent / 'web'))
    print('Open http://localhost:8765/ in Chrome. Stop with Ctrl+C.')
    ThreadingHTTPServer(('127.0.0.1', 8765), handler).serve_forever()
