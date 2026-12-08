import http.server
import json
import os
import uuid
import base64
import os as _os
import time
import re
import logging
from urllib.parse import unquote
from datetime import datetime, timedelta

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
log = logging.getLogger('ServidorServer')

PORT = 5006
BASE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DB_FILE = os.path.join(BASE_DIR, 'data', 'accounts.json')
PUBLIC_DIR = os.path.join(BASE_DIR, 'public')
ASSETS_DIR = os.path.join(BASE_DIR, 'assets')

sessions = {}
SESSION_TIMEOUT = 300

def load_db():
    try:
        if os.path.exists(DB_FILE):
            with open(DB_FILE, 'r') as f:
                return json.load(f)
    except Exception as e:
        log.error(f"Error loading DB: {e}")
    return {"next_uid": 10000003, "accounts": {}, "used_keys": []}

def save_db(db):
    try:
        with open(DB_FILE, 'w') as f:
            json.dump(db, f, indent=2)
    except Exception as e:
        log.error(f"Error saving DB: {e}")

def clean_sessions():
    now = time.time()
    expired = [sid for sid, s in sessions.items() if now - s.get('created', 0) > SESSION_TIMEOUT]
    for sid in expired:
        del sessions[sid]
    if expired:
        log.info(f"Cleaned {len(expired)} expired sessions")

def validate_username(username):
    if not username or len(username) < 3 or len(username) > 20:
        return False, "Username must be 3-20 characters"
    if not re.match(r'^[a-zA-Z0-9_]+$', username):
        return False, "Username can only contain letters, numbers and underscore"
    return True, ""

def validate_password(password):
    if not password or len(password) < 6:
        return False, "Password must be at least 6 characters"
    return True, ""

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

