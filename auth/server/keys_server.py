import http.server
import json
import os
import uuid
import random
import string
import logging
import time
from datetime import datetime, timedelta

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
log = logging.getLogger('ServidorKeys')

PORT = 5007
BASE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
KEYS_DB = os.path.join(BASE_DIR, 'data', 'keys.json')
ACCOUNTS_DB = os.path.join(BASE_DIR, 'data', 'accounts.json')
PUBLIC_DIR = os.path.join(BASE_DIR, 'public')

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

def get_used_keys():
    try:
        if os.path.exists(ACCOUNTS_DB):
            with open(ACCOUNTS_DB, 'r') as f:
                accounts = json.load(f)
            return accounts.get('used_keys', [])
    except Exception as e:
        log.error(f"Error reading accounts: {e}")
    return []

def calc_time_remaining(expires_str):
    if not expires_str:
        return "-", 0
    try:
        exp = datetime.strptime(expires_str, "%d/%m/%Y %H:%M")
        now = datetime.now()
        diff = exp - now
        if diff.total_seconds() <= 0:
            return "Expirado", 0
        days = diff.days
        hours = diff.seconds // 3600
        return f"{days}d {hours}h", days
    except:
        return "-", 0

class KeysHandler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length) if content_length > 0 else b''

        try:
            data = json.loads(body) if body else {}
        except json.JSONDecodeError:
            data = {}

        keys_db = load_keys()

        if self.path == '/api/keys/create':
            charset = string.ascii_uppercase + string.ascii_lowercase + string.digits
            raw = ''.join(random.choices(charset, k=32))
            key = '-'.join([raw[i:i+4] for i in range(0, 32, 4)])
            keys_db[key] = {"active": True, "uses": 0, "created": datetime.now().strftime("%d/%m/%Y %H:%M")}
            save_keys(keys_db)
            log.info(f"Key created: {key}")
            self._respond(200, {"success": True, "key": key})

        elif self.path == '/api/keys/validate':
            key = data.get('key', '')
            if key in keys_db and keys_db[key]['active']:
                keys_db[key]['uses'] = keys_db[key].get('uses', 0) + 1
                save_keys(keys_db)
                log.info(f"Key validated: {key}")
                self._respond(200, {"valid": True, "key": key})
            else:
                self._respond(200, {"valid": False, "message": "Invalid or inactive key"})

        elif self.path == '/api/keys/revoke':
            key = data.get('key', '')
            if key in keys_db:
                keys_db[key]['active'] = False
                save_keys(keys_db)
                log.info(f"Key revoked: {key}")
                self._respond(200, {"success": True, "message": "Key revoked"})
            else:
                self._respond(200, {"success": False, "message": "Key not found"})

        elif self.path == '/api/keys/delete':
            key = data.get('key', '')
            if key in keys_db:
                del keys_db[key]
                save_keys(keys_db)
                log.info(f"Key deleted: {key}")
                self._respond(200, {"success": True, "message": "Key deleted"})
            else:
                self._respond(200, {"success": False, "message": "Key not found"})

        elif self.path == '/api/keys/list':
            used_keys = get_used_keys()
            keys_with_uses = {}
            for k, v in keys_db.items():
                keys_with_uses[k] = {**v, "uses": used_keys.count(k)}
            self._respond(200, {"keys": keys_with_uses})

        else:
            self._respond(404, {"error": "Not found"})

    def do_GET(self):
        path = self.path.split('?')[0]

        if path == '/api/keys/list':
            keys_db = load_keys()
            used_keys = get_used_keys()
            keys_with_uses = {}
            for k, v in keys_db.items():
                keys_with_uses[k] = {**v, "uses": used_keys.count(k)}
            self._respond(200, {"keys": keys_with_uses})
            return

        if path == '/api/accounts/list':
            accounts = []
            try:
                if os.path.exists(ACCOUNTS_DB):
                    with open(ACCOUNTS_DB, 'r') as f:
                        db = json.load(f)
                    for uname, acc in db.get("accounts", {}).items():
                        time_rem, _ = calc_time_remaining(acc.get("time_expires"))
                        accounts.append({
                            "username": uname,
                            "uid": acc.get("uid"),
                            "plan": acc.get("plan", "free"),
                            "nickname": acc.get("nickname"),
                            "has_logged_in": acc.get("has_logged_in", False),
                            "created": acc.get("created"),
                            "last_login": acc.get("last_login"),
                            "time_remaining": time_rem,
                            "key": acc.get("key", "")
                        })
            except Exception as e:
                log.error(f"Error reading accounts: {e}")
            self._respond(200, {"success": True, "accounts": accounts, "total": len(accounts)})
            return

        if path == '/api/keys/stats':
            keys_db = load_keys()
            used_keys = get_used_keys()
            total = len(keys_db)
            active = sum(1 for v in keys_db.values() if v.get('active', False))
            used = sum(1 for k in keys_db if k in used_keys)
            revoked = total - active
            self._respond(200, {
                "success": True,
                "total": total,
                "active": active,
                "used": used,
                "revoked": revoked
            })
            return

        if path == '/' or path == '/keys.html':
            file_path = os.path.join(PUBLIC_DIR, 'keys.html')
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
        except (FileNotFoundError, IsADirectoryError):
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
    log.info(f"Chaves Server starting on port {PORT}")
    with http.server.HTTPServer(('0.0.0.0', PORT), KeysHandler) as httpd:
        log.info(f"Chaves Server running on http://0.0.0.0:{PORT}")
        httpd.serve_forever()
