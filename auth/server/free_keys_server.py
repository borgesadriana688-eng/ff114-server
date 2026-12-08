import http.server
import json
import os
import uuid
import random
import string
import logging
import time

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
log = logging.getLogger('ServidorFreeKeys')

PORT = 5009
BASE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
KEYS_DB = os.path.join(BASE_DIR, 'data', 'keys.json')
PUBLIC_DIR = os.path.join(BASE_DIR, 'public')

CLAIM_COOLDOWN = {}
MAX_KEYS = 2000

def load_keys():
    try:
        if os.path.exists(KEYS_DB):
            with open(KEYS_DB, 'r') as f:
                return json.load(f)
    except Exception as e:
        log.error(f"Error loading keys: {e}")
    return {}

def save_keys(keys):
    try:
        with open(KEYS_DB, 'w') as f:
            json.dump(keys, f, indent=2)
    except Exception as e:
        log.error(f"Error saving keys: {e}")

def generate_key():
    charset = string.ascii_uppercase + string.ascii_lowercase + string.digits
    raw = ''.join(random.choices(charset, k=32))
    return '-'.join([raw[i:i+4] for i in range(0, 32, 4)])

class FreeKeysHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split('?')[0]

        if path == '/api/info':
            keys_db = load_keys()
            active = sum(1 for v in keys_db.values() if v.get('active', False))
            total = len(keys_db)
            remaining = MAX_KEYS - total
            if remaining < 0: remaining = 0
            self._respond(200, {"success": True, "total_keys": total, "active_keys": active, "max_keys": MAX_KEYS, "remaining": remaining})
            return

        if path == '/' or path == '/free-keys' or path == '/free-keys.html':
            file_path = os.path.join(PUBLIC_DIR, 'free-keys.html')
        else:
            safe = os.path.normpath(path.lstrip('/'))
            file_path = os.path.join(PUBLIC_DIR, safe)

        try:
            with open(file_path, 'rb') as f:
                content = f.read()
            ext = os.path.splitext(file_path)[1].lower()
            ctype = {'.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
                     '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
                     '.ico': 'image/x-icon', '.json': 'application/json'}.get(ext, 'application/octet-stream')
            self.send_response(200)
            self.send_header('Content-Type', ctype)
            self.end_headers()
            self.wfile.write(content)
        except FileNotFoundError:
            self._respond(404, {"error": "Not found"})

    def do_POST(self):
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length) if content_length > 0 else b''

        try:
            data = json.loads(body) if body else {}
        except json.JSONDecodeError:
            data = {}

        if self.path == '/api/claim':
            ip = self.headers.get('X-Forwarded-For', self.client_address[0])
            now = time.time()

            if ip in CLAIM_COOLDOWN and now - CLAIM_COOLDOWN[ip] < 60:
                remaining = int(60 - (now - CLAIM_COOLDOWN[ip]))
                self._respond(200, {"success": False, "message": f"Espera {remaining} segundos para obtener otra key"})
                return

            keys_db = load_keys()
            if len(keys_db) >= MAX_KEYS:
                self._respond(200, {"success": False, "message": "Se agotaron las keys disponibles"})
                return

            key = generate_key()
            keys_db[key] = {"active": True, "uses": 0, "created": time.strftime("%d/%m/%Y %H:%M")}
            save_keys(keys_db)
            CLAIM_COOLDOWN[ip] = now

            log.info(f"Free key claimed by {ip}: {key}")
            self._respond(200, {"success": True, "key": key})

        elif self.path == '/api/info':
            keys_db = load_keys()
            active = sum(1 for v in keys_db.values() if v.get('active', False))
            total = len(keys_db)
            remaining = MAX_KEYS - total
            if remaining < 0: remaining = 0
            self._respond(200, {"success": True, "total_keys": total, "active_keys": active, "max_keys": MAX_KEYS, "remaining": remaining})

        else:
            self._respond(404, {"error": "Not found"})

    def _respond(self, code, data):
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

if __name__ == '__main__':
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    log.info(f"Chaves gratuitas Server starting on port {PORT}")
    with http.server.HTTPServer(('0.0.0.0', PORT), FreeKeysHandler) as httpd:
        log.info(f"Chaves gratuitas running on http://0.0.0.0:{PORT}")
        httpd.serve_forever()