class ServidorHandler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length) if content_length > 0 else b''

        try:
            data = json.loads(body) if body else {}
        except json.JSONDecodeError:
            data = {}

        clean_sessions()
        db = load_db()

        if self.path == '/api/session/init':
            session_id = str(uuid.uuid4())
            key = base64.b64encode(_os.urandom(16)).decode()
            sessions[session_id] = {"key": key, "created": time.time()}
            response = {"session_id": session_id, "key": key}
            log.info(f"Session created: {session_id[:8]}...")
            self._respond(200, response)

        elif self.path == '/api/register':
            session_id = self.headers.get('X-Session-ID', '')
            payload = data.get('payload', '')
            parsed = None

            if session_id in sessions and payload:
                try:
                    parts = payload.split(':')
                    iv_b64 = parts[0]
                    enc_b64 = parts[1]
                    key = base64.b64decode(sessions[session_id]['key'])
                    iv = base64.b64decode(iv_b64)
                    enc_bytes = base64.b64decode(enc_b64)
                    from Crypto.Cipher import AES
                    from Crypto.Util.Padding import unpad
                    cipher = AES.new(key, AES.MODE_CBC, iv)
                    decrypted = unpad(cipher.decrypt(enc_bytes), AES.block_size)
                    parsed = json.loads(decrypted.decode())
                    del sessions[session_id]
                except Exception as e:
                    log.warning(f"Decrypt error: {e}")

            if not parsed:
                parsed = data

            username = parsed.get('username', '').strip()
            password = parsed.get('password', '')
            access_key = parsed.get('key', '')

            ok, msg = validate_username(username)
            if not ok:
                self._respond(200, {"success": False, "message": msg})
                return

            ok, msg = validate_password(password)
            if not ok:
                self._respond(200, {"success": False, "message": msg})
                return

            if access_key in db.get("used_keys", []):
                self._respond(200, {"success": False, "message": "Key already in use"})
                return

            if username in db["accounts"]:
                self._respond(200, {"success": True, "account_exists": True, "username": username})
                return

            uid = db["next_uid"]
            db["next_uid"] += 1
            now = datetime.now()
            expires = now + timedelta(days=30)
            db["accounts"][username] = {
                "uid": uid,
                "password": password,
                "key": access_key,
                "plan": "free",
                "nickname": None,
                "has_logged_in": False,
                "nick_color": None,
                "created": now.strftime("%d/%m/%Y %H:%M"),
                "last_login": None,
                "time_expires": expires.strftime("%d/%m/%Y %H:%M")
            }
            if access_key:
                db.setdefault("used_keys", []).append(access_key)
            save_db(db)
            log.info(f"Account created: {username} (UID: {uid})")
            self._respond(200, {"success": True, "uid": uid, "message": "Account created successfully"})

        elif self.path == '/api/account/status':
            username = data.get('username', '')
            if username in db["accounts"]:
                acc = db["accounts"][username]
                time_rem, time_days = calc_time_remaining(acc.get("time_expires"))
                response = {
                    "success": True,
                    "account": {
                        "uid": acc.get("uid"),
                        "username": username,
                        "nickname": acc.get("nickname"),
                        "has_logged_in": acc.get("has_logged_in", False),
                        "plan": acc.get("plan", "free"),
                        "created": acc.get("created", "-"),
                        "last_login": acc.get("last_login"),
                        "time_remaining": time_rem,
                        "time_days": time_days,
                        "nick_color": acc.get("nick_color"),
                    }
                }
            else:
                response = {"success": False, "message": "Account not found"}
            self._respond(200, response)

        elif self.path == '/api/account/color':
            username = data.get('username', '')
            color = data.get('color')
            if username in db["accounts"]:
                db["accounts"][username]["nick_color"] = color
                save_db(db)
                log.info(f"Color updated for {username}: {color}")
                self._respond(200, {"success": True, "message": "Color updated"})
            else:
                self._respond(200, {"success": False, "message": "Account not found"})

        elif self.path == '/api/account/renew':
            username = data.get('username', '')
            access_key = data.get('key', '')
            if not username or not access_key:
                self._respond(200, {"success": False, "message": "Missing data"})
            elif access_key in db.get("used_keys", []):
                self._respond(200, {"success": False, "message": "Key already in use"})
            elif username in db["accounts"]:
                db.setdefault("used_keys", []).append(access_key)
                db["accounts"][username]["key"] = access_key
                db["accounts"][username]["time_expires"] = (datetime.now() + timedelta(days=30)).strftime("%d/%m/%Y %H:%M")
                save_db(db)
                log.info(f"Account renewed: {username}")
                self._respond(200, {"success": True, "message": "Key renewed successfully"})
            else:
                self._respond(200, {"success": False, "message": "Account not found"})

        elif self.path == '/api/account/change_password':
            username = data.get('username', '')
            current_password = data.get('current_password', '')
            new_password = data.get('new_password', '')

            if username not in db["accounts"]:
                self._respond(200, {"success": False, "message": "Account not found"})
                return

            if db["accounts"][username]["password"] != current_password:
                self._respond(200, {"success": False, "message": "Current password incorrect"})
                return

            ok, msg = validate_password(new_password)
            if not ok:
                self._respond(200, {"success": False, "message": msg})
                return

            db["accounts"][username]["password"] = new_password
            save_db(db)
            log.info(f"Password changed for {username}")
            self._respond(200, {"success": True, "message": "Password changed successfully"})

        elif self.path == '/api/account/reset_password':
            username = data.get('username', '')
            new_password = data.get('new_password', '')
            admin_key = data.get('admin_key', '')

            if admin_key != 'eternal_admin_2024':
                self._respond(200, {"success": False, "message": "Unauthorized"})
                return

            if username not in db["accounts"]:
                self._respond(200, {"success": False, "message": "Account not found"})
                return

            if not new_password or len(new_password) < 6:
                self._respond(200, {"success": False, "message": "Password must be at least 6 characters"})
                return

            db["accounts"][username]["password"] = new_password
            save_db(db)
            log.info(f"Password reset for {username} (admin)")
            self._respond(200, {"success": True, "message": "Password reset successfully"})

        elif self.path == '/api/account/delete':
            username = data.get('username', '')
            admin_key = data.get('admin_key', '')

            if admin_key != 'eternal_admin_2024':
                self._respond(200, {"success": False, "message": "Unauthorized"})
                return

            if username not in db["accounts"]:
                self._respond(200, {"success": False, "message": "Account not found"})
                return

            used_key = db["accounts"][username].get("key", "")
            if used_key in db.get("used_keys", []):
                db["used_keys"].remove(used_key)
            del db["accounts"][username]
            save_db(db)
            log.info(f"Account deleted: {username}")
            self._respond(200, {"success": True, "message": "Account deleted"})

        elif self.path == '/api/admin/accounts':
            admin_key = data.get('admin_key', '')
            if admin_key != 'eternal_admin_2024':
                self._respond(200, {"success": False, "message": "Unauthorized"})
                return

            accounts = []
            for uname, acc in db.get("accounts", {}).items():
                accounts.append({
                    "username": uname,
                    "uid": acc.get("uid"),
                    "plan": acc.get("plan", "free"),
                    "created": acc.get("created"),
                    "last_login": acc.get("last_login"),
                })
            self._respond(200, {"success": True, "accounts": accounts, "total": len(accounts)})

        else:
            self._respond(404, {"error": "Not found"})

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/' or path == '/index.html':
            self._serve_html(os.path.join(PUBLIC_DIR, 'index.html'))
        elif path == '/dashboard' or path == '/dashboard.html':
            self._serve_html(os.path.join(PUBLIC_DIR, 'dashboard.html'))
        else:
            file_path = unquote(path).lstrip('/')
            for search_dir in [PUBLIC_DIR, ASSETS_DIR, BASE_DIR]:
                full_path = os.path.join(search_dir, file_path)
                if os.path.isfile(full_path):
                    ext = os.path.splitext(full_path)[1].lower()
                    mime = {
                        '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
                        '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
                        '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff'
                    }.get(ext, 'application/octet-stream')
                    with open(full_path, 'rb') as f:
                        content = f.read()
                    self.send_response(200)
                    self.send_header('Content-Type', mime)
                    self.end_headers()
                    self.wfile.write(content)
                    return
            self._respond(404, {"error": "Not found"})

    def _respond(self, code, data):
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def _serve_html(self, path):
        try:
            with open(path, 'rb') as f:
                content = f.read()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.end_headers()
            self.wfile.write(content)
        except FileNotFoundError:
            self._respond(404, {"error": "File not found"})

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Session-ID')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

if __name__ == '__main__':
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    log.info(f"Servidor starting on port {PORT}")
    with http.server.HTTPServer(('0.0.0.0', PORT), ServidorHandler) as httpd:
        log.info(f"Servidor running on http://0.0.0.0:{PORT}")
        httpd.serve_forever()
