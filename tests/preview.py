"""Local development only. Run from the repository root."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import mimetypes
from pathlib import Path
import re
from urllib.parse import urlsplit, unquote

ROOT = Path(__file__).resolve().parents[1]
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = unquote(urlsplit(self.path).path).removeprefix('/modules/atlas-overlay').lstrip('/')
        if path.startswith('atlas-map/'):
            path = 'dist/fixture/' + path[10:]
        file = (ROOT / path).resolve()
        if not any(file.is_relative_to(ROOT / folder) for folder in ('scripts','styles','languages','lib','tests','dist/fixture')) or not file.is_file():
            self.send_error(404)
            return
        size = file.stat().st_size
        start, end = 0, size - 1
        match = re.fullmatch(r'bytes=(\d+)-(\d+)', self.headers.get('Range',''))
        if match:
            start,end = map(int, match.groups())
            if start > end or end >= size:
                self.send_error(416)
                return
            self.send_response(206)
            self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
        else:
            self.send_response(200)
        self.send_header('Content-Type', 'text/javascript' if file.suffix in ('.js','.mjs') else mimetypes.guess_type(path)[0] or 'application/octet-stream')
        self.send_header('Content-Length', str(end-start+1))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        with file.open('rb') as stream:
            stream.seek(start)
            self.wfile.write(stream.read(end-start+1))
    def log_message(self, *args):
        pass
if __name__ == '__main__':
    print("http://127.0.0.1:18317/tests/preview.html",flush=True)
    ThreadingHTTPServer(('127.0.0.1',18317), Handler).serve_forever()
